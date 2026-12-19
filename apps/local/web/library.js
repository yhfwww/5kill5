import {createHubUI} from './hub.js';
export function createLibrary({api,button,heading,empty,escape,option,tag,textInput,dialog,notify,render,getState}){
  const $=s=>document.querySelector(s);
  const link=(op,label,cls='')=>button('lib-'+op,label,cls);
  const sig=r=>[r.name,r.version?'v'+r.version:'',r.id?.slice(0,8)].filter(Boolean).join(' · ');
  const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB';
  const format=s=>s.layout==='flat'?'单文件':'目录包';
  const path=p=>`<code class="sourcePath">${escape(p)}</code>`;
  const selected=()=>[...document.querySelectorAll('input[name="pick"]:checked')].map(el=>el.value);
  const mark=(id,name)=>`<input type="checkbox" name="pick" value="${id}" aria-label="选择 ${escape(name)}">`;
  const hub=createHubUI({api,link,path,heading,empty,escape,option,tag,textInput,dialog,render,notify,choose,preview,sig});
  let tab='saved',cache,scan,toolsTab='overview',transfer;
  const nav=(id,title)=>link(id,title,tab===id?'active':'');
  const toolTabs=kind=>{
    if(kind!=='dsh'&&toolsTab==='plugins')toolsTab='overview';
    const tabs=[['overview','概览'],['installed','技能包']];
    if(kind==='dsh')tabs.push(['plugins','我的插件']);
    tabs.push(['globalRules','全局规则'],['settings','来源设置']);
    return `<div class="tabs">${tabs.map(([k,v])=>link('tool:'+k,v,toolsTab===k?'active':'')).join('')}</div>`;
  };
  const settings=(a)=>`<section>${heading('技能来源',link('sources:'+a.id,'修改来源'))}
    <h3>工具主目录</h3>${path(a.home_key)}
    <h3>共享主目录</h3>${a.shared_path?path(a.shared_path):'<p>未授权</p>'}
    ${a.kind==='opencode'?'<h3>Claude 兼容主目录</h3>'+(a.claude_path?path(a.claude_path):'<p>未授权</p>'):''}
    <h3>自定义技能目录</h3>${JSON.parse(a.skill_dirs).map(path).join('')||'<p>未登记</p>'}
    <div class="hint">自定义路径及顺序应与宿主配置一致，登记不会修改宿主配置。</div></section>`;
  function sourceForm(a){
    const shared=a?.shared_path||'';
    return `${textInput('shared','共享主目录（可选）',shared,false)}
      ${link('suggest','填入建议目录','link')}<small id="suggestPath">${escape(a?.kind==='dsh'?getState().defaults.dshShared:getState().defaults.shared)}</small>
      <div id="openCodeOptions" ${a?.kind==='opencode'?'':'hidden'}>
        <p>OpenCode v2 使用全局配置目录。共享主目录只检查 skills。授权 Claude 兼容目录后，也会在全局 AGENTS.md 缺失时查看 CLAUDE.md。</p>
        ${textInput('claude','Claude 兼容主目录（可选）',a?.claude_path||'',false)}
        ${link('suggestClaude','填入 Claude 目录','link')}<small>${escape(getState().defaults.claude)}</small>
      </div>
      <label>自定义技能目录（每行一个绝对路径）<textarea name="custom" rows="3">${escape(a?JSON.parse(a.skill_dirs).join('\n'):'')}</textarea></label>
      <p>确认后读取所选主目录下的规则和 skills 及指定的自定义技能目录。留空的来源不会扫描。</p>`;
  }
  function capability(s){
    if(s.user===null&&s.model!==null)return tag(s.model?'模型可见':'仅按 ID 加载');
    return s.model===null?'':tag('模型 '+(s.model?'允许':'关闭'))+tag('用户 '+(s.user?'允许':'关闭'));
  }
  function badges(s){
    return `<div class="tags">${tag(s.source+(s.rank?' · '+s.rank:''))}${tag(s.status,s.status==='预计生效'?'ok':s.status==='已发现'?'':'warn')}${capability(s)}</div>
      ${s.displayName&&s.displayName!==s.name?`<small>显示名 · ${escape(s.displayName)}</small>`:''}
      ${s.issues?.length?`<small class="warning">${escape(s.issues.join('、'))}</small>`:''}`;
  }
  function toolsSkills(data,a){
    return `<section>${heading('技能包',link('sources:'+a.id,'修改来源','link'))}
      ${data.locations.map(l=>`<div class="skillRoot"><b>${escape(l.source)}</b> · ${escape(l.state)}${path(l.path)}</div>`).join('')}
      ${a.kind==='dsh'?'<p class="hint">按文件来源预计同层顺序。用户插件见「我的插件」。预设、插件提供的技能和内置技能未参与加载判断。</p>':''}
      ${a.kind==='opencode'?'<p class="hint">OpenCode v2 按路径确定技能 ID。只按已授权目录预计生效顺序，未核实宿主开关、远程来源和运行时权限。</p>':''}
      ${data.warnings.map(w=>`<p class="warning">${escape(w)}</p>`).join('')}
      ${hub.links(data.links)}${liveList(data.skills)} </section>`;
  }
  function search(){
    return `<div class="shelfActions"><input type="search" id="skillSearch" placeholder="搜索技能、说明或路径" aria-label="搜索技能">
      <div class="buttons">${link('selectVisible','全选当前结果','link')}${link('clear','清空选择','link')}<span id="picked" aria-live="polite">已选 0 项</span></div></div>`;
  }
  function countSelection(){
    const count=selected().length;
    const hidden=document.querySelectorAll('[data-filter][hidden] input[name="pick"]:checked').length;
    $('#picked').textContent='已选 '+count+' 项'+(hidden?'（含 '+hidden+' 项未显示）':'');
  }
  function liveList(rows){
    if(!rows.length)return empty('未在已授权目录发现技能');
    return search()+`<div class="buttons selection">${link('collect','收藏所选','primary')}${link('transfer','复制到…')}${link('uninstall','卸载所选','danger link')}</div>
    ${rows.map(s=>`<div class="shelfRow" data-filter>
      ${mark(s.live,s.name)}
      <div class="entry"><div class="buttons"><b>${escape(s.name)}</b>${tag(format(s))}${s.version?tag('v'+s.version):''}</div>
      ${s.consumers?s.consumers.map(c=>`<div class="buttons">${escape(c.label)}${badges(c)}</div>`).join(''):badges(s)}
      ${s.description?`<small>${escape(s.description)}</small>`:''}${path(s.path)}${hub.live(s)}
      ${s.preferred&&s.preferred!==s.path?`<small>同层优先来源 · ${escape(s.preferred)}</small>`:''}</div>
      <div class="buttons">${link('details:'+s.live,'详情','link')}${link('collect:'+s.live,'☆ 收藏')}</div>
    </div>`).join('')}`;
  }
  function savedList(){
    if(!cache.saved.length)return `<section class="empty"><h2>收藏你的第一个技能</h2>
      <p>收藏会在本机完整保存正文和附件，移除来源工具后仍可安装。</p>
      <div class="buttons">${link('catalog','从全部已安装技能中选择','primary')}</div></section>`;
    return `<section>${search()}<div class="buttons selection">${link('install','安装所选','primary')}${link('group','组合所选')}</div>
      ${cache.saved.map(s=>`<div class="shelfRow" data-filter>${mark(s.id,s.name)}
        <div class="entry"><div class="buttons"><b>${escape(s.name)}</b>${s.version?tag('v'+s.version,'ok'):''}${tag(format(s))}<small>${s.id.slice(0,8)}</small></div>
        <small>${escape(s.description)}</small>
        <small>${s.files} 个文件 · ${size(s.bytes)} · ${new Date(s.created_at*1000).toLocaleDateString('zh-CN')}</small>
        ${path(s.origin)}</div>
        <div class="buttons">${link('savedView:'+s.id,'查看','link')}${link('install:'+s.id,'安装')}${s.layout==='bundle'?hub.act('publish',s.id,'加入公共库'): ''}${link('forget:'+s.id,'移除','link danger')}</div>
      </div>`).join('')}</section>`;
  }
  function groupList(){
    return `<section>${heading('我的组合',link('group','＋ 新建组合','primary'))}
      ${cache.groups.map(g=>`<div class="row"><div class="entry"><b>${escape(g.name)}</b><div class="tags">
        ${g.members.map(id=>tag(sig(cache.saved.find(s=>s.id===id)))).join('')}</div></div>
        <div class="buttons">${link('bundle:'+g.id,'安装组合','primary')}${link('group:'+g.id,'编辑')}${link('ungroup:'+g.id,'解散','link danger')}</div></div>`).join('')||
        empty('选择收藏的具体版本，保存为写作、开发或研究等常用组合。')}</section>`;
  }
  async function shelf(){
    const current=tab;
    cache=await api('library');
    if(current==='catalog')scan=await api('catalog');
    const all=current==='catalog'?`<section>${heading('全部已安装',tag(scan.rows.length+' 个安装位置'))}
      <p class="hint">仅显示已登记工具与关联项目的本机文件。共享目录按实际路径合并。内置与运行时清单未接入。</p>
      ${scan.warnings.map(w=>`<p class="warning">${escape(w)}</p>`).join('')}${hub.links(scan.links)}${liveList(scan.rows)}</section>`:'';
    return `<div class="headline"><div><h1>技能中心</h1><p class="sub">收藏保留完整副本。共享安装可让多个工具使用同一份技能。</p></div>
      ${link('catalog','＋ 从已安装技能收藏','primary')}</div>
      <div class="tabs">${nav('saved','我的收藏 · '+cache.saved.length)}${nav('public','公共技能库')}${nav('groups','技能组合 · '+cache.groups.length)}${nav('catalog','全部已安装')}${nav('origins','技能来源')}</div>
      ${current==='groups'?groupList():current==='catalog'?all:current==='saved'?savedList():await hub.section(current)}`;
  }
  function editGroup(id){
    if(!cache.saved.length)return notify('请先收藏技能');
    const g=cache.groups.find(g=>g.id===id);
    const members=g?.members||selected();
    dialog(g?'编辑组合':'新建组合',textInput('name','组合名称',g?.name||'')+
      '<p>勾选需要的版本。收藏新版本不会改变此组合。</p>'+
      cache.saved.map(s=>`<label class="review"><input name="members" type="checkbox" value="${s.id}" ${members.includes(s.id)?'checked':''}>
        <span>${escape(sig(s))}<small>${escape(s.origin)}</small></span></label>`).join(''),'lib-group:'+(id||''),'保存组合');
  }

  async function choose(payload,preferred,sourceMode){
    const catalog=await api('catalog',preferred||{});
    const targets=preferred?catalog.targets.filter(t=>t.ref.binding===preferred.binding):catalog.targets;
    transfer={payload,targets,sourceMode};
    if(preferred&&!targets.length)throw Error('未找到可用项目目录，请重新检查来源和工作目录');
    const multi=preferred&&getState().bindings.filter(b=>b.project_id===preferred.project).length>1;
    const first=preferred?targets.findIndex(t=>t.ref.binding===preferred.binding&&
      (multi?t.source==='项目共享':t.kind==='codex'||t.source==='DSH 项目'||t.source==='OpenCode 项目')):-1;
    dialog('选择安装目录',`<p>${preferred?'请选择当前项目的技能目录。':'选择已登记的技能目录，或指定新工具的目录。目标应直接容纳各个技能包。'}</p>
      <label>目标<select name="target" id="targetRoot">${preferred?'':option('custom','自定义目录 · 其他 Agent',true)}
      ${targets.map((t,i)=>option(i,t.label+' · '+t.source+' · '+t.path,first===i)).join('')}</select></label>
      <div id="customRoot" ${preferred?'hidden':''}>${textInput('customRoot','技能目录绝对路径','',false)}</div>
      <div id="installOptions" ${preferred?'':'hidden'}>
        <label>安装方式<select name="mode">${option('copy','独立安装 · 完整副本')}${option('follow','共享安装 · 跟随公共版')}${option('pin','共享安装 · 锁定此版本')}${sourceMode==='external'?option('external','共享安装 · 直接联接外部原包'):''}</select></label>
        <small id="modeHint">项目默认独立安装，方便随项目迁移。</small>
        ${!preferred&&targets.length>1?`<details><summary>同时安装到其他位置</summary>${targets.map((t,i)=>`<label class="review"><input type="checkbox" name="extra" value="${i}"><span>${escape(t.label+' · '+t.source)}${path(t.path)}</span></label>`).join('')}</details>`:''}
      </div>
      <p>预览后再创建缺失目录。同名冲突会跳过，不替换已有包。第三方工具的识别规则需要自行核对。</p>`,
      'lib-target','预览安装');
  }
  async function preview(payload){
    const plan=await api('skillPlan',payload);
    const {items,operation,target}=plan;
    const count=items.filter(i=>i.status.startsWith('待')).length;
    const verb={collect:'收藏',install:'安装',uninstall:'卸载'}[operation];
    const info=operation==='collect'?'正文、脚本和附件将完整保存在本机数据库。请确认包内没有隐私文件或密钥。':
      operation==='uninstall'?'独立安装先收藏再卸载。联接只移除入口，真实文件保留。使用同一入口的工具都会受影响。':
      '独立安装写入完整副本。共享安装创建 Windows 目录联接，通过任一入口修改都会影响原包。工具是否实际加载需在宿主中核实。';
    dialog(verb+'预览',`<p class="hint">${info}</p>${target?path(target.path):''}
      ${items.map(i=>`<div class="transferItem"><div class="bar"><b>${escape(sig(i))}</b>${tag(i.status,i.status.startsWith('待')?'ok':'warn')}</div>
        <small>${i.files} 个文件 · ${size(i.bytes)}${i.consumers.length?' · '+escape(i.consumers.map(c=>c.label).join('、')):''}</small>
        ${i.destination?tag(i.destination):''}${path(i.origin)}${i.link?path('入口 '+i.link.entry):''}${i.shared?hub.badge(i.shared.mode)+path('原包 '+i.shared.target):''}${i.target?path('→ '+i.target):''}</div>`).join('')}
      ${!count?'<p>没有需要执行的项目。</p>':''}`,count?'lib-apply:'+plan.planId:'','确认'+verb+' '+count+' 项');
  }
  async function deploy(b){
    const {id:bId,agent_id:agent,project_id:project,recommended}=b;
    const context={agent,binding:bId,cwd:getState().cwd};
    const {rows}=await api('catalog',context);
    transfer={context:{...context,project}};
    const choices=recommended.map(name=>{
      const matches=rows.filter(r=>r.name===name&&!r.issues.length&&!r.incomplete);
      return `<label>${escape(name)}<select name="source">
        ${option('',matches.length?'跳过或选择来源':'没有可用来源，跳过')}
        ${matches.map(r=>option(r.live,r.path,matches.length===1)).join('')}</select></label>`;
    });
    dialog('下发推荐技能','<p>同名多来源请明确选择。未安装的收藏可以从技能中心单独安装。</p>'+choices.join(''),'lib-deploy','选择项目目录');
  }
  async function action(btn){
    const [op,id,binding]=btn.dataset.action.slice(4).split(':');
    if(op==='selectVisible'||op==='clear'){
      const select=op==='selectVisible';
      const scope=select?'[data-filter]:not([hidden])':'[data-filter]';
      for(const input of document.querySelectorAll(scope+' input[name="pick"]'))input.checked=select;
      return countSelection();
    }
    if(op.startsWith('hub-'))return hub.action(op.slice(4),id);
    if(['catalog','groups','saved','public','origins'].includes(op)){tab=op;return render()}
    if(op==='tool'){toolsTab=id;return render()}
    if(op==='suggestClaude'){
      btn.closest('form').elements.claude.value=getState().defaults.claude;
      return;
    }
    if(op==='suggest'){
      const form=btn.closest('form');
      form.elements.shared.value=$('#suggestPath').textContent;
      return;
    }
    if(op==='sources'){
      const a=getState().agents.find(t=>t.id===id);
      return dialog(a.name+' · 来源设置',path(a.home_key)+sourceForm(a),'sources:'+id,'保存授权');
    }
    if(op==='deploy')return deploy(getState().bindings.find(b=>b.id===id));
    if(op==='projectCollect'){
      const b=getState().bindings.find(b=>b.id===binding);
      return preview({operation:'collect',live:[id],context:{binding,agent:b.agent_id,cwd:getState().cwd}});
    }
    if(op==='recommend'){
      cache=await api('library');
      if(!cache.groups.length)return notify('请先在技能中心中创建组合');
      return dialog('从组合添加推荐',`<p>将技能名称加入当前草稿。保存后才更新项目推荐，不安装文件。</p>
        <label>技能组合<select name="group">${cache.groups.map(g=>option(g.id,g.name)).join('')}</select></label>`,
        'lib-recommend:'+id,'添加到草稿');
    }
    if(op==='group')return editGroup(id);
    if(op==='forget'||op==='ungroup'){
      const isGroup=op==='ungroup';
      const item=(isGroup?cache.groups:cache.saved).find(s=>s.id===id);
      return dialog(isGroup?'解散组合？':'移除收藏？',`<b>${escape(isGroup?item.name:sig(item))}</b>
        <p>${isGroup?'保留所有收藏版本和已安装的副本。':'这将删除本机保存的该版本和附件，无法撤销。已安装的副本保持原样。'}</p>`,'lib-'+op+':'+id,'确认');
    }
    if(op==='details'||op==='savedView'){
      const s=await api('skillDetails',op==='details'?{live:id}:{id});
      return dialog(sig(s),path(s.origin)+`<p>${format(s)} · ${size(s.bytes)} · ${s.files} 个文件</p>
        <details><summary>完整文件清单</summary>${s.entries.map(e=>path(e.name+(e.size===null?'/':' · '+size(e.size)))).join('')}</details>
        <h3>${s.layout==='flat'?'Markdown 原文':'SKILL.md'}</h3><pre class="content">${escape(s.text)}</pre>
        ${op==='details'?link('collect:'+id,'☆ 收藏','primary'):link('install:'+id,'安装到…','primary')}`);
    }
    if(op==='bundle')return choose({operation:'install',saved:cache.groups.find(g=>g.id===id).members});
    const ids=id?[id]:selected();
    if(!ids.length)return notify('请先选择技能');
    if(op==='install')return choose({operation:'install',saved:ids});
    if(op==='transfer')return choose({operation:'install',live:ids});
    if(op==='uninstall'||op==='collect')return preview({operation:op,live:ids});
  }
  async function submit(op,id,form){
    const values=new FormData(form);
    if(op.startsWith('lib-hub-'))return hub.submit(op.slice(8),id,values);
    let message='已保存';
    if(op==='lib-recommend'){
      const group=cache.groups.find(g=>g.id===values.get('group'));
      const names=group.members.map(id=>cache.saved.find(s=>s.id===id).name);
      const field=$('form[data-op="recommendations:'+id+'"] input[name="names"]');
      const original=field.value.split(/[,，]/).map(x=>x.trim()).filter(Boolean);
      field.value=[...new Set([...original,...names])].join(', ');
      $('#modal').close();
      field.focus();
      return;
    }else if(op==='lib-group'){
      await api('saveGroup',{id,name:values.get('name'),members:values.getAll('members')});
      tab='groups';
    }else if(op==='lib-apply'){
      const done=await api('skillApply',{planId:id,confirmed:true});
      const failed=done.results.filter(r=>!r.ok);
      message='完成 '+(done.results.length-failed.length)+' 项 · 跳过 '+done.skipped+' 项';
      if(failed.length){
        await render();
        return dialog('部分操作未完成',`<p>${message}</p>`+failed.map(r=>`<p>${escape(r.name)} · ${escape(r.message)}</p>`).join(''));
      }
    }else if(op==='lib-deploy'){
      const live=values.getAll('source').filter(Boolean);
      if(!live.length)throw Error('请选择至少一个来源');
      return choose({operation:'install',live,context:transfer.context},transfer.context);
    }else if(op==='lib-target'){
      const value=values.get('target');
      const target=value==='custom'?{custom:values.get('customRoot')}:{mode:values.get('mode'),targets:[value,...values.getAll('extra')].map(i=>transfer.targets[+i].ref)};
      return preview({...transfer.payload,...target});
    }else if(op==='lib-forget'||op==='lib-ungroup'){
      await api('removeSaved',{id,kind:op==='lib-forget'?'favorite':'group',confirmed:true});
      message='已移除';
    }
    $('#modal').close();
    await render();
    notify(message);
  }
  document.addEventListener('input',e=>{
    if(e.target.id!=='skillSearch')return;
    const q=e.target.value.trim().toLowerCase();
    for(const row of document.querySelectorAll('[data-filter]'))row.hidden=!row.textContent.toLowerCase().includes(q);
    countSelection();
  });
  document.addEventListener('change',e=>{
    if(e.target.name==='pick')countSelection();
    if(e.target.id==='targetRoot'){
      const custom=e.target.value==='custom';
      $('#customRoot').hidden=!custom;
      $('#installOptions').hidden=custom;
      const t=transfer.targets[+e.target.value];
      const global=t&&!t.project&&['DSH 全局','Codex 登记目录'].includes(t.source);
      e.target.form.elements.mode.value=global?transfer.sourceMode||'follow':'copy';
      $('#modeHint').textContent=global?'全局目录推荐共享。单文件技能请选择独立安装。':'此位置建议独立安装。共享前请确认工具支持目录联接。';
      for(const el of document.querySelectorAll('input[name="extra"]')){
        el.disabled=el.value===e.target.value;
        if(el.disabled)el.checked=false;
      }
    }
    if(e.target.name==='kind'){
      $('#suggestPath').textContent=e.target.value==='dsh'?getState().defaults.dshShared:getState().defaults.shared;
      $('#openCodeOptions').hidden=e.target.value!=='opencode';
    }
  });
  return {action,submit,shelf,sourceForm,toolTabs,toolsSkills,settings,badges,
    get toolPage(){return toolsTab}};
}
