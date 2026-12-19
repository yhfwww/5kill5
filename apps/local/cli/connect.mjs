import {createPrivateKey,sign} from 'node:crypto';
import {readFileSync,realpathSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {protectKey} from './protection.mjs';

function identity(file){
  let bytes;
  try{bytes=readFileSync(file)}catch{throw Error('无法读取本机助手配置，请检查 DSH 的文件访问权限或修复助手')}
  let config;
  try{
    config=JSON.parse(protectKey(bytes,true));
  }catch{throw Error('无法打开助手密钥，请确认 Windows 账户和 PowerShell 权限或修复助手')}
  try{
    const home=realpathSync.native(process.env.DSH_HOME||join(homedir(),'.dsh'));
    if(home.toLowerCase()!==config.home.toLowerCase())throw Error();
    return {...config,key:createPrivateKey(config.key)};
  }catch{throw Error('请在安装助手的 DSH 目录中使用，或在项目访问中修复助手')}
}
export async function connect([file,op,...args]){
  if(!['request','status','query','report'].includes(op))throw Error('请选择 request、status、query 或 report');
  const {id,key,port}=identity(file);
  const cwd=realpathSync.native(process.cwd());
  const call=async(route,data)=>{
    let result;
    try{
      const response=await fetch('http://127.0.0.1:'+port+'/local/v1/connector/'+route,{
        method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
        body:JSON.stringify(data),signal:AbortSignal.timeout(8000)
      });
      result=await response.json();
      if(!response.ok&&!result.error)throw Error();
    }catch{throw Error('无法连接本机 5KILL5，请启动原工作台。端口变更后请修复助手')}
    if(result.error)throw Error(result.error);
    return result;
  };
  async function send(action,payload={}){
    const {nonce}=await call('challenge',{id});
    const message=JSON.stringify({id,nonce,cwd,action,payload});
    const signature=sign(null,Buffer.from(message),key).toString('base64');
    return call('invoke',{message,signature});
  }
  let result;
  if(op==='report'){
    const [task_id,report_id,summary,...paths]=args;
    if(!paths.length)throw Error('请提供任务编号、报告编号、摘要和至少一个项目相对路径');
    result=await send(op,{task_id,report_id,summary,items:paths.map(path=>({path,kind:'deliverable',reason:summary}))});
  }else if(op==='query')result=await send(op,{type:args[0]});
  else result=await send(op);
  if(op==='request'&&result.status==='pending'){
    console.log('请在 5KILL5 工作台核对并批准申请。未确认时可稍后检查连接。');
    const until=Date.now()+40000;
    while(result.status==='pending'&&Date.now()<until){
      await delay(1250);
      result=await send('status',{request:result.request});
    }
  }
  console.log(JSON.stringify(result,null,2));
}
