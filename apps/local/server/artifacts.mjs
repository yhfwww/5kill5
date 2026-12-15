import path from 'node:path';
import { randomUUID as id } from 'node:crypto';
import { artifact, field, hash, key, requireValue } from './files.mjs';
import { transaction } from './storage.mjs';

export function listItems(db,project){
  const seen=new Set();
  return db.prepare(`SELECT s.revision_id AS id,s.decision,f.display_path AS path,v.size_bytes AS size,
      i.reason,i.category,r.title,a.name AS tool,r.received_at
    FROM suggestions s JOIN revisions v ON v.id=s.revision_id JOIN files f ON f.id=v.file_id
    JOIN report_items i ON i.project_id=s.project_id AND i.revision_id=s.revision_id
    JOIN reports r ON r.id=i.report_id JOIN bindings b ON b.id=r.binding_id JOIN agents a ON a.id=b.agent_id
    WHERE s.project_id=? AND s.decision!='ignored'
    ORDER BY r.received_at DESC,r.rowid DESC`).all(project.id)
    .filter(item=>{
      if(seen.has(item.id))return false;
      seen.add(item.id);
      return true;
    });
}

export function submit(db,binding,project,body,channel='cli'){
  requireValue(body.schema_version===1&&body.project_id===project.id&&body.tool===binding.kind,
    '项目或工具与授权不符',403);
  const task=field(body.task_id),report=field(body.report_id),summary=field(body.summary);
  requireValue(Array.isArray(body.items)&&body.items.length<=32,'每次最多上报 32 项');
  // MCP and CLI may serialize the same report with different property order.
  const digest=hash(JSON.stringify({schema_version:1,project_id:project.id,tool:binding.kind,
    task_id:body.task_id,report_id:body.report_id,summary:body.summary,
    items:body.items.map(i=>({path:i?.path,kind:i?.kind,reason:i?.reason}))}));
  const prior=db.prepare('SELECT payload_digest FROM reports WHERE binding_id=? AND task_key=? AND report_key=?')
    .get(binding.id,task,report);
  const receipt={report_id:report,count:body.items.length};
  if(prior){
    requireValue(prior.payload_digest===digest||prior.payload_digest===hash(JSON.stringify(body)),
      '相同报告编号已有不同内容',409);
    return {...receipt,duplicate:true};
  }
  const seen=new Set();
  const items=body.items.map(item=>{
    requireValue(['deliverable','intermediate','temporary'].includes(item?.kind),'请指定候选文件类别');
    const reason=field(item.reason,1024);
    const file=artifact(project.root_path,field(item.path,2048));
    const normalized=key(file.path);
    requireValue(!seen.has(normalized),'一份报告不能重复列出同一文件');
    seen.add(normalized);
    return {...file,normalized,reason,kind:item.kind};
  });
  return transaction(db,()=>{
    const reportId=id();
    db.prepare(`INSERT INTO reports(id,binding_id,project_id,task_key,report_key,payload_digest,title,channel)
      VALUES(?,?,?,?,?,?,?,?)`).run(reportId,binding.id,project.id,task,report,digest,summary,channel);
    for(const item of items){
      const file=db.prepare(`INSERT INTO files(id,path_key,display_path,digest,size_bytes,availability)
        VALUES(?,?,?,?,?,'present') ON CONFLICT(path_key) DO UPDATE SET
        digest=excluded.digest,size_bytes=excluded.size_bytes,display_path=excluded.display_path,
        availability='present',checked_at=unixepoch() RETURNING id`)
        .get(id(),item.normalized,item.path,item.digest,item.size);
      const revision=db.prepare(`INSERT INTO revisions VALUES(?,?,?,?)
        ON CONFLICT(file_id,digest) DO UPDATE SET size_bytes=excluded.size_bytes RETURNING id`)
        .get(id(),file.id,item.digest,item.size);
      db.prepare('INSERT INTO suggestions(project_id,revision_id) VALUES(?,?) ON CONFLICT DO NOTHING')
        .run(project.id,revision.id);
      db.prepare('INSERT INTO report_items VALUES(?,?,?,?,?)')
        .run(reportId,project.id,revision.id,item.kind,item.reason);
    }
    return {...receipt,duplicate:false};
  });
}

export function review(db,project,body){
  requireValue(['accepted','ignored','deferred'].includes(body.decision),'无效审核操作');
  const item=db.prepare(`SELECT v.digest,f.display_path AS path FROM suggestions s
    JOIN revisions v ON v.id=s.revision_id JOIN files f ON v.file_id=f.id
    WHERE s.project_id=? AND s.revision_id=? AND s.decision IN ('pending','deferred')`)
    .get(project.id,field(body.id));
  requireValue(item,'待审记录已变化，请刷新',409);
  if(body.decision==='accepted'){
    const file=artifact(project.root_path,path.relative(project.root_path,item.path));
    requireValue(file.digest===item.digest,'原文件内容已变化，请重新上报后再确认',409);
  }
  return transaction(db,()=>{
    const result=db.prepare(`UPDATE suggestions SET decision=?,decided_at=unixepoch()
      WHERE project_id=? AND revision_id=? AND decision IN ('pending','deferred')`)
      .run(body.decision,project.id,body.id);
    requireValue(result.changes,'审核状态已变化',409);
    if(body.decision==='accepted'){
      db.prepare('INSERT INTO project_artifacts(project_id,revision_id,title) VALUES(?,?,?)')
        .run(project.id,body.id,path.basename(item.path));
    }
    return {decision:body.decision};
  });
}
