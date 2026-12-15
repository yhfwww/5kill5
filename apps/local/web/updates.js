export function createUpdates({api,escape:e,button,check,dialog,notify,render,isOpen}){
  let info,timer;
  const actionBtn=(op,title,cls)=>button('upd-'+op,title,cls);
  const date=stamp=>stamp?new Date(stamp).toLocaleString('zh-CN',{hour12:false}):'尚未检查';
  const size=n=>(n/1048576).toFixed(1)+' MiB';
  const path=p=>`<code class="updatePath">${e(p)}</code>`;
  function badge(version){
    const nav=document.querySelector('[data-action="updates"]');
    if(!nav)return;
    nav.querySelector('small')?.remove();
    if(version){
      const label=document.createElement('small');
      label.textContent='v'+version;
      label.className='updateBadge';
      nav.append(label);
    }
  }
  function watch(state){
    clearTimeout(timer);
    if(!state.busy)return;
    timer=setTimeout(async()=>{
      if(!document.querySelector('[data-action="updates"]'))return;
      try{
        const s=await api('updateStatus');
        badge(s.notify?s.available.version:null);
        if(s.busy)watch(s);
        else if(isOpen())await render();
      }catch{/* Offline local service or a locked workspace. */}
    },1000);
  }
  async function page(){
    info=await api('updateStatus');
    const {version,portable,checked,available:a,latest,candidate:c,automatic,autoDownload,
      dir,backups,last,backup,busy,error,offline}=info;
    const state=busy||(a?'发现新版本 v'+a.version:checked?'没有更高的稳定版':'尚未检查更新');
    const actions=c?`<div class="upgradeReady"><b>v${e(c.version)} · 发布签名已验证</b>
      <p>${c.online?'在线下载':'离线导入'} · ${size(c.size)} · 关闭服务后需重新选择</p>
      <div class="buttons">${actionBtn('install','确认升级…','primary')}${actionBtn('cancel','取消本次升级','link')}</div></div>`:
      a&&portable&&!offline?`<div class="buttons">${actionBtn('download','下载并验证','primary')}
        ${actionBtn('later','明天提醒','link')}${actionBtn('skip','跳过此版本','link')}</div>
        ${!info.notify?'<p class="sub">已暂停此版本的更新提醒，仍可手动下载。</p>':''}`:'';
    return `<div class="headline"><div><h1>版本与更新</h1><p class="sub">Windows x64 · 稳定版 · 安装前需要你的确认</p></div>
      <a href="https://github.com/yhfwww/5kill5/releases" target="_blank" rel="noreferrer">查看历史版本 ↗</a></div>
      <div class="grid updateGrid"><div class="stack"><section>
      <div class="bar"><h2>5KILL5　v${e(version)}</h2><span class="pill ok">${portable?'免安装版':'源码运行'}</span></div>
      ${last?`<p class="hint">${last.ok?'已升级到 v'+e(last.version):'未完成 v'+e(last.version)+' 升级，继续使用原版本'} · ${date(last.time)}</p>`:''}
      <div class="row"><div class="entry"><b>${e(state)}</b>${checked?'<small>上次成功检查　'+date(checked)+'</small>':''}</div>
      ${offline?'离线模式':!busy?actionBtn('check','检查更新'):''}</div>
      ${error?`<p class="warning">${e(error)}</p>`:''}
      ${a?`<p>可下载 · ${size(a.size)}${a.date?' · '+date(a.date):''}</p>`:''}
      ${latest?.notes?`<details ${a?'open':''}><summary>v${e(latest.version)} 更新说明</summary><pre class="releaseNotes">${e(latest.notes)}</pre></details>`:''}
      ${!busy?actions:''}
      ${!portable?'<p class="hint">源码工作区保留 Git 管理。使用完整发行包启动后可在这里安装更新。</p>':''}</section>
      ${portable?`<section><h2>离线升级</h2><p class="sub">选择官方 Windows x64 ZIP，无需解压。文件仅在本机校验。</p>
        <form data-op="upd-upload"><label>发行包<input type="file" name="zip" accept=".zip" required></label>
        <button ${busy?'disabled':''}>验证升级包</button></form></section>`:''}</div>
      <div class="stack"><section><h2>更新偏好</h2>
        <form data-op="upd-settings"><fieldset class="updateChoices" ${busy?'disabled':''}>${check('automatic','自动检查更新',automatic)}
        ${portable?check('download','自动下载，手动安装',autoDownload):''}
        ${portable?'<p class="sub downloadPaused">自动检查已关闭，自动下载暂时停用。重新开启检查后将沿用此选择。</p>':''}
        </fieldset>
        <p class="sub">${offline?'已启用离线模式，本次运行不会联网。':'开启后每天向 GitHub 检查一次稳定版本。不会上传项目、收藏或本机配置。'}</p>
        <div class="buttons"><button ${busy?'disabled':''}>保存偏好</button></div></form></section>
      <section><h2>本机数据</h2><p>当前数据目录</p>${path(dir)}
        <p>备份位置</p>${path(backup||last?.backup||backups)}
        <p class="sub">备份包含工作台数据库、技能收藏、托管技能和规则备份。外部库、回收站、项目和产物原件请另行备份。</p>
        <div class="buttons">${actionBtn('backup','立即备份')}</div></section></div></div>`;
  }
  async function run(op,data,message){
    const area=document.querySelector('.updateGrid');
    if(area){
      area.inert=true;
      notify('正在处理，请稍候…');
    }
    try{
      const s=await api(op,data);
      if(isOpen())await render();
      notify(message);
      return s;
    }catch(err){
      if(isOpen()&&op!=='updateSettings')await render();
      notify(err.message);
    }finally{if(area)area.inert=false}
  }
  function action(op){
    const c=info.candidate;
    if(op==='upd-install'&&c){
      return dialog('安装 v'+c.version+'？',`<p>将停止当前服务，备份本机数据并重启。请先保存未提交的编辑，升级期间不要关闭启动窗口。</p>
        <p>如果新版启动失败，将恢复升级前的数据库和程序版本。</p>
        <h3>备份位置</h3>${path(info.backups)}<h3>SHA-256</h3>${path(c.hash)}`,
        'upd-install:'+c.id,'备份并安装');
    }
    const actions={check:['updateCheck','检查完成'],download:['updateDownload','已验证发布签名'],
      skip:['updateSkip','已跳过此版本'],later:['updateLater','明天再提醒'],
      cancel:['updateCancel','已取消'],backup:['updateBackup','本机备份已完成']};
    const [method,message]=actions[op.slice(4)];
    return run(method,{version:info.available?.version},message);
  }
  async function submit(op,id,form){
    const values=new FormData(form);
    if(op==='upd-settings')return run('updateSettings',{automatic:values.has('automatic'),autoDownload:values.has('download')},'偏好已保存');
    if(op==='upd-upload')return run('updateUpload',values.get('zip'),'已验证发布签名');
    if(op!=='upd-install')return;
    await api('updateInstall',{id,confirmed:true});
    sessionStorage.removeItem('admin');
    dialog('正在升级','<p>请保持终端开启。重启后，请使用终端新显示的管理码登录。</p>');
    for(let i=0;i<120;i++){
      await new Promise(r=>setTimeout(r,1000));
      try{if((await fetch('/',{cache:'no-store'})).ok){location.reload();return}}catch{}
    }
    dialog('服务仍未就绪','<p>请查看启动窗口中的提示，服务就绪后刷新页面。</p>');
  }
  return {watch,badge,page,action,submit};
}
