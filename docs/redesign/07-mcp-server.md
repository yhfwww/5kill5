# 5KILL5 本机 MCP Server 接入指南

v0.4.0 · 2026-12-15 · Windows x64

5KILL5 随工作台提供本机服务。用户自行启动 Agent。这六个 MCP 工具不会启动模型、安装技能、写入客户端配置或读取历史会话。第三方服务管理、连接测试与 Key 托管另见[产品规划](06-mcp-credentials.md)。

## 第一次接入

1. 启动 5KILL5，登记项目和工具，在项目页关联两者。保持启动窗口运行。不要将工作台登录管理码交给工具。
2. 在「项目 → 项目关联 → MCP 接入」中选择权限。只查项目时勾选「只读查询」。只提交建议时勾选「完工上报」。也可以同时选择。
3. 点击「生成 MCP 凭据」。将一次性展示的值交给下方对应的工具。配置可随时复制，其中仅包含引用。关闭弹窗后不能找回原值，遗失时请轮换。
4. 按弹窗说明合并配置，保留其他服务。自行启动或重连工具。具备查询权限时，先调用 `get_project`，核对项目名称、ID 和工具。只获上报权限时，清单中只有 `submit_artifacts`。
5. 在「推荐技能」维护项目技能清单，在「MCP 接入 → 推荐 MCP」填写服务名称。每个服务只填一次，按「待确认」「已配置」「缺失」分类。保存推荐不会发放或轮换凭据。

每个关联有独立的服务名、变量名和访问地址。界面提供的地址形如 `http://127.0.0.1:5515/mcp/<关联 ID>`，以当前端口为准。建议使用项目专用配置和独立终端。拥有同一套地址和凭据的进程可以访问该绑定。服务端不验证客户端可执行文件，也不会随工具工作目录自动切换项目。全局配置可能在其他工作区可见。

### Codex

