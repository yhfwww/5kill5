import fs from 'node:fs';
import path from 'node:path';
import {parse} from 'yaml';
import {directory,key,hash,Failure,requireValue as check} from './files.mjs';
import {validName,maxFiles,maxBytes,screen,safeName,manifest,unpack,fingerprint} from './plugin-archive.mjs';

const info=f=>fs.lstatSync(f,{throwIfNoEntry:false});
const ignored=new Set(['node_modules','.git','.svn','.hg','.pnpm-store']);
export function checkedRead(file,limit=maxBytes,installed=false){
  const st=info(file);
  check(st?.isFile()&&(installed||st.nlink===1)&&st.size<=limit&&key(fs.realpathSync.native(file))===key(file),'文件缺失、过大或路径不受支持');
  const fd=fs.openSync(file,'r');
  try{
    const verify=()=>{
      const curr=fs.fstatSync(fd);
      check(curr.isFile()&&curr.dev===st.dev&&curr.ino===st.ino&&curr.size===st.size&&curr.mtimeMs===st.mtimeMs&&
        key(fs.realpathSync.native(file))===key(file),'来源在读取时发生变化，请刷新');
    };
    verify();
    const data=Buffer.alloc(st.size);
    let offset=0;
    while(offset<data.length){
      const n=fs.readSync(fd,data,offset,data.length-offset);
      check(n>0,'来源读取中断');offset+=n;
    }
    verify();return data;
  }finally{fs.closeSync(fd)}
}
function collect(root,installed){
  const files=new Map();
  let remaining=maxBytes,count=0;
  function walk(dir,prefix){
    directory(dir);
    for(const item of fs.readdirSync(dir,{withFileTypes:true})){
      if(ignored.has(item.name.toLowerCase()))continue;
      const name=safeName(prefix+item.name),file=path.join(dir,item.name);
      check(!item.isSymbolicLink()&&++count<=maxFiles,'插件目录含链接或文件过多');
      if(item.isDirectory()){walk(file,name+'/');continue}
      const data=checkedRead(file,remaining,installed);
      remaining-=data.length;screen(data);files.set(name,data);
    }
  }
  walk(root,'');return files;
}
export function localSource(input){
  check(typeof input==='string'&&path.isAbsolute(input)&&!input.startsWith('\\\\'),'请填写本机绝对路径');
  const file=path.resolve(input);
  if(/\.(?:tgz|tar\.gz)$/i.test(file)){
    directory(path.dirname(file));
    const original=checkedRead(file);
    return {file,original,files:unpack(original),source:'本地原包'};
  }
  return {file,files:collect(directory(file),false),source:'开发目录',dev:true};
}
function localRef(dir,spec){
  const raw=spec.slice(5);
  if(!raw||/^(?:[\\/]{2}|~|[a-z]+:\/\/)/i.test(raw)||raw.includes('\0'))return null;
  const abs=path.resolve(dir,raw);
  return /^[a-z]:[\\/]/i.test(abs)||abs.startsWith('/')?abs:null;
}
function lockFor(dir){
  try{
    const lock=parse(checkedRead(path.join(dir,'pnpm-lock.yaml'),4*1024*1024).toString(),{maxAliasCount:0,logLevel:'silent'});
    return (name,spec)=>{
      const dep=lock?.importers?.['.']?.dependencies?.[name];
      if(dep?.specifier!==spec||typeof dep.version!=='string')return null;
      const version=dep.version.split('(')[0];
      const value=lock?.packages?.[name+'@'+version]?.resolution?.integrity;
      return typeof value==='string'&&/^sha512-[a-zA-Z0-9+/]{86}==$/.test(value)?value:null;
    };
  }catch{return ()=>null}
}
export const profileOK=s=>typeof s==='string'&&/^[\w-][\w.-]{0,99}$/.test(s)&&s.toLowerCase()!=='node_modules'&&!s.endsWith('.');
function installedDir(dir,name){
  const modules=directory(path.join(dir,'node_modules'));
  if(name.startsWith('@'))directory(path.join(modules,name.split('/')[0]));
  const slot=path.join(modules,name);
  if(!info(slot)?.isSymbolicLink())return directory(slot);
  const target=fs.realpathSync.native(slot);
  check(key(target).startsWith(key(path.join(modules,'.pnpm'))+path.sep)&&
    key(target).endsWith(path.sep+key(path.join('node_modules',name))),'外部链接请通过添加本地插件授权');
  return directory(target);
}
function classify(spec){
  if(spec.startsWith('link:'))return '本地链接';
  if(spec.startsWith('file:'))return '本地安装';
  if(/^(?:git|github|gitlab|bitbucket)|\.git(?:#|$)/i.test(spec))return 'Git';
  return spec.includes('://')?'远程包':'注册表';
}
// Keep the repository and immutable revision when known, never URL auth,
// queries, installation paths, branch names or arbitrary dependency strings.
export function gitReference(spec){
  if(typeof spec!=='string'||spec.length>1024)return null;
  const [raw,revision]=spec.split('#');
  const url=raw.replace(/^git\+/,'').replace(/^github:/,'https://github.com/').replace(/^git@([\w.-]+):/,'https://$1/');
  try{
    const u=new URL(url);
    if(!['https:','ssh:'].includes(u.protocol)||!/^\/[\w.-]+(?:\/[\w.-]+)+$/.test(u.pathname))return null;
    return u.protocol+'//'+u.host+u.pathname+(/^[a-f0-9]{40}$/i.test(revision)?'#'+revision:'');
  }catch{return null}
}
export function describe(item){
  const meta=manifest(item.files);
  check(!item.name||meta.name===item.name,'安装清单与包名不一致');
  const pkg=JSON.parse(item.files.get('package.json'));
  const reference=item.reference||gitReference(pkg.repository?.url||pkg.repository);
  return {...item,...meta,reference,content:fingerprint(item.files)};
}
export function discover(a,paths,only,project=x=>x){
  const rows=[],warnings=[],manual=new Map(paths.map(p=>[key(p),p])),seen=new Set();
  function add(item){
    try{rows.push(project(describe(item)))}
    catch(err){warnings.push((item.name||'本地包')+' · '+(err instanceof Failure?err.message:'无效的插件文件'))}
  }
  const root=path.join(a.home_key,'profiles');
  let profiles=[];
  try{
    directory(a.home_key);
    if(info(root))profiles=fs.readdirSync(directory(root),{withFileTypes:true}).filter(e=>e.isDirectory()&&profileOK(e.name)&&(!only||only.profile===e.name));
  }catch{warnings.push('无法读取 DSH 安装位置')}
  for(const {name:profile} of profiles){
    try{
      const dir=directory(path.join(root,profile));
      const pj=JSON.parse(checkedRead(path.join(dir,'package.json'),1024*1024).toString());
      const selected=pj.dsh?.profile?.bundles;
      if(!Array.isArray(selected))continue;
      const sri=lockFor(dir);
      for(const [name,spec] of Object.entries(pj.dependencies||{})){
        if(!validName(name)||typeof spec!=='string'||(only&&name!==only.name))continue;
        const row={name,profile,selected:selected.includes(name),source:classify(spec),sri:sri(name,spec),specHash:hash(spec)};
        if(row.source==='Git')row.reference=gitReference(spec);
        const ref=/^(?:file|link):/.test(spec)?localRef(dir,spec):null;
        const approved=ref&&manual.get(key(ref));
        try{
          if(spec.startsWith('link:')){
            if(!approved){rows.push({...row,blocked:'请确认开发目录',ref});continue}
            seen.add(key(approved));const src=localSource(approved);
            check(src.dev&&key(fs.realpathSync.native(path.join(dir,'node_modules',name)))===key(approved),'开发链接与已授权目录不一致');
            add({...row,...src});continue;
          }
          const slot=installedDir(dir,name);
          const pkg=JSON.parse(checkedRead(path.join(slot,'package.json'),512*1024,true).toString());
          if(!pkg.dsh?.bundle?.patch)continue;
          const files=collect(slot,true);
          let original;
          if(approved&&/\.(?:tgz|tar\.gz)$/i.test(approved)){
            seen.add(key(approved));
            try{
              const src=localSource(approved);
              if(fingerprint(src.files)===fingerprint(files))original=src.original;
              else warnings.push(name+' · 原件与安装内容不同，仅可重封当前文件');
            }catch{warnings.push(name+' · 原始文件不可读，可重封安装目录')}
          }
          add({...row,files,original,ref:!approved?ref:null});
        }catch(err){
          if(row.selected)rows.push({...row,blocked:err instanceof Failure?err.message:'无法读取已安装文件',ref});
        }
      }
    }catch{warnings.push(profile+' · 配置不可用')}
  }
  if(!only)for(const file of paths){
    if(seen.has(key(file)))continue;
    try{add({...localSource(file),profile:'本地',selected:null})}
    catch(err){warnings.push('本地来源失联或无法读取 · '+(err instanceof Failure?err.message:'请核实原文件'))}
  }
  return {rows,warnings};
}
