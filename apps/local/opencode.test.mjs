import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {existsSync,mkdirSync,readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {fixture} from './test-fixture.mjs';
import {openStore} from './server/storage.mjs';
import {workspace} from './server/workspace.mjs';
import {readBundle} from './server/bundles.mjs';

const body='---\nname: Review Report\ndescription: 审查报告\ndisable-model-invocation: true\nmetadata:\n  opencode/autoinvoke: true\n---\n流程';
async function setup(t){
  const fx=await fixture();
  t.after(()=>fx.close());
  const {root,file,manage}=fx;
  file('oc/skills/team/review/SKILL.md',body);
  file('oc/skills/team/review/assets/ignored/SKILL.md','support');
  file('oc/skills/notes.md','原文');
  file('shared/skills/review/SKILL.md',body);
  file('shared/AGENTS.md','不应读取');
  file('claude/CLAUDE.md','规则回退');
  file('claude/skills/help/SKILL.md',body);
  const {id:agent}=await manage('agents',{path:join(root,'oc'),kind:'opencode'});
  const {id:project}=await manage('projects',{name:'项目 A',path:join(root,'项目 A')});
  const {id}=await manage('bind',{agent,project});
  return {...fx,agent,id,project};
}

test('OpenCode global opt-in, fallback, shared project rules, edit and bound reporting',async t=>{
  const {root,file,manage,post,agent,id,project}=await setup(t);
  const global=()=>manage('global',{id:agent});
  assert.equal((await global()).rules.length,0);
  assert.equal((await global()).skills.length,2);
  await manage('sources',{id:agent,shared:join(root,'shared'),claude:join(root,'claude')});
  const granted=await global();
  assert.deepEqual(granted.rules.map(r=>r.text),['规则回退']);
  assert.equal(granted.rules[0].ruleId,undefined);
  assert.equal(granted.skills.length,4);
  const home=file('oc/AGENTS.md','原规则');
  const [rule]=(await global()).rules;
  assert.equal(rule.path,home);
  const plan=await manage('rulePlan',{scope:'global',id:agent,ruleId:rule.ruleId,digest:rule.digest,text:'新规则'});
  await manage('ruleApply',{planId:plan.planId,confirmed:true});
  assert.equal(readFileSync(home,'utf8'),'新规则');
  file('项目 A/src/CLAUDE.md','忽略');
  file('项目 A/src/lib/CLAUDE.md','回退');
  const view=await manage('inspect',{id,cwd:'src/lib',scope:'rules'});
  assert.deepEqual(view.rules.map(s=>s.text),['回退','DSH 子目录规则','项目要求']);
  const {token}=await manage('access',{id,read:true,report:true});
  const query=()=>post('agent/query',{type:'rules'},token,null);
  assert.equal((await query()).body.tool,'opencode');
  const report={schema_version:1,project_id:project,tool:'opencode',task_id:'t',report_id:'r',summary:'任务',
    items:[{path:'outputs/中文 报告.md',kind:'deliverable',reason:'报告'}]};
  assert.equal((await post('agent/reports',report,token,null)).status,200);
  file('项目 A/.opencode/secret.txt','private');
  report.report_id='r2';report.items[0].path='.opencode/secret.txt';
  assert.equal((await post('agent/reports',report,token,null)).status,422);
  await manage('removeAgent',{id:agent});
  assert.equal((await query()).status,403);
});

test('OpenCode path IDs, grouped skill boundary, precedence and shared path de-duplication',async t=>{
  const {root,file,manage,agent,id}=await setup(t);
  file('项目 A/.claude/skills/review/SKILL.md',body);
  file('项目 A/.opencode/skills/review/SKILL.md',body);
  const winner=file('项目 A/src/.opencode/skills/review.md',body);
  const opts={id:agent,shared:join(root,'shared')};
  await manage('sources',opts);
  const view=await manage('inspect',{id,cwd:'src',scope:'skills'});
  const matches=view.candidates.filter(s=>s.name==='review');
  assert.equal(matches.length,6);
  assert.equal(matches.filter(r=>r.status==='预计生效').length,1);
  assert.ok(matches.every(r=>r.preferred===winner));
  assert.equal(matches.find(r=>r.path===winner).model,true);
  assert.equal(matches.find(r=>r.path===winner).displayName,'Review Report');
  assert.equal(view.candidates.find(r=>r.name==='notes').model,false);
  const custom=file('custom/review.md',body);
  await manage('sources',{...opts,custom:[join(root,'custom')]});
  assert.equal((await manage('inspect',{id,cwd:'src',scope:'skills'})).candidates.find(r=>r.name==='review').preferred,custom);
  await manage('agents',{kind:'codex',path:join(root,'codex'),shared:opts.shared});
  const {rows}=await manage('catalog');
  const shared=rows.filter(r=>r.path===join(root,'shared/skills/review/SKILL.md'));
  assert.equal(shared.length,1);
  assert.equal(shared[0].consumers.length,2);
});

test('OpenCode identical contents retain distinct IDs across restart, nested collisions do not duplicate',async t=>{
  const {root,file,manage,agent,id,restart}=await setup(t);
  file('oc/skills/one/SKILL.md',body);
  file('oc/skills/two/SKILL.md',body);
  const {rows,targets}=await manage('catalog',{agent});
  const live=rows.filter(r=>['one','two'].includes(r.name)).map(r=>r.live);
  const apply=async data=>manage('skillApply',{confirmed:true,planId:(await manage('skillPlan',data)).planId});
  assert.equal((await apply({operation:'collect',live})).results.length,2);
  const saved=(await manage('library')).saved.map(s=>s.id);
  await manage('saveGroup',{name:'用途组合',members:saved});
  await restart();
  const target=targets.find(t=>t.ref.binding===id&&t.source==='OpenCode 项目').ref;
  assert.equal((await apply({operation:'install',saved,target})).results.filter(r=>r.ok).length,2);
  for(const name of ['one','two'])assert.equal(readFileSync(join(root,'项目 A/.opencode/skills',name,'SKILL.md'),'utf8'),body);
  const global=targets.find(t=>t.source==='OpenCode 全局').ref;
  const source=rows.find(r=>r.source==='项目共享');
  const plan=await manage('skillPlan',{operation:'install',live:[source.live],target:global});
  assert.equal(plan.items[0].status,'同名冲突');
  assert.ok(!existsSync(join(root,'oc/skills/review')));
});

test('v3 upgrade preserves existing authorization, favorite bytes and group references',async t=>{
  const fx=await fixture();
  t.after(()=>fx.close());
  const dir=join(fx.root,'v3');
  mkdirSync(dir);
  const old=new DatabaseSync(join(dir,'workspace.db'));
  const origin=fx.file('codex/skills/old/SKILL.md','---\nname: old\ndescription: old\n---\nold');
  const bundle=readBundle({layout:'bundle',path:origin});
  try{
    for(const file of ['001_workspace.sql','002_access.sql','003_library.sql']){
      old.exec(readFileSync(new URL('./migrations/'+file,import.meta.url),'utf8'));
    }
    old.prepare("INSERT INTO agents(id,kind,name,home_key) VALUES('a','codex','Codex',?)").run(join(fx.root,'codex'));
    old.prepare("INSERT INTO projects(id,name,root_path,root_key) VALUES('p','A',?,'root')").run(join(fx.root,'项目 A'));
    old.exec("INSERT INTO bindings(id,agent_id,project_id,query_enabled) VALUES('b','a','p',1); INSERT INTO binding_keys VALUES('b',hex(randomblob(32)));");
    old.prepare("INSERT INTO saved_skills(id,name,description,layout,origin,bytes,file_count) VALUES(?,'old','old','bundle',?,?,1)").run(bundle.id,origin,bundle.bytes);
    old.prepare("INSERT INTO saved_files VALUES(?,'SKILL.md',?)").run(bundle.id,bundle.entries[0].contents);
    old.exec("INSERT INTO saved_groups(id,name) VALUES('g','旧组合')");
    old.prepare("INSERT INTO saved_members VALUES('g',?,0)").run(bundle.id);
  }finally{old.close()}
  const db=openStore(dir);
  try{
    assert.ok(readdirSync(dir).some(n=>n.startsWith('before-v3-')));
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
    const api=workspace(db,dir);
    assert.equal(api.manage('state').bindings[0].has_key,1);
    assert.equal(api.manage('library').groups[0].members[0],bundle.id);
    assert.match(api.manage('skillDetails',{id:bundle.id}).text,/description: old/);
    const live=api.manage('catalog',{}).rows.find(r=>r.name==='old').live;
    assert.equal(api.manage('skillPlan',{operation:'collect',live:[live]}).items[0].status,'已收藏');
    api.manage('removeAgent',{id:'a'});
    assert.equal(db.prepare('SELECT count(*) AS n FROM binding_keys').get().n,0);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{db.close()}
});
