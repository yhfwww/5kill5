import {mcpPanel,recommendations} from './mcp.js';
import {createPlugins} from './plugins.js';
import {createConnections} from './connections.js';
const $=selector=>document.querySelector(selector);
const entities={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>entities[c]);
const button=(action,title,cls='')=>`<button type="button" data-action="${escape(action)}" class="${escape(cls)}">${title}</button>`;
const heading=(title,extra='')=>`<div class="bar"><h2>${title}</h2>${extra}</div>`;
const tag=(text,style='')=>`<span class="pill ${style}">${escape(text)}</span>`;
const empty=text=>`<div class="empty">${text}</div>`;
const option=(value,text,selected=false)=>`<option value="${escape(value)}" ${selected?'selected':''}>${escape(text)}</option>`;
const check=(name,text,selected=false)=>`<label class="check"><input type="checkbox" name="${name}" ${selected?'checked':''}>${text}</label>`;
const textInput=(name,title,value='',required=true)=>`<label>${title}<input type="text" name="${name}" value="${escape(value)}" ${required?'required':''}></label>`;
const tabs={projects:'项目',rules:'项目规则',skills:'推荐技能',outputs:'产物',tools:'Agent 代理工具',library:'技能中心',guide:'使用文档'};
const icons={projects:'▤',rules:'≡',skills:'◇',outputs:'□',tools:'◎',library:'☆',guide:'☷',updates:'↻'};
const view=$('#view'),modal=$('#modal');
let admin=sessionStorage.getItem('admin'),state,page='projects',pid,aid,cwd='.',timer,renderId=0;
let files=[],library,updates;
const project=()=>state.projects.find(p=>p.id===pid);
const tool=id=>state.agents.find(a=>a.id===id);
const bindings=()=>state.bindings.filter(b=>b.project_id===pid);
function notify(text){
  clearTimeout(timer);
  $('#notice').textContent=text;
  timer=setTimeout(()=>$('#notice').textContent='',3600);
}
async function api(op,data={},agentId){
  const upload=data instanceof File;
  const response=await fetch('/local/v1/manage/'+op,{
    method:'POST',headers:{'Content-Type':upload?'application/zip':'application/json',Authorization:'Bearer '+admin,
      ...(agentId?{'X-DSH-Agent':agentId}:{})},body:upload?data:JSON.stringify(data)
  });
  const result=await response.json();
  if(response.status===403){lock();throw Error(result.error)}
  if(!response.ok)throw Error(result.error);
  return result;
}
function lock(){
  connections.stop();
  ++renderId;
  sessionStorage.removeItem('admin');
  admin=state=null;
  files=[];
  modal.close();
  modal.replaceChildren();
  $('#nav').replaceChildren();
  $('#crumb').textContent='本机工作台';
  view.innerHTML=`<section class="login"><span class="pill ok">仅本机访问</span>
    <h1>打开工作台</h1><p>粘贴终端显示的本次启动管理码。服务重启后需重新输入。</p>
    <form data-op="login"><label>管理码<input name="admin" type="password" required autocomplete="off"></label>
    <button class="primary full">进入工作台</button></form></section>`;
}
function dialog(title,body,op='',submit='保存'){
  modal.innerHTML=heading(`<span id="dialogTitle">${escape(title)}</span>`,button('close','关闭','link'))+
    (op?`<form data-op="${escape(op)}">${body}<p id="error" role="alert"></p><footer>${button('close','取消')}<button class="primary">${escape(submit)}</button></footer></form>`:body);
  if(!modal.open)modal.showModal();
}
modal.addEventListener('close',()=>{if(!modal.open)modal.replaceChildren()});
function selectList(records,id,action,display){
  return `<select aria-label="${action==='project'?'切换项目':'切换工具'}" data-switch="${action}">${records.map(r=>option(r.id,display(r),r.id===id)).join('')}</select>`;
}
function fileList(entries,collection,context){
  if(!entries.length)return empty(collection==='rules'?'未发现规则文件':'未发现可读技能');
  return entries.map(file=>{
    const ref=context&&file.ruleId?{...context,ruleId:file.ruleId,digest:file.digest}:null;
    const index=files.push({...file,ref})-1;
    const controls=ref?button('editRule:'+index,'编辑','primary')+button('history:'+index,'备份','link'):
      library&&file.live?button(context?.binding?'lib-projectCollect:'+file.live+':'+context.binding:'lib-collect:'+file.live,'☆ 收藏','link'):'';
    return `<div class="row"><div class="entry"><b>${escape(file.name||file.path.split(/[\\/]/).pop())}</b>
      <code>${escape(file.path)}</code>${library&&file.live?library.badges(file):''}</div><div class="buttons">${button('view:'+index,'查看')}${controls}</div></div>`;
  }).join('');
}
function ruleList(entries,context){
  const restart=state.ruleEditing?'':'<p class="warning">当前服务版本仅支持查看。请在原启动窗口按 Ctrl+C，重新运行 start-local.cmd，再刷新页面。</p>';
  return restart+fileList(entries,'rules',context);
}
function locations(data){
  return data.locations.map(l=>`<div class="skillRoot"><div><code>${escape(l.path)}</code>${escape(l.state)}</div></div>`).join('');
}
const warnings=data=>data.warnings.map(text=>`<p class="warning">${escape(text)}</p>`).join('');
const plugins=createPlugins({api,button,tag,heading,escape,textInput,check,dialog,notify,render,empty});
const connections=createConnections({api,button,tag,escape,dialog,notify,render,getState:()=>state});
function toolsView(a,data){
  const header=`<div class="headline"><div><h1>Agent 代理工具</h1><p class="sub">${escape(a.home_key)}</p></div>
    <div class="buttons">${selectList(state.agents,aid,'agent',a=>a.name+' · '+a.home_key)}${button('addAgent','＋ 添加 Agent','primary')}</div></div>`+(library?.toolTabs(a.kind)||'');
  if(a.kind==='dsh'&&library?.toolPage==='plugins')return header+plugins.page(a,data);
  if(library?.toolPage==='settings')return header+library.settings(a);
  if(library?.toolPage==='installed')return header+library.toolsSkills(data,a);
  if(library?.toolPage==='globalRules')return header+`<section>${heading('全局规则',tag(a.name))}${ruleList(data.rules,{scope:'global',id:a.id})}</section>`;
  return header+`<div class="grid"><div class="stack">
      <section>${heading('技能包',tag(data.skills.length+' 个实例'))}${locations(data)}
        <p class="sub">仅列已登记目录中的本机文件，工具能否加载还需核实。</p>${library?button('lib-sources:'+a.id,'修改技能来源','link'):''}${fileList(data.skills,'skills')}${warnings(data)}</section>
    </div><div class="stack"><section>${heading('全局规则',tag(a.name))}${ruleList(data.rules,{scope:'global',id:a.id})}</section>
      <section>${heading('关联项目')}${state.bindings.filter(b=>b.agent_id===aid).map(b=>`<div class="row">${escape(state.projects.find(p=>p.id===b.project_id).name)}${button('open:'+b.project_id,'进入','link')}</div>`).join('')||empty('尚未关联项目')}
      ${button('removeAgent:'+a.id,'移出管理','link danger')}</section></div></div>`;
}
function projectHeader(){
  const p=project();
  return `<div class="headline"><div><h1>${escape(p.name)}</h1><p class="sub">${escape(p.root_path)}</p></div>
    <div class="buttons">${selectList(state.projects,pid,'project',p=>p.name+' · '+p.root_path)}
    ${button('addProject','＋ 添加项目','primary')}</div></div>`;
}
function overview(items){
  const links=bindings();
  const available=state.agents.filter(a=>!links.some(b=>b.agent_id===a.id));
  return `<div class="grid"><div class="stack"><section>${heading('项目关联',button('addAgent','＋ 添加 Agent','link'))}
    ${links.map(b=>{
      const a=tool(b.agent_id);
      if(a.kind==='dsh')return connections.row(a,b);
      return `<div class="row"><div class="entry"><b>${escape(a.name)}</b><small>${escape(a.home_key)}</small><div class="tags">
        ${tag(b.query_enabled?'CLI 可查询':'CLI 查询关闭',b.query_enabled?'ok':'')}${tag(b.report_enabled?'CLI 可上报':'CLI 上报关闭',b.report_enabled?'ok':'')}
        ${tag('MCP '+([b.mcp_read&&'查询',b.mcp_report&&'上报'].filter(Boolean).join(' · ')||'关闭'),b.mcp_read||b.mcp_report?'ok':'')}</div></div>
        <div class="buttons">${button('access:'+b.id,'CLI 权限与凭据')}${button('mcp:'+b.id,'MCP 接入')}${button('unbind:'+b.id,'解绑','link')}</div></div>`;
    }).join('')||empty('关联一个工具，查看项目规则与推荐技能。')}
    ${available.length?`<form data-op="bind"><label>选择已登记的工具<select name="agent">${available.map(a=>option(a.id,a.name+' · '+a.home_key)).join('')}</select></label><button>关联工具</button></form>`:''}
    <div class="hint">关联后允许管理台读取项目内的规则和技能。Agent 查询和上报权限默认关闭。</div></section>
    <section>${heading('项目设置')}<code>${escape(project().root_path)}</code>
      <div>${button('removeProject:'+project().id,'移出管理','danger link')}</div></section></div>
    <div class="stack"><section>${heading('推荐技能',button('skills','配置','link'))}
      ${links.map(b=>`<div class="row"><b>${escape(tool(b.agent_id).name)}</b><div>${escape(b.recommended.join('、')||'暂无推荐')}</div></div>`).join('')||empty('尚未关联工具')}</section>
      <section>${heading('最近产物',button('outputs','查看全部','link'))}${itemRows(items.slice(0,4),false)}</section></div></div>`;
}
function itemRows(items,actions){
  return items.map(item=>`<div class="artifact"><div class="bar"><b>${escape(item.path.split(/[\\/]/).pop())}</b>
    ${tag(({accepted:'已收录',pending:'待确认',deferred:'暂缓'})[item.decision],item.decision==='accepted'?'ok':'warn')}</div>
    <div class="sub">${escape(item.tool)} · ${escape(item.title)} · ${({deliverable:'交付物',intermediate:'中间文件',temporary:'临时文件'})[item.category]}</div>
    <p class="sub">${escape(item.reason)}</p>
    <div class="artifactPath"><code>${escape(item.path)}</code>${button('copyPath','复制路径','link')}</div>
    ${actions?`<div class="buttons">${button('accepted:'+item.id,'确认收录','primary')}${button('deferred:'+item.id,'暂缓')}${button('ignored:'+item.id,'忽略','link')}</div>`:''}</div>`).join('')||empty('暂无记录');
}
function outputs(items){
  return `<div class="grid"><section>${heading('产物建议',tag('人工确认','warn'))}
    ${itemRows(items.filter(i=>i.decision!=='accepted'),true)}<p class="hint">通过已授权的连接助手、CLI 或 MCP 上报。收录前会重新核对文件指纹。</p></section>
    <section>${heading('正式成果',tag('仅索引'))}${itemRows(items.filter(i=>i.decision==='accepted'),false)}</section></div>`;
}

