import { randomUUID } from 'node:crypto';
import { dirname,join,relative } from 'node:path';
import { lstatSync,mkdirSync,readFileSync,renameSync,unlinkSync,writeFileSync } from 'node:fs';
import { directory,Failure,globalFiles,hash,key,projectFiles,requireValue } from './files.mjs';
import { transaction } from './storage.mjs';

const conflict='文件已被修改或不再可用。请保留草稿，刷新后重新核对。';
const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
function encode(text,original){
  requireValue(typeof text==='string'&&text.trim()&&!text.includes('\0')&&text.isWellFormed(),'请输入有效的规则正文');
  const bom=original.subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf]))?'\ufeff':'';
  const newline=decode(original).match(/\r\n|\n|\r/)?.[0]||'\n';
  const bytes=Buffer.from(bom+text.replace(/\r\n|\n|\r/g,newline));
  requireValue(bytes.length<=512*1024,'规则正文不能超过 512 KiB');
  return bytes;
}

// Only previously discovered rule identities can be selected. No write API accepts a file path.
export function ruleEditor(db,dir,{binding,agent,project}){
  const plans=new Map();
  const backups=join(dir,'rule-backups');
  function resolve(ref){
    const {scope,id,cwd,ruleId,digest}=ref;
    requireValue(typeof ruleId==='string'&&typeof digest==='string','请重新选择规则文件');
    let view,impact;
    if(scope==='global'){
      const a=agent(id);
      view=globalFiles(a,'rules');
      impact='修改 '+a.name+' 全局规则，可能影响使用该工具的所有项目。';
      const entry=view.rules.find(f=>f.ruleId===ruleId);
      if(entry&&a.shared_path&&key(dirname(entry.path))===key(a.shared_path)){
        impact='这是共享规则，可能影响使用该目录的多个工具和项目。';
      }
    }else{
      requireValue(scope==='project','未知规则范围');
      const b=binding(id),p=project(b.project_id);
      view=projectFiles(p,b.kind,cwd,'rules');
      impact='修改项目「'+p.name+'」内的规则，可能影响读取该文件的所有工具。';
    }
    const file=view.rules.find(f=>f.ruleId===ruleId);
    requireValue(file&&file.digest===digest,conflict,409);
    if(scope==='project'){
      const roots=db.prepare('SELECT home_key,shared_path,claude_path FROM agents WHERE active=1').all();
      const folder=dirname(file.path);
      const under=root=>{
        const rel=relative(key(root),key(folder));
        return !rel||(!rel.startsWith('..')&&!/^[A-Za-z]:/.test(rel));
      };
      requireValue(!roots.some(a=>[a.home_key,a.shared_path,a.claude_path].some(root=>root&&under(root))),
        '全局目录中的规则请从 Agent 代理工具编辑');
    }
    const bytes=readFileSync(file.path);
    requireValue(hash(bytes)===digest,conflict,409);
    return {...file,bytes,impact};
  }
  function history(ref){
    const file=resolve(ref);
    return db.prepare(`SELECT c.id,c.created_at AS created,c.operation
      FROM changes c JOIN change_items i ON i.change_id=c.id
      WHERE i.target_key=? AND c.operation IN ('rule-edit','rule-restore')
      AND i.backup_key IS NOT NULL AND c.state IN ('applied','applying','recovery_required')
      ORDER BY c.rowid DESC LIMIT 30`).all(key(file.path));
  }
  function backupBytes(file,id){
    const row=db.prepare(`SELECT backup_key,before_digest FROM change_items
        WHERE change_id=? AND target_key=?`).get(id,key(file.path));
    requireValue(row&&row.backup_key===id+'.bak'&&/^[a-f0-9-]{36}$/.test(id),'该文件没有此备份',404);
    const path=join(directory(backups),row.backup_key);
    const info=lstatSync(path);
    requireValue(info.isFile()&&info.nlink===1&&info.size<=512*1024,'无法安全读取备份');
    const bytes=readFileSync(path);
    requireValue(hash(bytes)===row.before_digest,'备份内容已变化，无法恢复',409);
    return bytes;
  }
  function plan(data){
    const {scope,id,cwd,ruleId,digest}=data;
    const ref={scope,id,cwd,ruleId,digest};
    const file=resolve(ref);
    const next=data.restore?backupBytes(file,data.restore):encode(data.text,file.bytes);
    requireValue(!next.equals(file.bytes),'正文没有变化');
    const planId=randomUUID();
    const operation=data.restore?'rule-restore':'rule-edit';
    for(const [k,v] of plans)if(v.expiry<Date.now())plans.delete(k);
    if(plans.size>=32)plans.delete(plans.keys().next().value);
    plans.set(planId,{ref,operation,next,expiry:Date.now()+10*60*1000});
    return {planId,path:file.path,impact:file.impact,before:file.text,after:decode(next)};
  }
  function apply({planId,confirmed}){
    const entry=plans.get(planId);
    requireValue(confirmed===true&&entry&&entry.expiry>Date.now(),'变更未确认或已过期，请重新预览',409);
    plans.delete(planId);
    const {ref,next,operation}=entry;
    const file=resolve(ref);
    const backupKey=planId+'.bak';
    const tmp=join(dirname(file.path),'.5kill5-'+planId+'.tmp');
    const expected=hash(next);
    let staged=false,journaled=false,replaced=false;
    try{
      const info=lstatSync(file.path);
      requireValue(info.mode&0o200,'规则文件为只读，请检查写入权限');
      mkdirSync(backups,{recursive:true,mode:0o700});
      const backup=join(directory(backups),backupKey);
      writeFileSync(backup,file.bytes,{flag:'wx',mode:0o600,flush:true});
      requireValue(hash(readFileSync(backup))===file.digest,'备份校验失败，已停止保存');
      transaction(db,()=>{
        db.prepare("INSERT INTO changes(id,operation,state,confirmed_at) VALUES(?,?,'applying',unixepoch())")
          .run(planId,operation);
        db.prepare("INSERT INTO change_items VALUES(?,?,?,?,?,'prepared')")
          .run(planId,key(file.path),file.digest,expected,backupKey);
      });
      journaled=true;
      writeFileSync(tmp,next,{flag:'wx',mode:info.mode&0o777,flush:true});
      staged=true;
      requireValue(hash(readFileSync(tmp))===expected,'写入校验失败');
      resolve(ref); // Recheck authority and on-disk baseline immediately before replacement.
      renameSync(tmp,file.path);
      replaced=true;
      requireValue(hash(readFileSync(file.path))===expected,'保存后核对失败，请检查文件和备份',409);
      transaction(db,()=>{
        db.prepare("UPDATE change_items SET state='verified' WHERE change_id=?").run(planId);
        db.prepare("UPDATE changes SET state='applied' WHERE id=?").run(planId);
      });
      return {digest:expected};
    }catch(e){
      if(journaled)db.prepare('UPDATE changes SET state=? WHERE id=?')
        .run(replaced?'recovery_required':'failed',planId);
      if(e instanceof Failure)throw e;
      throw new Failure(replaced?'文件已替换，请刷新核对，原文已备份。':'保存失败，请检查目录写入权限、磁盘空间或文件占用。');
    }finally{
      if(staged&&!replaced)try{unlinkSync(tmp)}catch{/* Keep a failed staging file for manual cleanup. */}
    }
  }
  return {plan,apply,history};
}
