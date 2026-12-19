import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {renameSync,linkSync,readFileSync,symlinkSync} from 'node:fs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {gzipSync} from 'node:zlib';
import {fixture} from './test-fixture.mjs';
import {unzip,zip,pack,unpack,integrity,maxBytes} from './server/plugin-archive.mjs';

process.env.FIVEKILL5_OFFLINE='1';
const name='@team/verify',profile='desktop',slot='dsh/profiles/desktop/node_modules/'+name;
const files=new Map([['package.json',Buffer.from(JSON.stringify({name,version:'1.0.0',dsh:{bundle:{patch:'./cordis.patch.yml'}}}))],
  ['index.js',Buffer.from('throw Error("never execute")')],['cordis.patch.yml',Buffer.from('[]')]]);
const tgz=pack(files);
async function setup(t){
  const fx=await fixture();t.after(()=>fx.close());
  const {id}=await fx.manage('agents',{kind:'dsh',path:join(fx.root,'dsh')});
  const write=(dir=slot)=>{for(const [f,data] of files)fx.file(dir+'/'+f,data)};
  write();
  fx.file('dsh/profiles/desktop/package.json',JSON.stringify({dependencies:{[name]:'1.0.0',plain:'1'},dsh:{profile:{bundles:['@deepseek-ai/dsh-base','plain']}}}));
  fx.file('dsh/profiles/desktop/node_modules/plain/package.json','{}');
  fx.file('dsh/profiles/desktop/pnpm-lock.yaml',JSON.stringify({importers:{'.':{dependencies:{[name]:{specifier:'1.0.0',version:'1.0.0'}}}},packages:{[name+'@1.0.0']:{resolution:{integrity:integrity(tgz)}}}}));
  const call=(op,data={})=>fx.manage('plugin'+op,{id,...data});
  const plan=async()=>call('Plan',{item:(await call('List')).rows[0].item});
  const agent=(op,body,token)=>fx.post('agent/plugin'+op,body,token,null);
  const send=async bytes=>fetch(fx.app.url+'/local/v1/manage/pluginImport',{method:'POST',headers:{Authorization:'Bearer '+fx.app.admin,Origin:fx.app.url,'Content-Type':'application/zip','X-DSH-Agent':id},body:bytes});
  assert.equal((await call('List')).rows.length,0);
  await call('Scan',{enabled:true});
  return {fx,id,write,call,plan,agent,send};
}

test('DSH global scan, changed content, isolated history, validated ZIP roundtrip',async t=>{
  const {fx,call,plan,send}=await setup(t);
  const view=await call('List');
  assert.equal(view.rows.length,1);assert.equal(view.rows[0].selected,false);
  const a=await plan();
  assert.equal(a.kind,'重建校验通过');
  const apply=plan=>call('Apply',{plan,mode:'backup',confirmed:true});
  const saved=await apply(a.plan);
  assert.equal((await apply(a.plan)).duplicate,true);
  const stale=await plan();
  fx.file(slot+'/index.js','new contents');
  await assert.rejects(apply(stale.plan),/变化/);
  const b=await plan();assert.equal(b.matched,false);
  await apply(b.plan);
  renameSync(join(fx.root,'dsh','profiles'),join(fx.root,'gone'));
  await fx.restart();
  assert.equal((await call('List')).records.length,2);
  const data=Buffer.from((await call('Export',{backup:saved.receipt})).bytes,'base64');
  assert.deepEqual(unzip(data,true).get('rebuilt.tgz'),tgz);
  assert.equal((await send(data)).status,200);
  const corrupt=Buffer.from(data);corrupt[68]^=1;
  assert.equal((await send(corrupt)).status,422);
  assert.equal((await call('List')).records.length,3);
  const codex=await fx.manage('agents',{kind:'codex',path:join(fx.root,'codex')});
  await assert.rejects(fx.manage('pluginList',{id:codex.id}),/仅 DSH/);
});

test('source snapshot retains lock and uncommitted files only with explicit source consent',async t=>{
  const {fx,call,write,send}=await setup(t);
  write('src');
  const file=fx.file('src/package-lock.json','{}');
  fx.file('src/node_modules/nope.js','private');
  fx.file('src/.git/config','private');
  await call('Add',{path:join(fx.root,'src')});
  const row=(await call('List')).rows.find(r=>r.dev);
  const {plan}=await call('Plan',{item:row.item});
  const data={plan,mode:'backup',confirmed:true};
  await assert.rejects(call('Apply',data),/源码/);
  const {receipt}=await call('Apply',{...data,includeSource:true});
  const bytes=Buffer.from((await call('Export',{backup:receipt})).bytes,'base64');
  const contents=unzip(bytes,true);
  assert.deepEqual(unzip(contents.get('source.zip')).get('package-lock.json'),readFileSync(file));
  assert.equal(unpack(contents.get('rebuilt.tgz')).size,3);
  assert.equal((await send(bytes)).status,200);
  fx.file('src/.env','DO_NOT_LEAK');
  await assert.rejects(call('Add',{path:join(fx.root,'src')}),/敏感/);
  await call('Scan',{enabled:false});assert.equal((await call('List')).local.length,0);
});

