const modes={follow:'跟随公共版',pin:'锁定版本',external:'外部共享',grant:'单独授权'};
export function createHubUI({api,link,path,heading,empty,escape,option,tag,textInput,dialog,render,notify,choose,preview,sig}){
  let state;
  const act=(action,id,title,cls='')=>link('hub-'+action+':'+(id||''),title,cls);
  const badge=mode=>tag(modes[mode]||'目录联接',mode==='follow'?'ok':'');
  function controls(l){
    return `<div class="buttons">
      ${l.state==='待授权'?act('grant',l.id,'授权读取此技能'):''}
      ${l.mode==='grant'?act('revoke',l.id,'撤销授权','link'):''}
      ${l.state==='正常'?act('independent',l.id,'转为独立'):''}
      ${['入口缺失','目标已改变','目标失效'].includes(l.state)?act('fix',l.id,'修复入口'):''}
      ${['入口缺失','入口已被占用'].includes(l.state)?act('forget',l.id,'移除旧记录','link'):''}
      ${l.junction?act('detach',l.id,'解除联接','link danger'):''}
    </div>`;
  }
  function live(s){
    if(s.link)return badge(s.link.mode)+path('↳ '+s.link.target)+controls(s.link);
    return s.layout==='bundle'?act('convert',s.live,'转为共享','link'):'';
  }
  const route=l=>`<div class="hubRoute"><small>${escape(l.labels?.join('、'))}</small>${path(l.entry)}
    ${l.target?path('↳ '+l.target):''}${l.expected&&l.expected!==l.target?path('原目标 '+l.expected):''}${l.to?path('新目标 '+l.to):''}</div>`;
  function links(rows=[],all=false){
    return rows.filter(l=>all||l.state!=='正常').map(l=>`<div class="hubEntry"><div class="buttons"><b>${escape(l.name)}</b>
      ${badge(l.mode)}${tag(l.state,l.state==='正常'?'ok':'warn')}</div>${route(l)}${controls(l)}</div>`).join('');
  }
  function card(s){
    const id=s.id,ok=s.state==='正常',ext=s.mode==='external';
    return `<article class="hubEntry"><div class="buttons"><b>${escape(s.name)}</b>${badge(s.mode)}
      ${s.version?tag('v'+s.version):''}${tag(s.state,ok?'ok':'warn')}${s.digest?tag(s.digest.slice(0,8)):''}</div>
      <small>${escape(s.description)}</small>${path(s.target)}
      ${s.refs.length?`<details><summary>${s.refs.length} 个已知入口</summary>${s.refs.map(route).join('')}</details>`:'<small>暂无已知入口</small>'}
      <div class="buttons">
        ${ok||s.actual?act('view',id,'查看','link')+act('collect',id,'收藏当前内容'):''}
        ${ok?act('install',id,'安装到…','primary'):''}
        ${s.mode==='follow'?act('upgrade',id,'切换版本'):''}
        ${!ext&&!ok?act('restore',id,'恢复收藏版本'):''}
        ${!ext&&!s.refs.length?act('retire',id,'移入回收站','link danger'):''}
      </div></article>`;
  }
  async function section(tab){
    state=await api('hubList');
    if(tab==='origins')return `<section>${heading('外部技能库',act('source',null,'＋ 添加外部库','primary'))}
      <p class="hint">授权后只读扫描一级目录。库中的技能可单独安装，登记库不会给任何工具添加技能。</p>
      ${state.external.map(s=>`<div class="skillRoot">${tag(s.state)}${path(s.root)}${act('removeSource',s.id,'移除来源','link danger')}</div>`).join('')||empty('未登记外部库')}</section>
      <section>${heading('目录联接 · '+state.links.length,act('repairAll',null,'批量修复'))}
      <p>仅检查已登记位置。可单独授权一个真实目录。解除联接后原包保留。</p>
      ${links(state.links,true)||empty('未发现联接')}</section>`;
    const local=state.items.filter(s=>s.slot),external=state.items.filter(s=>s.source);
    return `<section>${heading('5KILL5 托管 · '+local.length,act('migrate',null,'迁移目录'))}
      ${path(state.root)}<p class="hint">跟随公共版的入口一起更新。锁定版本可单独使用。任何工具通过联接写入都会改动真实文件。</p>
      ${local.map(card).join('')||empty('从我的收藏中加入目录包，或将已安装的独立技能转为共享。')}</section>
      <section>${heading('外部库 · '+external.length,link('origins','管理来源'))}
      ${external.map(card).join('')||empty('在技能来源中添加现有技能库，原文件留在原处。')}</section>`;
  }
  async function plan(data){
    const p=await api('hubPlan',data);
    dialog(p.title,`<p class="hint">${escape(p.notice)}</p>
      ${p.entry?path(p.entry):''}${p.target?path('→ '+p.target):''}
      ${p.labels?escape(p.labels.join('、')):''}
      ${p.digest?path('内容指纹 '+p.digest):''}
      ${p.changes?`<details open><summary>文件变化 · ${p.changes.length}</summary>${p.changes.map(path).join('')}</details>`:''}
      ${p.copies?.map(c=>path(c.to)).join('')||''}
      ${p.links?.length?'<h3>涉及入口 · '+p.links.length+'</h3>'+p.links.map(route).join(''):''}
      ${p.jobs?.map(j=>path(j.link.entry)+path('→ '+j.target)).join('')||''}
      ${p.skipped?.length?'<h3>跳过</h3>'+p.skipped.map(path).join(''):''}`,'lib-hub-apply:'+p.planId,'确认执行');
  }
  async function action(op,id){
    if(op==='source'||op==='migrate')return dialog(op==='source'?'添加外部技能库':'迁移公共技能库',
      textInput('path',op==='source'?'已有技能库绝对路径':'已创建的空目录绝对路径'),'lib-hub-'+op,'预览');
    if(op==='view'){
      const s=await api('skillDetails',{hub:id});
      return dialog(sig(s),path(s.origin)+'<h3>SKILL.md</h3><pre class="content">'+escape(s.text)+'</pre>');
    }
    if(op==='collect')return preview({operation:'collect',hub:[id]});
    if(op==='install')return choose({operation:'install',hub:[id]},null,state.items.find(s=>s.id===id).mode);
    if(op==='convert')return dialog('转为共享安装',`<label>共享方式<select name="mode">${option('follow','跟随公共版')}${option('pin','锁定当前版本')}</select></label>`,'lib-hub-convert:'+id,'预览');
    if(op==='fix'){
      const options=(await api('hubList')).items.filter(i=>i.state==='正常');
      return dialog('修复入口',`<label>目标<select name="to">${option('','使用原登记位置')}${options.map(s=>option(s.id,s.target)).join('')}</select></label>`,'lib-hub-repair:'+id,'预览');
    }
    if(op==='upgrade'){
      const item=state.items.find(s=>s.id===id);
      const choices=(await api('library')).saved.filter(s=>s.layout==='bundle'&&s.name===item.name&&s.id!==item.saved_id);
      if(!choices.length)return notify('请先收藏同名技能的其他版本');
      return dialog('切换公共版本',path(item.target)+`<label>收藏版本<select name="saved">${choices.map(s=>option(s.id,sig(s))).join('')}</select></label>`,'lib-hub-upgrade:'+id,'预览变化');
    }
    return plan({action:op,id,saved:op==='publish'?id:undefined});
  }
  async function submit(op,id,values){
    if(op!=='apply')return plan({action:op,id,...Object.fromEntries(values)});
    const result=await api('hubApply',{planId:id,confirmed:true});
    document.querySelector('#modal').close();
    await render();
    if(result.failed.length)return dialog('以下入口未修复',result.failed.map(path).join(''));
    notify('技能中心已更新');
  }
  return {action,submit,section,links,live,act,badge};
}
