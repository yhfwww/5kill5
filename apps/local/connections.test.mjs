import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync,writeFileSync} from 'node:fs';
import {sign} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openStore} from './server/storage.mjs';
import {workspace} from './server/workspace.mjs';
import {fixture} from './test-fixture.mjs';
import {protectKey} from './cli/protection.mjs';

process.env.FIVEKILL5_OFFLINE='1';
const windows={skip:process.platform!=='win32'};
test('v7 upgrade retains both old grants and their report history, without granting assistant access',async t=>{
  const fx=await fixture();
  t.after(()=>fx.close());
  const dir=join(fx.root,'项目 A');
  const db=new DatabaseSync(join(dir,'workspace.db'));
  let id,cli,mcp,project;
  try{
    for(const name of ['001_workspace','002_access','003_library','004_opencode','005_hub','006_mcp','007_dsh_plugins']){
      if(name==='004_opencode')db.exec('PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON');
      db.exec(readFileSync(new URL('./migrations/'+name+'.sql',import.meta.url),'utf8'));
      if(name==='004_opencode')db.exec('PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON');
    }
    const old=workspace(db,dir);
    project=old.manage('projects',{name:'A',path:dir}).id;
    const agent=old.manage('agents',{kind:'dsh',path:join(fx.root,'dsh')}).id;
    id=old.manage('bind',{project,agent}).id;
    cli=old.manage('access',{id,read:true,report:true}).token;
    mcp=old.manage('mcpAccess',{id,read:true,report:true}).token;
    const args={task_id:'migration',summary:'旧记录',items:[{reason:'测试',kind:'deliverable',path:'outputs/中文 报告.md'}]};
    old.request('reports',cli,{...args,tool:'dsh',schema_version:1,project_id:project,report_id:'cli'});
    old.mcpReport(old.mcpGrant(id,mcp),{...args,report_id:'mcp'});
  }finally{db.close()}
  const next=openStore(dir);
  try{
    const api=workspace(next,dir);
    assert.equal(api.request('query',cli,{type:'project'}).project_id,project);
    assert.equal(api.mcpGrant(id,mcp).project_id,project);
    assert.equal(api.manage('state',{}).bindings[0].connection,null);
    assert.equal(api.manage('items',{project})[0].decision,'pending');
    assert.deepEqual(next.prepare('SELECT channel FROM reports ORDER BY rowid').all().map(r=>r.channel),['cli','mcp']);
    assert.deepEqual(next.prepare('PRAGMA foreign_key_check').all(),[]);
  }finally{next.close()}
});
async function setup(t){
  const fx=await fixture();
  t.after(()=>fx.close());
  const {root,manage}=fx;
  const path=join(root,'项目 A'),home=join(root,'dsh');
  const {id:agent}=await manage('agents',{kind:'dsh',path:home});
  async function bind(name,path){
    const {id:project}=await manage('projects',{path,name});
    return {...await manage('bind',{project,agent}),project};
  }
  const {id,project}=await bind('研究',path);
  const info=await manage('connectInfo',{id:agent});
  await manage('connectInstall',{id:agent,plan:info.plan,confirmed:true});
  const config=readFileSync(join(fx.dir,'connectors',agent+'.bin'));
  assert(!config.includes('PRIVATE KEY'));
  const key=JSON.parse(protectKey(config,true)).key;
  const post=(op,body)=>fx.post('connector/'+op,body,'',null);
  async function envelope(action,payload={},cwd=path){
    const {body:{nonce}}=await post('challenge',{id:agent});
    const message=JSON.stringify({id:agent,nonce,action,payload,cwd});
    return {message,signature:sign(null,Buffer.from(message),key).toString('base64')};
  }
  const call=async(...args)=>post('invoke',await envelope(...args));
  const decide=(request,read=true,report=false)=>manage('connectDecide',{id,request,allow:true,read,report});
  return {...fx,agent,id,project,path,home,info,post,bind,envelope,call,decide};
}
test('DSH installation, signed single-use requests, denial, expiry and user file protection',windows,async t=>{
  const {agent,id,manage,info,call,post,envelope,decide,app}=await setup(t);
  const skill=readFileSync(info.skill,'utf8');
  assert(!/PRIVATE KEY|TOKEN|{{HELPER}}/.test(skill)&&!skill.includes(app.admin));
  assert.equal((await manage('connectInfo',{id:agent})).ready,true);
  assert.equal((await fetch(app.url+'/local/v1/connector/challenge',{method:'POST',headers:{Origin:app.url}})).status,403);
  const data=await envelope('request');
  assert.equal((await post('invoke',{...data,message:data.message.replace('request','status')})).status,403);
  assert.equal((await post('invoke',data)).status,403);
  const first=await envelope('request');
  const {body:{request}}=await post('invoke',first);
  assert.equal((await post('invoke',first)).status,403);
  assert.equal((await call('request')).body.request,request);
  assert.equal((await manage('connectInbox')).length,1);
  await manage('connectDecide',{id,request,allow:false});
  assert.equal((await call('status')).body.status,'denied');
  await assert.rejects(decide(request),/过期/);
  const next=(await call('request')).body.request;
  const now=Date.now();
  t.mock.method(Date,'now',()=>now+125000);
  await assert.rejects(decide(next),/过期/);
  writeFileSync(info.skill,'自己的版本');
  const changed=await manage('connectInfo',{id:agent});
  assert(changed.problem);
  await assert.rejects(manage('connectInstall',{id:agent,plan:changed.plan,confirmed:true}));
  assert.equal(readFileSync(info.skill,'utf8'),'自己的版本');
});
test('DSH independent grants, nested projects, review, live changes, stop, unbind and restart',windows,async t=>{
  const {manage,bind,agent,id,project,path,call,decide,restart}=await setup(t);
  const cwd=join(path,'src');
  const query=()=>call('query',{type:'recommendations'});
  const report=()=>call('report',{task_id:'one',report_id:'two',summary:'报告',items:[
    {path:'outputs/中文 报告.md',kind:'deliverable',reason:'成果'}]});
  await manage('access',{id,read:true,report:true});
  await manage('mcpAccess',{id,read:true,report:true});
  assert.equal((await query()).status,403);
  assert.equal((await report()).status,403);
  const request=(await call('request',{},cwd)).body.request;
  await assert.rejects(decide(request,false,false));
  const {revision,verified}=await decide(request);
  assert.equal(verified,null);
  await assert.rejects(decide(request));
  assert.equal((await call('status')).body.status,'connected');
  assert((await manage('state')).bindings[0].connection.verified);
  assert.equal((await query()).status,200);
  assert.equal((await call('query',{type:'suggestions'})).status,422);
  assert.equal((await report()).status,403);
  const {id:nested}=await bind('子项目',cwd);
  assert.equal((await call('query',{type:'project'},cwd)).status,403);
  await manage('unbind',{id:nested});
  assert.equal((await call('request',{},cwd)).status,403);
  await manage('connectEdit',{id,revision,read:false,report:true});
  await assert.rejects(manage('connectEdit',{id,revision,read:true,report:true}));
  assert.equal((await query()).status,403);
  assert.equal((await report()).body.duplicate,false);
  assert.equal((await report()).body.duplicate,true);
  const [item]=await manage('items',{project});
  assert.equal(item.decision,'pending');
  await manage('reviews',{project,id:item.id,decision:'accepted'});
  await restart();
  assert.equal((await call('status')).body.report,true);
  await manage('connectStop',{id,confirmed:true});
  const b=(await manage('state')).bindings[0];
  assert(!b.connection&&!b.has_key&&!b.mcp_read&&!b.mcp_report&&!b.query_enabled&&!b.report_enabled);
  assert.equal((await report()).status,403);
  assert.equal((await manage('items',{project}))[0].decision,'accepted');
  await decide((await call('request')).body.request);
  await manage('unbind',{id});
  await manage('bind',{project,agent});
  assert.equal((await query()).status,403);
});
