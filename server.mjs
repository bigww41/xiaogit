import { github } from "./github.mjs";
import http from "node:http";
import fs from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
let secret = process.env.DEEPSEEK_API_KEY || "";
if (!secret && process.env.DEEPSEEK_API_KEY_FILE) {
  secret = fs.readFileSync(process.env.DEEPSEEK_API_KEY_FILE, "utf8").trim();
}
if (process.argv.includes("--stdin-key")) {
  const input = createInterface({ input: process.stdin, terminal: false });
  secret = await new Promise((resolve) => input.once("line", resolve));
  input.close();
}
const port = Number(process.env.PORT) || 5178;
const listenHost = process.env.HOST || "127.0.0.1";
const host = `${listenHost}:${port}`;
const trustProxy = /^(1|true|yes)$/i.test(process.env.XIAOGIT_TRUST_PROXY || "");
const allowedHosts = new Set(
  (process.env.XIAOGIT_ALLOWED_HOSTS ||
    (listenHost === "0.0.0.0" || listenHost === "::"
      ? `127.0.0.1:${port}`
      : host))
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean),
);
const requestHost = (req) => {
  if (trustProxy && req.headers["x-forwarded-host"]) {
    return String(req.headers["x-forwarded-host"])
      .split(",")[0]
      .trim()
      .toLowerCase();
  }
  return String(req.headers.host || "").toLowerCase();
};
const hostAllowed = (h) => allowedHosts.has("*") || allowedHosts.has(h);
const files = {
  "/": "public/index.html",
  "/app.js": "public/app.js",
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
      const currentHost = requestHost(req);
      if (
        !hostAllowed(currentHost) ||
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
      if (p === "/status") return send({ ready: !!secret });
      if (p === "/ai") {
        let originHost = "";
        try {
          originHost = new URL(req.headers.origin || "").host.toLowerCase();
        } catch {}
        if (
          req.method !== "POST" ||
          !originHost ||
          originHost !== currentHost ||
          req.headers["content-type"] !== "application/json"
        )
          return send({}, 403);
        let body = "";
        for await (const part of req) {
          body += part;
          if (body.length > 35000) return send({}, 413);
        }
        const { messages, key } = JSON.parse(body);
        if (!(key || secret))
          return send({ error: "请先在设置中填写 API Key" }, 401);
        const r = await fetch("https://api.deepseek.com/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + (key || secret),
          },
          body: JSON.stringify({
            model: "deepseek-flash",
            thinking: { type: "disabled" },
            messages,
            max_tokens: 600,
          }),
          signal: AbortSignal.timeout(35000),
        });
        if (!r.ok)
          return send(
            {
              error:
                "DeepSeek 请求失败（" + r.status + "），请检查密钥、余额或网络",
            },
            r.status,
          );
        const j = await r.json();
        return send({
          text: j.choices[0].message.content,
          model: j.model,
          tokens: j.usage.total_tokens,
          reasoning: !!j.choices[0].message.reasoning_content,
        });
      }
      if (p === "/search" || p === "/images") return send(await github(p, s));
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
  .listen(port, listenHost, () =>
    console.log(
      "http://" +
        (listenHost === "0.0.0.0" ? "127.0.0.1" : listenHost) +
        ":" +
        port,
    ),
  );
