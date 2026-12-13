import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const schema = readFileSync(new URL('./migrations/001_workspace.sql', import.meta.url), 'utf8');
const h = 'a'.repeat(64);
function workspace(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => {
    try {
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally { db.close(); }
  });
  db.exec(schema);
  const scalar = (sql, ...args) => Object.values(db.prepare(sql).get(...args))[0];
  assert.equal(scalar('PRAGMA user_version'), 1);
  assert.equal(scalar('SELECT count(*) FROM projects'), 0);
  assert.equal(scalar('SELECT count(*) FROM agents'), 0);
  db.exec(`
    INSERT INTO projects(id,name,root_path,root_key) VALUES ('p','示例','D:/A','d:/a'),('q','资料','D:/B','d:/b');
    INSERT INTO agents(id,kind,name,home_key) VALUES ('a','codex','Codex','a'),('b','dsh','DSH','b');
    INSERT INTO bindings(id,project_id,agent_id) VALUES ('pa','p','a'),('pb','p','b');
    INSERT INTO files(id,path_key,display_path,availability) VALUES ('f','d:/a/demo.md','D:/A/demo.md','present');
    INSERT INTO revisions VALUES ('r','f','${h}',10),('s','f','${'b'.repeat(64)}',12);
  `);
  const submit = (binding='pa',project='p',key='1') =>
    db.prepare("INSERT INTO reports(id,binding_id,project_id,task_key,report_key,payload_digest,title) VALUES(?,?,?,'task',?,?,'报告')")
      .run(binding+key, binding, project, key, h);
  return {db,scalar,submit};
}

