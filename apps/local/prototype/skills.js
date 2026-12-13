'use strict';
// Demonstration only. Locations refer to sample objects, never to host files.
const skillRoots={
  shared:{dir:'.agents/skills',agents:['Codex','DSH']},
  dsh:{dir:'.dsh/skills',agents:['DSH']},
  codex:{dir:'.codex/skills',agents:['Codex']}
};
function skillLocation(root,project){
  const {dir,agents}=skillRoots[root];
  const base=project?project.path.replaceAll('\\','/').replace(/\/+$/,''):'~';
  const scope=root==='shared'?'共享':agents[0];
  const source=project?project.name+' · '+scope+' 项目':scope+' · 全局';
  return {root,project,agents,source,path:base+'/'+dir};
}
const projectTarget=agent=>skillLocation(agent==='DSH'?'dsh':'shared',current);
const skillPath=s=>s.path+'/'+s.name;
// The sample entry text is part of each version, including copied packages.
const sampleGuides={
  'req-clarifier':['需求澄清','整理用户需求，明确范围和验收条件。',[
    '列出已确认的目标、使用者和限制条件。','优先询问会改变方案的关键问题。','整理功能清单，为每项功能写出可验证的验收条件。']],
  'data-review':['数据核对','在交付报告前核对数据来源与统计口径。',[
    '按数据来源记录采样时间、单位和覆盖范围。','检查重复记录、空值及异常值，保留原始数据。','列出有疑问的数字和对应的原始行号。']],
  'report-writer':['报告撰写','把研究数据整理成有来源的交付报告。',[
    '确定报告受众、研究问题和数据范围。','先写结论，再逐条补充证据和局限。','在报告末尾列出来源及采样日期。']],
  'note-export':['笔记导出','将选中的研究笔记整理为 Markdown 文件。',[
    '核对需要导出的笔记范围。','按照原有标题层级整理正文，保留来源链接。','导出前检查文件名冲突，保留原笔记。']]
};
function sampleContent(name,version){
  const [title,description,steps]=sampleGuides[name];
  const reference=version==='2.0.0'?'references/manual.md':'references/guide.md';
  const markdown=[
    '---','name: '+name,'description: '+description,'version: "'+version+'"','---','',
    '# '+title,'','## 操作步骤','',...steps.map((line,i)=>(i+1)+'. '+line),'',
    '## 参考资料','','参阅 [使用说明]('+reference+')。'
  ].join('\n');
  return {version,reference,markdown,digest:name+'@'+version};
}
function sampleBundle(name,version,root,project){
  // A content token stands in for the sample bundle's complete file digest.
  return {name,...sampleContent(name,version),...skillLocation(root,project)};
}
function viewSkill(index){
  const s=catalog[index];
  openDialog(escapeText(s.name),`<p>${escapeText(s.source)} · v${s.version}</p>
    <div class="skillRoot"><div><strong>SKILL.md</strong>${pill('只读样例','ok')}</div>
      <code>${escapeText(skillPath(s))}/SKILL.md</code></div>
    <pre id="skillMarkdown" tabindex="0" aria-label="SKILL.md 原文"></pre>
    <small>包内附件　<code>${escapeText(s.reference)}</code></small>`,
    s.version==='2.0.0'?null:'upgrade-'+index,'预览样例升级');
  $('#skillMarkdown').textContent=s.markdown||'无法读取此实例的 SKILL.md。';
}
function toolSkills(agent,removed=false){
  return catalog.filter(s=>!!s.removed===removed&&s.agents.includes(agent)&&(!s.project||s.project.agents[agent]));
}
const projectSkills=agent=>toolSkills(agent).filter(s=>!s.project||s.project===current);
function matchSkill(agent,name){
  const matches=projectSkills(agent).filter(s=>s.name===name);
  if(!matches.length)return {status:'未发现',detail:'当前授权范围内没有匹配项'};
  if(matches.length>1)return {status:'同名待确认',detail:matches.map(s=>s.source).join('、')};
  return {status:'已发现',detail:matches[0].source+' · v'+matches[0].version};
}
function inventory(){
  const skills=toolSkills(activeTool);
  const codex=activeTool==='Codex';
  const paths=codex?
    [['用户全局 · 共享','~/.agents/skills'],['另行登记 · 兼容性待核对','~/.codex/skills']]:
    [['DSH 全局','~/.dsh/skills'],['用户全局 · 共享','~/.agents/skills']];
  const rows=skills.map(s=>{
    const id=catalog.indexOf(s);
    const group=skills.filter(other=>other.name===s.name&&other.project===s.project);
    const difference=group.every(other=>other.digest===s.digest)?'同名同内容':
      group.every(other=>other.version===s.version)?'内容不同':'版本不同';
    return `<div class="row package" data-package="${id}">
      <div class="stack bundleInfo"><div class="buttons"><b class="filename">${s.name}</b><small>v${s.version}</small>
        ${pill(s.project?'项目':'全局',s.project?'ok':'')}${group.length>1?pill(difference,'warn'):''}</div>
        <small>${escapeText(s.source)} · ${escapeText(skillPath(s))}</small></div>
      <div class="buttons">${btn('skill-'+id,'查看','link')}${btn('copy-'+id,'复制到…')}${btn('uninstall-'+id,'卸载','danger link')}</div>
    </div>`;
  });
  return `<section>${bar('技能包',pill(skills.length+' 个实例'))}
    <div class="skillRoot">${paths.map(([label,path])=>`<div>${label}<code>${path}</code></div>`).join('')}</div>
    <p class="sub">~ 表示用户主目录。共享目录可能同时被 Codex 和 DSH 读取。</p>
    ${rows.join('')||empty('未导入技能')}</section>`;
}
function skillBin(){
  const rows=toolSkills(activeTool,true).map(s=>`<div class="row"><div><b>${s.name} · v${s.version}</b>
    <div class="sub">${escapeText(skillPath(s))}</div></div>${btn('restoreSkill-'+catalog.indexOf(s),'恢复')}</div>`);
  return rows.length?`<section>${bar('技能回收站',pill('保留 30 天'))}${rows.join('')}</section>`:'';
}
function consumers(target){
  return target.agents.filter(a=>registry[a]&&(!target.project||target.project.agents[a]));
}
function affected(target){
  const where=target.project?'仅修改项目「'+target.project.name+'」的目录，文件可能被 Git 跟踪。':'这是用户全局目录，可能影响多个项目。';
  return where+(target.root==='shared'?'这是共享位置，Codex 和 DSH 都可能读取该目录。':'涉及 '+target.agents.join('、')+'。');
}
// Keep the source, every other installation and all recommendation lists intact.
function recordSkills(entries,verb){
  for(const s of entries){
    const entry=verb+' '+skillPath(s)+' · v'+s.version;
    if(s.project)s.project.history.unshift(entry);
    for(const a of consumers(s))registry[a].history.unshift(entry);
  }
  navigate(page);
  notify('演示 · '+verb+' '+entries.length+' 个技能包');
}
function atTarget(target,name){
  return catalog.find(s=>!s.removed&&s.root===target.root&&s.project===target.project&&s.name.toLowerCase()===name.toLowerCase());
}
function confirmUninstall(s){
  openDialog('卸载 '+s.name+'？',`<p>仅移除此位置的 v${s.version} 完整包。</p>
    <pre class="remove">${escapeText(skillPath(s))}</pre>
    <p>${escapeText(affected(s))}</p><p>其他路径的副本和项目推荐保留。可在技能回收站恢复，默认保留 30 天。</p>`,
    'removeSkill-'+catalog.indexOf(s),'确认卸载');
}
function toggleSkill(s,remove){
  if(!remove&&atTarget(s,s.name))return openDialog('恢复冲突','<p>原路径已有技能包，未覆盖。请先核对现有实例。</p>');
  s.removed=remove;
  recordSkills([s],remove?'已卸载':'已恢复');
}

