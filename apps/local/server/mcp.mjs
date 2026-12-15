import {Failure} from './files.mjs';
import {bounded} from './updates.mjs';

// Stateless Streamable HTTP. No SSE subscription or client-supplied session state.
// The grant and active binding are re-resolved on every RPC, including tools/list.
const legacy=['2025-11-25','2025-06-18','2025-03-26'];
const modern='2026-07-28';
const versions=[modern,...legacy];
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>record(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const text=maxLength=>({type:'string',minLength:1,maxLength});
const kinds=['deliverable','intermediate','temporary'];
const item=object({path:{...text(2048),description:'Existing project-relative file path'},kind:{type:'string',enum:kinds},reason:text(1024)});
const report=object({task_id:text(256),report_id:text(256),summary:text(256),
  items:{type:'array',minItems:1,maxItems:32,items:item}});
const queries=[
  ['get_project','project','Identify the current project and bound Agent.'],
  ['list_rules','rules','List applicable project-root rule paths. Does not return contents.'],
  ['list_recommended_skills','recommendations','List skill names recommended for this binding.'],
  ['list_recommended_mcps','mcps','List recommended MCP service names, without configuration or credentials.'],
  ['check_dependencies','dependencies','Check recommended skills against authorized local files and MCPs against user-declared states. Does not test runtime connections.']
];
function tool(name,description,inputSchema,readOnlyHint){
  return {name,description,inputSchema,annotations:{readOnlyHint,destructiveHint:false,idempotentHint:true,openWorldHint:false}};
}
function toolsFor(b){
  const tools=b.query_enabled?queries.map(([name,,description])=>tool(name,description,object({}),true)):[];
  if(b.report_enabled)tools.push(tool('submit_artifacts',
    'Suggest files for human review. Only submit non-sensitive descriptions. Retry an identical submission with the same task_id and report_id. Never approves files.',report,false));
  return tools;
}
function validReport(args){
  return exact(args,report.required)&&Array.isArray(args.items)&&args.items.length>0&&args.items.length<=32&&
    args.items.every(i=>exact(i,item.required)&&kinds.includes(i.kind));
}
function rpc(api,b,request,headers,version){
  const {id,method,params={}}=request;
  const error=(code,message,status=200,data)=>({status,body:{jsonrpc:'2.0',id,error:{code,message,data}}});
  const invalid=()=>error(-32602,'Invalid parameters');
  if(!record(params))return invalid();
  const protocol=headers['mcp-protocol-version'];
  const metaVersion=params._meta?.['io.modelcontextprotocol/protocolVersion'];
  const current=protocol===modern||metaVersion!==undefined;
  if(current&&(protocol!==metaVersion||headers['mcp-method']!==method||
      (method==='tools/call'&&headers['mcp-name']!==params.name))){
    return error(-32020,'Header mismatch',400);
  }
  if(protocol&&!versions.includes(protocol)){
    return error(-32022,'Unsupported protocol version',400,{supported:versions});
  }
  const info={name:'5kill5',version},capabilities={tools:{}};
  const result=value=>({status:200,body:{jsonrpc:'2.0',id,result:current?
    {resultType:'complete',_meta:{'io.modelcontextprotocol/serverInfo':info},...value}:value}});
  if(method==='server/discover'&&current)return result({supportedVersions:versions,capabilities});
  if(method==='initialize'&&!current){
    if(typeof params.protocolVersion!=='string'||!record(params.capabilities)||!record(params.clientInfo))return invalid();
    return result({protocolVersion:legacy.includes(params.protocolVersion)?params.protocolVersion:legacy[0],
      capabilities,serverInfo:info,instructions:'Project-scoped 5KILL5. File suggestions require human review.'});
  }
  if(method==='ping')return result({});
  if(method==='tools/list'){
    if(params.cursor!=null&&params.cursor!=='')return invalid();
    return result({tools:toolsFor(b),...(current?{ttlMs:0,cacheScope:'private'}:{})});
  }
  if(method!=='tools/call')return error(-32601,'Method not found',current?404:200);
  const {name,arguments:args={}}=params;
  const definition=toolsFor(b).find(t=>t.name===name);
  if(!definition)return error(-32602,'Unknown or unauthorized tool');
  const write=name==='submit_artifacts';
  if(write?!validReport(args):!exact(args,[]))return invalid();
  try{
    const data=write?api.mcpReport(b,args):api.mcpQuery(b,queries.find(([n])=>n===name)[1]);
    return result({content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data});
  }catch(e){
    // Never echo a tool argument, exception, filesystem path or authentication value in errors.
    const message=e instanceof Failure&&e.status===409?'报告编号已使用，请核对原报告或更换编号':
      write?'提交失败，请检查项目相对路径、文件及报告字段':'项目资源不可用，请检查绑定与目录';
    return result({isError:true,content:[{type:'text',text:message}]});
  }
}
export async function serveMcp(req,res,api,binding,version,isActive){
  function send(status,body){
    res.statusCode=status;
    res.end(body===undefined?undefined:JSON.stringify(body));
  }
  function bad(code,message,status=400){
    send(status,{jsonrpc:'2.0',id:null,error:{code,message}});
  }
  if(req.headers.origin!==undefined)return send(403);
  if(req.method!=='POST'){res.setHeader('Allow','POST');return send(405)}
  const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'')?.[1];
  if(!token){res.setHeader('WWW-Authenticate','Bearer realm="5KILL5"');return send(401)}
  try{api.mcpGrant(binding,token)}catch{return send(403)}
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))return send(415);
  let bytes;
  try{bytes=await bounded(req,128*1024)}catch{return send(413)}
  let body;
  try{body=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))}catch{return bad(-32700,'Parse error')}
  if(!record(body)||body.jsonrpc!=='2.0'||typeof body.method!=='string')return bad(-32600,'Invalid request');
  if(!isActive())return send(503);
  let grant;
  try{grant=api.mcpGrant(binding,token)}catch{return send(403)}
  if(!Object.hasOwn(body,'id')){
    if(body.method.startsWith('notifications/'))return send(202);
    return bad(-32600,'Missing request ID');
  }
  if(!Number.isSafeInteger(body.id)&&typeof body.id!=='string')return bad(-32600,'Invalid request ID');
  const {status,body:response}=rpc(api,grant,body,req.headers,version);
  send(status,response);
}
