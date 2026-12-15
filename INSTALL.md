# 让 AI 在电脑上部署小Git书

用户可以直接把下面这段话交给有终端权限的 AI 助手。

> 请把 https://github.com/bigww41/xiaogit 克隆到本机的独立目录，按 INSTALL.md 安装并验证本地版，然后帮我打开。不要上传密钥或开放公网端口。

1. 检查 Git、Node.js 22+ 和 npm。运行 `git clone https://github.com/bigww41/xiaogit.git`，然后进入 xiaogit。已存在同名目录时保留用户文件，使用新目录或复用已确认的同一项目。没有 Git 也可下载仓库 ZIP 后解压。
2. 在新目录运行 `npm ci --ignore-scripts`。确认 5178 端口空闲，在独立终端或宿主托管的后台进程运行 `npm start`。端口被占用时先识别已有服务，不要杀掉其他进程。
3. 验证 http://127.0.0.1:5178/status 返回含布尔值 ready 的 JSON（false 表示未配置 AI，属于正常状态），首页标题含「小Git书」，再用内置或系统浏览器打开 http://127.0.0.1:5178/ 。告知用户停止方式（服务终端按 Ctrl+C）和下次启动命令。
4. 不需要 GitHub 账号或 API Key。如需 AI，让用户自行在设置中输入密钥。没有 Node 环境时也可直接预览 docs/index.html，使用浏览器直连模式。

## 可选插件

- DeepSeek Harness 桌面版在插件管理中添加本地目录 dsh，重启后点侧栏「小Git书」。命令行安装可在仓库根目录执行 `dsh plugin --profile desktop add "link:$PWD/dsh"`（macOS / Linux），并确认该 profile 的 dsh.profile.bundles 含 dsh-xiaogit。使用链接时保留源目录。
- WorkBuddy 支持本地插件的版本可导入 workbuddy 目录（包含隐藏的 .codebuddy-plugin）。仅支持技能导入时选 workbuddy/skills/xiaogit 文件夹，也可把该文件夹放入用户目录下的 .workbuddy/skills。重新加载后说「打开小Git书」。同一台电脑选择一种安装方式即可。
