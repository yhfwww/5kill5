import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {readdirSync,renameSync,symlinkSync} from 'node:fs';
import {directory,key,hash,requireValue,Failure,textFile} from './files.mjs';
import {ensureLocal,segment,readBundle,publish,uninstall} from './bundles.mjs';
import {metadata,resolveLocal} from './metadata.mjs';
import {inspectLink,connect,disconnect,inside,overlaps,same,stat,reserved} from './junctions.mjs';
import {transaction} from './storage.mjs';

const {join,dirname,basename}=path;
const fail=(message)=>{throw new Failure(message,409)};

const folder=(file)=>dirname(file.path);
const sourceId=target=>hash(key(target));

function skill(target,name,kind='opencode'){
  const entry=textFile(directory(ensureLocal(target)),'SKILL.md');
  return {...entry,...metadata(entry.text,name,kind),layout:'bundle'};
}
function content(target,name=basename(target)){
  return {...readBundle(skill(target,name)),name};
}
const refsFor=(scan,target)=>scan.links.filter(l=>same(l.target,target)).map(l=>({
  entry:l.entry,identity:l.identity,labels:l.labels,state:l.state
}));
export function createHub(db,dir,{keep,load,savedId,inventory}){
  const store=path.resolve(dir);
  const base=()=>db.prepare('SELECT root FROM hub_settings').get()?.root||join(store,'skills-hub');
  const packs=()=>db.prepare('SELECT * FROM hub_packs ORDER BY slot').all();
  const sources=()=>db.prepare('SELECT * FROM hub_sources ORDER BY root').all();
  const refs=()=>db.prepare('SELECT * FROM hub_refs ORDER BY entry_key').all();
  const pack=slot=>db.prepare('SELECT * FROM hub_packs WHERE slot=?').get(slot);
  const ref=entry=>db.prepare('SELECT * FROM hub_refs WHERE entry_key=?').get(key(entry));
  const location=(slot,root=base())=>{
    const parts=slot.split('/').map(segment);
    requireValue(['active','versions'].includes(parts[0])&&parts.length>=2,'托管位置无效');
    return join(root,...parts);
  };
  function remember(entry,target,mode,slot,context){
    db.prepare('INSERT OR REPLACE INTO hub_refs VALUES(?,?,?,?,?,?)')
      .run(key(entry),entry,target,mode,slot||null,JSON.stringify(context||{}));
  }
  function externalRoot(target){
    return sources().find(s=>same(s.root,dirname(target)));
  }
  function allowedExternal(target){
    return !reserved(target)&&!overlaps(store,target)&&!overlaps(base(),target);
  }
  function linkView(entry){
    const link=inspectLink(entry),known=ref(entry);
    if(known){
      link.mode=known.mode;
      link.expected=known.target;
      link.slot=known.slot;
      if(link.junction&&!same(known.target,link.target))link.state='目标已改变';
    }
    if(link.state!=='待授权')return link;
    const managed=known?.slot&&same(location(known.slot),link.target);
    const source=!basename(link.target).startsWith('.')&&externalRoot(link.target);
    const granted=allowedExternal(link.target)&&(source||known?.mode==='grant');
    if(managed||granted){
      link.state='正常';
      link.mode=known?.mode||'external';
    }
    return link;
  }
  function enrich(view,kind){
    view.links=[];
    for(const loc of view.locations){
      for(const name of loc.links||[]){
        const entry=join(loc.path,name);
        const link=linkView(entry);
        view.links.push(link);
        if(link.state==='正常'){
          try{
            const file=skill(link.target,name,kind);
            const logical=join(entry,'SKILL.md');
            view.skills.push({...file,path:logical,live:hash(key(logical)),link,source:loc.source,rank:loc.rank,
              precedence:loc.precedence,incomplete:loc.state==='来源异常',layout:'bundle'});
          }catch{link.state='缺少或无法读取 SKILL.md'}
        }
        if(link.state!=='正常')view.warnings.push(entry+' · '+link.state+'，请在技能中心查看');
      }
    }
    if(view.links.length){
      view.skills=[...new Map(view.skills.map(s=>[key(s.path),s])).values()];
      resolveLocal(view.skills,kind);
    }
    return view;
  }
  function read(file){
    if(!file.link)return readBundle(file);
    const link=linkView(file.link.entry);
    requireValue(link.state==='正常'&&link.identity===file.link.identity,'联接已变化或未授权',409);
    return readBundle({...file,path:join(link.target,'SKILL.md')});
  }
  function protect(target,scan){
    requireValue(!reserved(target)&&!overlaps(store,target)&&!overlaps(base(),target),'不能直接变更托管目录或受保护路径');
    requireValue(!ref(target),'此处曾有共享入口，请先在技能来源中核对并移除旧记录');
    requireValue(!sources().some(s=>overlaps(s.root,target))&&!refs().some(r=>overlaps(target,r.target))&&
      !scan.links.some(l=>l.target&&overlaps(target,l.target)),'该目录是共享来源，请先解除相关引用或移出来源管理');
  }
  function inspectPack(p,scan){
    const target=location(p.slot);
    const record={...p,id:sourceId(target),target,refs:refsFor(scan,target),state:'正常'};
    try{
      const b=content(target,p.name);
      Object.assign(record,{version:b.version,description:b.description,actual:b.id});
      if(b.id!==p.digest)record.state='内容已变化';
    }catch{record.state='文件缺失或不可用'}
    return record;
  }
  function list(scan=inventory()){
    const items=packs().map(p=>inspectPack(p,scan)),external=sources();
    for(const s of external){
      try{
        directory(ensureLocal(s.root));
        s.state='正常';
        for(const entry of readdirSync(s.root,{withFileTypes:true})){
          if(!entry.isDirectory()||entry.name.startsWith('.')||reserved(entry.name))continue;
          const target=join(s.root,entry.name);
          try{
            const f=skill(target,entry.name);
            items.push({id:sourceId(target),name:entry.name,version:f.version,description:f.description,
              target,source:s.id,mode:'external',state:'正常',refs:refsFor(scan,target)});
          }catch(e){if(e.code!=='ENOENT')s.state='部分文件不可读'}
        }
      }catch{s.state='来源不可用'}
    }
    return {root:base(),external,items,links:scan.links,windows:process.platform==='win32'};
  }
  function item(id,scan){
    const s=list(scan).items.find(s=>s.id===id);
    requireValue(s,'技能来源已变化',409);
    return s;
  }
  function bundle(id){
    const s=item(id);
    return content(s.target,s.name);
  }
  function describe(b,mode){
    requireValue(b.layout==='bundle','单文件技能仅支持独立安装');
    if(mode==='external'){
      const target=dirname(b.origin);
      requireValue(allowedExternal(target)&&externalRoot(target)&&content(target).id===b.id,'请选择已登记的外部技能库中的原包');
      return {target,mode};
    }
    requireValue(['pin','follow'].includes(mode),'无效共享方式');
    const name=segment(b.name);
    requireValue(!name.startsWith('.'),'不能托管隐藏目录');
    const slot=mode==='pin'?'versions/'+b.id+'/'+name:'active/'+name;
    const target=location(slot),known=pack(slot);
    ensureLocal(target);
    const prior=stat(target)?content(target,name).id:null;
    requireValue(!prior||known,'托管位置有未登记文件，不会覆盖');
    return {target,mode,slot,prior,baseline:known?.digest||null};
  }
  function materialize(b,s,replace=false){
    if(s.mode==='external')return;
    if(pack(s.slot)?.digest===b.id&&stat(s.target)&&content(s.target).id===b.id)return;
    requireValue(replace||(!s.prior&&!s.baseline),'公共库版本不同，请先切换版本或选用锁定版本');
    const target=s.target,root=dirname(target);
    ensureLocal(root,true);
    const prior=s.prior?content(target,b.name):null;
    requireValue((prior?.id||null)===s.prior,'托管文件已改变',409);
    keep(b);
    if(prior)keep(prior);
    const id=savedId(b);
    let old;
    if(prior){
      const bin=ensureLocal(join(base(),'recycle',randomUUID()),true);
      old=join(bin,b.name);
      renameSync(target,old);
    }
    try{
      publish(root,b);
      db.prepare(`INSERT INTO hub_packs VALUES(?,?,?,?,?) ON CONFLICT(slot)
        DO UPDATE SET digest=excluded.digest,saved_id=excluded.saved_id`).run(s.slot,b.name,s.mode,id,b.id);
    }catch(e){
      if(old&&!stat(target))renameSync(old,target);
      throw e;
    }
  }
  function install(entry,b,s,ctx){
    writable(entry);
    requireValue(!overlaps(entry,s.target),'入口与原包不能重叠');
    materialize(b,s);
    requireValue(content(s.target).id===b.id,'来源已变化',409);
    const link=connect(entry,s.target);
    try{remember(entry,s.target,s.mode,s.slot,ctx)}catch(e){disconnect(link);throw e}
  }
  function detach(link){
    writable(link.entry);
    disconnect(link);
    db.prepare('DELETE FROM hub_refs WHERE entry_key=?').run(key(link.entry));
  }
  function allLinks(rows,locations){
    const links=new Map();
    for(const {link,label,context} of rows){
      const row=links.get(link.id)||{...link,context,labels:[]};
      row.labels.push(label);
      links.set(link.id,row);
    }
    for(const row of refs()){
      if(links.has(sourceId(row.entry)))continue;
      const loc=locations.find(l=>same(l.path,dirname(row.entry))&&l.state==='已检查');
      if(!loc)continue;
      links.set(sourceId(row.entry),{...linkView(row.entry),context:loc.ref,labels:[loc.label]});
    }
    return [...links.values()];
  }
  // Commands below only accept paths selected explicitly as new roots. All existing
  // files and entries are resolved from the current authorized inventory.
  const plans=new Map();
  function prepare(data){
    const scan=inventory(),op=data.action;
    const command=(title,preview,run)=>({preview:{title,...preview},run});
    const selected=()=>scan.links.find(l=>l.id===data.id)||fail('入口已变化，请刷新');
    if(op==='forget'){
      const l=selected();
      requireValue(ref(l.entry)&&['入口缺失','入口已被占用'].includes(l.state),'只能移除已消失的联接记录');
      return command('移除旧记录',{links:[l],notice:'仅清除这一条联接记录，保留当前位置的所有文件。'},
        ()=>db.prepare('DELETE FROM hub_refs WHERE entry_key=?').run(key(l.entry)));
    }
    if(op==='source'||op==='migrate'){
      const root=directory(ensureLocal(directory(data.path)));
      requireValue(allowedExternal(root)&&!sources().some(s=>overlaps(s.root,root)),'请选择独立的新目录');
      if(op==='source')return command('授权外部技能库',{target:root,notice:'只读扫描一级技能目录。不会自动安装，不会改动原文件。'},
        ()=>db.prepare('INSERT INTO hub_sources VALUES(?,?,?)').run(sourceId(root),root,key(root)));
      return migration(root,scan,command);
    }
    if(op==='removeSource'){
      const src=sources().find(s=>s.id===data.id)||fail('来源不存在');
      const affected=scan.links.filter(l=>l.target&&same(dirname(l.target),src.root));
      return command('停止管理外部来源',{target:src.root,links:affected,notice:'文件和联接保留。未单独授权的入口将停止读取。'},
        ()=>db.prepare('DELETE FROM hub_sources WHERE id=?').run(src.id));
    }
    if(op==='grant'||op==='revoke'||op==='detach'||op==='independent'){
      const link=selected(),{entry,target}=link;
      const preview={entry,target,links:[link]};
      if(op==='grant'){
        requireValue(link.state==='待授权'&&allowedExternal(target),'此入口无法授权');
        return command('授权此入口读取一个技能',{...preview,notice:'仅允许读取这个真实目录，不授权其他同级技能。'},()=>{
          skill(target,link.name);
          remember(entry,target,'grant',null,link.context);
        });
      }
      if(op==='revoke'){
        requireValue(link.mode==='grant','没有此入口的单独授权');
        return command('撤销单独授权',{...preview,notice:'不删除联接。已经登记的外部库仍按整库授权。'},
          ()=>db.prepare('DELETE FROM hub_refs WHERE entry_key=?').run(key(entry)));
      }
      requireValue(link.junction&&!reserved(entry)&&!inside(store,entry)&&!inside(base(),entry),'仅可处理已确认类型的技能联接');
      writable(entry);
      if(op==='detach')return command('解除共享入口',{...preview,notice:'只移除上面的目录联接，真实目录和其他入口保留。'},()=>detach(link));
      requireValue(link.state==='正常','请先授权并检查目标');
      const b=content(target,link.name);
      return command('转为独立安装',{...preview,digest:b.id,notice:'收藏当前文件，移除联接并在原入口写入完整副本。'},()=>{
        keep(b);
        disconnect(link);
        try{publish(dirname(entry),b)}catch(e){if(!stat(entry))connect(entry,target);throw e}
        db.prepare('DELETE FROM hub_refs WHERE entry_key=?').run(key(entry));
      });
    }
    if(op==='convert'){
      const f=scan.rows.find(r=>r.live===data.id);
      requireValue(f&&!f.link&&f.layout==='bundle','请选择独立目录包');
      const entry=folder(f);
      requireValue(scan.locations.some(l=>same(l.path,dirname(entry))),'只能转换技能根目录下的一级目录包');
      protect(entry,scan);
      requireValue(![...scan.locations.map(l=>l.path),...db.prepare('SELECT root_path FROM projects').all().map(p=>p.root_path),
        ...db.prepare('SELECT home_key,shared_path,claude_path FROM agents').all().flatMap(Object.values).filter(Boolean)]
        .some(root=>inside(entry,root)),'此目录含有已登记位置');
      const b=read(f);
      b.name=basename(entry);
      const s=describe(b,data.mode==='pin'?'pin':'follow');
      requireValue(!s.baseline||s.prior===b.id&&s.baseline===b.id,'公共库有其他版本，请锁定当前版本');
      return command('独立安装转为共享',{entry,target:s.target,digest:b.id,labels:f.consumers.map(c=>c.label),shared:s,
        notice:'先收藏原包并核对托管副本，再将原目录替换为联接。'},()=>{
        materialize(b,s);
        keep(b);
        uninstall(f,b);
        try{install(entry,b,describe(b,s.mode),data.context)}catch(e){if(!stat(entry))publish(dirname(entry),b);throw e}
      });
    }
    if(op==='repair'||op==='repairAll')return repair(data,scan,command);
    if(op==='publish'||op==='restore'||op==='upgrade'){
      const p=op==='publish'?null:item(data.id,scan);
      if(p)requireValue(p.slot&&(op==='restore'||p.mode==='follow'),'仅可切换托管的跟随版本');
      const id=op==='restore'?p.saved_id:data.saved;
      const b=load(id);
      if(p)requireValue(b.name===p.name,'技能名称不匹配');
      const s=describe(b,p?.mode||'follow');
      requireValue(!p||s.slot===p.slot,'版本位置不匹配');
      if(!p)requireValue(!s.baseline,'已有托管版本，请从公共技能库切换');
      const links=refsFor(scan,s.target);
      const before=s.prior?content(s.target,b.name):null;
      const changes=diff(before,b);
      return command(p?'切换或恢复公共版本':'加入公共技能库',{
        target:s.target,digest:b.id,prior:s.prior,saved:id,version:b.version,links,changes,
        notice:'仅列已登记范围内的引用。所有指向此目录的入口都将看到变更，独立副本不受影响。'},
        ()=>materialize(b,s,!!p));
    }
    if(op==='retire'){
      const p=item(data.id,scan);
      requireValue(p.slot&&!p.refs.length&&!refs().some(l=>l.slot===p.slot),'仍有引用，请先解除或检查未登记的工具');
      const b=content(p.target,p.name);
      return command('移入技能回收站',{target:p.target,digest:b.id,notice:'已登记范围外的联接可能失效。保留收藏和回收站副本。'},()=>{
        keep(b);
        const bin=ensureLocal(join(base(),'recycle',randomUUID()),true);
        renameSync(p.target,join(bin,p.name));
        db.prepare('DELETE FROM hub_packs WHERE slot=?').run(p.slot);
      });
    }
    fail('未知技能库操作');
  }
  function diff(before,after){
    const describeEntry=e=>e.contents===null?'dir':hash(e.contents);
    const entries=new Map(before?.entries.map(e=>[e.entry,describeEntry(e)]));
    const changes=[];
    for(const e of after.entries){
      if(entries.get(e.entry)!==describeEntry(e))changes.push((entries.has(e.entry)?'修改 ':'新增 ')+e.entry);
      entries.delete(e.entry);
    }
    return changes.concat([...entries.keys()].map(file=>'移除 '+file));
  }
  function repair(data,scan,command){
    const batch=data.action==='repairAll';
    const candidates=scan.links.filter(l=>batch?l.expected&&['入口缺失','目标失效'].includes(l.state):l.id===data.id);
    const jobs=[],skipped=[];
    for(const l of candidates){
      try{
        writable(l.entry);
        requireValue(l.state==='入口缺失'||l.junction&&['目标失效','目标已改变'].includes(l.state),'无法安全重建此入口');
        const old=ref(l.entry);
        const p=!batch&&data.to?item(data.to,scan):null;
        const target=p?.target||old?.target;
        const mode=p?.mode||old?.mode,slot=p?p.slot:old?.slot;
        requireValue(target&&!overlaps(l.entry,target)&&(slot?same(location(slot),target):
          allowedExternal(target)&&(mode==='grant'||externalRoot(target))),'请选择授权来源');
        const digest=content(target).id;
        jobs.push({link:l,target,mode,slot,digest});
      }catch(e){
        if(!batch)throw e;
        skipped.push(l.entry);
      }
    }
    requireValue(jobs.length,'无可安全修复的入口，请先恢复原包或重新选择来源');
    return command('修复共享入口',{jobs,skipped,notice:'只重建列出的联接。被占用的目录不会替换。'},()=>{
      const failed=[];
      for(const {link,target,mode,slot,digest} of jobs){
        try{
          requireValue(content(target).id===digest,'原包已改变');
          if(link.junction)disconnect(link);
          try{
            const created=connect(link.entry,target);
            try{remember(link.entry,target,mode,slot,link.context)}catch(e){disconnect(created);throw e}
          }catch(e){
            if(link.junction&&!stat(link.entry))restoreLink(link);
            throw e;
          }
        }catch{failed.push(link.entry)}
      }
      return {failed};
    });
  }
  function restoreLink(link){
    // Recreate precisely the previously verified junction, including a dangling one.
    directory(ensureLocal(dirname(link.entry)));
    symlinkSync(link.target,link.entry,'junction');
  }
  function migration(root,scan,command){
    requireValue(!readdirSync(root).length&&!scan.locations.some(l=>overlaps(l.path,root)),'请选择技能扫描范围外的空目录');
    const copies=packs().map(p=>{
      const info=inspectPack(p,scan);
      requireValue(info.state==='正常','请先检查或恢复 '+p.name);
      return {from:info.target,to:location(p.slot,root),digest:p.digest,name:p.name};
    });
    const links=refs().filter(r=>r.slot).map(r=>{
      const link=scan.links.find(l=>same(l.entry,r.entry));
      writable(r.entry);
      requireValue(link?.state==='正常'&&same(link.target,location(r.slot)),'请先检查入口 '+r.entry);
      return {...link,to:location(r.slot,root)};
    });
    return command('迁移公共技能库',{entry:base(),target:root,copies,links,
      notice:'复制并校验全部托管版本，仅切换登记的托管入口。旧库和外部联接原样保留。'},()=>{
      for(const c of copies){
        const b=content(c.from,c.name);
        requireValue(b.id===c.digest,'迁移时文件已改变');
        publish(ensureLocal(dirname(c.to),true),b);
        requireValue(content(c.to,c.name).id===c.digest,'副本核对失败');
      }
      const changed=[];
      try{
        transaction(db,()=>{
          for(const l of links){
            disconnect(l);
            const job={old:l};
            changed.push(job);
            job.newLink=connect(l.entry,l.to);
            db.prepare('UPDATE hub_refs SET target=? WHERE entry_key=?').run(l.to,key(l.entry));
          }
          db.prepare('INSERT OR REPLACE INTO hub_settings VALUES(1,?)').run(root);
        });
      }catch(e){
        const failed=[];
        for(const job of changed.reverse()){
          try{
            if(job.newLink)disconnect(job.newLink);
            connect(job.old.entry,job.old.target);
          }catch{failed.push(job.old.entry)}
        }
        if(failed.length)fail('旧库已保留，请手动检查入口 '+failed.join('、'));
        throw e;
      }
    });
  }
  function handle(op,data){
    if(op==='hubList')return list();
    if(op==='hubPlan'){
      const {preview}=prepare(data),planId=randomUUID();
      if(plans.size>=32)plans.delete(plans.keys().next().value);
      plans.set(planId,{data,signature:JSON.stringify(preview),expires:Date.now()+600000});
      return {...preview,planId};
    }
    const plan=plans.get(data.planId);
    requireValue(data.confirmed===true&&plan?.expires>Date.now(),'请重新预览并确认',409);
    plans.delete(data.planId);
    const {preview,run}=prepare(plan.data);
    requireValue(plan.signature===JSON.stringify(preview),'入口或来源已变化，请重新预览',409);
    const result=run();
    return {ok:true,failed:result?.failed||[]};
  }
  function writable(root){
    requireValue(!reserved(root)&&!overlaps(store,root)&&!overlaps(base(),root)&&!sources().some(s=>overlaps(s.root,root))&&
      !refs().some(r=>inside(r.target,root)),'目标与公共库或共享来源重叠，请另选安装位置');
  }
  return {handle,allLinks,enrich,read,protect,describe,install,detach,bundle,writable,recorded:ref};
}
