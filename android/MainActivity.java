package local.xiaogit.reader;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.*;
import android.widget.Toast;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.*;
import java.util.concurrent.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

public final class MainActivity extends Activity {
    private static final String SITE = "https://appassets.androidplatform.net";
    private static final String HOME = SITE + "/index.html";
    private static final String LOOPBACK = "http://127.0.0.1:5178";
    private static final String ALIAS = "xiaogit.model.v1";
    private final ExecutorService network = Executors.newFixedThreadPool(3);
    private WebView web;
    private SharedPreferences prefs;
    private final Bridge bridge = new Bridge();
    private GitHubSession github;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("connection", MODE_PRIVATE);
        bridge.restore();
        github = new GitHubSession(getSharedPreferences("github-v1", MODE_PRIVATE), this::deviceKey);
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        android.webkit.CookieManager.getInstance().setAcceptCookie(false);
        web.setImportantForAutofill(WebView.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri url = req.getUrl();
                if (HOME.equals(url.toString())) return false;
                if (req.isForMainFrame() && "https".equals(url.getScheme()) && req.hasGesture()) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); }
                    catch (android.content.ActivityNotFoundException e) { Toast.makeText(MainActivity.this,"未找到浏览器",Toast.LENGTH_SHORT).show(); }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri.toString().startsWith(SITE + "/")) {
                    String path = uri.getPath();
                    if (path != null && path.matches("/(index[.]html|(style|reader|extras)[.]css|(icons|app|mobile|github|md|purify|format|research|account|reader)[.]js|data[.]json)")) {
                        String mime = path.endsWith(".html") ? "text/html" : path.endsWith(".css") ? "text/css" :
                            path.endsWith(".json") ? "application/json" : "text/javascript";
                        Map<String,String> headers = new HashMap<>();
                        headers.put("Cache-Control", "no-store");
                        headers.put("Referrer-Policy", "no-referrer");
                        headers.put("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src https: data:; connect-src 'self' https://api.github.com https://raw.githubusercontent.com; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
                        try { return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, getAssets().open(path.substring(1))); }
                        catch (IOException ignored) { }
                    }
                } else if (!request.isForMainFrame() && "https".equals(uri.getScheme())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", 403, "Denied", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(bridge,"XGitBridge");
        setContentView(web);
        web.loadUrl(HOME);
    }

    @Override public void onBackPressed() {
        web.evaluateJavascript("window.xgitBack && window.xgitBack()", answer -> {
            if (!"true".equals(answer)) finish();
        });
    }
    @Override protected void onDestroy() {
        network.shutdownNow();
        web.removeJavascriptInterface("XGitBridge");
        web.destroy();
        super.onDestroy();
    }

    private SecretKey deviceKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private static byte[] utf(String value) { return value.getBytes(StandardCharsets.UTF_8); }
    private static String b64(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }
    private static boolean validBase(String value) {
        try {
            URI uri = new URI(value);
            return "https".equals(uri.getScheme()) && uri.getHost() != null && uri.getUserInfo() == null &&
                uri.getQuery() == null && uri.getFragment() == null && value.length() <= 1024;
        } catch (Exception e) { return false; }
    }

    public final class Bridge {
        @JavascriptInterface public void github(int id, String action, String params) {
            network.execute(() -> {
                String result = github.handle(action, params);
                reply(id, 200, b64(utf(result)));
            });
        }
        private String endpoint = "", token = "";
        private synchronized void restore() {
            if (!saved()) return;
            try {
                String base = prefs.getString("base", "");
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, deviceKey(), new GCMParameterSpec(128, Base64.decode(prefs.getString("iv", ""), Base64.NO_WRAP)));
                cipher.updateAAD(utf(base));
                token = new String(cipher.doFinal(Base64.decode(prefs.getString("secret", ""), Base64.NO_WRAP)), StandardCharsets.UTF_8);
                endpoint = base;
            } catch (Exception e) { clear(); }
        }
        @JavascriptInterface public synchronized boolean saved() { return prefs.contains("secret"); }
        @JavascriptInterface public synchronized boolean has(String base) { return base.equals(endpoint) && !token.isEmpty(); }
        @JavascriptInterface public synchronized void clear() {
            endpoint = ""; token = ""; prefs.edit().clear().commit();
        }
        @JavascriptInterface public synchronized String configure(String base, String input, boolean remember) {
            if (!validBase(base)) return "请填写有效的 HTTPS 地址";
            if (input.isEmpty() && has(base)) input = token;
            if (input.isEmpty() && !token.isEmpty()) return "地址已变，请重新填写对应密钥";
            if (!input.matches("[!-~]{0,4096}")) return "密钥含有无效字符";
            try {
                SharedPreferences.Editor edit = prefs.edit().clear();
                if (remember && !input.isEmpty()) {
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.ENCRYPT_MODE, deviceKey());
                    cipher.updateAAD(utf(base));
                    edit.putString("base", base).putString("iv", b64(cipher.getIV())).putString("secret", b64(cipher.doFinal(utf(input))));
                }
                if (!edit.commit()) return "存储失败";
                endpoint = base; token = input;
                return "";
            } catch (Exception e) { return "加密保存失败，请关闭保存选项重试"; }
        }
        @JavascriptInterface public synchronized void request(int id, String action, String base, String body) {
            boolean local = "translate".equals(action);
            if ((!local && (!"chat".equals(action) || !validBase(base) || !has(base))) || body.length() > (local ? 10000 : 120000)) {
                reply(id, 403, ""); return;
            }
            final String url = local ? LOOPBACK + "/translate" : base + "/chat/completions";
            final String secret = local ? "" : token;
            network.execute(() -> post(id, url, secret, body, local));
        }
    }

    private void post(int id, String url, String secret, String body, boolean local) {
        HttpURLConnection conn = null;
        try {
            URL target = new URL(url);
            conn = (HttpURLConnection)(local ? target.openConnection(Proxy.NO_PROXY) : target.openConnection());
            conn.setInstanceFollowRedirects(false);
            conn.setUseCaches(false);
            conn.setConnectTimeout(local ? 1300 : 10000);
            conn.setReadTimeout(local ? 20000 : 65000);
            conn.setRequestMethod("POST"); conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            if (local) conn.setRequestProperty("Origin", LOOPBACK);
            else conn.setRequestProperty("Authorization", "Bearer " + secret);
            byte[] bytes = utf(body);
            conn.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream stream = conn.getOutputStream()) { stream.write(bytes); }
            int status = conn.getResponseCode();
            if (status != 200) { reply(id, status, ""); return; }
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            try (InputStream stream = conn.getInputStream()) {
                byte[] buffer = new byte[8192]; int n;
                while ((n = stream.read(buffer)) != -1) {
                    if (data.size() + n > 1048576) throw new IOException();
                    data.write(buffer, 0, n);
                }
            }
            reply(id, 200, b64(data.toByteArray()));
        } catch (IOException | RuntimeException e) { reply(id, 0, ""); }
        finally { if (conn != null) conn.disconnect(); }
    }
    private void reply(int id, int status, String encoded) {
        runOnUiThread(() -> {
            if (!isFinishing() && !isDestroyed() && HOME.equals(web.getUrl()))
                web.evaluateJavascript("window.xgitReply && window.xgitReply(" + id + "," + status + ",'" + encoded + "')", null);
        });
    }
}
