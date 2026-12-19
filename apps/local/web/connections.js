export function createConnections({api,button,tag,escape,dialog,notify,render,getState}){
  const banner=document.querySelector('#requests'),modal=document.querySelector('#modal');
  let timer,sequence=0,inbox=[],watching=null;
  const manual=b=>b.has_key||b.mcp_read||b.mcp_report;
  const permissions=c=>[c.read&&'查看指引',c.report&&'提交成果'].filter(Boolean).join(' · ');
  const status=c=>!c?'助手未授权':c.verified?'已验证 · '+permissions(c):'已授权，待验证';
  function row(a,b){
    return `<div class="row"><div class="entry"><b>DSH</b><small>${escape(a.home_key)}</small>
      <div class="tags">${tag(status(b.connection),b.connection?.verified?'ok':'')}
      ${manual(b)?tag('另有手动授权','warn'):''}</div></div><div class="buttons">
      ${button('conn-open:'+b.id,'项目访问')+button('unbind:'+b.id,'解绑','link')}</div></div>`;
  }
  function stop(){
    clearTimeout(timer);sequence++;watching=null;inbox=[];banner.hidden=true;banner.replaceChildren();
  }
  function watch(){
    clearTimeout(timer);
    const seq=++sequence;
    if(!getState()?.bindings.some(b=>b.kind==='dsh'))return stop();
    async function poll(){
      try{
        const items=await api('connectInbox');
        if(seq!==sequence)return;
        inbox=items;
        banner.hidden=!items.length;
        const html=items.length?`<b>DSH 请求访问「${escape(items[0].name)}」${items.length>1?' 等 '+items.length+' 个项目':''}</b>${button('conn-review:'+items[0].id,'查看申请','primary')}`:'';
        if(banner.innerHTML!==html)banner.innerHTML=html;
        if(watching){
          const current=watching;
          const result=await api('connectStatus',{id:current.id});
          if(seq!==sequence||watching!==current)return;
          if(result?.verified||!result||Date.now()>current.until){
            watching=null;
            if(modal.open&&modal.querySelector('[data-wait]')?.dataset.wait===current.id){
              if(result)receipt(current.id,result,true);else modal.close();
            }
            await render();
          }
        }
      }catch{
        if(seq===sequence){
          banner.hidden=false;
          banner.textContent='暂时无法检查 DSH 申请，正在重试…';
          watching=null;
        }
      }finally{if(seq===sequence)timer=setTimeout(poll,1800)}
    }
    poll();
  }
  const scope=(key,title,hint,on)=>`<label class="check accessScope"><input type="checkbox" name="${key}" ${on?'checked':''}>
    <span><b>${title}</b><small>${hint}</small></span></label>`;
  const scopes=c=>scope('read','查看项目指引','查看项目名称、规则路径、推荐技能、MCP 和依赖状态。',c.read)+
    scope('report','提交成果供我审核','成果进入待确认列表，由你决定是否收录。',c.report);
  const identity=x=>`<div class="accessIdentity"><div><b>DSH</b><small>${escape(x.home)}</small></div><span>→</span>
    <div><b>${escape(x.name)}</b><small>${escape(x.root)}</small></div></div>`;
  const prompt=()=>`<p>用这个 DSH 打开项目目录，在对话中说</p>
    <div class="hint">把当前项目连接到 5KILL5</div><p>若 DSH 要求批准，请核对后仅允许本次助手命令。保持工作台打开，收到申请后核对目录并选择权限。</p>`;
  function receipt(id,c,timeout=false){
    dialog(c.verified?'DSH 已连接':timeout?'已授权，尚未收到回应':'已授权，等待 DSH 验证',
      `<div data-wait="${id}"><p>${escape(permissions(c))}</p>
      <p>${c.verified?'本次连接验证成功，后续可在项目访问中调整权限。':
        '如果 DSH 已结束等待，请在原项目里说「检查 5KILL5 连接」，然后刷新工作台。'}</p></div>`);
  }
  async function action(op,id){
    if(op==='review'){
      const x=inbox.find(r=>r.id===id);
      if(!x)throw Error('申请已失效，请重新发起');
      dialog('允许 DSH 访问这个项目吗？',`<p>仅在你刚刚用 DSH 发起连接时允许。申请在 ${new Date(x.expires).toLocaleTimeString()} 失效。</p>
        ${identity(x)}<form data-op="conn-approve:${id}"><input type="hidden" name="request" value="${x.request}">
        ${scopes({read:true})}<p id="error" role="alert"></p><footer>${button('conn-deny:'+id,'拒绝')}<button class="primary">允许所选权限</button></footer></form>`);
      return;
    }
    if(op==='deny'){
      const request=modal.querySelector('[name=request]').value;
      await api('connectDecide',{id,request,allow:false});
      modal.close();notify('已拒绝本次申请');return render();
    }
    const state=getState(),b=state.bindings.find(b=>b.id===id);
    const a=state.agents.find(a=>a.id===(b?.agent_id||id));
    const p=state.projects.find(p=>p.id===b?.project_id);
    if(op==='stop')return dialog('停止 DSH 访问？',identity({name:p.name,root:p.root_path,home:a.home_key})+
      '<p>将撤销这个项目与此 DSH 的助手、CLI、MCP 授权和待处理申请。保留项目关联、技能、规则及已提交的成果。其他项目不受影响。</p>',
      'conn-stop:'+id,'确认停止访问');
    const info=await api('connectInfo',{id:a.id});
    if(!getState())return;
    if(op==='setup'){
      if(info.problem)throw Error(info.problem);
      return dialog(info.installed?'修复 DSH 连接助手':'安装 DSH 连接助手',
        `<p>仅写入以下 DSH 全局技能，并在工作台数据目录保存 Windows 当前账户保护的密钥。不会启动 DSH 或授予项目权限。</p>
        <code>${escape(info.skill)}</code><p>同一 Windows 账户下能调用助手的程序也能使用已授权的权限。仅在可信账户下安装。</p>
        ${info.installed?'<p class="warning">修复会更换密钥，此 DSH 的所有项目都需要重新申请助手访问。手动授权不变。</p>':''}
        <input type="hidden" name="plan" value="${info.plan}">`,'conn-install:'+a.id,info.installed?'确认修复':'确认安装');
    }
    const c=b.connection;
    const setup=info.problem?`<p class="warning">${escape(info.problem)}</p>`:button('conn-setup:'+a.id,info.installed?'修复连接助手':'安装连接助手',info.ready||c?'link':'primary');
    const legacy=`<details><summary>高级设置${manual(b)?' · 有独立的手动授权':''}</summary>
      <p>助手权限不影响独立授权。调整手动权限会更换对应凭据。</p>
      <div class="buttons">${button('access:'+id,'CLI 权限与凭据')+tag([b.query_enabled&&'查询',b.report_enabled&&'上报'].filter(Boolean).join(' · ')||'关闭')}
      ${button('mcp:'+id,'MCP 接入')+tag([b.mcp_read&&'查询',b.mcp_report&&'上报'].filter(Boolean).join(' · ')||'关闭')}</div>
      ${info.ready?setup:''}</details>`;
    const request=inbox.some(x=>x.id===id);
    const first=info.ready?prompt():info.installed?'<p>助手文件、运行位置或端口有变化，请检查后修复。</p>':'<p>首次使用，为这个 DSH 安装一次助手和配套技能。每个项目分别授权。</p>';
    dialog('项目访问',identity({name:p.name,root:p.root_path,home:a.home_key})+
      (info.ready?'':first+setup)+
      (c?`<form data-op="conn-edit:${id}"><input type="hidden" name="revision" value="${c.revision}">
        <p>${c.verified?'上次验证于 '+new Date(c.verified*1000).toLocaleString():'尚未验证，请在 DSH 中说「检查 5KILL5 连接」'}。修改权限后下次调用生效。</p>
        ${scopes(c)}<p id="error" role="alert"></p><footer><button class="primary">保存更改</button></footer></form>`:
        request?button('conn-review:'+id,'查看申请','primary'):info.ready?first:'')+
      (manual(b)?'<p class="warning">手动授权仍单独生效。要关闭所有渠道，请停止访问。</p>':'')+
      legacy+(c||manual(b)||request?button('conn-stop:'+id,'停止访问','danger link'):''));
  }
  async function submit(op,id,values){
    const attrs={id,read:!!values.read,report:!!values.report};
    if(op==='install'){
      await api('connectInstall',{id,confirmed:true,plan:values.plan});
      dialog('连接助手已安装','<p>请自行重新打开 DSH，让新技能生效。</p>'+prompt());
    }else if(op==='approve'){
      const c=await api('connectDecide',{...attrs,request:values.request,allow:true});
      watching={id,until:Date.now()+12000};
      receipt(id,c);
    }else{
      if(op==='edit')await api('connectEdit',{...attrs,revision:values.revision});
      else if(op==='stop')await api('connectStop',{id,confirmed:true});
      else throw Error('不支持的操作');
      modal.close();notify(op==='edit'?'助手权限已更新':'已停止访问，保留项目关联');
    }
    await render();
  }
  return {watch,stop,row,action,submit};
}
