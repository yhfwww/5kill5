// Optional Windows client smoke test. Only run with explicitly supplied test binaries.
// No model request, interactive Agent, real project, or user configuration is needed.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {join,dirname} from 'node:path';
import {mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {parse} from 'yaml';
import {fixture} from './test-fixture.mjs';
import {mcpConfig} from './web/mcp.js';

process.env.FIVEKILL5_OFFLINE='1';
const dshProbe=String.raw`
(async()=>{
  const base=process.env.DSH_MODULES;
  const {Context}=require(base+'/cordis/lib/index.js');
  const {McpClientHost}=require(base+'/dsh-mcp-client/lib/index.js');
  const ctx=new Context();
  const host=new McpClientHost(ctx);
  ctx.provide('credentials',{resolve:async ref=>{
    if(ref!==process.env.TEST_KEY)throw Error('unexpected ref');
    return {value:process.env[ref]};
  }});
  const config=host.validate(JSON.parse(process.env.TEST_CONFIG),['servers']);
  const result=await host.probe(config,{timeoutMs:8000});
  if(!result.ok)throw Error(result.stage+' '+result.message);
  const {Client,StreamableHTTPClientTransport}=require(base+'/../@modelcontextprotocol/client/dist/index.mjs');
  const client=new Client({name:'test',version:'1'},{capabilities:{},versionNegotiation:{mode:'auto'}});
  try{
    await client.connect(new StreamableHTTPClientTransport(new URL(config.url),
      {requestInit:{headers:{Authorization:'Bearer '+process.env[process.env.TEST_KEY]}}}));
    for(const name of result.toolNames){
      const args=name==='submit_artifacts'?{task_id:'test',report_id:'test',summary:'test',
        items:[{kind:'deliverable',path:'AGENTS.md',reason:'test'}]}:{};
      const r=await client.callTool({name,arguments:args});
      if(r.isError||!r.structuredContent)throw Error('Tool call failed '+name);
    }
  }finally{await client.close()}
  console.log(JSON.stringify(result.toolNames));
})().catch(e=>{console.error(e.message);process.exitCode=1});
`;
function start(exe,args,env,cwd){
  const child=spawn(exe,args,{env,cwd,windowsHide:true,timeout:22000});
  const done=once(child,'close');
  child.stdin.on('error',()=>{});
  child.stderr.resume();
  return {child,done};
}
async function run(exe,args,env,cwd){
  const {child,done}=start(exe,args,env,cwd);
  let output='';
  child.stdout.on('data',s=>{output+=s});
  child.stdin.end();
  const [code]=await done;
  if(code!==0)throw Error('Client failed with exit code '+code);
  return output;
}
async function codex(exe,env,cwd,name){
  const {child,done}=start(exe,['app-server','--listen','stdio://'],env,cwd);
  const lines=createInterface({input:child.stdout});
  const send=(method,params,id)=>child.stdin.write(JSON.stringify({method,params,id})+'\n');
  try{
    send('initialize',{clientInfo:{name:'local_smoke',version:'1'},capabilities:{experimentalApi:true}},1);
    for await(const line of lines){
      const msg=JSON.parse(line);
      if(msg.error)throw Error('Codex status error '+msg.error.code);
      if(msg.id===1){
        send('initialized',{});
        send('mcpServerStatus/list',{serverName:name,detail:'toolsAndAuthOnly'},2);
      }else if(msg.id===2){
        const match=msg.result.data.find(server=>server.name===name);
        return Object.keys(match?.tools||{});
      }
    }
    throw Error('Codex did not report MCP status');
  }finally{
    lines.close();
    child.stdin.end();
    if(child.exitCode===null)child.kill();
    await done;
  }
}
async function check(kind,exe){
  const fx=await fixture();
  const {root,manage}=fx;
  const home=join(root,'home'),cwd=join(root,'项目 A');
  const {SystemRoot,Path,TEMP,TMP,ComSpec}=process.env;
  const env={SystemRoot,Path,TEMP,TMP,ComSpec,NO_PROXY:'127.0.0.1,localhost',HOME:home,USERPROFILE:home,APPDATA:join(home,'roaming'),
    LOCALAPPDATA:join(home,'local'),XDG_CONFIG_HOME:join(home,'config'),XDG_CACHE_HOME:join(home,'cache'),
    XDG_STATE_HOME:join(home,'state'),XDG_DATA_HOME:join(home,'data'),CODEX_HOME:join(home,'.codex'),
    OPENCODE_DISABLE_AUTOUPDATE:'1',OPENCODE_DISABLE_MODELS_FETCH:'1',OPENCODE_DISABLE_DEFAULT_PLUGINS:'1'};
  try{
    mkdirSync(home);
    const project=(await manage('projects',{name:'A',path:cwd})).id;
    const agent=(await manage('agents',{kind,path:home})).id;
    const {id}=await manage('bind',{agent,project});
    const {name,key,snippet}=mcpConfig({kind,id},fx.app.url);
    const {token}=await manage('mcpAccess',{id,read:true,report:true});
    env[key]=token;
    const requests=[];
    fx.app.server.prependListener('request',(req,res)=>{
      if(req.url!=='/mcp/'+id||req.method!=='POST')return;
      let data='';
      req.on('data',s=>{data+=s});
      res.on('finish',()=>requests.push([JSON.parse(data).method,res.statusCode]));
    });
    let names;
    if(kind==='codex'){
      fx.file('home/.codex/config.toml',snippet+"\n[projects.'"+cwd+"']\ntrust_level = 'trusted'\n");
      console.log((await run(exe,['--version'],env,cwd)).trim());
      const info=JSON.parse(await run(exe,['mcp','get',name,'--json'],env,cwd));
      assert.ok(info.name===name);
      names=await codex(exe,env,cwd,name);
    }else if(kind==='dsh'){
      const {enabled,...entry}=parse(snippet)[name];
      assert.ok(enabled);
      env.DSH_MODULES=join(dirname(exe),'resources','app.asar','dsh','node_modules','@deepseek-ai');
      env.ELECTRON_RUN_AS_NODE='1';
      env.TEST_KEY=key;
      env.TEST_CONFIG=JSON.stringify({...entry,serverName:name,expandTemplates:true});
      names=JSON.parse(await run(exe,['--expose-internals','-e',dshProbe],env,cwd));
    }else{
      fx.file('项目 A/opencode.json',snippet);
      console.log('opencode',(await run(exe,['--version'],env,cwd)).trim());
      const output=await run(exe,['mcp','list'],env,cwd);
      assert.ok(output.includes(name),'OpenCode did not load project configuration');
    }
    console.log(kind,JSON.stringify(requests),names?.length??'');
    assert.ok(requests.some(([method,code])=>method==='tools/list'&&code===200),'No successful tool discovery');
    if(names)assert.ok(names.length===6&&names.includes('get_project')&&names.includes('submit_artifacts'));
  }catch(e){
    console.error(kind,'MCP host check failed',e.code||e.name);
    process.exitCode=1;
  }finally{await fx.close()}
}
const kinds=['codex','dsh','opencode'];
assert.ok(kinds.some(k=>process.env['FIVEKILL5_TEST_'+k.toUpperCase()]),'Set FIVEKILL5_TEST_CODEX, FIVEKILL5_TEST_DSH or FIVEKILL5_TEST_OPENCODE');
for(const kind of kinds){
  const exe=process.env['FIVEKILL5_TEST_'+kind.toUpperCase()];
  if(exe)await check(kind,exe);
}
