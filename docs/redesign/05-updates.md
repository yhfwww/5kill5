# Windows 版本发布、确认安装和恢复

## 用户可见约定

采用 B 方案。Windows x64 免安装版首次登录后检查稳定版，每 24 小时至多自动检查一次。手动检查独立。默认关闭自动下载，开启后只将已验证的 ZIP 暂存在内存中。跳过版本或延后提醒会暂停对应的后台下载。设置 FIVEKILL5_OFFLINE=1 可禁用本次运行的所有更新检查和下载。管理台仍支持手动备份和离线 ZIP。

[发布检查](../../apps/local/server/updates.mjs)只访问固定 GitHub 仓库的 [latest Release](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) 和按稳定版本号拼出的下载地址。可见信息包括请求来源 IP 和更新程序标识，不发送工作台管理码、Agent 凭据、项目清单或数据库。网络失败时可继续使用本机功能。源码模式默认不自动检查，工作区由 Git 管理。

安装前需要已登录管理员的单独确认。管理端校验请求来源、当前进程管理码和待安装包的随机标识。后台任务不调用安装。C 方案只预留服务端安装策略接口，当前没有自动安装开关。未来启用前还需定义授权、维护时间、无人值守服务重启及失败通知。

## 版本和文件格式

- 当前安装根包含固定的 start-local.cmd、boot 目录、current.json 与 versions 目录。启动器和固定 CLI 由首次完整解压提供。服务端从当前版本目录运行，授权脚本指向 boot/cli.mjs。启动器通过本机文件锁避免两个新版启动器同时使用一个安装目录或数据目录。
- 使用 x.y.z 形式的版本号。只接受兼容启动器版本 1 的更高稳定版。更新 ZIP 与首次安装 ZIP 是同一个文件。在线升级比对发布的大小与可用的 SHA-256。在线和离线均在解压前验证 [Ed25519 签名](https://nodejs.org/docs/latest-v24.x/api/crypto.html)。只信任安装目录中已有的 boot/release-public.pem。
- ZIP 末尾注释以 5KILL5-1: 开头，后接 86 个 base64url 字符。签名对象是空注释 ZIP 的 SHA-256 字节。重新打包会破坏签名。升级器只取对应 versions 子树，拒绝路径越界、大小写冲突及超限包。当前上限为 128 MiB 压缩包、320 MiB 解压内容、5000 个版本文件。
- 验签后确认安装时重新核对，将文件解入全新目录。旧版服务停止后启动器创建独立备份，登记 pending.json，再运行候选版本。候选服务须通过数据库迁移、SQLite 检查、状态查询、静态资源检查和本机监听。90 秒内没有就绪信号则中止候选进程。激活前不接受工作台和 Agent 请求。
- 检查通过后原子替换 current.json。启动失败且版本指针尚未提交时恢复旧数据库并重新启动前版。停电后使用相同数据目录再启动，启动器根据 pending.json 和指针恢复。备份默认在数据目录同级的 5kill5-backups 下。规则备份会随数据库一起备份，当前迁移只更改数据库，自动回退只恢复数据库。项目原件、外部规则及技能不参与回退。
- 不自动清理备份或版本。启动器本身、首次解压时的启动运行时和根公钥不在热更新范围内。更换信任密钥或启动器协议时需完整解压新版本。不要删除初始版本。

## 发布步骤

1. 更新 package.json 和 package-lock.json 的版本号。在干净的 Windows x64 工作区运行 npm.cmd ci --ignore-scripts。打包脚本按名单选取程序与依赖。
2. 首次发布者仅初始化一次密钥。运行 npm.cmd run local:package -- --init-key 在当前 Windows 用户的 %LOCALAPPDATA%\5kill5-publisher 中创建 release.dpapi。通过 [Windows DPAPI](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata) 保护私钥，需保留原账户及其密钥恢复能力。后续版本使用同一私钥。另可通过 FIVEKILL5_SIGNING_KEY 指定受保护的外部 Ed25519 私钥文件。不得将私钥放入仓库、发行物或日志。
3. 设置 FIVEKILL5_RUNTIME 指向经核对的 Windows x64 Node.js 运行时目录，包含 node.exe 和 LICENSE.txt。未指定时可复用 dist 下 SHA-256 与已发布 v0.1.0 一致的 ZIP 中的运行时。应按维护计划升级运行时。
4. 运行 npm.cmd run local:test、npm.cmd run local:check、npm.cmd run local:upgrade:check。后两项需要本机 Chrome 和可解析的 Playwright。升级回归使用临时签名密钥、临时端口和临时数据，包含模拟损坏数据库后退出的版本。
5. 运行 npm.cmd run local:package，在 dist/v版本号 生成 ZIP 和独立的 SHA256SUMS.txt。完整解压试跑，确认未混入本机数据。使用与上一版一致的公钥核对签名。Windows 应用签名与更新 ZIP 签名是两件独立的事，当前只对更新 ZIP 签名。
6. 正式发布时使用对应源码提交的 v版本号 标签。先上传 ZIP 和校验文件，再核对附件摘要、设为稳定版并发布。用公开下载地址重新核对 SHA-256，最后在隔离环境从前一发行版进行端到端升级。

## v0.3.0 技能中心

数据库升级到 v5 会保留注册、收藏、组合和原目录，不会自动创建联接。新版「立即备份」和新版完整解压的启动器按数据库记录复制托管技能，拒绝包内链接，外部库和回收站需要自行保存。通过旧启动器安装更新的用户仍沿用该启动器的升级前备份逻辑。

在本机保留经核对的两个发行 ZIP 后，运行 `npm.cmd run local:upgrade:check -- --from=0.2.0`。此检查只使用 dist 下对应版本的真实 ZIP，在临时目录用旧公钥、旧启动器和新包验证离线升级、数据库、CLI 和技能中心。默认不带参数的测试继续使用临时签名密钥验证正常升级和失败回退。

### 本地试用包

执行 `npm.cmd run local:package -- --trial`，在 `dist/v版本号-trial` 生成独立的 Windows ZIP 和摘要。使用临时密钥，不读取发布私钥。启动脚本使用本机回环端口（v0.6.0 为 16515，v0.5.0 为 15515）、解压目录下的 `trial-data` 及离线更新模式。试用包不能用于正式版升级，手动操作外部文件时仍应使用测试目录。
