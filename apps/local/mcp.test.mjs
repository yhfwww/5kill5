import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {fixture} from './test-fixture.mjs';
import {mcpConfig} from './web/mcp.js';

process.env.FIVEKILL5_OFFLINE='1';
const readTools=['get_project','list_rules','list_recommended_skills','list_recommended_mcps','check_dependencies'];
const args={summary:'研究',task_id:'task',report_id:'report',
  items:[{reason:'完成',kind:'deliverable',path:'outputs/中文 报告.md'}]};
async function setup(t){
  const fx=await fixture();
  t.after(()=>fx.close());
  const {manage,root}=fx;
  const add=async (name,kind)=>{
    const project=(await manage('projects',{name,path:join(root,name)})).id;
    const agent=(await manage('agents',{kind,path:join(root,kind)})).id;
    const {id}=await manage('bind',{project,agent});
    return {id,kind,agent,project,grant:async(read,report)=>(await manage('mcpAccess',{id,read,report})).token};
  };
  const a=await add('项目 A','codex'),b=await add('项目 B','dsh');
  async function send(binding,key,method='tools/list',params={},headers={},id=1){
    const res=await fetch(fx.app.url+'/mcp/'+binding.id,{method:'POST',headers:{
      'Content-Type':'application/json',Accept:'application/json, text/event-stream',
      ...key&&{Authorization:'Bearer '+key},...headers
    },body:JSON.stringify({jsonrpc:'2.0',...id===null?{}:{id},method,params})});
    const raw=await res.text();
    assert.ok(!raw.includes(JSON.stringify(root).slice(1,-1))&&!raw.includes(fx.app.admin)&&(!key||!raw.includes(key)));
    return {status:res.status,...raw?JSON.parse(raw):{}};
  }
  const call=(b,key,name,values={})=>send(b,key,'tools/call',{name,arguments:values});
  return {fx,a,b,manage,send,call};
}

test('MCP grants stay independent of CLI, project and tool across restart, rotation, removal and unbind',async t=>{
  const {fx,a,b,manage,send,call}=await setup(t);
  const cli=(await manage('access',{id:a.id,read:true,report:false})).token;
  assert.equal((await send(a,cli)).status,403);
  const reader=await a.grant(true,false),writer=await b.grant(false,true);
  assert.equal((await send(a,null)).status,401);
  for(const key of [writer,cli,fx.app.admin])assert.equal((await send(a,key)).status,403);
  assert.equal((await send(b,reader)).status,403);
  assert.equal((await fx.post('agent/query',{type:'project'},reader,null)).status,403);
  assert.equal((await fx.post('agent/query',{type:'project'},cli,null)).status,200);
  assert.equal((await fx.post('manage/state',{},reader)).status,403);
  assert.equal((await send(a,reader,'tools/list',{},{Origin:fx.app.url})).status,403);
  assert.ok(!JSON.stringify(await manage('state')).includes(reader));
  assert.ok(!readFileSync(join(fx.dir,'workspace.db')).includes(reader));
  for(let i=0;i<2;i++){
    if(i)await fx.restart();
    assert.deepEqual((await send(a,reader)).result.tools.map(t=>t.name),readTools);
    assert.deepEqual((await send(b,writer)).result.tools.map(t=>t.name),['submit_artifacts']);
    assert.equal((await call(a,reader,'get_project')).result.structuredContent.project_id,a.project);
    for(const name of ['submit_artifacts','mcpAccess','reviews','get_credentials','install_skill']){
      assert.equal((await call(a,reader,name,args)).error.code,-32602);
    }
    assert.equal((await call(b,writer,'get_project')).error.code,-32602);
    assert.equal((await call(a,reader,'list_rules',{project_id:b.project})).error.code,-32602);
    const report={...args,items:[{...args.items[0],path:'hidden.txt'}]};
    assert.equal((await call(b,writer,'submit_artifacts',report)).result.structuredContent.duplicate,!!i);
    assert.equal((await send(b,reader)).status,403);
  }
  const rotated=await a.grant(true,true);
  assert.equal((await send(a,reader)).status,403);
  assert.equal((await send(a,rotated)).result.tools.length,6);
  await b.grant(false,false);
  assert.equal((await send(b,writer)).status,403);
  const other=await b.grant(true,false);
  await manage('unbind',{id:a.id});
  await manage('bind',{project:a.project,agent:a.agent});
  await manage('removeProject',{id:b.project});
  await fx.restart();
  assert.equal((await send(a,rotated)).status,403);
  assert.equal((await send(b,other)).status,403);
  assert.equal((await fx.post('agent/query',{type:'project'},cli,null)).status,403);
});