test('manual registration, canonical paths, no implicit access', t => {
  const {db,scalar,submit}=workspace(t);
  assert.equal(scalar('SELECT sum(query_enabled+report_enabled) FROM active_bindings'),0);
  assert.throws(()=>db.exec("INSERT INTO projects(id,name,root_path,root_key) VALUES ('dup','x','d:/a','d:/a')"),/UNIQUE/);
  assert.throws(()=>db.exec("INSERT INTO bindings(id,project_id,agent_id) VALUES ('dup','p','a')"),/UNIQUE/);
  db.exec("UPDATE bindings SET query_enabled=1 WHERE id='pa'");
  assert.throws(()=>submit(),/not authorized/);
  db.exec("UPDATE bindings SET report_enabled=1 WHERE id='pb'");
  assert.throws(()=>submit('pb','q'),/not authorized/);
  submit('pb');
  assert.equal(scalar("SELECT query_enabled FROM active_bindings WHERE id='pb'"),0);
});
test('revocation cannot be undone by reactivation or reassigning a binding', t => {
  const {db,scalar,submit}=workspace(t);
  db.exec("UPDATE bindings SET report_enabled=1; UPDATE agents SET active=0 WHERE id='a'; UPDATE agents SET active=1");
  assert.throws(()=>submit(),/not authorized/);
  assert.throws(()=>db.exec("UPDATE bindings SET revoked_at=NULL WHERE id='pa'"),/revoked/);
  submit('pb');
  db.exec("UPDATE projects SET status='archived'; UPDATE projects SET status='active'");
  assert.equal(scalar('SELECT count(*) FROM active_bindings'),0);
  assert.throws(()=>submit('pb','p','2'),/not authorized/);
});
test('report replay, shared suggestion and explicit approval without snapshot', t => {
  const {db,scalar,submit}=workspace(t);
  db.exec('UPDATE bindings SET report_enabled=1');
  submit(); submit('pb');
  assert.throws(()=>submit(),/UNIQUE/);
  db.exec(`
    INSERT INTO suggestions(project_id,revision_id) VALUES ('p','r'),('q','r'),('q','s');
    INSERT INTO report_items VALUES ('pa1','p','r','deliverable','正式版'),('pb1','p','r','deliverable','可复核');
  `);
  assert.throws(()=>db.exec("INSERT INTO report_items VALUES ('pa1','q','s','deliverable','wrong project')"),/FOREIGN KEY/);
  assert.equal(scalar("SELECT count(*) FROM suggestions WHERE project_id='p'"),1);
  assert.equal(scalar('SELECT count(*) FROM project_artifacts'),0);
  db.exec(`BEGIN;
    UPDATE suggestions SET decision='accepted',decided_at=unixepoch() WHERE project_id='p';
    INSERT INTO project_artifacts(project_id,revision_id,title) VALUES ('p','r','报告');
    COMMIT;`);
  assert.equal(scalar("SELECT decision FROM suggestions WHERE project_id='q'"),'pending');
  assert.equal(scalar('SELECT count(*) FROM artifact_snapshots'),0);
});
test('replacement links stay within one project, snapshots follow exact revisions',t=>{
  const {db,scalar}=workspace(t);
  db.exec(`
    INSERT INTO project_artifacts(project_id,revision_id,title) VALUES ('p','r','v1'),('q','r','v1'),('p','s','v2');
    INSERT INTO artifact_snapshots VALUES ('r','blob-a',unixepoch());
    UPDATE project_artifacts SET state='superseded',replaced_by='s' WHERE project_id='p' AND revision_id='r';
  `);
  assert.throws(()=>db.exec("UPDATE project_artifacts SET state='superseded',replaced_by='s' WHERE project_id='q'"),/FOREIGN KEY/);
  assert.equal(scalar("SELECT state FROM project_artifacts WHERE project_id='q'"),'current');
  assert.equal(scalar("SELECT count(*) FROM artifact_snapshots WHERE revision_id='s'"),0);
});
test('global rules need no project and cannot be stored as project traces',t=>{
  const {db,scalar}=workspace(t);
  assert.throws(()=>db.exec(`INSERT INTO rule_traces(binding_id,cwd_key,ordinal,file_id,scope,result,reason)
    VALUES ('pa','src',1,'f','global','expected','wrong scope')`),/CHECK/);
  db.exec(`
    DELETE FROM bindings;
    DELETE FROM projects;
    INSERT INTO files(id,path_key,display_path,availability) VALUES ('g','codex/global','Codex AGENTS.md','present');
    INSERT INTO agent_rules VALUES ('a','g','global',0);
    INSERT INTO projects(id,name,root_path,root_key) VALUES ('new','Example','D:/Test','d:/test');
    INSERT INTO bindings(id,project_id,agent_id) VALUES ('temp','new','a');
    UPDATE projects SET status='removed' WHERE id='new';
  `);
  assert.equal(scalar("SELECT file_id FROM agent_rules WHERE agent_id='a'"),'g');
  assert.equal(scalar("SELECT count(*) FROM agent_rules WHERE agent_id='b'"),0);
});

test('one physical rule can be selected or skipped independently',t=>{
  const {db,scalar}=workspace(t);
  db.exec(`INSERT INTO rule_traces(binding_id,cwd_key,ordinal,file_id,scope,result,reason)
    VALUES ('pa','src',1,'f','nested','skipped','override'),('pb','src',1,'f','nested','expected','base')`);
  assert.equal(scalar("SELECT count(DISTINCT result) FROM rule_traces WHERE file_id='f'"),2);
});
test('same skill name may appear twice, same physical instance cannot',t=>{
  const {db,scalar}=workspace(t);
  db.exec(`INSERT INTO skill_instances(id,root_key,name,bundle_digest) VALUES
    ('i','x','demo','${h}'),('j','y','demo','${h}')`);
  assert.equal(scalar('SELECT count(*) FROM skill_instances'),2);
  assert.throws(()=>db.exec(`INSERT INTO skill_instances(id,root_key,name,bundle_digest) VALUES ('k','x','demo','${h}')`),/UNIQUE/);
});
test('change requires confirmation, recycle expiry is 30 days',t=>{
  const {db,scalar}=workspace(t);
  db.exec("INSERT INTO changes(id,operation,state) VALUES ('c','delete','planned')");
  assert.throws(()=>db.exec("UPDATE changes SET state='applying'"),/CHECK/);
  db.exec(`
    UPDATE changes SET confirmed_at=unixepoch(),state='applying';
    INSERT INTO change_items VALUES ('c','x','${h}',NULL,'backup','verified');
    INSERT INTO recycle_entries(change_id,target_key,backup_key) VALUES ('c','x','backup');
  `);
  assert.equal(scalar('SELECT expires_at-deleted_at FROM recycle_entries'),30*86400);
});

