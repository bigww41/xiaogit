import { github } from "./github.mjs";
import { chatBody, completion } from "./public/agent/runtime.js";
import http from "node:http";
import fs from "node:fs";
import { createInterface } from "node:readline";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
let secret = process.env.DEEPSEEK_API_KEY || "";
if (process.argv.includes("--stdin-key")) {
  const input = createInterface({ input: process.stdin, terminal: false });
  secret = await new Promise((resolve) => input.once("line", resolve));
  input.close();
}
// Only an explicit local selection can enable paid OpenAI requests.
function localService() {
  const config = fs.existsSync(".env") ? parseEnv(fs.readFileSync(".env", "utf8")) : {};
  if (!secret && config.XIAOGIT_PROVIDER === "openai")
    return { provider: "openai", label: "OpenAI", model: "gpt-5.4-mini",
      endpoint: "https://api.openai.com/v1/chat/completions", token: config.OPENAI_API_KEY?.trim() };
  if (!secret && config.OPENROUTER_API_KEY?.trim())
    return { provider: "openrouter", label: "OpenRouter", model: "openrouter/free",
      endpoint: "https://openrouter.ai/api/v1/chat/completions", token: config.OPENROUTER_API_KEY.trim() };
  return { provider: "deepseek", label: "DeepSeek", model: "deepseek-flash",
    endpoint: "https://api.deepseek.com/chat/completions", token: secret };
}
const { provider, label, model, endpoint, token } = localService();
const host = "127.0.0.1:5178";
const files = {
  "/": "public/index.html",
  "/app.js": "public/app.js",
  "/agent/runtime.js": "public/agent/runtime.js",
  "/agent/cards.js": "public/agent/cards.js",
  "/agent/discovery.js": "public/agent/discovery.js",
  "/agent/trends.js": "public/agent/trends.js",
  "/style.css": "public/style.css",
  "/data.json": "public/data.json",
  "/icons.js": "node_modules/lucide/dist/umd/lucide.min.js",
};
http
  .createServer(async (req, res) => {
    const send = (data, status = 200) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(data));
    };
    try {
      if (
        req.headers.host !== host ||
        req.headers["sec-fetch-site"] === "cross-site"
      )
        return send({}, 403);
      const { pathname: p, searchParams: s } = new URL(
        req.url,
        "http://" + host,
      );
      if (Object.hasOwn(files, p)) {
        const f = files[p];
        res.setHeader(
          "Content-Type",
          {
            js: "text/javascript",
            html: "text/html",
            css: "text/css",
            json: "application/json",
          }[f.split(".").pop()] + "; charset=utf-8",
        );
        return res.end(fs.readFileSync(f));
      }
      if (p === "/status") return send({ ready: !!token, model, provider });
      if (p === "/ai") {
        if (
          req.method !== "POST" ||
          req.headers.origin !== "http://" + host ||
          req.headers["content-type"] !== "application/json"
        )
          return send({}, 403);
        let body = "";
        for await (const part of req) {
          body += part;
          if (body.length > 35000) return send({}, 413);
        }
        const { messages, key, json, group } = JSON.parse(body);
        if (provider !== "deepseek" && key)
          return send({ error: "本机已选择 " + label + "，请清空页面密钥或填写自定义接口地址" }, 400);
        if (provider === "openai" && !token)
          return send({ error: "请在 .env 中填写 OPENAI_API_KEY 并重启服务" }, 401);
        if (!(key || token))
          return send({ error: "请先在设置中填写 API Key" }, 401);
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        const r = await fetch(endpoint, {
          method: "POST",
          redirect: "error",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + (key || token),
          },
          body: JSON.stringify(chatBody(model, messages, provider, json === true, group)),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
        });
        if (!r.ok) {
          if (provider === "openai" && r.status === 401) {
            const data = await r.json().catch(() => null);
            const reason = data?.error?.code === "expired_secret_key" ? "已过期" : "验证失败";
            return send({ error: "OpenAI 密钥" + reason + "，请更新 .env 并重启服务" }, 401);
          }
          return send(
            {
              error: label + " 请求失败（" + r.status + "），请检查密钥、额度或网络",
            },
            r.status,
          );
        }
        const result = completion(await r.json(), model, provider);
        return send(result, result.error ? 502 : 200);
      }
      if (["/search", "/trending", "/images", "/readme", "/inspect"].includes(p)) {
        const research = req.headers["x-discovery-mode"] === "research";
        const controller = research ? new AbortController() : null;
        if (controller) res.once("close", () => controller.abort());
        return send(await github(p, s, controller?.signal));
      }
      send({}, 404);
    } catch (e) {
      send(
        {
          error: e.message.startsWith("GitHub")
            ? e.message
            : "网络请求失败，请稍后再试",
        },
        502,
      );
    }
  })
  .listen(5178, "127.0.0.1", () => console.log("http://" + host));
