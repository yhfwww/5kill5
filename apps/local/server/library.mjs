import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { key,field,hash,globalFiles,projectFiles,requireValue,Failure,directory } from './files.mjs';
import { resolveLocal,metadata } from './metadata.mjs';
import { transaction } from './storage.mjs';
import { createHub } from './hub.mjs';
import { manifest,inspectTarget,destination,publish,uninstall } from './bundles.mjs';

function summary(bundle){
  const {entries,...info}=bundle;
  return info;
}
function protectedPath(file){
  return /(?:^|[\\/])(?:\.system|app\.asar(?:\.unpacked)?|plugins[\\/]cache)(?:[\\/]|$)/i.test(file);
}
function contains(parent,child){
  const rel=path.relative(key(parent),key(child));
  return !rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));
}
function ids(list){
  requireValue(Array.isArray(list)&&list.length>0&&list.length<=100,'请选择 1 至 100 个技能');
  return [...new Set(list.map(s=>field(s,64)))];
}

export function skillLibrary(db,dir,{agent,project,binding}){
  const plans=new Map();
  const hub=createHub(db,dir,{keep,load,savedId,inventory});
  const globalView=(a,scope)=>hub.enrich(globalFiles(a,scope),a.kind);
  const localView=(p,kind,cwd,scope)=>hub.enrich(projectFiles(p,kind,cwd,scope),kind);
  // v3 used only the content hash. In OpenCode identical bytes can define different IDs.
  const namedId=(digest,name)=>hash(JSON.stringify([digest,name]));
  function savedId({id,name}){
    return db.prepare('SELECT 1 FROM saved_skills WHERE id=? AND name=?').get(id,name)?id:namedId(id,name);
  }
  function saved(){
    return db.prepare('SELECT *,file_count AS files FROM saved_skills ORDER BY created_at DESC,rowid DESC').all();
  }
  function groups(){
    return db.prepare('SELECT * FROM saved_groups ORDER BY updated_at DESC').all().map(g=>({...g,
      members:db.prepare('SELECT skill_id FROM saved_members WHERE group_id=? ORDER BY ordinal').all(g.id).map(r=>r.skill_id)}));
  }
  function load(id){
    const info=db.prepare('SELECT * FROM saved_skills WHERE id=?').get(field(id));
    requireValue(info,'此收藏版本已不存在',404);
    const entries=db.prepare('SELECT entry,contents FROM saved_files WHERE skill_id=? ORDER BY entry').all(id);
    const bundle=manifest(info.layout,entries);
    requireValue(bundle.id===id||namedId(bundle.id,info.name)===id,'收藏完整性校验失败，已停止安装',409);
    return {...info,...bundle};
  }
  function keep(bundle){
    const {name,version,description,layout,origin,bytes,files,entries}=bundle;
    const id=savedId(bundle);
    const result=db.prepare('INSERT INTO saved_skills(id,name,version,description,layout,origin,bytes,file_count) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING')
      .run(id,name,version,description,layout,origin,bytes,files);
    if(result.changes){
      const save=db.prepare('INSERT INTO saved_files VALUES(?,?,?)');
      for(const entry of entries)save.run(id,entry.entry,entry.contents);
    }
    load(id);
  }
  function group(data){
    const id=data.id?field(data.id):uuid(),name=field(data.name,100);
    const members=ids(data.members);
    const rows=saved().filter(r=>members.includes(r.id));
    requireValue(rows.length===members.length,'收藏变化，请刷新',409);
    requireValue(new Set(rows.map(r=>r.name.toLowerCase())).size===rows.length,'每个组合内同名技能只能选一个版本');
    requireValue(!db.prepare('SELECT 1 FROM saved_groups WHERE name=? AND id<>?').get(name,id),'组合名称已存在',409);
    return transaction(db,()=>{
      if(data.id){
        requireValue(db.prepare('UPDATE saved_groups SET name=?,updated_at=unixepoch() WHERE id=?').run(name,id).changes,'组合不存在',404);
        db.prepare('DELETE FROM saved_members WHERE group_id=?').run(id);
      }else db.prepare('INSERT INTO saved_groups(id,name) VALUES(?,?)').run(id,name);
      const add=db.prepare('INSERT INTO saved_members VALUES(?,?,?)');
      members.forEach((member,i)=>add.run(id,member,i));
      return {id};
    });
  }
  function remove(data){
    requireValue(data.confirmed===true,'请先确认移除');
    const id=field(data.id);
    if(data.kind==='group')db.prepare('DELETE FROM saved_groups WHERE id=?').run(id);
    else{
      requireValue(data.kind==='favorite','请指定移除类型');
      requireValue(!db.prepare('SELECT 1 FROM saved_members WHERE skill_id=?').get(id),'该版本仍在组合中，请先修改组合',409);
      requireValue(!db.prepare('SELECT 1 FROM hub_packs WHERE saved_id=?').get(id),'公共库仍在使用此版本，无法移除',409);
      db.prepare('DELETE FROM saved_skills WHERE id=?').run(id);
    }
    return {};
  }
  // An inventory entry refers to one physical path even when several agents see it.
  function inventory(filter={}){
    const all=new Map(),locations=[],warnings=[],targets=[],links=[];
    const add=(data,a,p,b)=>{
      const label=a.name+(p?' · '+p.name:'');
      for(const link of data.links)links.push({link,label,context:{agent:a.id,binding:b?.id,cwd:filter.cwd||'.'}});
      for(const warning of data.warnings)warnings.push(label+' · '+warning);
      for(const loc of data.locations){
        const ref={agent:a.id,binding:b?.id,cwd:filter.cwd||'.',root:hash(key(loc.path))};
        const info={...loc,ref,label,kind:a.kind,project:p?.id};
        locations.push(info);
        if(!loc.source.includes('自定义')||loc.state==='已检查')targets.push(info);
      }
      for(const file of data.skills){
        const live=file.live;
        const {text,...fields}=file;
        const row=all.get(live)||{...fields,live,consumers:[]};
        if(a.kind==='opencode')Object.assign(row,fields);
        row.consumers.push({label,kind:a.kind,agent:a.id,project:p?.id,source:file.source,name:file.name,displayName:file.displayName,
          rank:file.rank,status:file.status,issues:file.issues,model:file.model,user:file.user});
        all.set(live,row);
      }
    };
    for(const a of db.prepare('SELECT * FROM agents WHERE active=1').all()){
      if(filter.agent&&a.id!==filter.agent)continue;
      const global=globalView(a,'skills');
      add(global,a);
      for(const b of db.prepare('SELECT * FROM active_bindings WHERE agent_id=?').all(a.id)){
        if(filter.binding&&filter.binding!==b.id)continue;
        const p=project(b.project_id);
        try{
          const local=localView(p,a.kind,filter.cwd||'.','skills');
          resolveLocal([...local.skills,...global.skills.map(s=>({...s}))],a.kind);
          add(local,a,p,b);
        }catch(e){warnings.push(a.name+' · '+p.name+' · '+e.message)}
      }
    }
    return {rows:[...all.values()],locations,targets,warnings,links:hub.allLinks(links,locations),runtime:{verified:false}};
  }
  function entry(data){
    const bundle=data.live?hub.read(requireLive(inventory(data.context||{}),data.live)):data.hub?hub.bundle(data.hub):load(data.id);
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bundle.entries.find(e=>e.entry==='SKILL.md').contents);
    return {...summary(bundle),id:data.live||data.hub?savedId(bundle):data.id,text,entries:bundle.entries.map(e=>({name:e.entry,size:e.contents?.length??null}))};
  }
  function requireLive(scan,id){
    const file=scan.rows.find(f=>f.live===id);
    requireValue(file,'技能已移除或不再授权，请刷新',409);
    return file;
  }
  function targetInfo(data){
    if(data.custom){
      const path=destination(data.custom,dir);
      requireValue(!protectedPath(path),'系统或插件托管目录只读');
      return {path,label:'自定义目录 · 兼容性待验证'};
    }
    const ref=data.target;
    requireValue(ref?.agent&&ref.root,'请选择目标目录');
    const a=agent(ref.agent);
    if(ref.binding)requireValue(binding(ref.binding).agent_id===a.id,'项目关联已变化',409);
    const {targets,rows}=inventory(ref);
    const found=targets.find(t=>t.ref.root===ref.root&&t.ref.binding===ref.binding);
    requireValue(found,'安装目录已变化或不再授权',409);
    if(!ref.binding)directory(found.source==='用户共享'?a.shared_path:found.source==='Claude 兼容'?a.claude_path:
      found.source==='自定义'?found.path:a.home_key);
    requireValue(!protectedPath(found.path),'系统或插件托管目录只读');
    const existing=a.kind==='opencode'?rows.filter(row=>contains(found.path,row.path)).map(row=>({name:row.name,path:row.path})):[];
    return {...found,path:destination(found.path,dir),existing};
  }

  function prepare(data){
    const {operation}=data;
    requireValue(['collect','install','uninstall'].includes(operation),'未知技能操作');
    if(data.targets){
      requireValue(operation==='install'&&Array.isArray(data.targets)&&data.targets.length&&data.targets.length<=10,'请选择 1 到 10 个安装位置');
      const used=new Set(),rows=[];
      let bytes=0;
      for(const ref of data.targets){
        const part=prepare({...data,targets:null,custom:null,target:ref});
        if(used.has(key(part.target.path)))continue;
        used.add(key(part.target.path));
        for(const row of part.rows){
          bytes+=row.bundle.bytes;
          requireValue(bytes<=128*1024*1024,'批量安装请分批处理');
          rows.push({...row,target:part.target,info:{...row.info,destination:part.target.label}});
        }
      }
      return {rows};
    }
    requireValue([data.live,data.saved,data.hub].filter(Boolean).length===1,'请选择一种来源');
    const fromLive=!!data.live;
    requireValue(fromLive||operation==='install'||data.hub&&operation==='collect','请选择已安装技能');
    const scan=fromLive?inventory(operation==='uninstall'?{}:data.context||{}):null;
    const list=ids(data.live||data.saved||data.hub);
    const target=operation==='install'?targetInfo(data):null;
    if(target)hub.writable(target.path);
    const seen=new Set();
    let total=0;
    const rows=list.map(source=>{
      const file=fromLive?requireLive(scan,source):null;
      if(file)requireValue(!protectedPath(file.path),'系统或插件托管技能只读');
      const bundle=file?hub.read(file):data.hub?hub.bundle(source):load(source);
      total+=bundle.bytes;
      requireValue(total<=128*1024*1024,'请分批处理，单次上限 128 MiB');
      const info={...summary(bundle),source,link:file?.link,consumers:file?.consumers||[]};
      if(operation==='collect'){
        info.id=savedId(bundle);
        const exists=db.prepare('SELECT 1 FROM saved_skills WHERE id=?').get(info.id);
        info.status=exists||seen.has(info.id)?'已收藏':'待收藏';
        seen.add(info.id);
      }else if(operation==='uninstall'){
        if(file.link){
          info.status='待解除联接';
          return {info,bundle,file};
        }
        info.status='待卸载';
        const packRoot=file.layout==='bundle'?path.dirname(file.path):file.path;
        hub.protect(packRoot,scan);
        const protectedRoots=[path.resolve(dir),...scan.locations.map(l=>l.path),
          ...db.prepare('SELECT root_path FROM projects').all().map(p=>p.root_path),
          ...db.prepare('SELECT home_key,shared_path,claude_path FROM agents').all().flatMap(a=>[a.home_key,a.shared_path,a.claude_path].filter(Boolean))];
        requireValue(!protectedRoots.some(root=>contains(packRoot,root)),'技能包含已登记目录或工作台数据，禁止卸载');
      }else{
        if(!file&&!data.hub)info.id=source;
        if(target.kind==='opencode'){
          bundle.name=bundle.layout==='flat'?path.basename(bundle.origin).replace(/\.md$/i,''):path.basename(path.dirname(bundle.origin));
          info.name=bundle.name;
        }
        const name=bundle.name.toLowerCase();
        if(file?.layout==='bundle')requireValue(!contains(path.dirname(file.path),target.path),'不能将技能复制到自身内部');
        requireValue(!seen.has(name),'同名技能请只选择一个版本');
        seen.add(name);
        Object.assign(info,inspectTarget(target.path,bundle));
        if(info.status==='待安装'){
          hub.writable(info.target);
          if(hub.recorded(info.target))info.status='已有联接记录，请先在技能来源中修复或移除记录';
        }
        const collision=target.existing?.find(entry=>entry.name===bundle.name);
        if(collision&&info.status==='待安装'){
          info.status='同名冲突';
          info.target=collision.path;
        }
        if(target.kind){
          const entry=bundle.entries.find(e=>e.entry==='SKILL.md');
          const checks=metadata(new TextDecoder().decode(entry.contents),bundle.name,target.kind);
          if(checks.issues.length||target.kind==='codex'&&bundle.layout==='flat')info.status='格式不兼容';
        }
      }
      if(operation==='install'&&data.mode&&data.mode!=='copy'&&info.status==='待安装'){
        requireValue(process.platform==='win32'&&target.ref,'共享安装仅支持 Windows 已登记目录');
        if(bundle.layout!=='bundle')info.status='单文件请独立安装';
        else{
          if(data.mode==='external')requireValue(data.hub,'请从外部库选择原包');
          const s=hub.describe(bundle,data.mode);
          info.shared=s;
          if(s.baseline&&(s.prior!==bundle.id||s.baseline!==bundle.id))info.status='公共版本冲突';
        }
      }
      return {info,bundle,file};
    });
    if(target)delete target.existing;
    return {rows,target};
  }
  function plan(data){
    const {rows,target}=prepare(data);
    const preview={operation:data.operation,target,items:rows.map(r=>r.info)};
    const planId=uuid();
    for(const [id,p] of plans)if(p.expires<Date.now())plans.delete(id);
    if(plans.size>=32)plans.delete(plans.keys().next().value);
    plans.set(planId,{data,signature:JSON.stringify(preview),expires:Date.now()+600000});
    return {...preview,planId};
  }
  function apply({planId,confirmed}){
    const pending=plans.get(planId);
    requireValue(confirmed===true&&pending&&pending.expires>Date.now(),'请重新预览并确认',409);
    plans.delete(planId);
    const {data}=pending;
    const {rows,target}=prepare(data);
    const {operation}=data;
    requireValue(pending.signature===JSON.stringify({operation,target,items:rows.map(r=>r.info)}),'来源或目标已变化，未执行，请重新预览',409);
    const tasks=rows.filter(r=>r.info.status.startsWith('待'));
    if(operation==='collect'||operation==='uninstall')transaction(db,()=>{
      for(const row of tasks)if(operation==='collect'||!row.file.link)keep(row.bundle);
    });
    const results=[];
    for(const {bundle,info,file,target:dest=target} of tasks){
      try{
        if(operation==='install'){
          const root=destination(dest.path,dir,true);
          if(info.shared)hub.install(info.target,bundle,info.shared,dest.ref);
          else publish(root,bundle);
        }
        if(operation==='uninstall'){
          if(file.link)hub.detach(file.link);
          else uninstall(file,bundle);
        }
        results.push({name:info.name,ok:true});
      }catch(error){
        results.push({name:info.name,ok:false,message:error instanceof Failure?error.message:'文件操作失败，请检查权限及目录占用'});
      }
    }
    return {results,skipped:rows.length-tasks.length};
  }
  function handle(op,data={}){
    try{
      switch(op){
        case 'hubList':case 'hubPlan':case 'hubApply':return hub.handle(op,data);
        case 'library':return {saved:saved(),groups:groups()};
        case 'catalog':return inventory(data);
        case 'skillDetails':return entry(data);
        case 'skillPlan':return plan(data);
        case 'skillApply':return apply(data);
        case 'saveGroup':return group(data);
        case 'removeSaved':return remove(data);
        default:throw new Failure('未知技能操作');
      }
    }catch(e){
      if(e instanceof Failure)throw e;
      if(e.code?.startsWith('E')&&!e.code.startsWith('ERR_'))throw new Failure('无法访问技能文件或目标目录，请刷新并检查权限');
      throw e;
    }
  }
  return Object.assign(handle,{globalView,localView});
}