// Copy and recommendation deployment share one conflict policy and preview.
let transfer;
function copyTargets(source){
  const targets=[];
  if(registry.DSH)targets.push(skillLocation('dsh'));
  if(registry.Codex||registry.DSH)targets.push(skillLocation('shared'));
  if(registry.Codex)targets.push(skillLocation('codex'));
  for(const p of projects){
    if(p.agents.Codex||p.agents.DSH)targets.push(skillLocation('shared',p));
    if(p.agents.DSH)targets.push(skillLocation('dsh',p));
  }
  return targets.filter(t=>t.root!==source.root||t.project!==source.project);
}
function startTransfer(agent,source){
  const targets=agent?[projectTarget(agent)]:copyTargets(source);
  const names=agent?current.agents[agent].recommended:[source.name];
  const rows=names.map(name=>({
    name,choices:agent?projectSkills(agent).filter(s=>s.name===name):[source]
  }));
  transfer={targets,rows,agent};
  const options=targets.map((t,i)=>{
    const label=t.root==='shared'?consumers(t).join(' / ')+' 共享':t.root==='codex'?'Codex 已登记目录':'DSH';
    return `<option value="${i}">${escapeText(t.project?'项目 · '+t.project.name:'全局')} · ${label}</option>`;
  }).join('');
  const target=agent?`<p>${escapeText(current.name)} · ${agent} 推荐清单</p>`:
    `<label>复制到<select id="copyTarget">${options}</select></label>`;
  openDialog(agent?'下发推荐技能':'复制完整技能包',target+
    '<div id="destination"></div><div id="transferRows"></div><p>按完整包复制，保留源文件。已有目标不会被覆盖，副本后续独立维护。</p>',
    'applyTransfer','确认');
  refreshTransfer();
}
function refreshTransfer(){
  const {targets,rows,agent}=transfer;
  const target=targets[+($('#copyTarget')?.value||0)];
  const chosen=Array.from(modal.querySelectorAll('[data-source]'),select=>[select.dataset.source,select.value]);
  const selections=new Map(chosen);
  $('#destination').innerHTML=`<pre>${escapeText(target.path)}</pre><p>${escapeText(affected(target))}
    ${target.root==='codex'?'此目录为额外登记来源，当前版本能否发现需另行验证。':''}</p>`;
  const pending=[];
  $('#transferRows').innerHTML=rows.map(({name,choices},i)=>{
    const existing=atTarget(target,name);
    const selected=selections.get(String(i));
    const s=choices.length===1?choices[0]:choices[selected];
    let message,selector='';
    if(existing){
      const conflict=s&&existing.digest!==s.digest;
      message=conflict?'同名内容不同，需整包升级':'目标已存在，跳过';
    }else if(!choices.length){
      message='未发现源包，跳过';
    }else{
      if(choices.length>1){
        selector=`<select data-source="${i}" aria-label="选择 ${escapeText(name)} 来源"><option value="">请选择来源</option>${choices.map((c,j)=>
          `<option value="${j}" ${String(j)===selected?'selected':''}>${escapeText(skillPath(c))} · v${c.version}</option>`).join('')}</select>`;
      }
      if(s)pending.push(s);
      message=s?'待复制':'同名待选，暂跳过';
    }
    const detail=existing?'目标 '+skillPath(existing)+' · v'+existing.version:'';
    const origin=s?'来源 '+skillPath(s)+' · v'+s.version:'';
    return `<div class="transferItem"><div class="bar"><b>${escapeText(name)}</b>${pill(message,message==='待复制'?'ok':'warn')}</div>
      ${selector}${[origin,detail].filter(Boolean).map(line=>`<div class="sub">${escapeText(line)}</div>`).join('')}</div>`;
  }).join('');
  transfer.target=target;
  transfer.pending=pending;
  const submit=modal.querySelector('[data-action="applyTransfer"]');
  submit.disabled=!pending.length;
  submit.textContent=pending.length?'确认'+(agent?'下发':'复制')+' '+pending.length+' 项':'没有可复制的技能';
}
function applyTransfer(){
  const {agent,target,pending}=transfer;
  if(!pending.length||pending.some(s=>s.removed||atTarget(target,s.name)))return refreshTransfer();
  const entries=pending.map(s=>({...s,...target}));
  catalog.push(...entries);
  recordSkills(entries,agent?'已下发':'已复制');
}
