import {randomUUID} from 'node:crypto';
import {copyFileSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import {join,dirname,basename,resolve} from 'node:path';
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
  saveJSON(join(target,'backup.json'),{version,created:Date.now(),dir});
  return target;
}
