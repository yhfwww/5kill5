import { randomUUID as id,randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { directory,field,hash,key,requireValue,Failure } from './files.mjs';
import { listItems,review,submit } from './artifacts.mjs';
import { transaction } from './storage.mjs';
import { ruleEditor } from './rules.mjs';
import { skillLibrary } from './library.mjs';
import { resolveLocal } from './metadata.mjs';
import { dshPlugins } from './dsh-plugins.mjs';
import { connections } from './connections.mjs';

export const secret=()=>randomBytes(32).toString('base64url');
const labels={codex:'Codex',dsh:'DSH',opencode:'OpenCode'};
const defaults={
  codex:process.env.CODEX_HOME||path.join(homedir(),'.codex'),
  dsh:process.env.DSH_HOME||path.join(homedir(),'.dsh'),
  opencode:path.join(process.env.XDG_CONFIG_HOME||path.join(homedir(),'.config'),'opencode'),
  claude:path.join(homedir(),'.claude'),
  shared:path.join(homedir(),'.agents'),
  dshShared:process.env.DSH_AGENTS_HOME||path.join(homedir(),'.agents')
};
export function workspace(db,dir,root=null,port=()=>5515){
  function get(sql,value){
    const row=db.prepare(sql).get(field(value));
    requireValue(row,'记录不存在或已经移出管理',404);
    return row;
  }
  const project=id=>get("SELECT * FROM projects WHERE id=? AND status='active'",id);
  const agent=id=>get('SELECT * FROM agents WHERE id=? AND active=1',id);
  const binding=id=>get('SELECT * FROM active_bindings WHERE id=?',id);
  const editor=ruleEditor(db,dir,{binding,agent,project});
  const library=skillLibrary(db,dir,{binding,agent,project});
  const local={agent,cli:root?path.join(root,'boot','cli.mjs'):fileURLToPath(new URL('../cli/index.mjs',import.meta.url)),runtime:process.execPath};
  const plugins=dshPlugins(db,local);
  const connector=connections(db,dir,{...local,binding,execute,port});
  function sourceSettings(data,home,kind){
    const shared=data.shared?directory(data.shared):null;
    const claude=kind==='opencode'&&data.claude?directory(data.claude):null;
    requireValue(!shared||key(home)!==key(shared),'共享目录不能与工具主目录相同');
    const extra=data.custom||[];
    requireValue(Array.isArray(extra)&&extra.length<=20,'自定义目录最多 20 个');
    const roots=extra.map(directory);
    const paths=[home,shared,claude].filter(Boolean).map(root=>path.join(root,'skills')).concat(roots);
    requireValue(new Set(paths.map(key)).size===paths.length,'不能重复登记同一技能目录');
    return [shared,JSON.stringify(roots),claude];
  }
  const recommended=id=>db.prepare('SELECT skill_name FROM skill_recommendations WHERE binding_id=? ORDER BY skill_name')
    .all(id).map(x=>x.skill_name);
  const mcps=id=>db.prepare('SELECT name,status FROM mcp_recommendations WHERE binding_id=? ORDER BY name').all(id);
  function mcpAccess(data){
    const b=binding(data.id);
    requireValue(typeof data.read==='boolean'&&typeof data.report==='boolean','请指定 MCP 权限');
    return transaction(db,()=>{
      db.prepare('DELETE FROM mcp_grants WHERE binding_id=?').run(b.id);
      if(!data.read&&!data.report)return {revoked:true};
      const token=secret();
      db.prepare('INSERT INTO mcp_grants VALUES(?,?,?,?)').run(b.id,hash(token),+data.read,+data.report);
      return {token,read:data.read,report:data.report};
    });
  }
  function mcpRecommendations(data){
    const b=binding(data.id);
    requireValue(Array.isArray(data.items)&&data.items.length<=100,'最多推荐 100 项 MCP');
    const names=new Set();
    return transaction(db,()=>{
      db.prepare('DELETE FROM mcp_recommendations WHERE binding_id=?').run(b.id);
      const add=db.prepare('INSERT INTO mcp_recommendations VALUES(?,?,?)');
      for(const item of data.items){
        const name=field(item?.name,64);
        requireValue(/^[\p{L}\p{N}_.-]+$/u.test(name)&&!names.has(name),'请填写不重复的 MCP 名称，不要填地址或凭据');
        requireValue(['unknown','configured','missing'].includes(item.status),'请选择 MCP 配置情况');
        names.add(name);
        add.run(b.id,name,item.status);
      }
      return {};
    });
  }
  function manage(op,data){
    if(op.startsWith('connect'))return connector.manage(op,data);
    if(op.startsWith('plugin'))return plugins(op,data);
    switch(op){
      case 'state':return {
        projects:db.prepare("SELECT * FROM projects WHERE status='active' ORDER BY rowid").all(),
        agents:db.prepare('SELECT * FROM agents WHERE active=1 ORDER BY rowid').all(),
        bindings:db.prepare(`SELECT b.*,k.binding_id IS NOT NULL AS has_key,
          coalesce(m.can_read,0) AS mcp_read,coalesce(m.can_report,0) AS mcp_report FROM active_bindings b
          LEFT JOIN binding_keys k ON k.binding_id=b.id LEFT JOIN mcp_grants m ON m.binding_id=b.id`).all()
          .map(b=>({...b,recommended:recommended(b.id),mcps:mcps(b.id),
            ...(b.kind==='dsh'?{connection:connector.overview(b)}:{})})),
        defaults,ruleEditing:true,skillLibrary:true
      };
      case 'projects':{
        const root=directory(data.path);
        const next=id();
        const p=db.prepare(`INSERT INTO projects(id,name,root_path,root_key) VALUES(?,?,?,?)
          ON CONFLICT(root_key) DO UPDATE SET name=excluded.name,status='active' WHERE status!='active' RETURNING id`)
          .get(next,field(data.name,80),root,key(root));
        requireValue(p,'该项目已登记',409);
        return p;
      }
      case 'agents':{
        requireValue(Object.hasOwn(labels,data.kind),'仅支持 Codex、DSH 和 OpenCode');
        const home=directory(data.path);
        const a=db.prepare(`INSERT INTO agents(id,name,kind,home_key,shared_path,skill_dirs,claude_path) VALUES(?,?,?,?,?,?,?)
          ON CONFLICT(kind,home_key) DO UPDATE SET active=1,shared_path=excluded.shared_path,skill_dirs=excluded.skill_dirs,
          claude_path=excluded.claude_path WHERE active=0 RETURNING id`)
          .get(id(),labels[data.kind],data.kind,home,...sourceSettings(data,home,data.kind));
        requireValue(a,'工具和目录已登记',409);
        return a;
      }
      case 'sources':{
        const a=agent(data.id);
        db.prepare('UPDATE agents SET shared_path=?,skill_dirs=?,claude_path=? WHERE id=?').run(...sourceSettings(data,a.home_key,a.kind),a.id);
        return {};
      }
      case 'hubList':case 'hubPlan':case 'hubApply':case 'library':case 'catalog':case 'skillDetails':case 'skillPlan':
      case 'skillApply':case 'saveGroup':case 'removeSaved':return library(op,data);
      case 'removeProject':
        db.prepare("UPDATE projects SET status='removed' WHERE id=?").run(project(data.id).id);
        return {};
      case 'removeAgent':
        db.prepare('UPDATE agents SET active=0 WHERE id=?').run(agent(data.id).id);
        return {};
      case 'bind':{
        const b=db.prepare(`INSERT INTO bindings(id,project_id,agent_id) VALUES(?,?,?)
          ON CONFLICT DO NOTHING RETURNING id`).get(id(),project(data.project).id,agent(data.agent).id);
        requireValue(b,'工具已关联',409);
        return b;
      }
      case 'unbind':
        db.prepare('UPDATE bindings SET revoked_at=unixepoch() WHERE id=?').run(binding(data.id).id);
        return {};
      case 'mcpAccess':return mcpAccess(data);
      case 'mcpRecommendations':return mcpRecommendations(data);
      case 'access':{
        requireValue(typeof data.read==='boolean'&&typeof data.report==='boolean','请指定权限');
        const b=binding(data.id);
        return transaction(db,()=>{
          db.prepare('UPDATE bindings SET query_enabled=?,report_enabled=? WHERE id=?').run(+data.read,+data.report,b.id);
          // A permission change must not revive or silently expand an existing key.
          db.prepare('DELETE FROM binding_keys WHERE binding_id=?').run(b.id);
          if(!data.read&&!data.report)return {};
          const token=secret();
          db.prepare('INSERT INTO binding_keys VALUES(?,?)').run(b.id,hash(token));
          return {token,project_id:b.project_id,tool:b.kind,
            cli:root?path.join(root,'boot','cli.mjs'):fileURLToPath(new URL('../cli/index.mjs',import.meta.url)),
            runtime:root?path.dirname(process.execPath):null};
        });
      }
      case 'recommendations':{
        const b=binding(data.id);
        requireValue(Array.isArray(data.names)&&data.names.length<=100,'最多推荐 100 项');
        const names=new Set(data.names.map(n=>field(n,120)));
        return transaction(db,()=>{
          db.prepare('DELETE FROM skill_recommendations WHERE binding_id=?').run(b.id);
          for(const name of names)db.prepare('INSERT INTO skill_recommendations VALUES(?,?)').run(b.id,name);
          return {};
        });
      }
      case 'global':return library.globalView(agent(data.id));
      case 'rulePlan':return editor.plan(data);
      case 'ruleApply':return editor.apply(data);
      case 'ruleHistory':return editor.history(data);
      case 'inspect':{
        const b=binding(data.id);
        const result=library.localView(project(b.project_id),b.kind,data.cwd,data.scope);
        if(data.scope==='skills'){
          const global=library.globalView(agent(b.agent_id),'skills');
          const skills=resolveLocal([...result.skills,...global.skills],b.kind);
          result.candidates=skills.map(({text,...info})=>info);
          result.warnings.push(...global.warnings);
        }
        return result;
      }
      case 'items':return listItems(db,project(data.project));
      case 'reviews':return review(db,project(data.project),data);
      default:throw new Failure('未知管理操作',404);
    }
  }
  function mcpGrant(id,token){
    const b=db.prepare(`SELECT b.id,b.project_id,b.agent_id,b.kind,
       g.can_read AS query_enabled,g.can_report AS report_enabled
       FROM mcp_grants g JOIN active_bindings b ON b.id=g.binding_id
       WHERE g.binding_id=? AND g.digest=?`).get(id,hash(token));
    requireValue(b,'MCP 未授权或权限已撤销',403);
    return b;
  }
  function request(op,token,data){
    const b=db.prepare(`SELECT b.* FROM binding_keys k JOIN active_bindings b ON b.id=k.binding_id
       WHERE k.digest=?`).get(hash(token));
    return execute(b,op,data);
  }
  function execute(b,op,data,channel='cli'){
    const limited=channel!=='cli';
    requireValue(b&&(op==='reports'?b.report_enabled:b.query_enabled),'当前凭据没有此权限',403);
    const p=project(b.project_id);
    if(op==='reports')return submit(db,b,p,data,channel);
    const info={project_id:p.id,name:p.name,tool:b.kind};
    if(data.type==='project')return info;
    if(data.type==='recommendations')return {...info,names:recommended(b.id)};
    if(limited&&data.type==='mcps')return {...info,names:mcps(b.id).map(m=>m.name)};
    if(limited&&data.type==='dependencies'){
      const names=recommended(b.id);
      const views=names.length?[library.localView(p,b.kind,'.','skills'),library.globalView(agent(b.agent_id),'skills')]:[];
      const candidates=resolveLocal(views.flatMap(v=>v.skills),b.kind);
      const incomplete=views.some(v=>v.warnings.length||v.locations.some(loc=>!['未找到','已检查'].includes(loc.state)));
      const skills=names.map(name=>{
        const found=candidates.filter(f=>f.name===name);
        const valid=found.filter(f=>!f.issues.length&&!f.incomplete);
        const status=!found.length?(incomplete?'unknown':'missing'):
          !valid.length?'invalid':valid.length===1||valid.some(f=>f.status==='预计生效')?'found':'ambiguous';
        return {name,status};
      });
      const servers=mcps(b.id);
      const missing=items=>items.filter(i=>i.status==='missing').map(i=>i.name);
      return {...info,skills,mcps:servers,missing:{skills:missing(skills),mcps:missing(servers)},
        skill_source:'registered_files',mcp_source:'user_declared',runtime_verified:false};
    }
    if(['rules','skills'].includes(data.type)){
      const view=library.localView(p,b.kind,'.',data.type);
      const files=view[data.type].filter(x=>x.text.trim()&&
        (data.type!=='skills'||b.kind==='codex'||(!x.issues.length&&!x.incomplete)));
      const paths=files.map(x=>path.relative(p.root_path,x.path));
      return limited?{...info,paths,warning_count:view.warnings.length}:{...info,paths,warnings:view.warnings};
    }
    if(['suggestions','artifacts'].includes(data.type)){
      return {...info,items:listItems(db,p).filter(x=>(x.decision==='accepted')===(data.type==='artifacts'))
        .map(x=>({path:path.relative(p.root_path,x.path),decision:x.decision,reason:x.reason}))};
    }
    throw new Failure('不支持该查询');
  }
  return {manage,request,plugins,connector:connector.invoke,mcpGrant,mcpQuery:(b,type)=>execute(b,'query',{type},'mcp'),
    mcpReport:(b,args)=>execute(b,'reports',{schema_version:1,project_id:b.project_id,tool:b.kind,
      task_id:args.task_id,report_id:args.report_id,summary:args.summary,items:args.items},'mcp')};
}
