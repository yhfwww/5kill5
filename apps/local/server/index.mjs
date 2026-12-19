import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { openStore } from './storage.mjs';
import { workspace,secret } from './workspace.mjs';
import { Failure,requireValue } from './files.mjs';
import {dataRoot} from '../boot/common.mjs';
import {bounded,updateService,version} from './updates.mjs';
import {limit} from './update-package.mjs';
import {serveMcp} from './mcp.mjs';

const assets=new Map([
  ['/', ['web/index.html','text/html']],
  ['/app.js',['web/app.js','text/javascript']],
  ['/connections.js',['web/connections.js','text/javascript']],
  ['/hub.js',['web/hub.js','text/javascript']],
  ['/plugins.js',['web/plugins.js','text/javascript']],
  ['/library.js',['web/library.js','text/javascript']],
  ['/library.css',['web/library.css','text/css']],
  ['/updates.js',['web/updates.js','text/javascript']],
  ['/guide.js',['web/guide.js','text/javascript']],
  ['/mcp.js',['web/mcp.js','text/javascript']],
  ['/base.css',['prototype/style.css','text/css']],
  ['/local.css',['web/local.css','text/css']]
]);
async function json(req){
  requireValue(req.headers['content-type']==='application/json','只接受 JSON',415);
  const chunks=[];
  let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    const max=req.url==='/local/v1/agent/pluginConfirm'?45*1024*1024:req.url==='/local/v1/manage/rulePlan'?4*1024*1024:128*1024;
    requireValue(size<=max,'请求过大',413);
    chunks.push(chunk);
  }
  let data;
  try{data=JSON.parse(Buffer.concat(chunks))}catch{throw new Failure('无效的 JSON')}
  requireValue(data&&typeof data==='object'&&!Array.isArray(data),'请提交 JSON 对象');
  return data;
}
export async function start({dir,port=5515,root=null,updater={},managed=false}){
  const db=openStore(dir);
  const api=workspace(db,dir,root,()=>server.address().port);
  const updates=updateService({db,dir,root,...updater});
  if(managed){
    for(const [asset] of assets.values())readFileSync(new URL('../'+asset,import.meta.url));
    api.manage('state',{});
    if(process.env.FIVEKILL5_TRIAL==='1'&&(db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||
      db.prepare('PRAGMA foreign_key_check').get()))throw Error('数据库完整性检查失败');
  }
  let active=!managed,autoTimer;
  const admin=secret();
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+req.socket.localPort;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    try{
      requireValue(req.headers.host===host,'无效的服务地址',403);
      requireValue(active,'服务重启中',503);
      const mcp=/^\/mcp\/([0-9a-f-]{36})$/.exec(req.url);
      if(mcp)return await serveMcp(req,res,api,mcp[1],version,()=>active);
      const asset=assets.get(req.url);
      if(asset&&req.method==='GET'){
        const content=readFileSync(new URL('../'+asset[0],import.meta.url));
        res.setHeader('Content-Type',asset[1]+'; charset=utf-8');
        return res.end(content);
      }
      if(req.url==='/favicon.ico'){res.statusCode=204;return res.end()}
      const route=/^\/local\/v1\/(manage|agent|connector)\/([a-zA-Z]+)$/.exec(req.url);
      requireValue(route&&req.method==='POST','没有这个接口',404);
      const [,group,op]=route;
      const auth=req.headers.authorization;
      if(group==='manage'){
        requireValue(req.headers.origin==='http://'+host&&auth==='Bearer '+admin,'请使用启动窗口中的管理码',403);
      }else if(group==='connector'){
        requireValue(!req.headers.origin&&!req.headers['sec-fetch-site'],'仅限本机助手',403);
        const body=await json(req);
        requireValue(active,'服务重启中',503);
        return res.end(JSON.stringify(api.connector(op,body)));
      }else{
        requireValue(!req.headers.origin&&['query','reports','pluginInspect','pluginConfirm'].includes(op)&&auth?.startsWith('Bearer '),'仅限已授权的本机 CLI',403);
      }
      const upload=group==='manage'&&op==='updateUpload';
      const importing=group==='manage'&&op==='pluginImport';
      if(upload||importing)requireValue(req.headers['content-type']==='application/zip','请上传 ZIP 文件',415);
      const data=importing?{id:req.headers['x-dsh-agent'],bytes:await bounded(req,70*1024*1024)}:upload?await bounded(req,limit):await json(req);
      requireValue(active,'服务重启中',503);
      if(group==='manage'&&op==='state'&&!autoTimer){
        updates.tick();
        autoTimer=setInterval(updates.tick,3600000);
        autoTimer.unref();
      }
      const result=group==='agent'?(op.startsWith('plugin')?api.plugins(op,data,auth.slice(7)):api.request(op,auth.slice(7),data)):
        op.startsWith('update')&&op!=='updateAuto'?await updates.handle(op,data):api.manage(op,data);
      if(group==='manage'&&op==='state'){
        const {notify,available,busy}=updates.status();
        result.updates={version,latest:notify?available.version:null,busy,portable:!!root};
      }
      if(group==='manage'&&op==='updateInstall'&&result.install){
        requireValue(managed&&process.connected,'请用发行包启动器安装更新');
        active=false;
        res.setHeader('Connection','close');
        res.end(JSON.stringify({restarting:true}),()=>{
          server.close(()=>process.send(result,()=>process.disconnect()));
          server.closeAllConnections();
        });
        return;
      }
      res.end(JSON.stringify(result));
    }catch(error){
      res.statusCode=error instanceof Failure?error.status:500;
      res.end(JSON.stringify({error:error instanceof Failure?error.message:'本机服务处理失败，请检查目录及数据库状态'}));
    }
  });
  server.once('close',()=>{clearInterval(autoTimer);db.close()});
  try{
    server.listen(port,'127.0.0.1');
    await once(server,'listening');
  }catch(error){db.close();throw error}
  return {server,admin,url:'http://127.0.0.1:'+server.address().port,activate:()=>{active=true}};
}
if(import.meta.main){
  const dir=dataRoot();
  const root=process.connected?process.env.FIVEKILL5_HOME:null;
  const app=await start({dir,port:Number(process.env.FIVEKILL5_PORT||5515),root,managed:!!root});
  const show=()=>console.log('5KILL5 本机工作台 v'+version,app.url,'\n本次启动管理码（仅在本机页面使用）',app.admin,'\n数据目录',dir,'\n按 Ctrl+C 停止服务');
  const stop=()=>{if(app.server.listening)app.server.close(()=>{if(process.connected)process.disconnect()})};
  if(root){
    process.on('message',msg=>{
      if(msg.activate){app.activate();show()}
      if(msg.stop)stop();
    });
    process.once('disconnect',stop);
    process.send({ready:version});
  }else show();
  process.once('SIGINT',stop);
}
