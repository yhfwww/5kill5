5KILL5 · Windows x64 免安装版

完整解压后双击 start-local.cmd。保持终端开启，在浏览器打开窗口显示的本机地址，输入本次启动管理码。按 Ctrl+C 停止。
从 0.1.0 升级时，先停止旧服务，备份 %LOCALAPPDATA%\5kill5\local-v1（若设置了 FIVEKILL5_DATA，则备份指定目录），将新版解压到独立位置，沿用原数据目录启动。原 CLI 路径需改为新目录下的 boot\cli.mjs。
在“Agent 代理工具”中手动登记 Codex、DSH 或 OpenCode。先登记项目并关联工具，再按需授权 Agent。不要把工作台管理码交给 Agent。

版本与更新
登录后默认每天通过 GitHub 检查稳定版，可关闭自动检查。需要完全离线时，首次登录前在启动终端设置 FIVEKILL5_OFFLINE=1。
在“版本与更新”下载或选择官方 Windows x64 ZIP。签名验证后仍需你确认安装。安装会备份数据、重启并生成新管理码。升级时不要关闭启动窗口。失败请查看终端。
启动和 CLI 入口固定。请保留整个解压目录，包括版本目录、启动器、公钥和 current.json，勿将新 ZIP 直接覆盖解压在旧目录。
本机备份含明文数据库及规则备份，项目文件、产物原件需另行备份。不要在安装目录中保存项目或数据。

源码及许可
https://github.com/yhfwww/5kill5
5KILL5 许可证见 LICENSE。Node.js 和第三方依赖的许可证见 versions 下对应版本的 runtime 和 node_modules。
