# 让 AI 在电脑上部署小Git书

用户可以直接把下面这段话交给有终端权限的 AI 助手。

> 请把 https://github.com/bigww41/xiaogit 克隆到本机的独立目录，按 INSTALL.md 安装并验证本地版，然后帮我打开。不要上传密钥或开放公网端口。

1. 检查 Git、Node.js 22+ 和 npm。运行 `git clone https://github.com/bigww41/xiaogit.git`，然后进入 xiaogit。已存在同名目录时保留用户文件，使用新目录或复用已确认的同一项目。没有 Git 也可下载仓库 ZIP 后解压。
2. 在新目录运行 `npm ci --ignore-scripts`。确认 5178 端口空闲，在独立终端或宿主托管的后台进程运行 `npm start`。端口被占用时先识别已有服务，不要杀掉其他进程。
3. 验证 http://127.0.0.1:5178/status 返回含布尔值 ready 的 JSON（false 表示未配置 AI，属于正常状态），首页标题含「小Git书」，再用内置或系统浏览器打开 http://127.0.0.1:5178/ 。告知用户停止方式（服务终端按 Ctrl+C）和下次启动命令。
4. 不需要 GitHub 账号或 API Key。如需 AI，让用户自行在设置中输入密钥。没有 Node 环境时也可直接预览 docs/index.html，使用浏览器直连模式。

## 本机双语版（可选）

列表和详情可切换「双语 / 仅中文 / 原文」。24 条精选简介自带译文；实时英文简介由本机 Python 3 进程按需翻译，失败时保留原文。浏览器最多缓存 300 条，清除本站数据时一并移除。静态预览不运行离线模型。Android 版在同一设备运行本服务时也可使用实时翻译，见 [Android 构建说明](android/README.md)。

只有在新设备上重建翻译环境时，才需在仓库根目录运行以下命令（已验证 Linux ARM64、Python 3.12、Node.js 24）。模型和依赖仅放在 `.translation/`，不随 Git 提交。

```sh
python3 -m pip install --only-binary=:all: --target .translation/lib ctranslate2==4.9.5 sentencepiece==0.2.3
node --input-type=module <<'JS'
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
const r = await fetch('https://argos-net.com/v1/translate-en_zh-1_9.argosmodel');
if (!r.ok) throw Error(String(r.status));
await pipeline(r.body, fs.createWriteStream('.translation/en-zh.zip', { flags: 'wx' }));
JS
python3 - <<'PY'
import hashlib, zipfile
with open('.translation/en-zh.zip', 'rb') as f:
    if hashlib.file_digest(f, 'sha256').hexdigest() != '433e7c4f034d87fbe2353161e05f18646d7999452f801a4e1f0378522b9850ab':
        raise ValueError('模型文件与已验证版本不符')
with zipfile.ZipFile('.translation/en-zh.zip') as z:
    for name in ['metadata.json', 'README.md', 'sentencepiece.model', 'model/shared_vocabulary.json', 'model/model.bin', 'model/config.json']:
        z.extract('translate-en_zh-1_9/' + name, '.translation')
PY
```

模型来自 Argos Translate 英中包 1.9，原始 OPUS-MT 模型作者 Jörg Tiedemann 和 Santhosh Thottingal（2020），许可 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。

## 可选插件

- DeepSeek Harness 桌面版在插件管理中添加本地目录 dsh，重启后点侧栏「小Git书」。命令行安装可在仓库根目录执行 `dsh plugin --profile desktop add "link:$PWD/dsh"`（macOS / Linux），并确认该 profile 的 dsh.profile.bundles 含 dsh-xiaogit。使用链接时保留源目录。
- WorkBuddy 支持本地插件的版本可导入 workbuddy 目录（包含隐藏的 .codebuddy-plugin）。仅支持技能导入时选 workbuddy/skills/xiaogit 文件夹，也可把该文件夹放入用户目录下的 .workbuddy/skills。重新加载后说「打开小Git书」。同一台电脑选择一种安装方式即可。
