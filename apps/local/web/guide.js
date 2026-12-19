// Local content only. Search and examples never read project files or credentials.
const chapters=[
  {
    id:'start',name:'快速上手',title:'接入第一个项目',action:'projects',link:'打开项目',
    intro:'把已有项目和 Agent 关联起来，就能在同一个页面核对规则、技能和产物。文件仍留在原目录。',
    steps:[
      ['登记项目','在「项目」中选择「添加项目」，填写项目名称和已有目录的绝对路径。只想管理全局规则或技能时，可以跳过此步。',String.raw`D:\Projects\Research`],
      ['添加常用工具','在「Agent 代理工具」选择「添加 Agent」，选择 Codex、DSH 或 OpenCode，核对工具主目录。共享目录和自定义来源按需填写。'],
      ['关联并检查','回到「项目」，选中已登记的工具并点击「关联工具」。打开「项目规则」核对文件路径，再到「推荐技能」配置这个项目要使用的技能。']
    ],
    note:'工作台只检查你登记的目录，不读取历史会话。关联工具后，Agent 的查询与上报权限仍默认关闭。'
  },
  {
    id:'agents',name:'Agent 与目录',title:'选择工具读取的目录',action:'tools',link:'管理 Agent',
    intro:'全局规则和技能按工具管理。多个工具使用同一个目录时，在一处改动会影响读取该目录的其他工具。',
    steps:[
      ['核对主目录','「Agent 代理工具 → 来源设置」列出已授权的位置。下面是常见主目录示例，请按本机实际路径填写。',String.raw`Codex     C:\Users\你的用户名\.codex
DSH       C:\Users\你的用户名\.dsh
OpenCode  C:\Users\你的用户名\.config\opencode`],
      ['登记共享来源','例如要读取用户级 .agents\\skills，选择「修改来源」，在共享主目录填写 .agents 的完整路径，工作台会追加 skills。自定义来源则直接填技能目录，每行一个。'],
      ['查看识别结果','在「技能包」核对来源、路径及同名提示。在「全局规则」查看这个工具的 AGENTS.md。找不到内容时，先检查所选主目录与工具实际配置是否一致。'],
      ['DSH 我的插件','授权后可查看用户安装的插件，不含内置插件。通过「核对来源」添加原始 TGZ 或开发目录。选「预览备份」并确认保存，导出 ZIP 可另机导入。内层 TGZ 才是安装文件。'],
      ['安装后提醒','在「我的插件 → 配套 Skill」下载并解压技能，生成单独的插件凭据。按提示在启动 DSH 的终端中设置变量。技能未加载或直接在宿主界面操作时，请手动刷新补备份。']
    ],
    note:'工作台根据本机文件估计读取顺序。预设、插件、内置技能和宿主开关可能改变实际加载结果。'
  },
  {
    id:'rules',name:'规则与备份',title:'修改并恢复 AGENTS.md',action:'rules',link:'打开项目规则',
    intro:'多个工具共用同一项目的 AGENTS.md。工具的全局规则从「Agent 代理工具 → 全局规则」单独维护。',
    steps:[
      ['确认范围','打开「项目规则」，输入项目内相对路径，例如 src，再点「检查工作目录」。先核对各工具预计读取的文件，注意 Codex 同层的 AGENTS.override.md。'],
      ['预览变更','在已有文件旁点「编辑」，修改后选择「预览变更」。确认路径、影响范围及差异，再保存。如果文件已经被其他程序修改，请先保留草稿，重新读取后再编辑。'],
      ['恢复旧内容','选择文件旁的「备份」，核对时间，点击「预览恢复」并确认。保存和恢复都会先保留原文。']
    ],
    note:'目前可编辑已有的 AGENTS.md。缺少规则文件时请先在对应目录创建。不要把密钥或本次授权凭据写入规则。'
  },
  {
    id:'skills',name:'技能收藏与推荐',title:'从收藏到项目下发',action:'library',link:'打开技能中心',
    intro:'收藏会保存技能的完整副本。组合记录选定的版本。项目推荐只列出技能名称，保存推荐不会安装文件。',
    steps:[
      ['查看并收藏','在「技能中心 → 全部已安装」搜索技能，点「详情」查看 SKILL.md 和包内文件。确认没有隐私文件后，勾选技能，点击「收藏所选」。'],
      ['保存组合','在「我的收藏」勾选具体版本并点击「组合所选」。同一组合中每个名称只选一个版本。即使原工具已移除，仍可将组合安装到新工具的技能目录。'],
      ['下发到项目','在「推荐技能」输入名称或从组合添加，点「保存推荐」。再选「一键下发到项目」，核对来源和目标后确认。只在收藏中存在的包可直接从技能中心安装。']
    ],
    note:'单文件技能使用独立安装。遇到同名冲突，先核对版本和路径，安装预览会跳过冲突项。'
  },
  {
    id:'hub',name:'共享安装与联接',title:'让多个工具共用一份技能',action:'library',link:'打开技能中心',
    intro:'Windows 目录联接（Junction）让不同入口指向同一个真实目录。通过任一入口修改原包，其他使用者都会看到变化。',
    steps:[
      ['接入已有库','在「技能中心 → 技能来源」核对真实路径。可以只授权一个已有入口，也可以「添加外部库」只读查看其一级技能目录。登记不会移动文件。'],
      ['选择安装方式','独立安装会复制文件。跟随公共版的入口一起更新，锁定版本的入口留在指定版本。外部共享直接联接外部原包。可在「我的收藏」中将目录包加入公共库。',String.raw`默认托管位置
%LOCALAPPDATA%\5kill5\local-v1\skills-hub`],
      ['切换或解除','在「公共技能库」选择同名收藏版本，核对文件差异和已知入口。在「技能来源」选择「转为独立」会在原入口保留副本，选择「解除联接」则只移除入口。'],
      ['断链时修复','托管包丢失时先恢复收藏版本。再到「技能来源」修复入口。位置已被普通文件夹占用时请先核对内容，移除旧记录不会删除文件夹。']
    ],
    note:'共享联接依赖本机路径。需要在其他电脑或 Git 仓库使用的项目，建议选独立安装。删除数据目录前请先处理仍在使用的联接。'
  },
  {
    id:'access',name:'项目访问与授权',title:'让 Agent 查询或上报',action:'projects',link:'查看项目关联',
    intro:'只管理规则与技能时，关联即可。启动管理码仅用于工作台登录，不能交给 Agent。',
    steps:[
      ['首次连接 DSH','进入「项目 → 项目访问」确认安装连接助手。自行重新打开 DSH，在项目中说「把当前项目连接到 5KILL5」。收到申请后核对两个目录，选择查看指引或提交成果。每个项目单独批准。'],
      ['检查与停止','在 DSH 里说「检查 5KILL5 连接」，然后刷新工作台。若 DSH 的沙箱无法使用密钥，可核对命令后仅允许本次助手调用。调整权限无需重新连接。停止访问会撤销这个项目与此 DSH 的助手、CLI 和 MCP 权限，保留项目关联。'],
      ['手动授权（可选）','进入「项目 → CLI 权限与凭据」。DSH 的手动 CLI 和 MCP 入口在「项目访问 → 高级设置」。查询和上报分别授权。'],
      ['在目标终端设置','保存后，将页面生成的命令复制到用于启动该 Agent 的 PowerShell。按提示输入凭据，再从同一终端启动工具。请勿把凭据贴进聊天、仓库或共享规则。'],
      ['检查项目关联','开启查询权限后，可以在该终端执行以下命令。第一条返回项目身份，第二条返回当前工具的推荐清单。','node "$env:FIVEKILL5_CLI" query project\nnode "$env:FIVEKILL5_CLI" query recommendations']
    ],
    note:'手动凭据只显示一次，重新保存对应权限会撤销旧凭据。连接助手不需要手动配置凭据。'
  },
  {
    id:'mcp',name:'本机 MCP 服务',title:'通过 MCP 接入当前项目',action:'projects',link:'查看项目关联',
    intro:'工作台运行时提供本机 MCP 服务。每个项目和工具单独授权，CLI 凭据不能用于 MCP。',
    steps:[
      ['选择权限','在「项目 → 项目关联 → MCP 接入」勾选只读查询或完工上报，生成凭据。配置可随时复制，凭据只展示一次。'],
      ['手动接入','按弹窗提示合并配置。Codex 和 OpenCode 使用当前终端环境变量，DSH 使用原生凭据引用。自行启动或重连工具。切勿将凭据放入聊天或项目文件。'],
      ['核对项目','只读权限提供 get_project、list_rules、list_recommended_skills、list_recommended_mcps 和 check_dependencies。规则只返回路径。技能按本机文件检查，MCP 按「推荐 MCP」中手动标记的状态显示，不测试连接。'],
      ['提交建议','上报权限仅提供 submit_artifacts。填写项目相对路径，失败重试请沿用相同的任务编号、报告编号和内容。到「产物」审核。'],
      ['撤销与更换','在 MCP 接入中撤销访问，或保存并轮换凭据。旧凭据立即失效。解绑会同时撤销 CLI 和 MCP。工作台端口变更后请重新复制配置。']
    ],
    note:'持有凭据的进程均可访问该绑定。建议使用项目专用配置与终端。工具清单可能有缓存，修改授权后请重连。'
  },
  {
    id:'outputs',name:'产物上报与收录',title:'确认任务交付的文件',action:'outputs',link:'打开产物',
    intro:'由获得上报权限的 Agent 提交建议，你决定哪些文件进入正式成果。工作台不会自动扫描所有项目文件。',
    steps:[
      ['准备建议','请 Agent 在任务完成后列出最终交付物、项目相对路径和保留理由，区分中间文件和临时文件。'],
      ['提交报告','在已授权的 PowerShell 终端中，将示例替换为项目中实际存在的文件。每次新报告使用新的报告编号。',`$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$report = @{
  schema_version = 1
  project_id = $env:FIVEKILL5_PROJECT_ID
  tool = $env:FIVEKILL5_TOOL
  task_id = 'research-01'
  report_id = 'research-01-r1'
  summary = '完成调研'
  items = @(@{ path = 'outputs/报告.md'; kind = 'deliverable'; reason = '最终报告' })
}
$report | ConvertTo-Json -Depth 4 -Compress | node "$env:FIVEKILL5_CLI" report`],
      ['审核并复制路径','刷新「产物」，核对文件路径后选择「确认收录」「暂缓」或「忽略」。点击「复制路径」可取得完整路径。文件内容已经变化时请重新上报。']
    ],
    note:'收录只保存索引，不保存文件副本。移动或删除原件会影响后续访问，请另外备份。'
  },
  {
    id:'updates',name:'版本、更新与备份',title:'保存更新偏好并升级',action:'updates',link:'打开版本与更新',
    intro:'免安装版可下载或导入官方 Windows x64 ZIP。源码工作区通过 Git 更新。升级前先保存编辑中的内容。',
    steps:[
      ['设置自动检查','在「版本与更新」勾选需要的选项并点击「保存偏好」。自动检查每天执行一次。关闭检查会暂停自动下载，仍保留下载偏好。安装始终需要确认。'],
      ['备份工作台','选择「立即备份」，核对备份位置。备份包含数据库、技能收藏、已登记的托管技能和规则备份。项目、产物原件和外部技能库请另行保存。'],
      ['安装稳定版','选择「检查更新」并下载，或在「离线升级」选择官方签名 ZIP。核对版本和摘要，确认后保持启动窗口开启。重启后从终端获取新管理码。'],
      ['在线检查失败','网络不通或 GitHub 限流时，可稍后重试或手动下载发行包进行离线升级。选择文件名包含 windows-x64 的 ZIP，不要选 Source code。']
    ],
    note:'如设置了 FIVEKILL5_OFFLINE=1，本次启动不会联网。v0.1.0 用户请先停止服务、备份数据，再将新版解压到新目录并沿用原数据目录。'
  }
];

