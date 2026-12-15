'use strict';
// All interactions are in-memory. No file readers, network calls or host integration.
const $ = selector => document.querySelector(selector);
const entities={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const escapeText = value => String(value).replace(/[&<>"']/g,c=>entities[c]);
const icons = {
  projects:'M3 6h7l2 2h9v12H3z M3 11h18',
  rules:'M5 3h10l4 4v14H5z M9 11h6 M9 15h5 M14 3v5h5',
  skills:'M12 2 3 7l9 5 9-5z M3 12l9 5 9-5 M3 17l9 5 9-5',
  outputs:'M3 12l3-8h12l3 8v8H3z M3 12h6l2 3h2l2-3h6',
  tools:'M9 3v5 M15 3v5 M6 8h12v4a6 6 0 0 1-12 0z M12 18v4',
  history:'M4 11a8 8 0 1 1 1 6 M4 5v6h5 M12 8v5l3 2',
  trash:'M4 6h16 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  right:'M9 6l6 6-6 6', arrow:'M5 12h14 M13 6l6 6-6 6'
};
const pages={projects:'项目',rules:'项目规则',skills:'推荐技能',outputs:'产物',tools:'Agent 代理工具',history:'变更记录',trash:'回收站'};
const tools=['Codex','DSH'];
// Registration belongs to the workspace. Each binding owns its recommendations.
const toolPaths={Codex:'~/.codex/AGENTS.md',DSH:'~/.dsh/AGENTS.md'};
let registry, activeTool, catalog;
const binding=(recommended=[],read=false,report=false)=>({recommended,read,report});
function registerTool(name,rule=''){
  registry[name]??={name,path:toolPaths[name],rule,deleted:false,history:[]};
  activeTool??=name;
}
const linkedProjects=name=>projects.filter(p=>Object.hasOwn(p.agents,name));
const ruleOwner=()=>page==='tools'?registry[activeTool]:current;
const ruleLabel=()=>page==='tools'?activeTool+' 全局 AGENTS.md':'项目 AGENTS.md';
function impact(){
  if(page!=='tools')return '项目 AGENTS.md · '+(Object.keys(current.agents).join('、')||'无已关联工具')+'。共享文件也可能被其他工具读取。';
  return registry[activeTool].path+' · 已关联 '+linkedProjects(activeTool).length+' 个项目。修改可能影响所有使用 '+activeTool+' 的项目，包括未登记的项目。';
}
const icon=(key,size=18)=>`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[key]}"/></svg>`;
const badge=name=>`<span class="agent ${name==='DSH'?'dsh':''}"><i>${name==='DSH'?'D':'›_'}</i>${name}</span>`;
const btn=(action,label,cls='')=>`<button class="${escapeText(cls)}" data-action="${escapeText(action)}">${label}</button>`;
const bar=(label,extra='')=>`<div class="bar"><h2>${label}</h2>${extra}</div>`;
const pill=(text,cls='')=>`<span class="pill ${cls}">${text}</span>`;
const check=(id,text,value=false)=>`<label class="check"><input type="checkbox" id="${id}" ${value?'checked':''}> ${text}</label>`;
const empty=text=>`<div class="empty">${text}</div>`;
const newProject=(name,path)=>({
  name,path,agents:{},items:[],history:[],rule:'',deleted:false,src:false,root:false,focus:''
});
function sample() {
  const p=newProject('城市出行研究','D:\\Projects\\UrbanLab');
  p.src=true;
  p.agents={Codex:binding(['req-clarifier','data-review','report-writer'],true,true),DSH:binding(['data-review','note-export'],true)};
  p.rule='# 项目约定\n\n- 报告中注明数据来源与采样日期。\n- 正式交付物放入 outputs 目录。';
  catalog=[
    sampleBundle('req-clarifier','1.0.0','codex'),
    sampleBundle('req-clarifier','1.0.0','shared'),
    sampleBundle('data-review','1.3.0','dsh',p),
    sampleBundle('report-writer','1.1.0','codex'),
    sampleBundle('note-export','1.4.0','dsh')
  ];
  p.items=[
    {name:'城市出行报告.pdf',folder:'outputs',reason:'最终交付，包含图表与研究结论',status:'待确认'},
    {name:'数据来源清单.csv',folder:'outputs\\引用资料',reason:'可用于核对报告中的引用',status:'待确认'},
    {name:'合并草稿.md',folder:'drafts',reason:'中间产物，内容已合入报告',status:'待确认',extra:true},
    {name:'研究提纲.md',folder:'notes',status:'已收录',snapshot:false}
  ];
  return p;
}
let projects, current, page, selected, snapshot, timer;
const modal=$('#modal');
function notify(text) {
  clearTimeout(timer);
  $('#notice').textContent=text;
  timer=setTimeout(()=>$('#notice').textContent='',2800);
}
function openDialog(title,body,action,label){
  modal.innerHTML=bar('<span id="dialogTitle"></span>',btn('close','关闭','link'))+body+
    (action?`<footer>${btn('close','取消')}${btn(action,label,'primary')}</footer>`:'');
  $('#dialogTitle').textContent=title;
  if(!modal.open) modal.showModal();
}
function navigate(next){
  modal.close();
  transfer=null;
  $('#notice').textContent='';
  page=next;
  selected=new Set();
  snapshot=false;
  render();
}
function reset(blank=false){
  registry={};
  catalog=[];
  activeTool=null;
  if(!blank){
    registerTool('Codex','# Codex 工作约定\n\n- 默认使用中文沟通。\n- 修改代码前先检查工作区。\n- 完成后说明测试结果。');
    registerTool('DSH','# DSH 工作约定\n\n- 报告中区分事实与假设。\n- 整理交付物时保留原文件。');
  }
  projects=blank?[]:[sample()];
  current=projects[0];
  navigate('projects');
}
function save(message) {
  ruleOwner().history.unshift(message);
  navigate(page);
  notify('演示 · '+message);
}
function rulesCard(full=false){
  const agents=Object.keys(current.agents).filter(agent=>!current.focus||agent===current.focus);
  const chains=agents.map(agent=>{
    const codex=agent==='Codex';
    const chain=[];
    if(current.rule)chain.push(['AGENTS.md','项目共用']);
    if(current.src&&!current.root)chain.push([codex?'src/AGENTS.override.md':'src/AGENTS.md','工作目录']);
    return `<div class="chain">${badge(agent)}${chain.map(([name,source])=>`<div class="node"><small>${source}</small><code>${name}</code></div>`).join('')||empty('未提供规则样本')}</div>`;
  });
  return `<section>${bar('项目规则读取顺序',full?pill('预计读取'):btn('rules','查看详情 '+icon('arrow',15),'link'))}
    ${chains.length?`<div class="compare">${chains.join('')}</div>`:empty('尚未关联 Agent')}
    ${current.src&&agents.length?`<div class="hint">${current.root?'项目根目录不读取 src 内的规则。':agents.map(a=>a==='Codex'?'Codex 优先选用同层 override，跳过 src/AGENTS.md。':'DSH 选用 src/AGENTS.md。').join(' ')} 均为样例推算。</div>`:''}
    </section>${full?`<section>${bar('项目 AGENTS.md',btn('edit',current.rule?'编辑规则':'新建规则','primary'))}
    ${current.rule?`<pre>${escapeText(current.rule)}</pre>${btn('delete','移入回收站')}`:empty('暂无项目规则')}
    </section>`:''}`;
}
function skillsCard(){
  const agents=Object.keys(current.agents);
  if(!agents.length)return `<section>${bar('推荐技能',btn('bindings','关联 Agent'))}${empty('关联后可分别配置推荐技能')}</section>`;
  const full=page==='skills';
  const cards=agents.map(agent=>{
    const a=current.agents[agent];
    const target=projectTarget(agent);
    const installed=a.recommended.filter(name=>atTarget(target,name)).length;
    const rows=a.recommended.map(name=>{
      const {status,detail}=matchSkill(agent,name);
      const local=atTarget(target,name);
      return `<div class="row"><div class="title">${full?'':badge(agent)}<div><b class="filename">${escapeText(name)}</b>
        ${full?`<div class="sub">${escapeText(detail)}</div>`:''}</div></div>
        <div class="buttons">${full&&local?pill('项目已有 v'+local.version,'ok'):''}${pill(status,status==='已发现'?'ok':'warn')}</div></div>`;
    }).join('');
    if(!full)return rows||`<div class="row">${badge(agent)}<small>暂无推荐</small></div>`;
    return `<section>${bar(badge(agent),btn('recommend-'+agent,'配置推荐','primary'))}
      <div class="skillRoot"><small>项目下发目录 · 已有 ${installed} / ${a.recommended.length} 项</small><code>${escapeText(target.path)}</code></div>
      ${rows||empty('暂无推荐技能')}
      ${a.recommended.length?btn('deploy-'+agent,'一键下发到项目','full deploy'):''}
      <div class="row"><small>${a.read?'已授权只读查询':'未授权查询，仅管理台可见'}</small>${btn('tool-'+agent,'管理技能包 '+icon('arrow',14),'link')}</div></section>`;
  }).join('');
  if(full)return `<div class="stack"><div class="compare">${cards}</div>
    <section>${bar('让 Agent 知道项目推荐',btn('guide','预览规则指引','link'))}
      <p>可在项目 AGENTS.md 中提示工具按需查询推荐。授权后，点击「权限试验」可模拟查询结果。</p>
      <div class="hint">推荐仅用于当前项目，按工具分别保存。已发现表示找到一个候选，实际是否启用或调用由工具决定。</div>
    </section></div>`;
  return `<section>${bar('推荐技能',btn('skills','查看与配置 '+icon('arrow',15),'link'))}${cards}</section>`;
}
function recommend(agent){
  const selected=current.agents[agent].recommended;
  const names=[...new Set([...projectSkills(agent).map(s=>s.name),...selected])];
  const choices=names.map(name=>`<label class="review"><input type="checkbox" name="recommended" value="${escapeText(name)}" ${selected.includes(name)?'checked':''}>
    <span>${escapeText(name)}<small>${matchSkill(agent,name).status}</small></span></label>`).join('');
  openDialog(agent+' · 配置推荐',`<p>仅对「${escapeText(current.name)}」生效。不安装、启停或删除技能，也不改写 AGENTS.md。</p>
    ${choices}<label class="check">补充技能名（可选）<input id="extraSkill" type="text" placeholder="例如 data-review，多个名称用逗号分隔"></label>`,
    'saveRecommendations-'+agent,'保存推荐');
}
function artifactPath(item){
  const path=[current.path,item.folder,item.name].join('\\');
  return `<div class="artifactPath"><code>${escapeText(path)}</code>
    <button class="link" data-action="copyPath" aria-label="复制 ${escapeText(item.name)} 的完整路径">复制路径</button></div>`;
}
async function copyArtifactPath(button){
  const path=button.closest('.artifactPath').querySelector('code');
  try{
    await navigator.clipboard.writeText(path.textContent);
    if(button.isConnected)notify('已复制文件路径');
  }catch{
    if(!button.isConnected)return;
    const range=document.createRange();
    range.selectNodeContents(path);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    notify('已选中路径，请按 Ctrl+C 复制');
  }
}
function reviewCard(){
  const row=(item,i)=>`<div class="review candidate"><label><input type="checkbox" data-index="${i}" ${selected.has(i)?'checked':''}>
    <span><b>${escapeText(item.name)}</b><small>${escapeText(item.reason)}${item.status==='暂缓'?' · 已暂缓':''}</small></span></label>
    ${artifactPath(item)}</div>`;
  const rows=extra=>current.items.map((item,i)=>['待确认','暂缓'].includes(item.status)&&Boolean(item.extra)===extra?row(item,i):'').join('');
  const main=rows(false), extra=rows(true);
  return `<section>${bar('产物建议',pill('人工确认','warn'))}
    ${main||extra?`<div class="title">${badge('Codex')}<small>整理调研报告</small></div>${main}
      ${extra?`<details><summary>查看中间产物</summary>${extra}</details>`:''}
      ${check('snapshot','同时保存本地快照',snapshot)}
      ${btn('accept','确认收录所选 '+selected.size+' 项','primary full')}
      <div class="buttons">${btn('later','暂缓所选','link')}${btn('ignore','忽略所选','link')}</div>
      <p class="sub">默认仅建索引。忽略建议不会删除文件。</p>`:empty('暂无待审建议')}</section>`;
}
function outputsCard(){
  const rows=current.items.filter(x=>x.status==='已收录').map(x=>`<div class="artifact">
    <div class="bar"><div class="title"><span class="symbol file">${icon('rules')}</span><b>${escapeText(x.name)}</b></div>
    ${pill(x.snapshot?'含快照':'仅索引',x.snapshot?'ok':'')}</div>${artifactPath(x)}</div>`);
  return `<section>${bar('正式成果',pill(rows.length+' 项'))}${rows.join('')||empty('尚未收录')}</section>`;
}
function agentsCard(){
  return `<section>${bar('项目关联',btn('bind','管理关联','link'))}
    ${Object.entries(current.agents).map(([name,a])=>`<div class="row">${badge(name)}
      <div class="buttons">${pill(a.read?'可查询':'查询关闭',a.read?'ok':'')}${pill(a.report?'可上报':'上报关闭',a.report?'ok':'')}</div>${btn('access-'+name,'权限')}</div>`).join('')||empty('尚未关联工具')}
    <p class="hint">查询与完工上报分别授权。权限只应用于当前项目。</p></section>`;
}
function toolsView(){
  const names=Object.keys(registry);
  const head=`<div class="headline"><div class="title"><span class="folder">${icon('tools',28)}</span>
    <div><h1>Agent 代理工具</h1><p class="sub">按工具独立管理全局规则、技能包与插件，无需选择项目。</p></div></div>
    ${names.length<tools.length?btn('register','＋ 添加 Agent','primary'):pill('已登记 '+names.length+' 个工具','ok')}</div>`;
  if(!activeTool)return head+'<section class="empty toolEmpty"><h2>尚未添加 Agent</h2><p>手动添加 Codex 或 DSH 后即可管理全局规则和技能包。</p></section>';
  const a=registry[activeTool];
  const linked=linkedProjects(a.name);
  return head+`<div class="tabs">${names.map(n=>btn('tool-'+n,badge(n),n===activeTool?'active':'')).join('')}</div>
    <div class="grid"><div class="stack">
      ${inventory()}
      ${skillBin()}
      <section>${bar('工具变更记录')}
        ${a.history.map(item=>`<div class="row">${escapeText(item)}</div>`).join('')||empty('暂无变更记录')}
      </section>
    </div><div class="stack">
      <section>${bar('全局 AGENTS.md',btn('edit',a.rule?'编辑全局规则':'新建全局规则','primary'))}
        <code class="toolPath">${a.path}</code>
        ${a.rule?`<pre class="globalRule">${escapeText(a.rule)}</pre>${btn('delete','移入回收站')}`:empty('暂未创建全局规则')}
        <div class="hint">${impact()}</div>
      </section>
      <section>${bar('关联项目',pill(linked.length+' 个'))}
        ${linked.map(p=>`<div class="row"><div><b>${escapeText(p.name)}</b><div class="sub">${escapeText(p.path)}</div></div></div>`).join('')||empty('尚未关联项目')}
      </section>
      <section>${bar('插件',pill('只读'))}${empty('当前样例未登记插件')}</section>
      <section>${bar('全局规则回收站',pill('保留 30 天'))}
        ${a.deleted?`<div class="row">${a.name} · AGENTS.md ${btn('restore','恢复')}</div>`:empty('回收站为空')}
      </section>
    </div></div>`;
}
function trial(){
  const names=Object.keys(current?.agents||{});
  if(!names.length)return openDialog('权限试验','<p>请先添加项目并手动关联 Agent。</p>');
  openDialog('权限试验',`<p>只模拟当前项目的授权判断，不会调用真实 Agent 或写入建议。</p>
    <div class="buttons"><select id="who" aria-label="试验工具">${names.map(a=>`<option>${a}</option>`).join('')}</select>
    <select id="what" aria-label="试验操作"><option value="read">查询待确认产物</option>
    <option value="skills">查询推荐技能</option><option value="report">提交完工建议</option><option value="write">直接批准收录</option></select></div>
    <pre id="result" aria-live="polite"></pre>`,'bindings','管理项目权限');
  showResult();
}
function showResult(){
  const a=current.agents[$('#who').value], action=$('#what').value;
  const files=current.items.filter(x=>x.status==='待确认'&&!x.extra).map(x=>x.name);
  $('#result').textContent=action==='write'?'拒绝 · 只有用户可在管理台确认收录':
    !a[action==='skills'?'read':action]?'拒绝 · 未授予此权限':
    action==='skills'?'允许 · 本项目推荐 '+a.recommended.length+' 项\n'+a.recommended.map(name=>name+' · '+matchSkill($('#who').value,name).status).join('\n'):
    action==='report'?'允许 · 可提交建议，不会自动收录':
    '允许 · 待确认 '+files.length+' 项\n'+files.join('\n');
}
function render(){
  const pending=current?.items.filter(x=>x.status==='待确认'&&!x.extra).length;
  $('#nav').innerHTML=Object.entries(pages).map(([key,name],i)=>
    (i===0?'<small>工作空间</small>':i===4?'<small>管理</small>':'')+
    btn(key,icon(key)+name+(key==='outputs'&&pending?`<span class="count">${pending}</span>`:''),key===page?'active':'')).join('');
  $('#crumb').innerHTML='本地工作台 '+icon('right',14)+' <b>'+(pages[page]||'项目关联')+'</b>';
  $('[data-action="trial"]').hidden=page==='tools'||!current;
  const view=$('#view');
  if(page==='tools'){
    view.innerHTML=toolsView();
    return;
  }
  if(!current){
    view.innerHTML=`<section class="empty"><h2>添加第一个项目</h2><p>只管理你选择的目录和 Agent。此预览不会访问磁盘。</p>
    <div class="buttons">${btn('create','＋ 添加项目','primary')}${btn('tools',activeTool?'Agent 代理工具':'添加 Agent')}${btn('reset','加载示例项目')}</div></section>`;
    return;
  }
  const stack=body=>`<div class="stack">${body}</div>`;
  const grid=(a,b)=>`<div class="grid">${stack(a)}${stack(b)}</div>`;
  const panels={
    projects:()=>grid(rulesCard()+skillsCard(),reviewCard()+outputsCard()),
    rules:()=>stack(rulesCard(true)),skills:skillsCard,outputs:()=>grid(outputsCard(),reviewCard()),
    bindings:agentsCard,
    history:()=>`<section>${bar('变更记录')}${current.history.map(x=>`<div class="row">${escapeText(x)}</div>`).join('')||empty('当前项目还没有演示操作')}</section>`,
    trash:()=>`<section>${bar('回收站',pill('保留 30 天'))}${current.deleted?`<div class="row">项目 AGENTS.md ${btn('restore','恢复')}</div>`:empty('回收站为空')}</section>`
  };
  view.innerHTML=`<div class="headline"><div class="title"><span class="folder">${icon('projects',29)}</span>
    <div><h1>${escapeText(current.name)}</h1><p class="sub">${escapeText(current.path)}</p></div></div>
    <div class="buttons">${projects.length>1?`<select id="switch" aria-label="切换项目">${projects.map((p,i)=>`<option value="${i}" ${p===current?'selected':''}>${escapeText(p.name)}</option>`).join('')}</select>`:''}
    ${btn('create','＋ 添加项目')}${btn('bindings','项目关联','primary')}</div></div>
    ${ruleControls()}
    ${panels[page]()}`;
  syncButtons();
}
function ruleControls(){
  if(!['projects','rules'].includes(page))return `<div class="tabs">${btn('projects','← 项目概览')}<b>${pages[page]||'项目关联'}</b></div>`;
  const tabs=['',...Object.keys(current.agents)].map(a=>
    btn('focus-'+a,a||'全部项目规则',current.focus===a?'active':'')).join('');
  const select=current.src?`<select id="cwd" aria-label="规则工作目录"><option value="root">项目根目录</option>
    <option value="src" ${current.root?'':'selected'}>目录 / src</option></select>`:'';
  return `<div class="tabs">${tabs}${select}</div>`;
}
function syncButtons(){
  for(const action of ['accept','ignore','later']){
    const b=$('[data-action="'+action+'"]');
    if(!b)continue;
    b.disabled=!selected.size;
    if(action==='accept') b.textContent='确认收录所选 '+selected.size+' 项';
  }
}

document.addEventListener('change',({target})=>{
  if(target.id==='copyTarget'||target.matches('[data-source]'))refreshTransfer();
  if(target.id==='cwd'){current.root=target.value==='root';render();}
  if(target.id==='who'||target.id==='what')showResult();
  if(target.id==='switch'){current=projects[+target.value];navigate('projects');}
  if(target.id==='snapshot')snapshot=target.checked;
  if(target.dataset.index!==undefined){
    if(target.checked)selected.add(+target.dataset.index);
    else selected.delete(+target.dataset.index);
    syncButtons();
  }
});
let draft='';
document.addEventListener('click',event=>{
  const action=event.target.closest('[data-action]')?.dataset.action;
  if(!action)return;
  if(Object.hasOwn(pages,action))return navigate(action);
  const [cmd,arg]=action.split('-');
  if(['tool','enroll','access','accessSave','recommend','saveRecommendations','deploy'].includes(cmd)&&!tools.includes(arg))return;
  switch(cmd){
    case 'bindings':return navigate('bindings');
    case 'tool':activeTool=arg;return navigate('tools');
    case 'register':
      return openDialog('添加 Agent','<p>在演示工作台登记一个工具。不会扫描本机，也不会自动关联项目。</p>'+
        tools.filter(name=>!registry[name]).map(name=>`<div class="row">${badge(name)}<code>${toolPaths[name]}</code>${btn('enroll-'+name,'添加')}</div>`).join(''));
    case 'enroll':
      registerTool(arg);
      activeTool=arg;
      return navigate('tools');
    case 'focus':current.focus=arg;return render();
    case 'trial':return trial();
    case 'close': return modal.close();
    case 'reset': return reset();
    case 'empty':
      return openDialog('体验空白工作台','<p>将清空本次演示中的临时操作。刷新页面即可重新加载样例。</p>','blank','进入空白工作台');
    case 'blank': return reset(true);
    case 'create':
      return openDialog('添加演示项目',`<p>请使用虚构名称和路径。本页不保存输入，刷新后恢复样例。</p>
        <label>项目名称<input type="text" id="name" maxlength="60" required placeholder="例如：读书笔记"></label>
        <label>项目目录<input type="text" id="path" required placeholder="D:\\Work\\Reading"></label>
        <h3>手动关联 Agent（可选）</h3>${Object.keys(registry).map(a=>check(a,a)).join('')||'<p>可稍后在「Agent 代理工具」中添加工具。</p>'}`,'add','添加项目');
    case 'add': {
      const name=$('#name'), path=$('#path');
      for(const field of [name,path]){
        field.setCustomValidity(!field.value.trim()?'请填写此项':'');
        if(!field.reportValidity())return;
      }
      const key=s=>s.trim().replaceAll('/','\\').replace(/\\+$/,'').toLowerCase();
      if(projects.some(p=>key(p.path)===key(path.value))){
        path.setCustomValidity('演示项目已存在');path.reportValidity();return;
      }
      current=newProject(name.value.trim(),path.value.trim());
      projects.push(current);
      for(const a of Object.keys(registry))if($('#'+a).checked)current.agents[a]=binding();
      navigate('projects');return save('已添加项目');
    }
    case 'bind':
      if(!activeTool)return openDialog('尚未登记工具','<p>请先添加 Agent，然后回到本项目选择关联。</p>','tools','前往 Agent 代理工具');
      return openDialog('选择关联的 Agent','<p>新增关联时两项权限均关闭。取消勾选将撤销授权，保留已有资料。</p>'+
        Object.keys(registry).map(a=>check(a,a,!!current.agents[a])).join(''),'bindSave','保存关联');
    case 'bindSave':
      current.focus='';
      for(const a of Object.keys(registry)){
        if($('#'+a).checked)current.agents[a]??=binding();
        else delete current.agents[a];
      }
      return save('已保存项目关联');
    case 'access': {
      const a=current.agents[arg];
      return openDialog(arg+' · 项目权限',check('read','允许只读查询',a.read)+check('report','允许提交完工建议',a.report)+
      '<p>只读查询的结果将进入当前 Agent 上下文。仅上报时不能读取清单。两项均不允许批准收录或修改文件。</p>','accessSave-'+arg,'保存权限');
    }
    case 'accessSave':
      current.agents[arg]={...current.agents[arg],read:$('#read').checked,report:$('#report').checked};
      return save('已更新 '+arg+' 权限');
    case 'edit':
      draft=ruleOwner().rule; return edit();
    case 'template':
      $('#rule').value+='\n\n## 交付要求\n- 完成任务后列出产物建议及保留理由。';return;
    case 'preview':
      draft=$('#rule').value.trim();
      if(!draft||draft===ruleOwner().rule){$('#rule').setCustomValidity('请填写有变化的规则内容');$('#rule').reportValidity();return;}
      return openDialog('确认规则变更',`<p>${impact()}</p>
        <small>原内容</small><pre class="remove">${escapeText(ruleOwner().rule)||'文件不存在'}</pre>
        <small>新内容</small><pre class="add">${escapeText(draft)}</pre>${btn('back','返回编辑','link')}`,'write','确认演示变更');
    case 'back':return edit();
    case 'write':ruleOwner().rule=draft;return save('已更新'+ruleLabel());
    case 'delete':
      if(ruleOwner().deleted)return openDialog('已保留一个删除版本','<p>原型仅保留一个回收版本，请重置演示后再试。</p>');
      return openDialog('移入回收站？','<p>'+impact()+'</p><p>演示回收站默认保留 30 天。</p>','remove','确认移入');
    case 'remove':ruleOwner().deleted=ruleOwner().rule;ruleOwner().rule='';return save(ruleLabel()+' 已移入回收站');
    case 'restore':
      if(ruleOwner().rule)return openDialog('恢复冲突','<p>同名规则已存在，未覆盖。请保留已有变更。</p>');
      ruleOwner().rule=ruleOwner().deleted;ruleOwner().deleted=false;return save('已恢复'+ruleLabel());
    case 'recommend':return recommend(arg);
    case 'guide': {
      const guide='## 项目推荐技能\n- 如果已接入 5KILL5 且有只读授权，开始任务时查询本项目为当前工具推荐的技能。\n- 仅在任务匹配、来源明确且技能可用时考虑使用。无法查询或技能缺失时跳过，不自动安装或更改配置。';
      draft=current.rule.includes(guide)?current.rule:[current.rule,guide].filter(Boolean).join('\n\n');
      return edit();
    }
    case 'saveRecommendations': {
      const names=Array.from(modal.querySelectorAll('[name="recommended"]:checked'),input=>input.value);
      const extra=$('#extraSkill').value.split(/[,，]/).map(s=>s.trim()).filter(Boolean);
      current.agents[arg].recommended=[...new Set([...names,...extra])];
      return save('已更新 '+arg+' 的项目推荐技能');
    }
    case 'deploy':return startTransfer(arg);
    case 'copy':return startTransfer(null,catalog[+arg]);
    case 'applyTransfer':return applyTransfer();
    case 'uninstall':return confirmUninstall(catalog[+arg]);
    case 'removeSkill':return toggleSkill(catalog[+arg],true);
    case 'restoreSkill':return toggleSkill(catalog[+arg],false);
    case 'copyPath':return copyArtifactPath(event.target.closest('button'));
    case 'skill':return viewSkill(+arg);
    case 'upgrade': {
      const s=catalog[+arg];
      return openDialog('整包升级预览',`<p>样例 ZIP · ${s.name} · ${escapeText(skillPath(s))}</p>
        <h3>v${s.version} → v2.0.0</h3><pre>修改  SKILL.md</pre><pre class="remove">移除  references/guide.md</pre>
        <pre class="add">新增  references/manual.md</pre><p>此实例涉及 ${s.agents.join("、")}。仅替换此实例。其他同名副本保留原版本。演示不会解压文件。</p>`,'install-'+arg,'确认演示升级');
    }
    case 'install': {
      const s=catalog[+arg];
      Object.assign(s,sampleContent(s.name,'2.0.0'));
      return recordSkills([s],'已升级');
    }
    case 'accept':case 'later':case 'ignore':{
      const status={accept:'已收录',later:'暂缓',ignore:'已忽略'}[cmd];
      for(const i of selected){
        current.items[i].status=status;
        current.items[i].snapshot=cmd==='accept'&&snapshot;
      }
      return save(status+' '+selected.size+' 项建议');
    }
  }
});
function edit(){
  openDialog('编辑'+ruleLabel(),`<p>${impact()}</p>
    <textarea id="rule" aria-label="规则正文">${escapeText(draft)}</textarea>${btn('template','＋ 追加交付模板')}`,'preview','预览变更');
}
reset();
