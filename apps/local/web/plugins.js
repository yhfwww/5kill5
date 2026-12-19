const download=({file,bytes})=>{
  const link=document.createElement('a');
  const content=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0));
  link.href=URL.createObjectURL(new Blob([content],{type:'application/zip'}));
  link.download=file;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
};
const ps=value=>"'"+value.replaceAll("'","''")+"'";
const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MiB':Math.ceil(n/1024)+' KiB';
const date=n=>new Date(n).toLocaleString('zh-CN',{hour12:false});
export function createPlugins({api,button,tag,heading,escape:e,textInput,check,dialog,notify,render,empty}){
  const btn=(op,title,cls='')=>button('plug-'+op,title,cls);
  let a,data;
  const call=(op,body={})=>api('plugin'+op,{id:a.id,...body});
  const name=r=>e(r.name)+(r.version?' · '+e(r.version):'');
  const code=s=>`<code class="sourcePath">${e(s)}</code>`;
  function row(r,i){
    const saved=data.records.filter(b=>b.name===r.name&&b.profile===r.profile);
    const copy=saved.find(b=>b.content===r.content&&b.archive);
    const state=r.blocked|| (copy?'已备份':saved.some(b=>b.archive)?'内容有变化':saved.some(b=>b.content===r.content)?'仅记录':'未备份');
    return `<div class="row pluginRow"><div class="entry"><b>${name(r)}</b>
      <div class="tags">${tag(r.profile)}${tag(r.source)}${r.selected===false?tag('未选中'):''}${tag(state,copy?'ok':'warn')}</div>
      <small>${r.content?e(r.content.slice(0,12))+' · ':''}${copy?'最近备份 '+date(copy.saved_at):r.original?'原包可用':r.dev?'备份包含源码快照':r.blocked?'请核对安装位置':'可从安装文件重建'}</small></div>
      <div class="buttons">${r.ref?btn('add:'+i,'核对来源','link'):''}${copy?btn('export:'+copy.id,'导出'):''}
      ${r.blocked?'':btn('plan:'+i,copy?'查看备份选项':'预览备份',copy?'link':'primary')}</div></div>`;
  }
  function page(agent,list){
    a=agent;data=list;
    const {rows,records,enabled,authorized,warnings,local}=data;
    const backups=records.filter(b=>b.archive);
    return `<div class="stack"><section class="pluginShelf">
      ${heading('我的插件',`<div class="buttons">${enabled?btn('add','添加本地插件'):''}${btn('import','导入备份')}${enabled?button('refresh','刷新清单'):''}</div>`)}
      <p class="sub">只管理自行开发或单独安装的 DSH 插件，不含 DSH 内置插件。安装位置按 Profile 显示，清单不代表运行状态。</p>
      ${enabled?`<div class="shelfActions"><span>${rows.length} 个来源 · ${backups.length} 份备份</span>${btn('skill','配套 Skill'+(authorized?' · 已授权':''),'link')}</div>
      ${warnings.map(t=>`<p class="warning">${e(t)}</p>`).join('')}
      ${rows.map(row).join('')||empty('未发现用户插件。可添加开发目录或原始 TGZ 文件。')}
      <details><summary>来源与授权</summary>${code(a.home_key)}
      ${local.map((p,i)=>`<div class="row">${code(p)}${btn('forget:'+i,'取消授权','link')}</div>`).join('')}
      ${btn('disable','停止读取并撤销 Skill 权限','link danger')}</details>`:
      `<div class="hint">授权后只读检查 DSH 的 profiles 配置、依赖锁文件和用户插件安装目录。外部原包和开发目录需单独授权。</div>${code(a.home_key)}${btn('enable','授权读取插件清单','primary')}`}
      </section><section>${heading('备份与记录',btn('help','如何恢复','link'))}
      <p class="sub">保存在本机工作台，源文件失联仍可导出。仅记录不含文件。建议将 ZIP 另存到安全位置。</p>
      ${records.map(r=>`<div class="row pluginRow"><div class="entry"><b>${name(r)}</b>
      <div class="tags">${tag(r.profile)}${tag(r.source)}${tag(r.kind,r.archive?'ok':'')}${r.snapshot?tag('含源码'):''}</div>
      <small>${date(r.saved_at)} · ${e(r.content.slice(0,12))}</small></div><div class="buttons">${btn('details:'+r.id,'详情','link')}${r.archive?btn('export:'+r.id,'导出 ZIP'):''}</div></div>`).join('')||empty('还没有备份或记录')}</section></div>`;
  }
  function action(op,id){
    if(op==='enable')return complete(call('Scan',{enabled:true}),'已授权读取插件清单');
    if(op==='disable')return dialog('停止读取插件？','<p>撤销插件凭据及本地来源授权。已有备份和 DSH 文件保留。</p>','plug-disable','停止读取');
    if(op==='add')return dialog('添加本地插件',textInput('path','开发目录或 TGZ 文件的绝对路径',data.rows[id]?.ref||'')+
      '<p>授权工作台读取此来源。备份开发目录会包含未提交内容，跳过 .git 和 node_modules。原件保留在原位置。</p>','plug-add','核验并添加');
    if(op==='forget')return complete(call('Forget',{path:data.local[id]}),'已取消该来源的读取授权');
    if(op==='import')return dialog('导入 5KILL5 插件备份','<label>备份 ZIP<input required name="file" type="file" accept=".zip"></label><p>将校验并保存到本机，不执行代码，不修改 DSH。请只选择可信备份。</p>','plug-import','校验并导入');
    if(op==='export')return call('Export',{backup:id}).then(download);
    if(op==='help')return dialog('从备份恢复','<p>导出后先解压 ZIP。把里面的 TGZ 放在稳定位置，在兼容的 DSH 插件页中添加该本地文件。请先核对版本、脚本、依赖和许可证。</p><p>如果有 source.zip，可另解压至新的开发目录。原有链接、凭据和个人设置不会自动恢复。</p>');
    if(op==='details'){
      const r=data.records.find(x=>x.id===id);
      return dialog(r.name+' · '+r.version,`<p>${e(r.profile)} · ${e(r.source)} · ${e(r.kind)} · ${date(r.saved_at)}</p>
        ${code('回执 '+r.id)}${r.reference?code('仓库线索 '+r.reference):''}${code('内容指纹 '+r.content)}${r.archive?code('TGZ SHA-256 '+r.archive):''}
        ${r.source==='导入备份'?'<p>原件标记与安装摘要来自导入清单，未向发布者验证。</p>':''}
        ${r.original_integrity?code('原安装记录 '+r.original_integrity):''}
        <p>${r.archive?'本机归档已经校验，当前 DSH 加载状态未验证。':'仅记录，没有可恢复文件。'}</p>${btn('help','恢复说明','link')}`);
    }
    if(op==='plan')return call('Plan',{item:data.rows[id].item}).then(r=>dialog('确认备份内容',
      `<h3>${name(r)}</h3><p>${e(r.profile)} · ${e(r.source)} · ${r.files} 个文件 · ${size(r.bytes)}</p>
      <div class="hint">${e(r.kind)}${r.matched===true?' · 与安装记录一致':r.matched===false?' · 未匹配原始归档摘要':' · 无原始摘要'}。仅备份文件，未验证运行效果。</div>
      ${r.warnings.map(t=>`<p class="warning">${e(t)}</p>`).join('')}
      <label>保存方式<select name="mode"><option value="backup">备份安装包${r.dev?'和开发快照':''}</option><option value="record">仅记录来源，不保存文件</option></select></label>
      ${r.dev?check('source','备份时同意包含源码和未提交文件（仅记录时无需勾选）'):''}`,'plug-save:'+r.plan,'确认保存'));
    if(op==='skill')return dialog('DSH 插件备份 Skill',`<p>1. 下载后，把 5kill5-dsh-plugin 文件夹解压到下方目录，不覆盖已有文件。</p>${code(a.home_key+'\\skills')}${btn('download','下载 Skill ZIP')}
      <p>2. 生成独立凭据，在启动 DSH 的终端设置环境变量，重新启动会话。Skill 在安装或升级成功后询问是否备份。未触发时请手动刷新清单。</p>
      <p>持有凭据的本机进程能按名称预览、备份或记录本工具已授权的插件，不能导出和删除。新凭据会替换旧值，切勿交给无关进程。</p>
      <div class="buttons">${btn('grant',data.authorized?'轮换凭据':'生成凭据','primary')}${data.authorized?btn('revoke','撤销凭据','link danger'):''}</div>`);
    if(op==='download')return call('Skill').then(download);
    if(op==='revoke'||op==='grant')return dialog(op==='grant'?'生成插件专用凭据？':'撤销插件专用凭据？','<p>已有凭据立即失效，不影响项目授权或历史备份。</p>','plug-'+op,'确认');
  }
  async function complete(request,msg){
    await request;document.querySelector('#modal').close();await render();notify(msg);
  }
  async function submit(op,id,form){
    const values=new FormData(form);
    if(op==='save'){
      const result=await call('Apply',{plan:id,mode:values.get('mode'),includeSource:values.has('source'),confirmed:true});
      return complete(null,result.duplicate?'已存在相同备份或记录':'已保存 · '+result.kind);
    }
    if(op==='import')return complete(api('pluginImport',values.get('file'),a.id),'已校验并导入备份');
    if(op==='add')return complete(call('Add',{path:values.get('path')}),'已添加，尚未自动备份');
    if(op==='disable')return complete(call('Scan',{enabled:false}),'已停止读取');
    if(op==='revoke')return complete(call('Grant',{enabled:false}),'已撤销插件凭据');
    if(op==='grant'){
      const r=await call('Grant',{enabled:true});
      await render();
      const setup=`$env:FIVEKILL5_PLUGIN_NODE=${ps(r.runtime)}
$env:FIVEKILL5_PLUGIN_CLI=${ps(r.cli)}
$env:FIVEKILL5_PLUGIN_PORT='${location.port}'
$env:FIVEKILL5_PLUGIN_TOKEN=[Net.NetworkCredential]::new('',(Read-Host '插件凭据' -AsSecureString)).Password`;
      dialog('插件凭据 · 仅显示一次',`<p>复制并保管此值，关闭后只能轮换。</p>${code(r.token)}<p>在 PowerShell 执行并按提示粘贴凭据。在该终端启动 DSH。</p><pre class="content">${e(setup)}</pre>`);
    }
  }
  return {page,action,submit};
}
