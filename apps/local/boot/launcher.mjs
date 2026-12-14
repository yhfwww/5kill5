import {fork} from 'node:child_process';
import {copyFileSync,existsSync,mkdirSync,renameSync,unlinkSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {dataRoot,current,newer,saveJSON,readJSON,snapshot,backups} from './common.mjs';

const root=dirname(import.meta.dirname),dir=dataRoot();
const versions=join(root,'versions'),pending=join(root,'pending.json');
const pointer=join(root,'current.json'),result=join(root,'last-update.json');
const locks=[];
let child,stopping=false;
function lock(path){
  const db=new DatabaseSync(path);
  locks.push(db);
  try{db.exec('BEGIN EXCLUSIVE')}catch{throw Error('工作台正在运行，请先停止原服务。')}
}
function recover(){
  if(!existsSync(pending))return;
  const p=readJSON(pending);
  if(p.dir!==dir||dirname(p.backup)!==backups(dir))throw Error('请使用升级前的数据目录重新启动');
  if(current(root)===p.version){
    saveJSON(result,{...p,ok:true});
  }else{
    const db=join(dir,'workspace.db');
    const tmp=db+'.restore-'+Date.now();
    copyFileSync(join(p.backup,'workspace.db'),tmp);
    for(const suffix of ['','-wal','-shm','-journal']){
      if(existsSync(db+suffix))renameSync(db+suffix,join(p.backup,'failed-'+Date.now()+'.db'+suffix));
    }
    renameSync(tmp,db);
    saveJSON(result,{...p,ok:false});
    console.error('新版未通过启动检查，已恢复旧版和升级前的数据库。');
  }
  unlinkSync(pending);
}
function launch(version,trial){
  const home=join(versions,version);
  child=fork(join(home,'apps/local/server/index.mjs'),[],{
    cwd:home,execPath:join(home,'runtime/node.exe'),execArgv:[],
    env:{...process.env,FIVEKILL5_HOME:root,FIVEKILL5_DATA:dir,FIVEKILL5_TRIAL:trial?'1':'0'},
    stdio:['inherit','inherit','inherit','ipc']
  });
  const proc=child;
  let ready=false,request;
  const timer=setTimeout(()=>proc.kill(),90000);
  proc.on('message',message=>{
    if(message?.ready===version&&!ready&&!stopping){
      clearTimeout(timer);
      try{
        if(trial){
          saveJSON(pointer,{version});
          recover();
        }
        ready=true;
        proc.send({activate:true});
      }catch(e){console.error(e.message);proc.kill()}
    }else if(ready&&message?.install)request=message.install;
  });
  return new Promise(resolve=>{
    proc.once('error',e=>console.error(e.message));
    proc.once('close',code=>{
      clearTimeout(timer);
      resolve({ready,request,code});
    });
  });
}
async function main(){
  mkdirSync(dir,{recursive:true});
  lock(join(root,'launcher.lock'));
  lock(join(dir,'launcher.lock'));
  recover();
  let version=current(root),trial=false;
  while(!stopping){
    const {request,code,ready}=await launch(version,trial);
    if(!ready&&trial){
      recover();
      trial=false;version=current(root);
      continue;
    }
    if(stopping||!request){process.exitCode=stopping?0:code??1;break}
    try{
      if(code!==0||!newer(request.version,version)||!/^[a-f0-9-]{36}$/.test(request.stage))throw Error('升级请求无效');
      const next=join(versions,request.version);
      const backup=snapshot(dir,version);
      if(existsSync(next))renameSync(next,next+'.failed-'+Date.now());
      renameSync(join(versions,request.stage),next);
      saveJSON(pending,{dir,backup,previous:version,version:request.version,time:Date.now()});
      console.log('已完成备份，正在验证新版 v'+request.version);
      version=request.version;
      trial=true;
    }catch(e){
      console.error('未切换版本，继续使用旧版。',e.message);
      saveJSON(result,{ok:false,version:request.version,previous:version,time:Date.now()});
      trial=false;
    }
  }
}
for(const signal of ['SIGINT','SIGTERM','disconnect'])process.on(signal,()=>{
  stopping=true;
  if(child?.connected)child.send({stop:true});
});
try{await main()}catch(e){console.error(e.message);process.exitCode=1}
finally{for(const db of locks)db.close()}
