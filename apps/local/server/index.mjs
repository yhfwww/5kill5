import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { openStore } from './storage.mjs';
import { workspace,secret } from './workspace.mjs';
import { Failure,requireValue } from './files.mjs';

const assets=new Map([
  ['/', ['web/index.html','text/html']],
  ['/app.js',['web/app.js','text/javascript']],
  ['/library.js',['web/library.js','text/javascript']],
  ['/library.css',['web/library.css','text/css']],
  ['/base.css',['prototype/style.css','text/css']],
  ['/local.css',['web/local.css','text/css']]
]);
async function json(req){
  requireValue(req.headers['content-type']==='application/json','只接受 JSON',415);
  const chunks=[];
  let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    requireValue(size<=(req.url==='/local/v1/manage/rulePlan'?4*1024*1024:128*1024),'请求过大',413);
    chunks.push(chunk);
  }
  let data;
  try{data=JSON.parse(Buffer.concat(chunks))}catch{throw new Failure('无效的 JSON')}
  requireValue(data&&typeof data==='object'&&!Array.isArray(data),'请提交 JSON 对象');
  return data;
}
export async function start({dir,port=5515}){
  const db=openStore(dir);
  const api=workspace(db,dir);
  const admin=secret();
  const server=createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Type','application/json; charset=utf-8');
    try{
      requireValue(req.headers.host===host,'无效的服务地址',403);
      const asset=assets.get(req.url);
      if(asset&&req.method==='GET'){
        const content=readFileSync(new URL('../'+asset[0],import.meta.url));
        res.setHeader('Content-Type',asset[1]+'; charset=utf-8');
        return res.end(content);
      }
      if(req.url==='/favicon.ico'){res.statusCode=204;return res.end()}
      const route=/^\/local\/v1\/(manage|agent)\/([a-zA-Z]+)$/.exec(req.url);
      requireValue(route&&req.method==='POST','没有这个接口',404);
      const [,group,op]=route;
      const auth=req.headers.authorization;
      if(group==='manage'){
        requireValue(req.headers.origin==='http://'+host&&auth==='Bearer '+admin,'请使用启动窗口中的管理码',403);
      }else{
        requireValue(!req.headers.origin&&['query','reports'].includes(op)&&auth?.startsWith('Bearer '),'仅限已授权的本机 CLI',403);
      }
      const data=await json(req);
      const result=group==='manage'?api.manage(op,data):api.request(op,auth.slice(7),data);
      res.end(JSON.stringify(result));
    }catch(error){
      res.statusCode=error instanceof Failure?error.status:500;
      res.end(JSON.stringify({error:error instanceof Failure?error.message:'本机服务处理失败，请检查目录及数据库状态'}));
    }
  });
  server.once('close',()=>db.close());
  try{
    server.listen(port,'127.0.0.1');
    await once(server,'listening');
  }catch(error){db.close();throw error}
  return {server,admin,url:'http://127.0.0.1:'+server.address().port};
}
if(import.meta.main){
  const dir=process.env.FIVEKILL5_DATA||join(process.env.LOCALAPPDATA||homedir(),'5kill5','local-v1');
  const app=await start({dir,port:Number(process.env.FIVEKILL5_PORT||5515)});
  console.log('5KILL5 本机工作台',app.url,'\n本次启动管理码（仅在本机页面使用）',app.admin,'\n数据目录',dir,'\n按 Ctrl+C 停止服务');
  process.once('SIGINT',()=>app.server.close());
}