test('MCP returns root-relative paths, dependency evidence and manually declared names only',async t=>{
  const {fx,a,b,manage,call}=await setup(t);
  const token=await a.grant(true,false);
  const query=async name=>(await call(a,token,name)).result.structuredContent;
  const skill=fx.file('codex/skills/ready/SKILL.md','---\nname: ready\ndescription: verified\n---\nprivate-body');
  const config=fx.file('codex/config.toml','# unused sentinel');
  const names=['absent','ready','review'];
  await manage('recommendations',{id:a.id,names});
  const items=[{name:'docs',status:'configured'},{name:'mail',status:'unknown'},{name:'work',status:'missing'}];
  await manage('mcpRecommendations',{id:a.id,items});
  await assert.rejects(manage('mcpRecommendations',{id:a.id,items:[...items,items[0]]}));
  await assert.rejects(manage('mcpRecommendations',{id:a.id,items:[{name:'https://example.com',status:'missing'}]}));
  assert.deepEqual((await query('list_rules')).paths,['AGENTS.md']);
  assert.deepEqual((await query('list_recommended_skills')).names,names);
  assert.deepEqual((await query('list_recommended_mcps')).names,['docs','mail','work']);
  const result=await query('check_dependencies');
  assert.equal(result.runtime_verified,false);
  assert.deepEqual(result.mcps,items);
  assert.deepEqual(result.skills.map(s=>s.status),['missing','found','invalid']);
  for(const root of ['项目 A/.agents','codex'])fx.file(root+'/skills/review/SKILL.md','---\nname: review\ndescription: audit\n---\nReview');
  assert.equal((await query('check_dependencies')).skills[2].status,'ambiguous');
  assert.deepEqual(result.missing,{skills:['absent'],mcps:['work']});
  assert.ok(!JSON.stringify(result).includes('private-body'));
  assert.equal(readFileSync(config,'utf8'),'# unused sentinel');
  assert.match(readFileSync(skill,'utf8'),/private-body$/);
  const other=await b.grant(true,false);
  assert.deepEqual((await call(b,other,'list_recommended_mcps')).result.structuredContent.names,[]);
  fx.file('opencode/AGENTS.md','global');
  const agent=(await manage('agents',{kind:'opencode',path:join(fx.root,'opencode')})).id;
  const c=await manage('bind',{project:a.project,agent});
  const {token:key}=await manage('mcpAccess',{id:c.id,read:true,report:false});
  assert.equal((await call(c,token,'get_project')).status,403);
  assert.equal((await call(c,key,'get_project')).result.structuredContent.tool,'opencode');
  await manage('removeAgent',{id:agent});
  assert.equal((await call(c,key,'get_project')).status,403);
});

test('MCP and CLI share receipts and pending review, never accept forged scope or unsafe paths',async t=>{
  const {fx,a,b,manage,call}=await setup(t);
  const token=await a.grant(false,true);
  const {token:cli}=await manage('access',{id:a.id,read:true,report:true});
  const submit=data=>call(a,token,'submit_artifacts',data);
  const body={schema_version:1,project_id:a.project,tool:a.kind,task_id:args.task_id,report_id:args.report_id,
    summary:args.summary,items:[{path:args.items[0].path,kind:'deliverable',reason:'完成'}]};
  assert.equal((await submit({...args,project_id:b.project})).error.code,-32602);
  for(const path of ['../项目 B/hidden.txt','.env',join(fx.root,'项目 A','AGENTS.md'),token]){
    assert.ok((await submit({...args,items:[{...args.items[0],path}]})).result.isError);
  }
  assert.equal((await submit(args)).result.structuredContent.duplicate,false);
  assert.equal((await submit(args)).result.structuredContent.duplicate,true);
  assert.equal((await fx.post('agent/reports',body,cli,null)).body.duplicate,true);
  assert.ok((await submit({...args,summary:token})).result.isError);
  assert.equal((await fx.post('agent/reports',{...body,report_id:'second'},cli,null)).body.duplicate,false);
  assert.equal((await submit({...args,report_id:'second'})).result.structuredContent.duplicate,true);
  const query=async type=>(await fx.post('agent/query',{type},cli,null)).body.items;
  const pending=await manage('items',{project:a.project});
  assert.equal(pending.length,1);
  assert.equal(pending[0].decision,'pending');
  assert.equal((await query('suggestions')).length,1);
  assert.deepEqual(await query('artifacts'),[]);
  await manage('reviews',{project:a.project,id:pending[0].id,decision:'accepted'});
  assert.equal((await query('artifacts'))[0].path,join('outputs','中文 报告.md'));
  assert.equal((await submit(args)).result.structuredContent.duplicate,true);
  assert.equal((await manage('items',{project:a.project}))[0].decision,'accepted');
});

test('Streamable HTTP lifecycle, discovery, protocol errors and reference-only configuration',async t=>{
  const {fx,a,send}=await setup(t);
  const key=await a.grant(true,true);
  for(const kind of ['codex','dsh','opencode']){
    const config=mcpConfig({...a,kind},fx.app.url);
    assert.ok(config.snippet.includes(config.key)&&config.snippet.includes(config.url)&&!config.snippet.includes(key));
  }
  const init=await send(a,key,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}});
  assert.equal(init.result.serverInfo.name,'5kill5');
  assert.equal((await send(a,key,'notifications/initialized',{}, {},null)).status,202);
  assert.equal((await fetch(fx.app.url+'/mcp/'+a.id)).status,405);
  assert.equal((await send(a,key,'unknown')).error.code,-32601);
  assert.equal((await send(a,key,'ping',{}, {'MCP-Protocol-Version':key})).status,400);
  const version='2026-07-28',method='server/discover';
  const headers={'MCP-Protocol-Version':version,'Mcp-Method':method};
  const params={_meta:{'io.modelcontextprotocol/protocolVersion':version}};
  assert.equal((await send(a,key,method,params,headers)).result.resultType,'complete');
  assert.equal((await send(a,key,'tools/list',params,headers)).status,400);
  const list=await send(a,key,'tools/list',params,{...headers,'Mcp-Method':'tools/list'});
  assert.equal(list.result.cacheScope,'private');
  assert.equal(list.result.ttlMs,0);
  assert.equal((await send(a,key,'tools/call',{...params,name:'get_project'},
    {...headers,'Mcp-Method':'tools/call','Mcp-Name':'get_project'})).result.structuredContent.project_id,a.project);
});
