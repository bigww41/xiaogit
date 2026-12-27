package local.xiaogit.reader;

import android.content.SharedPreferences;
import android.util.Base64;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Callable;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.*;

/** Only the bundled GitHub reader uses this transport; never give its bearer to WebView. */
final class GitHubSession {
    private static final String API = "https://api.github.com";
    private static final String REPO = "[A-Za-z0-9-]+/[A-Za-z0-9_.-]+";
    private final SharedPreferences store;
    private final Callable<SecretKey> deviceKey;
    private String bearer = "", login = "", device = "", client = "";
    private int generation;
    GitHubSession(SharedPreferences prefs, Callable<SecretKey> key) {
        store = prefs; deviceKey = key;
        if (store.contains("data")) try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, deviceKey.call(), new GCMParameterSpec(128, Base64.decode(store.getString("iv", ""), 2)));
            c.updateAAD(bytes("github-v1"));
            JSONObject saved = new JSONObject(new String(c.doFinal(Base64.decode(store.getString("data", ""), 2)), StandardCharsets.UTF_8));
            login = saved.getString("login"); bearer = saved.getString("token");
        } catch (Exception ignored) { store.edit().clear().commit(); }
    }
    private static byte[] bytes(String value) { return value.getBytes(StandardCharsets.UTF_8); }
    private static JSONObject response(int code, Object data) throws JSONException {
        return new JSONObject().put("status",code).put("data",data);
    }
    private synchronized JSONObject current() throws JSONException {
        return response(200, new JSONObject().put("login", login).put("saved",store.contains("data")));
    }
    private JSONObject connect(String token, boolean remember, int gen) throws Exception {
        if (!token.matches("[A-Za-z0-9_.-]{12,512}")) return response(401,false);
        JSONObject profile = send(API+"/user", "GET", token, null);
        if (profile.getInt("status") != 200) return profile;
        String name = profile.getJSONObject("data").getString("login");
        synchronized(this) {
            if (gen != generation) return response(409,false);
            SharedPreferences.Editor edit = store.edit().clear();
            if (remember) {
                Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                c.init(Cipher.ENCRYPT_MODE,deviceKey.call()); c.updateAAD(bytes("github-v1"));
                byte[] data = bytes(new JSONObject().put("login",name).put("token",token).toString());
                edit.putString("iv",Base64.encodeToString(c.getIV(),2)).putString("data",Base64.encodeToString(c.doFinal(data),2));
            }
            if (!edit.commit()) return response(507,false);
            bearer=token; login=name; device=""; generation++;
            return current();
        }
    }
    String handle(String action, String raw) {
        try { return run(action, new JSONObject(raw)).toString(); }
        catch (Exception ignored) { return "{\"status\":0}"; }
    }
    private JSONObject run(String action, JSONObject p) throws Exception {
        final String secret, code, clientId, user;
        final int gen;
        synchronized(this) {
            if (action.equals("current")) return current();
            if (action.equals("cancel") || action.equals("logout")) {
                generation++; device=""; client="";
                if (action.equals("logout")) {
                    bearer=""; login="";
                    if (!store.edit().clear().commit()) return response(507,false);
                }
                return current();
            }
            if (action.equals("begin") || action.equals("token")) { generation++; device=""; }
            secret=bearer; user=login; code=device; clientId=client; gen=generation;
        }
        if (action.equals("token")) return connect(p.getString("token"),p.optBoolean("remember"),gen);
        if (action.equals("begin")) {
            String id = p.getString("client");
            if (!id.matches("[A-Za-z0-9_.-]{8,100}")) return response(400,false);
            JSONObject result = send("https://github.com/login/device/code", "POST", "", new JSONObject()
                .put("client_id",id).put("scope","public_repo read:discussion"));
            JSONObject data = result.optJSONObject("data");
            if (data==null || !data.has("device_code")) return response(400,false);
            synchronized(this) {
                if (generation!=gen) return response(409,false);
                client=id; device=data.getString("device_code");
            }
            return response(200,new JSONObject().put("user_code",data.getString("user_code"))
                .put("expires_in",data.optInt("expires_in",900)).put("interval",data.optInt("interval",5)));
        }
        if (action.equals("poll")) {
            if (code.isEmpty()) return response(409,false);
            JSONObject result = send("https://github.com/login/oauth/access_token", "POST", "", new JSONObject()
                .put("client_id",clientId).put("device_code",code).put("grant_type","urn:ietf:params:oauth:grant-type:device_code"));
            JSONObject data = result.optJSONObject("data");
            if (data == null) return response(400,false);
            if (data.has("access_token")) return connect(data.getString("access_token"),p.optBoolean("remember"),gen);
            return response(200, new JSONObject().put("error",data.optString("error","unknown")));
        }
        if (!action.equals("api") || secret.isEmpty() || !user.equals(p.optString("as"))) return response(401,false);
        String method = p.getString("method"), path = p.getString("path");
        JSONObject body = p.optJSONObject("body");
        if (path.contains("..") || path.contains("/./") || path.length()>600) return response(400,false);
        String repo = "/repos/"+REPO;
        boolean allowed = false;
        if (method.equals("GET")) {
            allowed = path.matches("(/user/(starred|following)|/users/[A-Za-z0-9-]+/(received_events|events)/public|"+repo+"(/readme|/releases|/git/trees/HEAD|/issues(/[0-9]+(/comments)?|/comments/[0-9]+)?)?)([?][a-z0-9_=&]+)?") || path.matches("/user/starred/"+REPO);
            body=null;
        } else if (method.equals("PUT") || method.equals("DELETE")) {
            allowed = path.matches("/user/starred/"+REPO); body=null;
        } else if (method.equals("POST") && path.equals("/graphql") && body != null) {
            String query = body.getString("query").trim();
            allowed = query.startsWith("query Reader") && !query.contains("mutation") && !query.contains("subscription");
        } else if (body != null && (method.equals("POST") || method.equals("PATCH"))) {
            allowed = path.matches(repo + (method.equals("POST") ? "/issues(/[0-9]+/comments)?" : "/issues/(comments/)?[0-9]+"));
            JSONObject safe = new JSONObject().put("body", body.getString("body"));
            if (body.has("title")) safe.put("title", body.getString("title"));
            body = safe;
        }
        if (!allowed) return response(403,false);
        return send(API+path,method,secret,body);
    }
    private JSONObject send(String url,String method,String token,JSONObject body) throws Exception {
        HttpURLConnection c=(HttpURLConnection)new URL(url).openConnection();
        try {
            c.setConnectTimeout(10000); c.setReadTimeout(20000); c.setUseCaches(false); c.setInstanceFollowRedirects(false);
            c.setRequestMethod(method); c.setRequestProperty("User-Agent","XiaoGit-Android/1.1");
            c.setRequestProperty("Accept","application/json");
            if (!token.isEmpty()) c.setRequestProperty("Authorization","Bearer "+token);
            if (body != null || method.equals("PUT")) {
                byte[] data=bytes(body==null ? "" : body.toString());
                c.setDoOutput(true); c.setRequestProperty("Content-Type","application/json"); c.setFixedLengthStreamingMode(data.length);
                try (OutputStream out = c.getOutputStream()) {out.write(data);}
            }
            int status=c.getResponseCode();
            if (status==204) return response(status,true);
            if (status<200 || status>=300) return response("0".equals(c.getHeaderField("X-RateLimit-Remaining")) ? 429 : status,false);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            try (InputStream in=c.getInputStream()) {
                byte[] buf=new byte[8192]; int n;
                while ((n=in.read(buf))!=-1) {
                    if (out.size()+n>2400000) return response(413,false);
                    out.write(buf,0,n);
                }
            }
            return response(status,new JSONTokener(out.toString("UTF-8")).nextValue());
        } finally { c.disconnect(); }
    }
}