test('project recommendations are binding-specific, optional and independent of installation',t=>{
  const {db,scalar}=workspace(t);
  db.exec(`
    INSERT INTO bindings(id,project_id,agent_id,query_enabled) VALUES ('qa','q','a',1);
    INSERT INTO skill_recommendations VALUES ('pa','demo'),('pb','demo'),('qa','other');
    UPDATE bindings SET report_enabled=1 WHERE id='pa';
    UPDATE bindings SET query_enabled=1 WHERE id='pb';
  `);
  const result=()=>db.prepare('SELECT * FROM query_recommendations ORDER BY binding_id').all().map(Object.values);
  assert.equal(scalar('SELECT count(*) FROM skill_instances'),0);
  assert.throws(()=>db.exec("INSERT INTO skill_recommendations VALUES ('pa','demo')"),/UNIQUE/);
  assert.deepEqual(result(),[['pb','demo',0],['qa','other',0]]);
  db.exec(`
    INSERT INTO sources VALUES ('x','X','x','shared'),('y','Y','y','agent');
    INSERT INTO source_grants VALUES ('x','a',0),('y','a',0);
    INSERT INTO binding_sources VALUES ('pa','x'),('pa','y'),('pb','x');
    INSERT INTO skill_instances(id,root_key,name,bundle_digest) VALUES ('i','x/demo','demo','${h}'),('j','y/demo','demo','${h}');
    INSERT INTO skill_sources VALUES ('i','x'),('i','y');
    UPDATE bindings SET query_enabled=1 WHERE id='pa';
  `);
  assert.deepEqual(result(),[['pa','demo',1],['pb','demo',0],['qa','other',0]]);
  db.exec("INSERT INTO skill_sources VALUES ('j','y')");
  assert.equal(scalar("SELECT candidate_count FROM query_recommendations WHERE binding_id='pa'"),2);
  db.exec("UPDATE bindings SET revoked_at=unixepoch() WHERE id='pa'");
  db.exec("INSERT INTO bindings(id,project_id,agent_id,query_enabled) VALUES ('new','p','a',1)");
  assert.deepEqual(result(),[['pb','demo',0],['qa','other',0]]);
});

test('skill query requires both an explicit source and current binding permission',t=>{
  const {db,scalar}=workspace(t);
  db.exec(`
    INSERT INTO sources VALUES ('x','X','x','shared');
    INSERT INTO source_grants VALUES ('x','a',0);
    INSERT INTO skill_instances(id,root_key,name,bundle_digest) VALUES ('i','x/demo','demo','${h}');
    INSERT INTO skill_sources VALUES ('i','x');
    INSERT INTO bindings(id,project_id,agent_id,query_enabled) VALUES ('qa','q','a',1);
    INSERT INTO binding_sources VALUES ('pa','x'),('pb','x');
    UPDATE bindings SET query_enabled=1 WHERE id='pb';
  `);
  assert.equal(scalar('SELECT count(*) FROM query_skills'),0);
  db.exec("UPDATE bindings SET query_enabled=1 WHERE id='pa'");
  assert.equal(scalar('SELECT group_concat(binding_id) FROM query_skills'),'pa');
  db.exec("UPDATE projects SET status='removed' WHERE id='p'");
  assert.equal(scalar('SELECT count(*) FROM query_skills'),0);
  assert.throws(()=>db.exec("INSERT INTO bindings(id,project_id,agent_id) VALUES ('new','p','a')"),/inactive/);
});
