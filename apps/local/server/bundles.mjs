import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstatSync,readFileSync,readdirSync,writeFileSync,mkdirSync,renameSync,
  rmSync,copyFileSync,constants,unlinkSync } from 'node:fs';
import { field,hash,key,directory,requireValue,Failure } from './files.mjs';

const limit=64*1024*1024;
const stat=file=>lstatSync(file,{throwIfNoEntry:false});
export function segment(name){
  requireValue(typeof name==='string'&&name.length&&name.length<=240&&
    !/[/\\:<>|"?*\x00-\x1f]|[. ]$/.test(name)&&
    !/^(con|nul|aux|prn|com[1-9]|lpt[1-9])(\.|$)/i.test(name),'包内路径无效或使用了系统保留名称');
  return name;
}
function safeEntry(entry){
  const parts=entry.split('/');
  requireValue(parts.length<=32,'技能目录层数过多');
  for(const item of parts){
    segment(item);
    requireValue(!/^(\.git|\.env(?:\..*)?|\.ssh|\.aws|\.npmrc|\.5kill5-.*)$/i.test(item),
      '包含配置、备份或敏感文件，未收藏，请检查 '+entry);
  }
}
export function manifest(layout,entries){
  const seen=new Set();
  let bytes=0,files=0;
  const rows=[];
  requireValue(entries.length<=4096,'每个技能最多 4096 个条目');
  for(const {entry,contents} of entries){
    safeEntry(entry);
    const name=entry.toLowerCase();
    requireValue(!seen.has(name),'包内路径大小写冲突');
    seen.add(name);
    if(contents!==null){bytes+=contents.length;files++}
    rows.push([entry,contents===null?null:hash(contents)]);
  }
  requireValue(bytes<=limit,'单个技能超过 64 MiB');
  requireValue(entries.some(e=>e.entry==='SKILL.md'&&e.contents!==null)&&
    (layout==='bundle'||(layout==='flat'&&entries.length===1)),'无效的技能入口');
  rows.sort(([a],[b])=>a<b?-1:a>b?1:0);
  return {id:hash(JSON.stringify([layout,rows])),layout,bytes,files,entries};
}
export function readBundle(file){
  const entries=[];
  let remaining=limit;
  function visit(base,entry){
    requireValue(entries.length<4096,'技能文件数量超限');
    safeEntry(entry);
    const info=lstatSync(base);
    requireValue(!info.isSymbolicLink(),'无法收藏链接 '+entry);
    if(info.isDirectory()){
      directory(base);
      entries.push({entry,contents:null});
      for(const name of readdirSync(base))visit(path.join(base,name),entry+'/'+name);
    }else{
      requireValue(info.isFile()&&info.nlink===1,'不支持硬链接或特殊文件');
      remaining-=info.size;
      requireValue(remaining>=0,'单个技能超过 64 MiB');
      entries.push({entry,contents:readFileSync(base)});
    }
  }
  const root=directory(path.dirname(file.path));
  if(file.layout==='flat')visit(file.path,'SKILL.md');
  else for(const name of readdirSync(root))visit(path.join(root,name),name);
  const bundle=manifest(file.layout,entries);
  if(file.digest)requireValue(hash(entries.find(e=>e.entry==='SKILL.md').contents)===file.digest,'入口已变化，请刷新',409);
  return {...bundle,name:file.name,version:file.version,description:file.description,origin:file.path};
}

// Validate existing ancestors before allowing creation of missing skill roots.
export function destination(input,store,create=false){
  const raw=field(input,2048);
  requireValue(path.isAbsolute(raw)&&!raw.split(/[\\/]/).includes('..')&&
    (process.platform!=='win32'||/^[a-z]:[\\/]/i.test(raw)),'请输入本机技能目录的绝对路径');
  const root=path.resolve(raw);
  const base=path.parse(root).root;
  requireValue(root!==base,'不能安装到磁盘根目录');
  const data=key(path.resolve(store)),dest=key(root);
  requireValue(data!==dest&&!dest.startsWith(data+path.sep)&&!data.startsWith(dest+path.sep),'目标不能与工作台数据目录重叠');
  return ensureLocal(root,create);
}
export function ensureLocal(root,create=false){
  const base=path.parse(root).root;
  requireValue(root!==base&&path.isAbsolute(root)&&(process.platform!=='win32'||/^[a-z]:[\\/]/i.test(root)),'只允许本机目录');
  let cursor=base;
  for(const part of root.slice(base.length).split(path.sep)){
    cursor=path.join(cursor,segment(part));
    const info=stat(cursor);
    if(info)requireValue(info.isDirectory()&&!info.isSymbolicLink(),'目录不可用或包含链接');
    else if(create)mkdirSync(cursor);
  }
  return root;
}
export function installPath(root,bundle){
  requireValue(!bundle.name.startsWith('.'),'不能安装为隐藏技能');
  return path.join(root,segment(bundle.name+(bundle.layout==='flat'?'.md':'')));
}
export function inspectTarget(root,bundle){
  const target=installPath(root,bundle);
  const info=stat(target);
  if(!info){
    const alt=path.join(root,bundle.name+(bundle.layout==='flat'?'':'.md'));
    return {target,status:stat(alt)?'同名冲突':'待安装'};
  }
  if(!info.isSymbolicLink()&&(bundle.layout==='flat'?info.isFile():info.isDirectory())){
    try{
      const other=readBundle({layout:bundle.layout,path:bundle.layout==='flat'?target:path.join(target,'SKILL.md')});
      if(other.id===bundle.id)return {target,status:'内容相同'};
    }catch{/* An unreadable or unrelated destination is always a conflict. */}
  }
  return {target,status:'同名冲突'};
}
export function publish(root,bundle){
  const target=installPath(root,bundle);
  const stage=path.join(root,'.5kill5-stage-'+randomUUID());
  requireValue(!stat(target),'目标已经存在，未覆盖',409);
  mkdirSync(stage);
  try{
    for(const {entry,contents} of bundle.entries){
      safeEntry(entry);
      const file=path.join(stage,...entry.split('/'));
      mkdirSync(contents===null?file:path.dirname(file),{recursive:true});
      if(contents!==null)writeFileSync(file,contents,{flag:'wx',flush:true});
    }
    const source=path.join(stage,'SKILL.md');
    requireValue(readBundle({layout:bundle.layout,path:source}).id===bundle.id,'暂存内容核对失败');
    requireValue(!stat(target),'目标已经存在，未覆盖',409);
    if(bundle.layout==='flat')copyFileSync(source,target,constants.COPYFILE_EXCL);
    else renameSync(stage,target);
    return target;
  }finally{
    if(stat(stage)&&path.dirname(stage)===root&&key(directory(stage))===key(stage)){
      rmSync(stage,{recursive:true,force:true});
    }
  }
}

// The caller has already committed an independent, byte-verified copy in the library.
export function uninstall(file,bundle){
  const source=file.layout==='flat'?file.path:path.dirname(file.path);
  const root=directory(path.dirname(source));
  requireValue(path.dirname(source)===root&&readBundle(file).id===bundle.id,'原技能已变化，未卸载',409);
  const quarantine=path.join(root,'.5kill5-removed-'+randomUUID());
  renameSync(source,quarantine);
  try{
    const check=readBundle({layout:file.layout,path:file.layout==='flat'?quarantine:path.join(quarantine,'SKILL.md')});
    requireValue(check.id===bundle.id,'卸载时文件有变化，已停止',409);
  }catch(e){
    if(!stat(source))renameSync(quarantine,source);
    throw e;
  }
  try{
    if(file.layout==='flat')unlinkSync(quarantine);
    else if(path.dirname(quarantine)===root&&directory(quarantine)===quarantine)rmSync(quarantine,{recursive:true});
  }catch{throw new Failure('已保留收藏，但未能清理暂存目录 '+quarantine)}
}
