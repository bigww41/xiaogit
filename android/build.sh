#!/usr/bin/env bash
# Run from the repository root. Keep the signing identity outside the repo.
set -euo pipefail
umask 077
tools=${APK_TOOLS:-../.apk-tools}
identity=${XGIT_SIGN_DIR:-$HOME/.local/share/xiaogit-signing}
mkdir -p "$identity" .android-build
out=$(mktemp -d .android-build/build.XXXXXXXX)
mkdir -p "$out"/{classes,assets,dex}
cp public/{app.js,style.css,data.json} android/mobile.js "$out/assets/"
cp public/{account.js,research.js,reader.js,reader.css,format.js,extras.css} "$out/assets/"
cp node_modules/markdown-it/dist/browser/markdown-it.umd.min.js "$out/assets/md.js"
cp node_modules/dompurify/dist/purify.min.js "$out/assets/purify.js"
for lib in markdown-it dompurify entities linkify-it mdurl argparse uc.micro punycode.js; do
  for license in node_modules/"$lib"/LICENSE*; do cp "$license" "$out/assets/$lib-${license##*/}"; done
done
cp github.mjs "$out/assets/github.js"
cp node_modules/lucide/dist/umd/lucide.min.js "$out/assets/icons.js"
cp LICENSE "$out/assets/LICENSE.txt"
cp node_modules/lucide/LICENSE "$out/assets/lucide-LICENSE.txt"
python3 - "$out" <<'PY'
import sys
from pathlib import Path
html = Path('public/index.html').read_text().replace('src="/app.js"','src="/mobile.js"')
html = html.replace(' onclick="event.preventDefault()"', '').replace('href="/"', 'href="#"')
html = html.replace('网页版由 GitHub Pages 托管。','此非官方 Android 版内置本地页面。')
html = html.replace('本地版使用手机上的 OPUS-MT 英中模型翻译项目简介','新项目翻译依赖手机上的小Git书翻译服务（127.0.0.1:5178），未启动时保留原文')
html = html.replace('默认不保存密钥。','默认不保存密钥；勾选后由 Android 密钥库加密保存在应用内，可随时移除。')
html = html.replace('当前浏览器', '当前应用').replace('浏览器最多', '本应用最多')
Path(sys.argv[1], 'assets/index.html').write_text(html)
PY
aapt2 compile --dir android/res -o "$out/res.zip"
aapt2 link -o "$out/base.apk" -I "$tools/platform30.jar" --manifest android/AndroidManifest.xml -A "$out/assets" "$out/res.zip"
javac -encoding UTF-8 --release 8 -classpath "$tools/android.jar" -d "$out/classes" android/*.java
java -Xmx512m -cp "$tools/r8.jar" com.android.tools.r8.D8 --lib "$tools/android.jar" --min-api 26 --output "$out/dex" "$out"/classes/local/xiaogit/reader/*.class
python3 - "$out" <<'PY'
from pathlib import Path
import sys, zipfile
out=Path(sys.argv[1])
with zipfile.ZipFile(out/'base.apk','a') as apk:
    apk.write(out/'dex/classes.dex', 'classes.dex', compress_type=zipfile.ZIP_DEFLATED)
PY
zipalign 4 "$out/base.apk" "$out/aligned.apk"
if [[ ! -e "$identity/app.p12" ]]; then
  if [[ ! -e "$identity/password" ]]; then
    python3 -c 'import secrets,sys; open(sys.argv[1],"x").write(secrets.token_hex(32)+"\n")' "$identity/password"
  fi
  keytool -genkeypair -keystore "$identity/app.p12" -storetype PKCS12 -storepass:file "$identity/password" -alias xiaogit -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=XiaoGit Local Edition'
fi
apk="$out/XiaoGit-1.1.0.apk"
apksigner sign --ks "$identity/app.p12" --ks-pass "file:$identity/password" --ks-key-alias xiaogit --out "$apk" "$out/aligned.apk"
apksigner verify --verbose "$apk"
zipalign -c 4 "$apk"
aapt2 dump badging "$apk"
printf 'Signed APK: %s\n' "$apk"
