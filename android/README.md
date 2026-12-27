# Android 实验版

应用使用系统 WebView，最低 Android 8，需较新的 Android System WebView。只有联网权限。应用内置页面和精选数据，不包含任何用户凭据、模型或第三方登录应用的 Client ID。浏览与模型调用不需要启动本机 Node 服务；新项目双语翻译可选用同一设备的 `127.0.0.1:5178`，参见 [安装步骤](../INSTALL.md)。

## 从源码构建

在仓库根目录运行。需要 Node.js 22+、npm、Python 3、Bash、JDK 17+，以及可在当前 CPU 上运行的 `aapt2`、`apksigner`、`zipalign`。在 `APK_TOOLS` 指定的仓库外目录准备三个文件：

- `android.jar`：Android SDK Platform 35 的 `android.jar`，供 javac 和 D8 使用。
- `platform30.jar`：Android SDK Platform 30 的 `android.jar`，供 ARM64 Linux 上的旧版 AAPT2 读取资源表。
- `r8.jar`：[Google R8 8.3.37](https://storage.googleapis.com/r8-releases/raw/8.3.37/r8.jar)，包含 D8。

```sh
npm ci --ignore-scripts
export APK_TOOLS="$HOME/android-tools"
bash android/build.sh
```

每次构建使用新的 `.android-build/build.*` 目录，最后打印签名包路径。脚本首次运行会生成开发用 PKCS12 签名和口令，默认保存在 `$HOME/.local/share/xiaogit-signing`，可用 `XGIT_SIGN_DIR` 指定仓库以外的私有目录。不要提交或分享凭据；自行构建的应用只能覆盖同包名、同签名且版本号不高于新包的版本。正式分发需另行管理签名。

## 登录与权限

默认匿名浏览。要使用账号功能，可在「GitHub → 登录 GitHub」使用自己的个人访问令牌，或者在 GitHub Developer settings 注册自己的 OAuth App 并启用 Device Flow，只填写公开的 Client ID。设备授权请求 `public_repo read:discussion`，其中 `public_repo` 含公开仓库写权限。细粒度令牌按需选择 Starring、Issues 和 Discussions 权限；对其他用户仓库的写入可能受限。请在 GitHub 官网核对授权，勿向应用提供密码或 Client Secret。登录与模型接口相互独立。

## 验证

```sh
node android/research-test.mjs
# 可选：访问三个公开仓库验证 README 与补充取材
node android/research-test.mjs --live
# 将下面的构建目录替换为本次构建输出 APK 所在的目录
npm install --prefix .android-build/tests --ignore-scripts --no-audit --no-fund jsdom@26
NODE_PATH="$PWD/.android-build/tests/node_modules" node android/test.mjs .android-build/build.XXXXXXXX
```

界面测试采用模拟的 GitHub 和模型响应，不发送真实的评论、Star 或模型请求。仍需自行验证真机安装、授权与网络行为。