把配置段加入受信任项目的 `.codex/config.toml`，或当前用户的 `$CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`）。每个条目包含 `url` 和 `bearer_token_env_var`。在准备启动 Codex 的 PowerShell 中运行界面给出的命令，按提示输入原始凭据，再在同一终端启动 Codex。在工具列表核对生成的服务名。参阅 [Codex MCP 配置](https://developers.openai.com/codex/mcp/)。

### DSH

在 DSH 原生凭据管理中创建弹窗指定名称的凭据，值只填原始字符串。将复制的 YAML 服务条目合并到 MCP 管理器的 `config.servers` 下，注意缩进。保留 `transport: streamable-http` 和 `Authorization` 里的 `Bearer ${credential:变量名}` 引用。应用后使用探测功能列出工具。凭据解析和管理器配置由 DSH 负责。参阅 [DSH MCP 管理器说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/mcp/mcp-manager/README.zh.md)。

### OpenCode

把生成的 JSON 合并到项目 `opencode.json` 或 `opencode.jsonc`。已有 `mcp` 对象时，仅合并其中的服务条目。保留 `type: remote`、`oauth: false` 和 `Bearer {env:变量名}`。从已执行界面命令的 PowerShell 运行 `opencode mcp list` 核对连接，然后自行启动工具。参阅 [OpenCode MCP 配置](https://opencode.ai/docs/mcp-servers/)。

## 可用工具

| 工具 | 权限 | 数据范围 |
| --- | --- | --- |
| `get_project` | 查询 | 当前项目 ID、名称与工具类型 |
| `list_rules` | 查询 | 在项目根目录检查的规则相对路径和警告数量。无全局路径、正文或子目录枚举 |
| `list_recommended_skills` | 查询 | 该项目与工具关联下的推荐技能名 |
| `list_recommended_mcps` | 查询 | 同一关联下的服务名。无命令、URL、请求头或凭据 |
| `check_dependencies` | 查询 | 对推荐项给出状态、缺失清单、判断来源和 `runtime_verified: false` |
| `submit_artifacts` | 上报 | 创建待审建议，返回 `report_id`、`count` 和 `duplicate` |

查询工具无需参数。技能仅检查项目根和已登记工具来源中的文件，包括已授权联接。`found` 表示找到可识别的文件，`invalid` 表示格式或来源异常，`ambiguous` 表示同名冲突尚未确定，`missing` 表示在检查范围内未发现，`unknown` 表示检查不完整。文件检查不证明模型已加载技能。MCP 状态来自用户标记的 `configured`、`missing` 或 `unknown`，不会联网探测或推断 Key 是否可用。

### 提交示例

`submit_artifacts` 的 `arguments` 示例如下。项目和工具由服务端根据授权填写。文件必须已存在于当前项目中。

```json
{
  "task_id": "research-01",
  "report_id": "research-01-r1",
  "summary": "研究结论",
  "items": [
    {"path": "outputs/研究报告.md", "kind": "deliverable", "reason": "可交付的最终报告"}
  ]
}
```

每次提交 1 至 32 个文件，类型为 `deliverable`、`intermediate` 或 `temporary`。仅提交项目相对路径，不要在标题、路径、理由或名称中填写密钥。工作台校验文件并计算指纹，不接受目录穿越、链接及受保护的私密路径。建议需在「产物」中人工确认后才能收录。

同一关联、任务和报告编号下，原样重试返回 `duplicate: true`。CLI 与 MCP 共享回执和审核状态。变更内容或文件版本后请使用新的报告编号。没有审批、安装、配置写入或密钥导出工具。

## 撤销与排查

- 保存并轮换会立即废止该关联旧 MCP 凭据，更新对应的环境变量或 DSH 原生凭据后再重连。单独撤销 MCP 不影响 CLI。解绑、移出项目或移出工具会同时撤销两个渠道。重新绑定后需重新配置。
- 管理码随服务重启更换。已授予的 CLI 和 MCP 权限随本机数据库保留。数据库仅保存授权令牌摘要，项目名、推荐和建议等业务数据仍按本机明文数据保护。恢复旧数据库可能还原旧授权，恢复后请复核并轮换。
- 连接失败时检查工作台进程和端口。使用 HTTP 代理时，确保 `127.0.0.1` 在 `NO_PROXY` 内。弹窗命令只调整当前 PowerShell 及其子进程。端口变更后重新复制配置。
- 遇到 401 或 403，检查凭据是否属于同一绑定、环境变量是否随进程传入、是否已被轮换。浏览器地址栏 GET 返回 405 属于预期行为。清单未更新时请重连。
- 协议使用 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)，支持传统初始化及新版 [工具清单和调用](https://modelcontextprotocol.io/specification/2026-07-28/server/tools)。仅接受本机回环端口上的单条 JSON-RPC POST，不提供 SSE 订阅、浏览器跨域访问或 OAuth 登录。每次调用重新校验授权。

## 验收记录

2026-12-15 在 Windows 下使用临时项目、独立数据库和临时凭据。36 项自动化测试、Chrome 界面验收、签名包 v0.3.1 → v0.4.0 升级和模拟失败回滚均通过。旧 CLI 凭据仍有效，旧关联的 MCP 权限保持关闭。未使用真实项目凭据、模型对话或用户历史会话。

| 客户端 | 实际验证 | 仍需用户环境确认 |
| --- | --- | --- |
| Codex CLI 0.163.0 | 临时 CODEX_HOME，`mcp get` 解析 TOML，app-server 状态接口发现 6 个工具 | 真实桌面会话及项目配置的信任设置 |
| DSH 0.3.0-rc.1 | 安装包内 McpClientHost 校验和探测，测试凭据提供器解析引用，列出 6 个工具。随包 SDK 2.2.0 逐个调用成功 | DSH 原生凭据保存界面和真实会话调用 |
| OpenCode 1.19.6 | 临时项目配置与环境变量，`opencode mcp list` 触发初始化和成功的 `tools/list` | 对话内执行、其他版本行为 |

- `npm.cmd run local:test` 验证两个项目的隔离、重启、解绑、轮换、只读与仅上报、错误脱敏、跨渠道重复提交及人工审核。
- `npm.cmd run local:check` 验证 Chrome 桌面和窄屏、推荐配置、权限刷新、凭据只显示一次与撤销。需要 Chrome 与可解析的 Playwright。
- `node apps/local/mcp.hosts.check.mjs` 仅在显式指定测试程序路径时运行。可分别设置 `FIVEKILL5_TEST_CODEX`、`FIVEKILL5_TEST_DSH`、`FIVEKILL5_TEST_OPENCODE` 为对应 exe 的绝对路径。DSH 适配当前 Windows 安装包目录结构。测试脚本不随免安装版分发。
- `npm.cmd run local:upgrade:check` 验证签名升级和失败回滚后的 CLI、MCP 访问。`npm.cmd run local:upgrade:check -- --from=0.3.1` 使用本机两个签名包检查真实旧版升级和授权隔离。
