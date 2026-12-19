import {randomUUID,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {hash,key,Failure,requireValue as check} from './files.mjs';
import {transaction} from './storage.mjs';
import {discover,describe,localSource,profileOK,gitReference} from './dsh-sources.mjs';
import {unzip,zip,pack,unpack,integrity,fingerprint,validName,maxBytes,manifest} from './plugin-archive.mjs';

const instructions='解压外层 ZIP，保留内层 TGZ 在稳定目录。在兼容的 DSH 插件页添加 TGZ。开发快照另解到新目录。先检查内容、平台和依赖，不自动放行版本例外。';
const skillName='5kill5-dsh-plugin';
const identity=row=>hash(JSON.stringify([row.name,row.profile,row.source,row.content,row.specHash,row.sri,row.selected,
  row.file&&key(row.file),row.original&&hash(row.original)]));
const bytesOf=files=>[...files.values()].reduce((n,b)=>n+b.length,0);
const downloadable=(file,bytes)=>({file,bytes:bytes.toString('base64')});
const summary=({name,version,profile,selected,source,content,blocked,ref,dev,reference})=>({name,version,profile,selected,source,content,blocked,ref,dev,reference});
const modes=['原件','重封','重建校验通过','仅记录'];
function build(row,mode,extra){
  const {name,version,profile,content,source,sri}=row;
  const card={name,version,profile,content,source,sri,kind:'仅记录',reference:row.reference};
  if(mode==='record')return card;
  check(mode==='backup','请选择备份或仅记录');
  const original=extra||row.original;
  const files=new Map(row.files);
  if(row.dev)for(const f of ['package-lock.json','pnpm-lock.yaml','yarn.lock','bun.lock','bun.lockb'])files.delete(f);
  const archive=original||pack(files);
  const checked=unpack(archive);
  check(fingerprint(checked)===fingerprint(files),'原包和当前插件文件不一致，请重新核对来源');
  const matched=!!sri&&integrity(archive)===sri;
  if(original&&sri)check(matched,'原包与锁文件不一致，请单独添加或重封安装目录');
  const snapshot=row.dev?zip(row.files):null;
  if(snapshot)check(fingerprint(unzip(snapshot))===content,'开发快照校验失败');
  return {...card,kind:original?'原件':matched?'重建校验通过':'重封',archive,snapshot};
}
function decodeBackup(data){
  const entries=unzip(data,true);
  const meta=entries.get('manifest.json');
  check(meta?.length<=32768,'缺少备份说明');
  const m=JSON.parse(meta);
  const archive=entries.get('original.tgz')||entries.get('rebuilt.tgz'),snapshot=entries.get('source.zip');
  check(m.format==='5kill5-dsh-1'&&archive&&!(entries.has('original.tgz')&&entries.has('rebuilt.tgz'))&&
    hash(archive)===m.archive&&(snapshot?hash(snapshot):null)===m.snapshot,'备份文件校验失败');
  const files=unpack(archive),pkg=manifest(files);
  const sourceFiles=snapshot?unzip(snapshot):files;
  if(snapshot){
    for(const [n,b] of files)check(sourceFiles.get(n)?.equals(b),'源码与归档不一致');
  }
  check(m.name===pkg.name&&m.version===pkg.version&&fingerprint(sourceFiles)===m.content,'备份身份校验失败');
  const sri=/^sha512-[a-zA-Z0-9+/]{86}==$/.test(m.original_integrity)?m.original_integrity:null;
  const kind=entries.has('original.tgz')?'原件':sri&&integrity(archive)===sri?'重建校验通过':'重封';
  return {name:pkg.name,version:pkg.version,source:'导入备份',profile:'导入',kind,archive,snapshot,
    content:m.content,sri,reference:gitReference(m.reference)};
}

export function dshPlugins(db,{agent,cli,runtime}){
  const plans=new Map();
  const prefs=id=>db.prepare('SELECT * FROM dsh_preferences WHERE agent_id=?').get(id);
  const paths=id=>db.prepare('SELECT path FROM dsh_local_paths WHERE agent_id=?').all(id).map(x=>x.path);
  const history=id=>db.prepare('SELECT * FROM dsh_backups WHERE agent_id=? ORDER BY saved_at DESC,rowid DESC').all(id);
  function object(digest){
    const data=db.prepare('SELECT data FROM dsh_objects WHERE digest=?').get(digest);
    check(data&&hash(data.data)===digest,'备份数据损坏');return Buffer.from(data.data);
  }
  function save(id,card){
    check(modes.includes(card.kind),'无效备份类型');
    return transaction(db,()=>{
      const store=buf=>{
        if(!buf)return null;
        const digest=hash(buf);
        db.prepare('INSERT OR IGNORE INTO dsh_objects VALUES(?,?)').run(digest,buf);
        object(digest);
        return digest;
      };
      const archive=store(card.archive),snapshot=store(card.snapshot);
      const result=db.prepare('INSERT OR IGNORE INTO dsh_backups VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(randomUUID(),id,
        card.name,card.version,card.content,card.source,card.profile,card.kind,archive,snapshot,card.sri||null,Date.now(),card.reference||null);
      const rec=db.prepare('SELECT * FROM dsh_backups WHERE agent_id=? AND name=? AND profile=? AND content=? AND kind=? AND archive IS ? AND reference IS ?')
        .get(id,card.name,card.profile,card.content,card.kind,archive,card.reference||null);
      check(rec&&rec.archive===archive&&rec.snapshot===snapshot,'同一内容存在另一份归档，请核对');
      return {receipt:rec.id,name:rec.name,version:rec.version,kind:rec.kind,sha256:archive,duplicate:!result.changes};
    });
  }
  function exportOne(id,backup){
    const rec=db.prepare('SELECT * FROM dsh_backups WHERE id=? AND agent_id=?').get(backup,id);
    check(rec?.archive,'记录不含安装包');
    const {agent_id,id:rid,...metadata}=rec;
    const entries=new Map([['manifest.json',Buffer.from(JSON.stringify({format:'5kill5-dsh-1',...metadata},null,2))],
      [rec.kind==='原件'?'original.tgz':'rebuilt.tgz',object(rec.archive)],['README.txt',Buffer.from(instructions)]]);
    if(rec.snapshot)entries.set('source.zip',object(rec.snapshot));
    const data=zip(entries);
    decodeBackup(data);
    return downloadable(rec.name.replace('/','-')+'-'+rec.version+'-'+rid.slice(0,8)+'.zip',data);
  }
  function find(a,selector){
    const {rows}=discover(a,paths(a.id),selector.profile==='本地'?null:selector,r=>!selector.item||identity(r)===selector.item?r:null);
    const row=rows.find(r=>r&&r.profile===selector.profile&&r.name===selector.name&&!r.blocked&&
      (!selector.item||identity(r)===selector.item));
    check(row,'未找到可核验的用户插件，来源可能已变化或外部目录尚未授权',409);
    return row;
  }
  function plan(a,owner,row,upload){
    if(upload)check(row.sri===upload&&!row.dev,'无法用安装锁文件核实此原包，请从工作台手动添加');
    const previous=history(a.id).find(b=>b.content===row.content&&b.profile===row.profile&&b.archive&&
      (!(upload||row.original)||b.kind==='原件'));
    const card=build(row,'backup');
    const id=randomUUID();
    for(const [k,v] of plans)if(v.until<Date.now())plans.delete(k);
    check(plans.size<300,'待确认项过多，请稍后再试');
    plans.set(id,{owner,agent:a.id,name:row.name,profile:row.profile,item:identity(row),upload,until:Date.now()+600000});
    return {plan:id,name:row.name,version:row.version,profile:row.profile,source:row.source,dev:!!row.dev,
      kind:upload?'原件':card.kind,files:row.files.size,bytes:bytesOf(row.files),warnings:row.warnings,
      locked:!!row.sri,matched:upload?true:card.sri?integrity(card.archive)===card.sri:null,
      alreadySaved:!!previous};
  }
  function apply(a,owner,data){
    const p=plans.get(data.plan);
    check(p&&p.agent===a.id&&p.owner===owner&&p.until>Date.now()&&data.confirmed===true,'备份预览已失效或未确认',409);
    if(p.result){
      check(data.mode===p.mode,'该确认已用于另一项操作');
      return {...p.result,duplicate:true};
    }
    const row=find(a,p);
    let extra;
    if(data.mode==='backup'&&p.upload){
      check(typeof data.archive==='string','需要重新提供已确认的原包');
      extra=Buffer.from(data.archive,'base64');
      check(extra.length<=maxBytes&&integrity(extra)===p.upload,'原件发生变化，请重新确认');
    }
    if(row.dev&&data.mode==='backup')check(data.includeSource===true,'开发目录需要单独确认备份源码');
    const result=save(a.id,build(row,data.mode,extra));
    p.result=result;p.mode=data.mode;
    return result;
  }
  function handle(op,data,token){
    try{
      if(token!==undefined){
        const owner=hash(token);
        const row=db.prepare('SELECT agent_id FROM dsh_preferences WHERE token_digest=? AND scan=1').get(owner);
        check(row,'插件备份授权无效或已撤销',403);
        const a=agent(row.agent_id);
        check(a.kind==='dsh','不支持的工具');
        if(op==='pluginInspect'){
          check(profileOK(data.profile)&&validName(data.name),'请提供安装位置和完整包名');
          return plan(a,owner,find(a,{profile:data.profile,name:data.name}),data.integrity);
        }
        check(op==='pluginConfirm','未授权的插件操作',403);
        return apply(a,owner,data);
      }
      const a=agent(data.id),id=a.id;
      check(a.kind==='dsh','仅 DSH 支持我的插件');
      const settings=prefs(id);
      if(op==='pluginScan'){
        check(typeof data.enabled==='boolean','请选择是否授权读取');
        if(data.enabled&&settings?.scan)return {};
        transaction(db,()=>{
          db.prepare('INSERT OR REPLACE INTO dsh_preferences(agent_id,scan) VALUES(?,?)').run(id,+data.enabled);
          db.prepare('DELETE FROM dsh_local_paths WHERE agent_id=?').run(id);
        });
        plans.clear();return {};
      }
      if(op==='pluginExport')return exportOne(id,data.backup);
      if(op==='pluginImport')return save(id,decodeBackup(data.bytes));
      if(op==='pluginList'){
        const records=history(id),local=paths(id);
        const {rows,warnings}=settings?.scan?discover(a,local,null,r=>({...summary(r),item:identity(r),original:!!r.original})):{rows:[],warnings:[]};
        return {enabled:!!settings?.scan,authorized:!!settings?.token_digest,records,local,warnings,
          rows:rows.map(r=>r.blocked?summary(r):r)};
      }
      check(settings?.scan,'请先授权插件清单');
      switch(op){
        case 'pluginGrant':{
          check(typeof data.enabled==='boolean','无效授权');
          const token=data.enabled?randomBytes(32).toString('base64url'):null;
          db.prepare('UPDATE dsh_preferences SET token_digest=? WHERE agent_id=?').run(token?hash(token):null,id);
          return {token,cli,runtime};
        }
        case 'pluginSkill':return downloadable(skillName+'.zip',zip(new Map([[skillName+'/SKILL.md',
          readFileSync(new URL('../integrations/'+skillName+'/SKILL.md',import.meta.url))]])));
        case 'pluginAdd':{
          const src=describe(localSource(data.path));
          check(paths(id).length<100,'本地来源已达上限');
          db.prepare('INSERT OR IGNORE INTO dsh_local_paths VALUES(?,?,?)').run(id,src.file,key(src.file));
          return {name:src.name,version:src.version};
        }
        case 'pluginForget':
          db.prepare('DELETE FROM dsh_local_paths WHERE agent_id=? AND path=?').run(id,data.path);
          plans.clear();return {};
        case 'pluginPlan':{
          const row=discover(a,paths(id),null,r=>identity(r)===data.item?r:null).rows.find(r=>r&&!r.blocked);
          check(row,'来源已变化，请刷新后重试',409);
          return plan(a,'admin',row);
        }
        case 'pluginApply':return apply(a,'admin',data);
        default:throw new Failure('未知插件操作',404);
      }
    }catch(err){
      if(err instanceof Failure)throw err;
      throw new Failure('无法核验插件文件或备份，请检查格式、大小和路径');
    }
  }
  return handle;
}