function inspections(rows){
  const controls=`<form data-op="cwd"><div class="buttons"><input type="text" name="cwd" aria-label="项目相对工作目录" value="${escape(cwd)}" placeholder="项目相对工作目录"><button>检查工作目录</button></div></form>`;
  return `<div class="stack">${controls}${rows.map(({b,data,global,error})=>{
    const a=tool(b.agent_id);
    const title=heading(escape(a.name)+' · '+tabs[page],tag(page==='rules'?'预计读取':'仅配置推荐'));
    if(error)return `<section>${title}<p class="warning">${escape(error)}</p></section>`;
    if(page==='rules')return `<section>${title}${ruleList(data.rules,{scope:'project',id:b.id,cwd})}${warnings(data)}</section>`;
    const candidates=data.candidates||[...data.skills,...global.skills];
    const recommended=b.recommended.map(name=>{
      const matches=candidates.filter(s=>s.name===name);
      const preferred=matches.find(s=>s.status==='预计生效');
      const status=preferred?'预计生效':matches.length>1?'同名待确认':matches[0]?.status||(matches.length?'已发现':'未发现');
      return `<div class="row"><div class="entry"><b>${escape(name)}</b>${preferred?`<small>${escape(preferred.path)}</small>`:''}</div>${tag(status,['预计生效','已发现'].includes(status)?'ok':'warn')}</div>`;
    }).join('');
    return `<section>${title}${recommended}
      <form data-op="recommendations:${b.id}">${textInput('names','推荐技能名，多个用逗号分隔',b.recommended.join(', '),false)}
        <div class="buttons"><button class="primary">保存推荐</button>${library?button('lib-recommend:'+b.id,'从组合添加'):''}</div></form>
      <p class="hint">保存不会安装技能。下发前请核对来源及目标目录，预计生效仅基于已授权的文件来源。</p>
      ${library&&b.recommended.length?button('lib-deploy:'+b.id,'一键下发到项目','deploy full'):''}
      <h3>项目技能</h3>${locations(data)}${fileList(data.skills,'skills',{binding:b.id})}${warnings(data)}${warnings(global)}</section>`;
  }).join('')||`<section>${empty('请先在项目中关联 Agent')}${button('projects','返回项目')}</section>`}</div>`;
}
async function render(){
  if(!admin)return lock();
  const revision=++renderId;
  const next=await api('state');
  if(revision!==renderId)return;
  state=next;
  connections.watch();
  if(state.updates){
    if(!updates){
      const {createUpdates}=await import('./updates.js');
      if(revision!==renderId)return;
      updates=createUpdates({api,escape,button,check,dialog,notify,render,isOpen:()=>page==='updates'&&!!admin});
      tabs.updates='版本与更新';
    }
    $('#build').textContent=(state.updates.portable?'本机版':'源码版')+' v'+state.updates.version;
    updates.watch(state.updates);
  }
  if(state.skillLibrary&&!library){
    const {createLibrary}=await import('./library.js');
    if(revision!==renderId)return;
    const css=document.createElement('link');
    css.rel='stylesheet';css.href='/library.css';document.head.append(css);
    library=createLibrary({api,button,heading,empty,escape,option,tag,textInput,dialog,notify,render,getState:()=>({...state,cwd})});
  }
  if(!project()){pid=state.projects[0]?.id;cwd='.'}
  if(!tool(aid))aid=state.agents[0]?.id;
  files=[];
  $('#nav').innerHTML=Object.entries(tabs).map(([id,title],i)=>
    (i===0?'<small>工作空间</small>':i===4?'<small>管理</small>':'')+
    button(id,`<span>${icons[id]}</span>${title}`,id===page?'active':'')).join('');
  if(state.updates)updates.badge(state.updates.latest);
  $('#crumb').textContent='本机工作台　/　'+tabs[page];
  view.innerHTML=empty('读取中…');
  if(page==='guide'){
    const {renderGuide}=await import('./guide.js');
    if(revision===renderId)renderGuide(view);
    return;
  }
  if(page==='updates'){
    const html=await updates.page();
    if(revision===renderId)view.innerHTML=html;
    return;
  }
  if(page==='library'){
    const html=library?await library.shelf():empty('请重启本机服务，刷新后使用技能中心。');
    if(revision===renderId)view.innerHTML=html;
    return;
  }
  if(page==='tools'){
    if(!aid){view.innerHTML=`<section class="empty"><h2>登记第一个 Agent</h2><p>只检查你选择的工具主目录和可选共享目录。</p><div class="buttons">${button('addAgent','＋ 添加 Agent','primary')}</div></section>`;return}
    const data=await api(tool(aid).kind==='dsh'&&library?.toolPage==='plugins'?'pluginList':'global',{id:aid});
    if(revision===renderId)view.innerHTML=toolsView(tool(aid),data);
    return;
  }
  if(!pid){
    view.innerHTML=`<section class="empty"><h2>添加第一个项目</h2><p>登记已有目录，保留文件原位。你可以先单独管理 Agent。</p>
      <div class="buttons">${button('addProject','＋ 添加项目','primary')}${button('tools','Agent 代理工具')}</div></section>`;
    return;
  }
  if(['projects','outputs'].includes(page)){
    const items=await api('items',{project:pid});
    if(revision===renderId)view.innerHTML=projectHeader()+(page==='projects'?overview(items):outputs(items));
  }else{
    const results=await Promise.all(bindings().map(async b=>{
      try{
        const data=await api('inspect',{id:b.id,cwd,scope:page});
        const global=page==='skills'&&!data.candidates?await api('global',{id:b.agent_id}):{warnings:[]};
        return {b,data,global};
      }catch(e){return {b,error:e.message}}
    }));
    if(revision===renderId)view.innerHTML=projectHeader()+inspections(results);
  }
}
function reportError(error){
  if($('#error'))$('#error').textContent=error.message;
  else notify(error.message);
}
function editRule(index,text=files[index].text){
  const file=files[index];
  dialog(file.ref.scope==='global'?'编辑全局规则':'编辑项目规则',
    `<code>${escape(file.path)}</code><label>规则正文<textarea class="content ruleText" name="text" spellcheck="false"></textarea></label>
    <p>确认保存时自动备份原文件。预览不会写入磁盘。</p>`,'planRule:'+index,'预览变更');
  const input=$('.ruleText');
  input.value=text;
  input.focus();
}
function diff(before,after){
  const old=before.replace(/\r\n?/g,'\n').split('\n'),next=after.replace(/\r\n?/g,'\n').split('\n');
  let start=0,end=0;
  const limit=Math.min(old.length,next.length);
  while(start<limit&&old[start]===next[start])start++;
  while(end<limit-start&&old[old.length-1-end]===next[next.length-1-end])end++;
  const block=(lines,cls,sign)=>{
    const changed=lines.slice(start,lines.length-end);
    return changed.length?`<pre class="${cls}">${escape(changed.map(line=>sign+' '+line).join('\n'))}</pre>`:'';
  };
  if(start===old.length&&start===next.length)return '<p>仅文件编码标记或换行格式变化。</p>';
  return `<small>从第 ${start+1} 行开始 · 红色为原文，绿色为新内容</small>${block(old,'remove','−')}${block(next,'add','+')}`;
}
async function previewRule(index,changes){
  const request=api('rulePlan',{...files[index].ref,...changes});
  const previous=modal.firstElementChild;
  const plan=await request;
  if(!modal.open||previous!==modal.firstElementChild)return;
  dialog(changes.restore?'确认恢复规则':'确认规则变更',`<code>${escape(plan.path)}</code>
    <p class="hint">${escape(plan.impact)} 保存前会保留当前版本。</p>
    <div class="content diff">${diff(plan.before,plan.after)}</div>
    ${changes.restore?button('history:'+index,'返回备份列表','link'):button('backRule:'+index,'返回编辑','link')}`,
    'applyRule:'+plan.planId,changes.restore?'确认恢复':'确认保存');
  if(!changes.restore)modal.querySelector('[data-action^="backRule:"]').draft=plan.after;
}
function showMcp(id,mode,issued){
  const b=bindings().find(b=>b.id===id);
  mcpPanel({escape,check,button,dialog},project(),tool(b.agent_id),b,mode,issued);
  modal.scrollTop=0;
}
async function action(btn){
  const [op,id]=btn.dataset.action.split(':');
  if(op==='close')return modal.close();
  if(op==='lock'||!admin)return lock();
  if(op.startsWith('conn-'))return connections.action(op.slice(5),id);
  if(['mcp','mcpRecommendations','mcpRevoke'].includes(op))return showMcp(id,op);
  if(op==='copyMcp'){
    try{
      await navigator.clipboard.writeText($('#mcpConfig').textContent);
      if($('#mcpCopyStatus'))$('#mcpCopyStatus').textContent='配置已复制，不含凭据';
    }catch{if($('#mcpCopyStatus'))$('#mcpCopyStatus').textContent='请手动选择配置并复制'}
    return;
  }
  if(op.startsWith('upd-'))return updates.action(op);
  if(op.startsWith('plug-'))return plugins.action(op.slice(5),id);
  if(op.startsWith('lib-'))return library.action(btn);
  if(Object.hasOwn(tabs,op)){page=op;return render()}
  if(op==='refresh')return render();
  if(op==='open'){pid=id;cwd='.';page='projects';return render()}
  if(op==='addProject')return dialog('添加项目',textInput('name','项目名称')+textInput('path','项目绝对目录')+
    '<p>仅核对目录，不自动关联工具。</p>','projects','登记项目');
  if(op==='addAgent')return dialog('添加 Agent',`<label>工具<select name="kind"><option value="codex">Codex</option><option value="dsh">DSH</option>${state.defaults.opencode?option('opencode','OpenCode'):''}</select></label>
    ${textInput('path','工具主目录',state.defaults.codex)}
    ${library?library.sourceForm():textInput('shared','共享主目录（可选，留空不读取）','',false)}`,'agents','登记工具');
  if(op==='view'){
    const file=files[+id];
    return dialog(file.name||'规则原文',`<code>${escape(file.path)}</code><pre class="content">${escape(file.text)}</pre>`+
      (file.ref?button('editRule:'+id,'编辑','primary'):''));
  }
  if(op==='editRule'||op==='backRule')return editRule(id,btn.draft);
  if(op==='history'){
    const file=files[id];
    const entries=await api('ruleHistory',file.ref);
    dialog('规则备份',`<code>${escape(file.path)}</code><p>保存在本机数据目录中，最多展示最近 30 次变更前的原文。</p>
      ${entries.map(item=>`<div class="row"><div>${new Date(item.created*1000).toLocaleString('zh-CN')} · ${item.operation==='rule-edit'?'编辑前':'恢复前'}</div>
        ${button('restoreRule:'+id+':'+item.id,'预览恢复')}</div>`).join('')||empty('暂无备份')}<p id="error" role="alert"></p>`);
    return;
  }
  if(op==='restoreRule')return previewRule(id,{restore:btn.dataset.action.split(':')[2]});
  if(op==='access'){
    const b=bindings().find(b=>b.id===id);
    return dialog('CLI 权限与凭据',`<p>${escape(project().name)} · ${escape(tool(b.agent_id).name)}</p>
      ${check('read','允许只读查询',b.query_enabled)}${check('report','允许提交完工建议',b.report_enabled)}
      <p>保存会使旧凭据立即失效。开启任一权限将生成新凭据，仅显示一次。权限不包含审批或修改文件。</p>`,'access:'+id,'保存权限');
  }
  if(['removeAgent','removeProject','unbind'].includes(op)){
    return dialog(op==='unbind'?'解除关联？':'移出管理？','<p>将撤销相关凭据并停止访问，保留源文件与已收录索引。</p>',op+':'+id,'确认');
  }
  if(op==='copyPath'){
    const el=btn.parentElement.querySelector('code');
    try{await navigator.clipboard.writeText(el.textContent);notify('已复制文件路径')}
    catch{const r=document.createRange();r.selectNodeContents(el);const s=getSelection();s.removeAllRanges();s.addRange(r);notify('已选中，请按 Ctrl+C 复制')}
    return;
  }
  if(['accepted','ignored','deferred'].includes(op)){
    await api('reviews',{project:pid,id,decision:op});
    await render();
  }
}
async function submit(form){
  const [op,id]=form.dataset.op.split(':');
  const values=Object.fromEntries(new FormData(form));
  if(op==='login'){
    admin=values.admin.trim();
    await render();
    if(admin)sessionStorage.setItem('admin',admin);
    return;
  }
  if(op==='cwd'){cwd=values.cwd.trim()||'.';return render()}
  if(op.startsWith('conn-'))return connections.submit(op.slice(5),id,values);
  if(op.startsWith('upd-'))return updates.submit(op,id,form);
  if(op.startsWith('plug-'))return plugins.submit(op.slice(5),id,form);
  if(op.startsWith('lib-'))return library.submit(op,id,form);
  if(op==='mcpAccess'||op==='mcpRevoke'){
    const read=!!values.read,report=!!values.report;
    if(op==='mcpAccess'&&!read&&!report)throw Error('请至少勾选一项权限，或使用「撤销 MCP 访问」');
    const result=await api('mcpAccess',{id,read,report});
    if(result.token)showMcp(id,op,result.token);
    else{modal.close();notify('MCP 访问已撤销')}
    return render();
  }
  if(op==='mcpRecommendations'){
    await api(op,{id,items:recommendations(values)});
    await render();
    showMcp(id,'mcp');
    return;
  }
  if(op==='planRule')return previewRule(id,{text:values.text});
  if(op==='applyRule'){
    await api('ruleApply',{planId:id,confirmed:true});
    modal.close();
    await render();
    notify('规则已保存，原文已备份');
    return;
  }
  let data={...values,id};
  if(['agents','sources'].includes(op))data.custom=(values.custom||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  if(op==='bind')data.project=pid;
  if(op==='access')data={id,read:!!values.read,report:!!values.report};
  if(op==='recommendations')data={id,names:values.names.split(/[,，]/).map(s=>s.trim()).filter(Boolean)};
  const result=await api(op,data);
  modal.close();
  if(op==='projects'){pid=result.id;cwd='.';page='projects'}
  if(op==='agents')aid=result.id;
  await render();
  if(result.token){
    const cli=escape(result.cli.replaceAll("'","''"));
    const runtime=result.runtime?"$env:Path='"+escape(result.runtime.replaceAll("'","''"))+";'+$env:Path\n":'';
    dialog('本次授权凭据',`<p>仅交给当前项目的 ${result.tool}。在启动工具的 PowerShell 中执行下方命令，提示时粘贴凭据。不要写入仓库或共享规则。</p>
      <pre class="content">${runtime}$env:FIVEKILL5_CLI='${cli}'\n$env:FIVEKILL5_PORT='${location.port}'\n$env:FIVEKILL5_PROJECT_ID='${result.project_id}'\n$env:FIVEKILL5_TOOL='${result.tool}'\n$env:FIVEKILL5_TOKEN=[System.Net.NetworkCredential]::new('',(Read-Host '输入凭据' -AsSecureString)).Password</pre>
      <label>本次凭据<input type="text" readonly id="issued" value="${result.token}"></label>
      <p>只显示一次。重新保存权限将撤销旧凭据。</p>`);
    $('#issued').select();
  }else notify('已保存');
}
document.addEventListener('click',e=>{
  const btn=e.target.closest('[data-action]');
  if(btn)action(btn).catch(reportError);
});
document.addEventListener('submit',e=>{
  e.preventDefault();
  const submitter=e.submitter;
  if(submitter)submitter.disabled=true;
  submit(e.target).catch(reportError).finally(()=>{if(submitter)submitter.disabled=false});
});
document.addEventListener('change',e=>{
  const el=e.target;
  if(el.name==='kind')el.form.elements.path.value=state.defaults[el.value];
  if(el.dataset.switch==='project'){
    const selected=state.projects.find(p=>p.id===el.value);
    if(!selected)return;
    pid=selected.id;cwd='.';
  }
  if(el.dataset.switch==='agent'){
    const selected=tool(el.value);
    if(!selected)return;
    aid=selected.id;
  }
  if(el.dataset.switch)render().catch(reportError);
});
render().catch(reportError);
