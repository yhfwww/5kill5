// Public setup snippets contain references only. Never persist the issued token here.
export function mcpConfig({id,kind},origin){
  const suffix=id.replaceAll('-','').slice(0,12);
  const name='fivekill5_'+suffix,key='FIVEKILL5_MCP_'+suffix.toUpperCase();
  const url=origin+'/mcp/'+id;
  const command=`$env:NO_PROXY=($env:NO_PROXY+',127.0.0.1').TrimStart(',')\n$env:${key}=[System.Net.NetworkCredential]::new('',(Read-Host '输入 MCP 凭据' -AsSecureString)).Password`;
  if(kind==='codex')return {name,key,url,command,
    hint:'把以下段落加入受信任项目的 .codex/config.toml，或当前用户的 Codex 配置文件。',
    snippet:`[mcp_servers.${name}]\nurl = "${url}"\nbearer_token_env_var = "${key}"`};
  if(kind==='opencode')return {name,key,url,command,
    hint:'将下方服务合并到项目 opencode.json 或 opencode.jsonc 的 mcp 字段，保留已有条目。',
    snippet:JSON.stringify({mcp:{[name]:{type:'remote',url,enabled:true,oauth:false,
      headers:{Authorization:'Bearer {env:'+key+'}'}}}},null,2)};
  if(kind!=='dsh')throw Error('不支持的工具');
  return {name,key,url,
    hint:`在 DSH 的凭据管理中保存名为 ${key} 的凭据，授权 MCP 使用。将下方条目加入 MCP 管理器的 config.servers，保留原有服务。`,
    snippet:name+':\n  transport: streamable-http\n  url: '+url+"\n  headers:\n    Authorization: 'Bearer \${credential:"+key+"}'\n  enabled: true"};
}

const states=[['unknown','待确认'],['configured','已配置'],['missing','缺失']];
export function recommendations(values){
  return states.flatMap(([status])=>values[status].split(/[\s,，]+/).filter(Boolean).map(name=>({name,status})));
}
export function mcpPanel({escape,check,button,dialog},project,agent,b,mode,issued){
  const setup=mcpConfig(b,location.origin);
  const context=`<p>${escape(project.name)} · ${escape(agent.name)}</p>`;
  if(mode==='mcpRecommendations'){
    return dialog('推荐 MCP',context+'<p>只填服务名称，用逗号或换行分隔。状态由你标记，供依赖检查参考。不要填写地址、密钥或配置。</p>'+
      states.map(([status,title])=>`<label>${title}<textarea name="${status}" rows="2">${escape(b.mcps.filter(x=>x.status===status).map(x=>x.name).join('\n'))}</textarea></label>`).join(''),
      mode+':'+b.id,'保存推荐');
  }
  const config=`<p>${escape(setup.hint)}</p><pre class="content" id="mcpConfig">${escape(setup.snippet)}</pre>
    ${button('copyMcp','复制配置','link')}<span id="mcpCopyStatus" role="status"></span>
    ${setup.command?`<p>在 PowerShell 运行下方命令，让本机回环地址绕过代理。按提示粘贴凭据，再从同一终端启动工具。仅影响当前终端及子进程。</p><pre class="content">${escape(setup.command)}</pre>`:''}
    <p>请保持工作台运行，手动重连工具。配置和凭据仅供此项目使用，其他持有凭据的进程也能访问该授权范围。</p>`;
  if(issued){
    dialog('MCP 凭据已生成',context+`<label>本次凭据 · 仅显示一次，切勿提交到仓库<input readonly autocomplete="off" id="mcpIssued" type="text"></label>`+config);
    const input=document.getElementById('mcpIssued');
    input.value=issued;
    input.select();
    return;
  }
  if(mode==='mcpRevoke'){
    return dialog('撤销 MCP 访问？',context+'<p>旧 MCP 凭据立即失效，不影响 CLI 和已提交的建议。</p>',mode+':'+b.id,'确认撤销');
  }
  const active=b.mcp_read||b.mcp_report;
  dialog('MCP 接入',context+
    check('read','只读查询 · 项目标识、规则路径、推荐技能、推荐 MCP 和依赖状态',b.mcp_read)+
    check('report','完工上报 · 仅提交产物建议，由你决定是否收录',b.mcp_report)+
    `<p>与 CLI 独立授权。保存会撤销旧 MCP 凭据，新凭据仅显示一次。</p>
    <div class="buttons">${button('mcpRecommendations:'+b.id,'推荐 MCP（'+b.mcps.length+'）')}
    ${active?button('mcpRevoke:'+b.id,'撤销 MCP 访问','link'):''}</div>
    <details><summary>查看 ${escape(agent.name)} 接入配置</summary>${config}</details>`,
    'mcpAccess:'+b.id,active?'保存并轮换凭据':'生成 MCP 凭据');
}
