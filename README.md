# 5KILL5

5KILL5 正在重构为 Windows 本地 Agent 项目管理台。用户手动指定项目与 Agent，在工具视图管理全局 AGENTS.md 和完整技能包，在项目中管理项目规则、各工具的推荐技能和经人工确认的产物。首批适配目标为 Codex 与 DSH。

## 新版本设计预览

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
