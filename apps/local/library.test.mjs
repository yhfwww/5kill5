import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync,existsSync,renameSync,mkdirSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {openStore} from './server/storage.mjs';
import {fixture} from './test-fixture.mjs';

const skill=(name,version='1.0')=>'---\nname: '+name+'\ndescription: >\n  支持中文和\n  多行说明\nversion: "'+version+'"\n---\n正文';
test('v2 upgrade keeps registrations and backs up the old database only once',async t=>{
  const fx=await fixture();
  t.after(()=>fx.close());
  const dir=join(fx.root,'old');
  mkdirSync(dir);
  const old=new DatabaseSync(join(dir,'workspace.db'));
  try{
    for(const file of ['001_workspace.sql','002_access.sql']){
      old.exec(readFileSync(new URL('./migrations/'+file,import.meta.url),'utf8'));
    }
    old.prepare('INSERT INTO agents(id,kind,name,home_key) VALUES(?,?,?,?)').run('old','dsh','DSH',join(fx.root,'dsh'));
  }finally{old.close()}
  for(let i=0;i<2;i++){
    const db=openStore(dir);
    try{
      assert.equal(db.prepare('PRAGMA user_version').get().user_version,7);
      assert.equal(db.prepare('SELECT skill_dirs FROM agents WHERE id=?').get('old').skill_dirs,'[]');
      assert.equal(db.prepare('SELECT * FROM saved_skills').all().length,0);
    }finally{db.close()}
  }
  const copies=readdirSync(dir).filter(name=>name.startsWith('before-v2-'));
  assert.equal(copies.length,1);
  const backup=new DatabaseSync(join(dir,copies[0]),{readOnly:true});
  try{assert.equal(backup.prepare('PRAGMA user_version').get().user_version,2)}finally{backup.close()}
});
async function setup(t){
  const fx=await fixture();
  t.after(()=>fx.close());
  const {file,root,manage}=fx;
  file('shared/skills/research/SKILL.md',skill('research'));
  file('shared/skills/research/assets/中文 模板.bin',Buffer.from([0,1,250,255]));
  file('shared/skills/research/scripts/sample.js','throw Error("must never execute")');
  mkdirSync(join(root,'shared/skills/research/empty'));
  file('dsh/skills/note.md',skill('note'));
  const add=kind=>manage('agents',{kind,path:join(root,kind),shared:join(root,'shared')});
  const {id:dsh}=await add('dsh'),{id:codex}=await add('codex');
  const apply=plan=>manage('skillApply',{planId:plan.planId,confirmed:true});
  const execute=async data=>apply(await manage('skillPlan',data));
  return {...fx,dsh,codex,apply,execute};
}
test('favorites survive missing roots and removed agents, and pinned group restores exact bytes to a new third party',async t=>{
  const {file,root,manage,post,dsh,codex,execute,apply,restart}=await setup(t);
  const {rows}=await manage('catalog');
  const research=rows.find(s=>s.name==='research'),note=rows.find(s=>s.name==='note');
  assert.equal(research.consumers.length,2);
  const live=[research.live,note.live];
  const plan=await manage('skillPlan',{operation:'collect',live});
  assert.equal((await manage('library')).saved.length,0);
  assert.equal((await post('manage/skillApply',{planId:plan.planId})).status,409);
  assert.equal((await apply(plan)).results.length,2);
  assert.equal((await execute({operation:'collect',live})).skipped,2);
  const members=plan.items.map(r=>r.id);
  const group=await manage('saveGroup',{name:'调研组合',members});
  assert.equal((await post('manage/removeSaved',{kind:'favorite',id:members[0],confirmed:true})).status,409);
  file('shared/skills/research/assets/中文 模板.bin','仅附件变化');
  await execute({operation:'collect',live:[research.live]});
  assert.equal((await manage('library')).saved.length,3);
  for(const id of [dsh,codex])await manage('removeAgent',{id});
  for(const name of ['shared','dsh','codex'])renameSync(join(root,name),join(root,'gone-'+name));
  await restart();
  assert.equal((await manage('catalog')).rows.length,0);
  const library=await manage('library');
  assert.deepEqual(library.groups[0].members,members);
  assert.match((await manage('skillDetails',{id:members[0]})).text,/正文/);
  const custom=join(root,'新工具','skills');
  const install={operation:'install',saved:library.groups[0].members,custom};
  const preview=await manage('skillPlan',install);
  assert.equal(existsSync(custom),false);
  const installed=await apply(preview);
  assert.deepEqual(installed.results.map(r=>r.ok),[true,true]);
  assert.deepEqual(readFileSync(join(custom,'research/assets/中文 模板.bin')),Buffer.from([0,1,250,255]));
  assert.equal(readFileSync(join(custom,'note.md'),'utf8'),skill('note'));
  assert.ok(existsSync(join(custom,'research/empty')));
  assert.equal((await execute(install)).skipped,2);
  file('新工具/skills/note.md','用户修改');
  assert.equal((await execute(install)).skipped,2);
  assert.equal(readFileSync(join(custom,'note.md'),'utf8'),'用户修改');
  await manage('saveGroup',{id:group.id,name:'精简',members:[members[1]]});
  await manage('removeSaved',{kind:'favorite',id:members[0],confirmed:true});
  assert.ok(existsSync(join(custom,'research/SKILL.md')));
});
test('source or target changes block apply, unsafe contents blocked, removal saves a restorable snapshot',async t=>{
  const {manage,root,post,file,execute}=await setup(t);
  const {rows}=await manage('catalog');
  const live=[rows.find(s=>s.name==='research').live];
  const custom=join(root,'new');
  const data={operation:'install',live,custom};
  const plan=await manage('skillPlan',data);
  file('shared/skills/research/extra','modified');
  const commit=p=>post('manage/skillApply',{planId:p.planId,confirmed:true});
  assert.equal((await commit(plan)).status,409);
  const plan2=await manage('skillPlan',data);
  file('new/research/keep','existing');
  assert.equal((await commit(plan2)).status,409);
  assert.equal((await post('manage/skillPlan',{...data,custom:join(root,'store')})).status,422);
  const removed=await execute({operation:'uninstall',live});
  assert.equal(removed.results[0].ok,true);
  assert.ok(!existsSync(join(root,'shared/skills/research')));
  const [saved]=(await manage('library')).saved;
  await execute({operation:'install',saved:[saved.id],custom:join(root,'shared/skills')});
  assert.ok(existsSync(join(root,'shared/skills/research/extra')));
  file('shared/skills/research/.env','sensitive');
  assert.equal((await post('manage/skillPlan',{operation:'collect',live})).status,422);
});
test('DSH custom ranks, metadata, invocation flags and nearest project root',async t=>{
  const {manage,root,file,dsh}=await setup(t);
  file('custom/research.md',skill('research').replace('version:', 'disable-model-invocation: true\nuser-invocable: no\nversion:'));
  file('custom/bad.md','---\nname: BAD\n---\ntext');
  await manage('sources',{id:dsh,shared:join(root,'shared'),custom:[join(root,'custom')]});
  const {skills}=await manage('global',{id:dsh});
  assert.equal(skills.find(r=>r.rank===500).status,'预计被遮蔽');
  const best=skills.find(r=>r.name==='research'&&r.rank===300);
  assert.equal(best.model,false);assert.equal(best.user,false);
  assert.equal(skills.find(r=>r.name==='BAD').status,'格式异常');
  const p=await manage('projects',{name:'A',path:join(root,'项目 A')});
  const {id}=await manage('bind',{agent:dsh,project:p.id});
  file('项目 A/src/.git','worktree');
  file('项目 A/src/.dsh/skills/research/SKILL.md',skill('research'));
  mkdirSync(join(root,'项目 A/src/deep'));
  const {locations,skills:local}=await manage('inspect',{id,cwd:'src/deep',scope:'skills'});
  assert.equal(locations[0].path,join(root,'项目 A/src/.dsh/skills'));
  assert.equal(local[0].rank,100);
  const restored=await manage('catalog',{agent:dsh,binding:id,cwd:'src/deep'});
  assert.equal(restored.targets.filter(x=>x.project).length,2);
});
test('revoking a shared target invalidates a pending install, protected roots cannot be removed',async t=>{
  const {manage,post,root,dsh}=await setup(t);
  const {targets,rows}=await manage('catalog',{agent:dsh});
  const target=targets.find(t=>t.source==='用户共享').ref;
  const live=[rows.find(s=>s.name==='note').live];
  const {planId}=await manage('skillPlan',{operation:'install',live,target});
  await manage('sources',{id:dsh,shared:''});
  assert.equal((await post('manage/skillApply',{planId,confirmed:true})).status,409);
  assert.equal(existsSync(join(root,'shared/skills/note.md')),false);
  await manage('projects',{name:'protected',path:join(root,'shared/skills/research/assets')});
  const research=rows.find(s=>s.name==='research');
  assert.equal((await post('manage/skillPlan',{operation:'uninstall',live:[research.live]})).status,422);
  assert.ok(existsSync(research.path));
});
