# 5KILL5

5KILL5 正在重构为 Windows 本地 Agent 项目管理台。用户手动指定项目与 Agent，在工具视图管理全局 AGENTS.md 和完整技能包，在项目中管理项目规则、各工具的推荐技能和经人工确认的产物。当前支持 Codex、DSH 和 OpenCode。

## Windows 免安装版与升级

从 [GitHub Releases](https://github.com/yhfwww/5kill5/releases) 下载 Windows x64 ZIP，完整解压后双击 `start-local.cmd`。从 v0.1.0 升级时，先停止旧服务并备份数据，再把新版解压到新目录。继续使用原来的数据目录即可。

从 v0.2.0 免安装版开始，进入「版本与更新」检查新版，下载或选择带发布签名的官方 ZIP。确认后启动器自动备份、切换版本并重启。源码工作区通过 Git 更新。[用户指南](apps/local/README.md#版本与更新) · [发行与回退说明](docs/redesign/05-updates.md)

## 本机源码版 · 规则编辑与技能中心

Windows 使用 Node.js 24.16 或更高的 24.x 版本。双击 [start-local.cmd](start-local.cmd)，首次缺少依赖时会通过 npm 安装。也可以在仓库根目录执行 `npm.cmd install --ignore-scripts` 后运行 `npm.cmd run local:dev`。浏览器打开 [本机工作台](http://127.0.0.1:5515)，粘贴启动终端显示的管理码。保留终端窗口，按 Ctrl+C 停止。

手动登记工具后，可在「Agent 代理工具」编辑已有的全局 AGENTS.md，无需关联项目。OpenCode 默认登记 `%USERPROFILE%\.config\opencode`，详见 [OpenCode 接入说明](apps/local/README.md#接入-opencode)。项目规则从「项目规则」编辑。确认保存前展示差异，保存时备份原文。支持查看 SKILL.md、下发推荐技能、通过 CLI 提交产物建议并在网页确认收录。

在「技能中心」中，从「全部已安装」选择技能，保存完整副本。勾选收藏版本后可创建常用组合。即使移除所有 Agent，也可以将单个技能或整个组合恢复到新工具的技能目录。[操作说明与测试](apps/local/README.md)。

**v0.3.0** 支持 Windows 目录联接。可授权读取已有联接、接入外部技能库，或让 5KILL5 托管共享包。安装时选择独立副本、跟随公共版或锁定版本。解除联接保留原包。[共享安装与迁移](apps/local/README.md#Windows-共享安装)

**v0.4.0 源码版** 增加[本机 MCP 服务](docs/redesign/07-mcp-server.md)。从「项目 → 项目关联 → MCP 接入」复制配置，分别授权只读查询和完工上报。用户自行启动工具。已有 CLI 凭据和权限保持不变。

## 产品规划与待办

- v0.6.0 新增 [DSH 连接助手与配套 Skill](apps/local/README.md#dsh-连接助手windows)。首次在项目访问中安装，在 DSH 里说「把当前项目连接到 5KILL5」，回到工作台按项目审批。原有 CLI 和 MCP 授权独立保留在高级设置。详见[设计与隔离验收](docs/redesign/09-dsh-connection.md)。

- v0.5.0 源码版新增 [DSH 我的插件与配套 Skill](apps/local/README.md#dsh-我的插件)。按工具全局管理用户安装或开发的插件，支持原包备份、安装目录重封、源码快照与 ZIP 迁移。不含内置插件，不依赖项目绑定。详见[设计与隔离试验](docs/redesign/08-dsh-plugin-management.md)。

- [MCP 与凭据管理需求定稿](docs/redesign/06-mcp-credentials.md) · 已确认范围，等待开发指令。用户自行启动 Agent。
- [本机 MCP Server 验收清单](TODO.md) · 与管理第三方 MCP 分开验收。

## 独立设计预览

在浏览器中打开 [apps/local/prototype/index.html](apps/local/prototype/index.html)。默认加载虚构项目，可点「体验首次使用」进入空白工作台。原型不读写真实项目，刷新后重置。SQLite 结构可独立测试，尚未接入页面。

- [需求规格 v1.3](docs/redesign/02-product-plan.md) · [工具差异与验收场景](docs/redesign/03-local-design.md) · [架构、接口与实施计划](docs/redesign/04-implementation.md)
- 使用 Node 24 在仓库根运行 `npm.cmd run local:test` 验证本机 SQLite 结构。

## 旧版云端技能管理原型

以下说明适用于旧版 Web 预览、Worker 和 CLI。

当前仓库已经按 `docs/` 中的需求和技术方案落下 MVP 工程：

- `apps/web`：无需依赖安装的 Web 控制台预览。
- `services/api`：Cloudflare Workers API 骨架。
- `migrations`：D1 数据库 schema。
- `crates/5kill5-core`：保留早期 Rust 核心原型。
- `src/fivekill5_cli`：Python Typer CLI，基于类型提示生成命令、参数和帮助信息。

### 旧版 Web 预览

```powershell
& 'C:\Users\yhf\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe' apps\web\server.mjs
```

终止：
```
# 或终止特定端口（如 5173）的进程
netstat -ano | findstr :5173
taskkill /PID <PID> /F
```

打开 `http://127.0.0.1:5173`。

如果本机 Node/npm 可用，也可以运行：

```bash
npm run web:dev
```

### 旧版 CLI 示例

```bash
python -m pip install -e .
5kill5 plan --manifest fixtures/demo-release.json --target ./tmp-skills
5kill5 apply --manifest fixtures/demo-release.json --target ./tmp-skills --yes
5kill5 status --target ./tmp-skills
```

未安装为命令时，也可以直接运行模块：

```bash
PYTHONPATH=src python -m fivekill5_cli plan --manifest fixtures/demo-release.json --target ./tmp-skills
```

更多实现说明见 `docs/mvp-implementation.md`。
