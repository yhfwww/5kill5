import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {lstatSync,readlinkSync,symlinkSync,rmdirSync,realpathSync} from 'node:fs';
import {key,directory,requireValue,hash} from './files.mjs';
import {ensureLocal} from './bundles.mjs';

export const stat=p=>lstatSync(p,{throwIfNoEntry:false,bigint:true});
export const same=(a,b)=>key(a)===key(b);
export function inside(root,file){
  const relative=path.relative(key(root),key(file));
  return !relative||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep));
}
export const overlaps=(a,b)=>inside(a,b)||inside(b,a);
export const reserved=file=>/(?:^|[\\/])(?:\.system|\.git|\.ssh|\.aws|app\.asar(?:\.unpacked)?|plugins[\\/]cache)(?:[\\/]|$)/i.test(file);
const types=new Map();
function isJunction(entry,id,fresh){
  if(process.platform!=='win32')return false;
  if(!fresh&&types.has(id))return types.get(id);
  const result=spawnSync(path.join(process.env.SystemRoot,'System32','fsutil.exe'),
    ['reparsepoint','query',entry],{windowsHide:true,timeout:3000});
  const ok=result.status===0&&/0xa0000003\b/i.test(result.stdout.toString().replaceAll('\0','').split(/\r?\n/)[0]);
  if(types.size>1024)types.clear();
  if(result.status===0)types.set(id,ok);
  return ok;
}
export function inspectLink(entry,fresh=false){
  const base={entry,id:hash(key(entry)),name:path.basename(entry),target:'',junction:false};
  try{
    directory(ensureLocal(path.dirname(entry)));
    const st=stat(entry);
    if(!st)return {...base,state:'入口缺失'};
    if(!st.isSymbolicLink())return {...base,state:'入口已被占用'};
    const raw=readlinkSync(entry);
    const identity=hash(JSON.stringify([key(entry),raw,String(st.dev),String(st.ino),String(st.ctimeNs)]));
    const target=path.normalize(raw);
    if(!isJunction(entry,identity,fresh)||!/^[a-z]:[\\/]/i.test(raw)||raw.split(/[\\/]/).includes('..')){
      return {...base,identity,target,state:'不支持的链接'};
    }
    const link={...base,identity,target,junction:true};
    if(overlaps(entry,target)||reserved(target))return {...link,state:'目标受保护或循环'};
    try{
      ensureLocal(target);
      if(!stat(target))return {...link,state:'目标失效'};
      directory(target);
      if(!same(realpathSync.native(entry),target))return {...link,state:'目标不一致'};
      return {...link,state:'待授权'};
    }catch{return {...link,state:'目标受限或多层链接'}}
  }catch{return {...base,state:'入口不可用'}}
}
export function disconnect(link){
  const fresh=inspectLink(link.entry,true);
  requireValue(fresh.junction&&fresh.identity===link.identity&&same(fresh.target,link.target),'入口已变化，已取消解除',409);
  // No recursive delete, even for an orphaned junction.
  rmdirSync(link.entry);
}
export function connect(entry,target){
  requireValue(process.platform==='win32'&&!reserved(entry)&&!reserved(target)&&!overlaps(entry,target),'只支持本机 Windows 目录联接');
  directory(ensureLocal(path.dirname(entry)));
  directory(ensureLocal(target));
  requireValue(!stat(entry),'目标已存在，未替换',409);
  symlinkSync(target,entry,'junction');
  const link=inspectLink(entry,true);
  if(link.state!=='待授权'||!same(link.target,target)){
    if(stat(entry)?.isSymbolicLink()&&same(readlinkSync(entry),target))rmdirSync(entry);
    throw Error('Windows 联接验证失败');
  }
  return link;
}
