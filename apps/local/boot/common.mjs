import {randomUUID} from 'node:crypto';
import {copyFileSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import {join,dirname,basename,resolve,parse,sep} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {homedir} from 'node:os';

export const dataRoot=()=>resolve(process.env.FIVEKILL5_DATA||join(process.env.LOCALAPPDATA||homedir(),'5kill5','local-v1'));
export const validVersion=v=>typeof v==='string'&&/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(v);
export function newer(next,current){
  if(!validVersion(next)||!validVersion(current))return false;
  const a=next.split('.').map(Number),b=current.split('.').map(Number);
  return (a[0]-b[0]||a[1]-b[1]||a[2]-b[2])>0;
}
export const readJSON=file=>JSON.parse(readFileSync(file,'utf8'));
export function saveJSON(file,value){
  const tmp=file+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,JSON.stringify(value,null,2),{flag:'wx',flush:true});
  renameSync(tmp,file);
}
export function current(root){
  const {version}=readJSON(join(root,'current.json'));
  if(!validVersion(version))throw Error('无效的版本记录');
  return version;
}
export const backups=dir=>join(dirname(dir),'5kill5-backups',basename(dir));
function copyHub(dir,dbFile,target){
  const db=new DatabaseSync(dbFile,{readOnly:true});
  try{
    if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='hub_packs'").get())return;
    const root=db.prepare('SELECT root FROM hub_settings').get()?.root||join(dir,'skills-hub');
    function copy(from,to){
      const info=lstatSync(from);
      if(info.isSymbolicLink())throw Error('托管包包含链接，已取消备份');
      if(info.isDirectory()){
        mkdirSync(to,{recursive:true});
        for(const entry of readdirSync(from))copy(join(from,entry),join(to,entry));
      }else if(info.isFile()&&info.nlink===1)copyFileSync(from,to);
      else throw Error('托管包包含特殊文件，已取消备份');
    }
    for(const {slot} of db.prepare('SELECT slot FROM hub_packs').all()){
      if(!/^(active|versions\/[0-9a-f]{64})\/[^.\\/:][^\\/:]*$/.test(slot))throw Error('无效的托管路径');
      const from=join(root,slot);
      let cursor=parse(from).root;
      for(const part of from.slice(cursor.length).split(sep)){
        cursor=join(cursor,part);
        const info=lstatSync(cursor);
        if(info.isSymbolicLink()||!info.isDirectory())throw Error('无法安全读取托管目录');
      }
      copy(from,join(target,'skills-hub',slot));
    }
  }finally{db.close()}
}
export function snapshot(dir,version,db){
  const id=new Date().toISOString().replace(/[:.]/g,'-')+'-v'+version+'-'+randomUUID();
  const target=join(backups(dir),id);
  mkdirSync(target,{recursive:true});
  const to=join(target,'workspace.db');
  if(db)db.prepare('VACUUM INTO ?').run(to);
  else{
    for(const ext of ['-wal','-journal']){
      if(existsSync(join(dir,'workspace.db'+ext)))throw Error('数据库仍在使用，已取消升级');
    }
    copyFileSync(join(dir,'workspace.db'),to);
  }
  const from=join(dir,'rule-backups');
  if(existsSync(from)){
    if(lstatSync(from).isSymbolicLink())throw Error('规则备份目录不能为链接');
    mkdirSync(join(target,'rule-backups'));
    for(const entry of readdirSync(from,{withFileTypes:true})){
      if(!entry.isFile())throw Error('规则备份中有不支持的文件类型');
      copyFileSync(join(from,entry.name),join(target,'rule-backups',entry.name));
    }
  }
  copyHub(dir,to,target);
  saveJSON(join(target,'backup.json'),{version,created:Date.now(),dir});
  return target;
}
