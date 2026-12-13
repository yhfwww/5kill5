---
name: 5kill5-local
description: 用户已接入本机 5KILL5 并授权时，按当前绑定查询项目资料或提交完工产物建议。
---

# 5KILL5 本机助手

只在用户为本任务配置了 FIVEKILL5_TOKEN、FIVEKILL5_CLI 和对应的 FIVEKILL5_PROJECT_ID 时使用。不要输出令牌、读取其他项目或查看历史会话。未接入时跳过。

## 只读查询

获得只读授权后用 PowerShell 执行 `node "$env:FIVEKILL5_CLI" query project`。核对返回的 project_id 与本项目 ID，若不匹配立即停止。按需将 project 替换为 rules、skills、recommendations、suggestions 或 artifacts，仅使用对应项目的结果。推荐不等于已启用，不自行安装或修改配置。

## 完工建议

获得上报授权后，仅根据本次任务的实际交付物生成 UTF-8 JSON 对象。从 FIVEKILL5_PROJECT_ID 和 FIVEKILL5_TOOL 取得 project_id 和 tool（codex、dsh 或 opencode）。仅有上报权限时不执行查询。不得用会话标识代替任务编号。

```json
{"schema_version":1,"project_id":"当前项目ID","tool":"codex","task_id":"独立任务编号","report_id":"本次上报编号","summary":"本次任务摘要","items":[{"path":"outputs/报告.pdf","kind":"deliverable","reason":"交付给用户的定稿"}]}
```

向 `node "$env:FIVEKILL5_CLI" report` 的标准输入写入该 JSON。只用项目内相对路径，无交付时 items 可为空。不要提交密钥、对话、配置、脚本日志和中间文件。失败时明确告知未送达，重试使用相同编号和相同载荷。成功只表示建议送达，正式收录由用户决定。