test('dedicated token, no-write inspection, confirmation, source-only receipt, revocation',async t=>{
  const {agent,call,fx,id}=await setup(t);
  const {token}=await call('Grant',{enabled:true});
  const inspect=()=>agent('Inspect',{name,profile},token);
  const {plan}=(await inspect()).body;
  assert(plan);assert.equal((await call('List')).records.length,0);
  assert.equal((await agent('Confirm',{plan,mode:'record'},token)).status,409);
  await assert.rejects(call('Apply',{plan,confirmed:true,mode:'backup'}));
  const rec=await agent('Confirm',{plan,mode:'record',confirmed:true},token);
  assert.equal(rec.body.kind,'仅记录');
  await assert.rejects(call('Export',{backup:rec.body.receipt}));
  assert.equal((await fx.post('agent/query',{type:'project'},token,null)).status,403);
  assert.equal((await agent('Inspect',{profile:'..',name},token)).status,422);
  assert.equal((await agent('Inspect',{profile,name},fx.app.admin)).status,403);
  await call('Grant',{enabled:false});
  assert.equal((await inspect()).status,403);
  const fresh=await call('Grant',{enabled:true});
  await fx.manage('removeAgent',{id});
  assert.equal((await agent('Inspect',{profile,name},fresh.token)).status,403);
});

test('actual plugin CLI: original archive integrity, idempotency and changed input',async t=>{
  const {call,fx,send}=await setup(t);
  const f=fx.file('archive.tgz',tgz);
  const {token,cli,runtime}=await call('Grant',{enabled:true});
  const run=async(...args)=>JSON.parse((await promisify(execFile)(runtime,[cli,'plugin',...args],{env:{
    FIVEKILL5_PLUGIN_TOKEN:token,FIVEKILL5_PLUGIN_PORT:new URL(fx.app.url).port,SystemRoot:process.env.SystemRoot}})).stdout);
  const p=await run('inspect',profile,name,'--archive',f);
  assert.equal(p.kind,'原件');
  const backup=()=>run('backup',p.plan,'--confirmed','--archive',f);
  fx.file('archive.tgz','bad');
  await assert.rejects(backup(),/原件发生变化/);
  fx.file('archive.tgz',tgz);
  const rec=await backup();assert(rec.receipt);
  assert((await backup()).duplicate);
  assert((await run('inspect',profile,name,'--archive',f)).alreadySaved);
  const bytes=Buffer.from((await call('Export',{backup:rec.receipt})).bytes,'base64');
  const exported=unzip(bytes,true);
  assert.deepEqual(exported.get('original.tgz'),tgz);
  const imported=await (await send(bytes)).json();
  assert.equal(imported.kind,'原件');
  assert.deepEqual(unzip(Buffer.from((await call('Export',{backup:imported.receipt})).bytes,'base64'),true).get('original.tgz'),tgz);
  const skill=unzip(Buffer.from((await call('Skill')).bytes,'base64'));
  assert(skill.has('5kill5-dsh-plugin/SKILL.md'));
});

test('explicit developer link, separate profile, broken link and retained history',async t=>{
  const {fx,call,write}=await setup(t);
  write('external');
  const path=join(fx.root,'external'),moduleDir=join(fx.root,'dsh/profiles/web/node_modules/@team');
  fx.file('dsh/profiles/web/package.json',JSON.stringify({dependencies:{[name]:'link:'+path},dsh:{profile:{bundles:[name]}}}));
  fx.file('dsh/profiles/web/node_modules/@team/marker','');
  symlinkSync(path,join(moduleDir,'verify'),'junction');
  const web=async()=>(await call('List')).rows.find(r=>r.profile==='web');
  assert((await web()).blocked);
  await call('Add',{path});
  const row=await web();
  assert(row.dev);
  assert.equal((await call('List')).rows.length,2);
  const plan=await call('Plan',{item:row.item});
  await call('Apply',{plan:plan.plan,confirmed:true,includeSource:true,mode:'backup'});
  await call('Forget',{path});
  assert((await web()).blocked);
  assert.equal((await call('List')).records[0].profile,'web');
});

test('record Git reference without credentials or query and retain exact commit',async t=>{
  const {fx,call,plan}=await setup(t);
  const revision='abc1'.repeat(10);
  const spec='git+https://user:private@example.org/team/repo.git?secret=value#'+revision;
  fx.file('dsh/profiles/desktop/package.json',JSON.stringify({dependencies:{[name]:spec},dsh:{profile:{bundles:[name]}}}));
  const p=await plan();
  await call('Apply',{plan:p.plan,mode:'record',confirmed:true});
  const list=await call('List');
  assert.equal(list.records[0].reference,'https://example.org/team/repo.git#'+revision);
  assert(!JSON.stringify(list).includes('private'));
  assert(!JSON.stringify(list).includes('secret=value'));
});

test('hardlinked installed files are copied read-only; reject unsafe paths, secrets and oversized archives',async t=>{
  const {fx,call,plan}=await setup(t);
  const source=fx.file('other/source.js','normal');
  linkSync(source,join(fx.root,slot,'shared.js'));
  const p=await plan();await call('Apply',{plan:p.plan,confirmed:true,mode:'backup'});
  assert.equal(readFileSync(source,'utf8'),'normal');
  fx.file(slot+'/unsafe.txt','-----BEGIN PRIVATE KEY-----');
  assert.equal((await call('List')).rows.length,0);
  for(const n of ['../bad','bad\\name','.env','a/.ssh/id','nul.txt','C:/a'])assert.throws(()=>unzip(zip(new Map([[n,Buffer.from('x')]]))));
  assert.throws(()=>unpack(gzipSync(Buffer.alloc(maxBytes+3*1024*1024))));
});
