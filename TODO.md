# 5KILL5 待办

## 让 5KILL5 自身提供 MCP Server

- [x] **v0.4.0 已实现 · 2026-12-15**。让已获授权的 Agent 通过本机 MCP 查询项目资源、检查依赖和提交产物建议。[接入指南与验收记录](docs/redesign/07-mcp-server.md)

[管理第三方 MCP 和凭据](docs/redesign/06-mcp-credentials.md)单独排期。当前推荐 MCP 仅保存名称和用户标记的状态，不探测连接。5KILL5 不启动 Agent，用户自行启动工具。现有 CLI 继续可用。

### 接入方案

- [x] [本机 Streamable HTTP](apps/local/server/mcp.mjs) 随工作台启动。每个项目与工具关联独立配置，在「项目关联 → MCP 接入」查看权限、复制配置和撤销访问。
- [x] 复用[现有项目绑定和权限校验](apps/local/server/workspace.mjs)。CLI 和 MCP 执行相同的业务规则，凭据分离、独立轮换，旧授权不扩权。
- [x] [逐个验证](apps/local/mcp.hosts.check.mjs) Codex CLI 0.163.0、DSH 0.3.0-rc.1、OpenCode 1.19.6 的接入方式。版本、验证范围和手动配置步骤见[接入指南](docs/redesign/07-mcp-server.md)。

### 已实现的工具与权限

| 工具 | 最小权限 | 返回或写入范围 |
| --- | --- | --- |
| `get_project` | 本项目只读 | 当前项目身份与绑定工具 |
| `list_rules` | 本项目只读 | 项目规则来源，默认仅返回项目相对路径 |
| `list_recommended_skills` | 本项目只读 | 当前工具的项目推荐技能 |
| `list_recommended_mcps` | 本项目只读 | 当前工具的项目推荐 MCP，不返回原始配置 |
| `check_dependencies` | 本项目只读 | 依赖状态和缺失项，不返回凭据值 |
| `submit_artifacts` | 本项目上报 | 提交待审建议和返回回执，最终收录由用户决定 |

### 验收清单

- [x] 只读与上报可分别授权。无授权、跨项目、已解绑或凭据已撤销的请求均被拒绝。
- [x] 查询不启动第三方服务、不安装技能、不改配置、不访问历史会话。
- [x] 工具清单不提供读取或导出原始密钥、自行授权、批准配置变更、批准安装或收录产物的能力。错误和日志不输出授权凭据。
- [x] 同一报告重试不产生重复建议。沿用现有产物审核流程，CLI 与 MCP 可以看到一致的结果。
- [x] [两个独立测试项目](apps/local/mcp.test.mjs)验证正常请求、越权拒绝、撤销及重启。已补齐[使用文档](apps/local/README.md)和验证记录。
