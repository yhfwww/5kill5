import { lstatSync, realpathSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { metadata,resolveLocal } from './metadata.mjs';
import { inspectOpenCode } from './opencode.mjs';

export class Failure extends Error {
  constructor(message,status=422){super(message);this.status=status}
}
export function requireValue(ok,message,status){
  if(!ok)throw new Failure(message,status);
}
export function field(value,max=256){
  requireValue(typeof value==='string'&&value.trim()&&value.length<=max&&!value.includes('\0'),'必填内容为空或格式不正确');
  return value.trim();
}
export const hash=data=>createHash('sha256').update(data).digest('hex');
export const key=p=>process.platform==='win32'?p.toLowerCase():p;
const localPath=p=>process.platform==='win32'?/^[A-Za-z]:[\\/]/.test(p):path.isAbsolute(p);

export function directory(input){
  const p=field(input,2048);
  requireValue(localPath(p)&&!p.slice(2).includes(':'),'请填写本机绝对目录');
  const normalized=path.resolve(p);
  requireValue(normalized!==path.parse(normalized).root,'请选择具体目录');
  try{
    const real=realpathSync.native(normalized);
    requireValue(key(real)===key(normalized)&&lstatSync(real).isDirectory(),'请选择真实目录，不能使用链接');
    return real;
  }catch(e){
    if(e instanceof Failure)throw e;
    throw new Failure('目录不存在或无法访问');
  }
}
function parts(value){
  if(value==='.'||value==='')return [];
  const result=field(value,2048).split(/[\\/]/);
  for(const part of result){
    requireValue(part&&!/[:<>|"?*\x00-\x1f]|[. ]$/.test(part)&&
      !/^(con|nul|aux|prn|com[1-9]|lpt[1-9])(\.|$)/i.test(part),'仅允许目录内的相对路径');
  }
  return result;
}
// Revalidate the chosen root on each access. Do not follow junctions or symlinks.
function locate(root,relative,dir=false){
  let file=directory(root);
  const segments=parts(relative);
  for(let i=0;i<segments.length;i++){
    file=path.join(file,segments[i]);
    const info=lstatSync(file);
    const isDir=dir||i<segments.length-1;
    requireValue(!info.isSymbolicLink()&&(isDir?info.isDirectory():info.isFile()&&info.nlink===1),
      '不支持链接、特殊文件或错误的路径类型');
  }
  requireValue(segments.length||dir,'请选择项目内的文件');
  requireValue(key(realpathSync.native(file))===key(file),'文件位置已变化');
  return file;
}
export function artifact(root,relative){
  try{
    const segments=parts(relative);
    requireValue(!segments.some(p=>/^(?:\.git|\.codex|\.dsh|\.opencode|\.claude|\.agents|\.ssh|\.env(?:\..*)?)$/i.test(p)),
      '请勿提交工具配置或私密文件');
    const file=locate(root,relative);
    requireValue(lstatSync(file).size<=32*1024*1024,'当前仅支持 32 MiB 以内的产物');
    const data=readFileSync(file);
    return {path:file,size:data.length,digest:hash(data)};
  }catch(e){
    if(e instanceof Failure)throw e;
    throw new Failure('产物文件不可访问，请检查相对路径或重新上报');
  }
}

export function textFile(root,relative){
  const file=locate(root,relative);
  requireValue(lstatSync(file).size<=512*1024,'预览上限为 512 KiB');
  const bytes=readFileSync(file);
  return {path:file,text:new TextDecoder('utf-8',{fatal:true}).decode(bytes),digest:hash(bytes)};
}
const explanation=e=>e instanceof Failure?e.message:'无法读取或文件编码不支持';
const reader={locate,textFile,identify:file=>hash(key(file)),explanation};
function inspect(root,dirs,kind,global,scope='all',source='user'){
  const rules=[],skills=[],warnings=[],locations=[];
  const codex=kind==='codex';
  for(const dir of dirs){
    const names=scope==='skills'?[]:codex?['AGENTS.override.md','AGENTS.md']:
      global?['AGENTS.md']:['AGENTS.md','CLAUDE.md','AGENTS.local.md','CLAUDE.local.md'];
    for(const name of names){
      const relative=path.join(dir,name);
      try{
        const entry=textFile(root,relative);
        if(!entry.text.trim()&&name!=='AGENTS.md')continue;
        if(name==='AGENTS.md'||name==='AGENTS.override.md')entry.ruleId=hash(key(entry.path));
        rules.push(entry);
        if(codex)break;
      }catch(e){if(e.code!=='ENOENT')warnings.push(relative+' · '+explanation(e))}
    }
    if(scope==='rules')continue;
    const folders=global?[source==='custom'?'.':'skills']:codex?['.agents/skills']:dir==='.'?['.dsh/skills','.agents/skills']:[];
    for(const folder of folders){
      const relative=path.join(dir,folder);
      const [label,rank]=global?
        source==='custom'?['自定义',300]:source==='shared'?['用户共享',500]:[codex?'Codex 登记目录':'DSH 全局',400]:
        folder.startsWith('.dsh')?['DSH 项目',100]:['项目共享',200];
      const location={path:path.join(root,relative),state:'未找到',source:label,rank:codex?null:rank,links:[]};
      locations.push(location);
      let entries;
      try{
        entries=readdirSync(locate(root,relative,true),{withFileTypes:true});
        location.state='已检查';
      }catch(e){
        if(e.code!=='ENOENT')location.state=explanation(e);
        continue;
      }
      const found=[];
      for(const item of entries){
        if(item.name.startsWith('.'))continue;
        if(item.isSymbolicLink()){location.links.push(item.name);continue}
        const part=item.isDirectory()?path.join(item.name,'SKILL.md'):
          !codex&&item.isFile()&&/\.md$/i.test(item.name)?item.name:null;
        if(!part)continue;
        try{
          const file=textFile(root,path.join(relative,part));
          const info=metadata(file.text,item.name.replace(/\.md$/i,''),kind);
          found.push({...file,...info,live:hash(key(file.path)),source:label,rank:location.rank,layout:item.isDirectory()?'bundle':'flat'});
        }catch(e){
          if(e.code!=='ENOENT'){
            warnings.push(part+' · '+explanation(e));
            if(!codex)location.state='来源异常';
          }
        }
      }
      for(const s of found)skills.push({...s,incomplete:location.state==='来源异常'});
    }
  }
  return {rules,skills:resolveLocal(skills,kind),locations,warnings};
}
export function dshRoot(project,cwd='.'){
  const segments=parts(cwd);
  const active=locate(project.root_path,cwd,true);
  for(let n=segments.length;n>=0;n--){
    const dir=path.join(project.root_path,...segments.slice(0,n));
    if(lstatSync(path.join(dir,'.git'),{throwIfNoEntry:false}))return dir;
  }
  return active;
}
export function projectFiles(project,kind,cwd='.',scope='all'){
  requireValue(['skills','rules','all'].includes(scope),'未知读取范围');
  const dirs=['.'];
  for(const part of parts(cwd))dirs.push(path.join(dirs.at(-1),part));
  try{locate(project.root_path,cwd,true)}catch{throw new Failure('工作目录无效或不可读')}
  if(kind==='opencode')return inspectOpenCode({project,dirs,scope},reader);
  if(kind!=='dsh'||scope==='rules')return inspect(project.root_path,dirs,kind,false,scope);
  const result=inspect(dshRoot(project,cwd),['.'],kind,false,'skills');
  if(scope==='all'){
    const rules=inspect(project.root_path,dirs,kind,false,'rules');
    result.rules=rules.rules;
    result.warnings.push(...rules.warnings);
  }
  return result;
}
export function globalFiles(agent,scope='all'){
  if(agent.kind==='opencode')return inspectOpenCode({agent,scope},reader);
  const view=inspect(agent.home_key,['.'],agent.kind,true,scope);
  if(agent.shared_path){
    if(scope==='rules'&&agent.kind==='codex')return view;
    const shared=inspect(agent.shared_path,['.'],agent.kind,true,agent.kind==='codex'?'skills':scope,'shared');
    for(const k of ['locations','warnings','skills'])view[k].push(...shared[k]);
    if(agent.kind==='dsh')view.rules.push(...shared.rules);
  }
  if(scope!=='rules'){
    for(const folder of JSON.parse(agent.skill_dirs||'[]')){
      const extra=inspect(folder,['.'],agent.kind,true,'skills','custom');
      for(const k of ['locations','warnings','skills'])view[k].push(...extra[k]);
    }
    view.skills=resolveLocal([...new Map(view.skills.map(s=>[key(s.path),s])).values()],agent.kind);
  }
  return view;
}