let selected=chapters[0];
function element(tag,text,cls){
  const el=document.createElement(tag);
  if(text)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
export function renderGuide(view){
  const heading=element('div',null,'headline');
  const title=element('div');
  title.append(element('h1','使用文档'),element('p','按任务查找操作步骤，离线也可阅读。','sub'));
  const search=element('input');
  search.type='search';
  search.placeholder='搜索文档，如联接、凭据、备份';
  search.setAttribute('aria-label','搜索使用文档');
  heading.append(title,search);
  const grid=element('div',null,'guideGrid');
  const menu=element('section',null,'guideMenu');
  const article=element('section',null,'guideArticle');
  const list=element('div');
  const count=element('small');
  count.setAttribute('aria-live','polite');
  menu.append(count,list);
  grid.append(menu,article);
  const guide=element('div',null,'guide');
  guide.append(heading,grid);
  view.replaceChildren(guide);
  function show(chapter){
    selected=chapter;
    for(const button of list.children)button.setAttribute('aria-current',String(button.value===chapter.id));
    const top=element('div',null,'bar');
    const jump=element('button',chapter.link+' →','link');
    jump.dataset.action=chapter.action;
    top.append(element('h2',chapter.title),jump);
    const steps=element('ol');
    for(const [title,detail,example] of chapter.steps){
      const li=element('li');
      li.append(element('h3',title),element('p',detail));
      if(example)li.append(element('pre',example));
      steps.append(li);
    }
    article.replaceChildren(top,element('p',chapter.intro),steps,element('p',chapter.note,'hint'));
  }
  function filter(){
    const q=search.value.trim().toLowerCase();
    const matches=chapters.filter(c=>[c.name,c.title,c.intro,c.note,...c.steps.flat()].some(t=>t.toLowerCase().includes(q)));
    count.textContent=q?'找到 '+matches.length+' 个章节':'文档目录';
    list.replaceChildren();
    for(const item of matches){
      const choice=element('button',item.name);
      choice.value=item.id;
      choice.onclick=()=>show(item);
      list.append(choice);
    }
    if(matches.length)show(matches.includes(selected)?selected:matches[0]);
    else article.replaceChildren(element('h2','未找到相关章节'),element('p','试试更短的关键词，或清空搜索查看全部文档。'));
  }
  search.addEventListener('input',filter);
  filter();
}
