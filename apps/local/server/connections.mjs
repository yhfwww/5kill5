import {randomUUID,verify} from 'node:crypto';
import {dirname} from 'node:path';
import {directory,field,key,requireValue,Failure} from './files.mjs';
import {transaction} from './storage.mjs';
import {installer} from './connector-install.mjs';

export function connections(db,dir,options){
  const {agent,binding,execute}=options;
  const setup=installer(db,dir,options);
  const pending=new Map(),nonces=new Map();
  const grant=id=>db.prepare('SELECT * FROM connector_grants WHERE binding_id=?').get(id);
  function clean(){
    for(const entries of [pending,nonces])for(const [id,x] of entries)if(x.expires<=Date.now())entries.delete(id);
  }
  function inbox(){
    clean();
    return [...pending.values()].filter(x=>!x.denied&&db.prepare('SELECT 1 FROM active_bindings WHERE id=?').get(x.id));
  }
  function overview(b){
    const g=grant(b.id);
    return g?{revision:g.revision,read:!!g.can_read,report:!!g.can_report,verified:g.verified_at}:null;
  }
  function manage(op,data){
    clean();
    if(op==='connectInbox')return inbox();
    if(op==='connectInfo')return setup.inspect(agent(data.id));
    if(op==='connectInstall'){
      const result=setup.install(agent(data.id),data);
      for(const [id,x] of pending)if(x.agent===data.id)pending.delete(id);
      return result;
    }
    const b=binding(data.id);
    requireValue(b.kind==='dsh','目前仅支持 DSH');
    if(op==='connectStatus')return overview(b);
    if(op==='connectStop'){
      requireValue(data.confirmed===true,'请确认停止访问');
      transaction(db,()=>{
        db.prepare('DELETE FROM connector_grants WHERE binding_id=?').run(b.id);
        db.prepare('DELETE FROM binding_keys WHERE binding_id=?').run(b.id);
        db.prepare('DELETE FROM mcp_grants WHERE binding_id=?').run(b.id);
        db.prepare('UPDATE bindings SET query_enabled=0,report_enabled=0 WHERE id=?').run(b.id);
      });
      pending.delete(b.id);
      return {};
    }
    if(op==='connectDecide'){
      const x=pending.get(b.id);
      requireValue(x&&!x.denied&&data.request===x.request&&!grant(b.id),'申请已过期或已处理，请重新发起',409);
      if(data.allow===false){x.denied=true;return {denied:true}}
      requireValue(data.allow===true,'请明确选择允许或拒绝');
    }else if(op==='connectEdit'){
      const current=grant(b.id);
      requireValue(current&&current.revision===data.revision,'授权已变化，请刷新',409);
    }else throw new Failure('未知连接操作',404);
    requireValue(typeof data.read==='boolean'&&typeof data.report==='boolean'&&(data.read||data.report),'请至少选择一项权限，或停止访问');
    db.prepare(`INSERT INTO connector_grants(binding_id,revision,can_read,can_report) VALUES(?,?,?,?)
      ON CONFLICT(binding_id) DO UPDATE SET can_read=excluded.can_read,can_report=excluded.can_report,revision=excluded.revision`)
      .run(b.id,randomUUID(),+data.read,+data.report);
    pending.delete(b.id);
    return overview(b);
  }
  function resolve(a,cwd){
    // Stop at the closest registered project, including a nested project without a DSH binding.
    const lookup=db.prepare(`SELECT p.name,p.root_path,b.* FROM projects p
      LEFT JOIN active_bindings b ON b.project_id=p.id AND b.agent_id=?
      WHERE p.status='active' AND p.root_key=?`);
    for(let path=directory(cwd);path!==dirname(path);path=dirname(path)){
      const b=lookup.get(a.id,key(path));
      if(!b)continue;
      if(b.id)return b;
      break;
    }
    throw new Failure('当前目录没有关联此 DSH 的项目，请先在 5KILL5 登记项目并关联工具',403);
  }
  function invoke(op,data){
    clean();
    if(op==='challenge'){
      requireValue(nonces.size<512,'请稍后再试',429);
      const nonce=randomUUID();
      nonces.set(nonce,{agent:field(data.id),expires:Date.now()+15000});
      return {nonce};
    }
    requireValue(op==='invoke','未知连接操作',404);
    const raw=field(data.message,120000);
    let input;
    try{input=JSON.parse(raw)}catch{throw new Failure('无效的连接消息')}
    const {id,nonce,cwd,action,payload}=input||{};
    const challenge=nonces.get(nonce);
    nonces.delete(nonce);
    requireValue(challenge&&challenge.agent===id,'验证已过期',403);
    const credential=setup.get(id);
    requireValue(credential&&typeof data.signature==='string'&&
      verify(null,Buffer.from(raw),credential.public_key,Buffer.from(data.signature,'base64')),'连接助手未安装或已失效',403);
    const a=agent(id),b=resolve(a,cwd),g=grant(b.id);
    if(action==='request'||action==='status'){
      if(g){
        db.prepare('UPDATE connector_grants SET verified_at=unixepoch() WHERE binding_id=?').run(b.id);
        return {status:'connected',read:!!g.can_read,report:!!g.can_report};
      }
      let x=pending.get(b.id);
      if(action==='request'&&(!x||x.denied)){
        x={id:b.id,agent:id,home:a.home_key,name:b.name,root:b.root_path,request:randomUUID(),expires:Date.now()+120000};
        pending.set(b.id,x);
      }
      if(payload?.request&&x?.request!==payload.request)return {status:'expired_or_revoked'};
      if(!x||x.denied)return {status:x?'denied':'disconnected'};
      return {status:'pending',request:x.request,expires:x.expires};
    }
    requireValue(g,'尚未授权或访问已停止',403);
    const scoped={...b,query_enabled:g.can_read,report_enabled:g.can_report};
    if(action==='query'&&['project','recommendations','mcps','rules','dependencies'].includes(payload?.type)){
      return execute(scoped,'query',{type:payload.type},'connector');
    }
    if(action==='report'){
      requireValue(payload?.items?.length,'请指定成果文件');
      return execute(scoped,'reports',{...payload,schema_version:1,project_id:b.project_id,tool:b.kind},'connector');
    }
    throw new Failure('不支持该助手操作');
  }
  return {manage,invoke,overview};
}
