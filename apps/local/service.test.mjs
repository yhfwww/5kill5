import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { symlinkSync } from 'node:fs';
import { fixture } from './test-fixture.mjs';

test('loopback console, CLI, real files, restart, permissions and independent agent roots',async t=>{
  const fx=await fixture();
  t.after(()=>fx.close());
  const {manage,post,root}=fx;
  assert.equal((await post('manage/state',{},'bad')).status,403);
  assert.equal((await post('manage/state',{},fx.app.admin,'http://example.invalid')).status,403);
  assert.equal((await manage('state')).projects.length,0);
  const {id:project}=await manage('projects',{name:'项目 A',path:join(root,'项目 A')});
  const {id:agent}=await manage('agents',{kind:'codex',path:join(root,'codex')});
  const {id:dsh}=await manage('agents',{kind:'dsh',path:join(root,'dsh')});
  assert.equal((await manage('state')).bindings.length,0);
  const {id}=await manage('bind',{project,agent});
  const {id:second}=await manage('bind',{project,agent:dsh});
  assert.equal((await manage('inspect',{id,cwd:'src'})).rules[1].text,'Codex 子目录规则');
  assert.equal((await manage('inspect',{id:second,cwd:'src'})).rules[1].text,'DSH 子目录规则');
  assert.equal((await manage('global',{id:dsh})).skills[0].name,'note');
  assert.match((await manage('global',{id:agent})).skills[0].text,/全局核对/);
  assert.match((await manage('inspect',{id})).skills[0].text,/项目核对/);
  assert.equal((await post('manage/inspect',{id,cwd:'../项目 B'})).status,422);
  await manage('recommendations',{id,names:['review','review','writer']});
  const access=(read,report)=>manage('access',{id,read,report}).then(r=>r.token);
  const query=(key,type)=>post('agent/query',{type},key,null);
  const read=await access(true,false);
  assert.deepEqual((await query(read,'recommendations')).body.names,['review','writer']);
  assert.equal((await post('agent/reports',{},read,null)).status,403);
  assert.equal((await post('manage/state',{},read)).status,403);
  const token=await access(false,true);
  assert.equal((await query(read,'project')).status,403);
  assert.equal((await query(token,'suggestions')).status,403);
  const report={schema_version:1,project_id:project,tool:'codex',task_id:'k',report_id:'r',
    summary:'调研',items:[{path:'outputs/中文 报告.md',kind:'deliverable',reason:'可交付'}]};
  const send=body=>post('agent/reports',body,token,null);
  assert.equal((await send({...report,tool:'dsh'})).status,403);
  await t.test('directory junction may not escape the project',async t=>{
    try{symlinkSync(join(root,'项目 B'),join(root,'项目 A','outside'),'junction')}
    catch(e){if(e.code==='EPERM')return t.skip('Creating junctions is not permitted in this test environment');throw e}
    const items=[{...report.items[0],path:'outside/hidden.txt'}];
    assert.equal((await send({...report,items})).status,422);
  });
  for(const path of ['../项目 B/hidden.txt','C:\\test.txt','outputs/中文 报告.md:secret']){
    assert.equal((await send({...report,items:[{...report.items[0],path}]})).status,422);
  }
  assert.deepEqual(await manage('items',{project}),[]);
  function cli(args,key,input=''){
    return new Promise((resolve,reject)=>{
      const cliPath=fileURLToPath(new URL('./cli/index.mjs',import.meta.url));
      const proc=execFile(process.execPath,[cliPath,...args],{env:{...process.env,FIVEKILL5_TOKEN:key,
        FIVEKILL5_PORT:new URL(fx.app.url).port}},(err,out)=>err?reject(err):resolve(JSON.parse(out)));
      proc.stdin.end(input);
    });
  }
  assert.equal((await cli(['report'],token,JSON.stringify(report))).duplicate,false);
  assert.equal((await send(report)).body.duplicate,true);
  assert.equal((await send({...report,summary:'different'})).status,409);
  const [item]=await manage('items',{project});
  assert.equal(item.decision,'pending');
  const decision={project,id:item.id,decision:'accepted'};
  fx.file('项目 A/outputs/中文 报告.md','变更');
  assert.equal((await post('manage/reviews',decision)).status,409);
  fx.file('项目 A/outputs/中文 报告.md','研究结果');
  await manage('reviews',decision);
  const newKey=await access(true,true);
  const oldAdmin=fx.app.admin;
  await fx.restart();
  assert.equal((await post('manage/state',{},oldAdmin)).status,403);
  assert.equal((await manage('items',{project}))[0].decision,'accepted');
  assert.deepEqual((await cli(['query','rules'],newKey)).paths,['AGENTS.md']);
  assert.equal((await cli(['query','artifacts'],newKey)).items[0].path,join('outputs','中文 报告.md'));
  await manage('unbind',{id});
  assert.equal((await query(newKey,'project')).status,403);
  const state=await manage('state');
  assert.equal(state.bindings.length,1);
  assert.deepEqual(state.bindings[0].recommended,[]);
  await manage('removeProject',{id:project});
  assert.equal((await manage('state')).bindings.length,0);
});
