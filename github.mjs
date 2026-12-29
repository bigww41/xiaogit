const cache = new Map();
const pending = new Map();
async function get(url, signal) {
  signal?.throwIfAborted();
  const hit = cache.get(url);
  if (hit && hit.time > Date.now()) return hit.value;
  if (signal) return download(url, signal);
  if (!pending.has(url))
    pending.set(url, download(url).finally(() => pending.delete(url)));
  return pending.get(url);
}
async function download(url, signal) {
  const timeout = AbortSignal.timeout(12000);
  const r = await fetch(url, { credentials: "omit",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!r.ok) throw Error("GitHub 暂时无法返回数据（" + r.status + "）");
  const value = url.startsWith("https://github.com/trending?")
    ? parseTrending(await r.text(), new URL(url).searchParams.get("since"))
    : url.startsWith("https://api.") ? await r.json() : (await r.text()).slice(0, 256000);
  if (cache.size > 150) cache.delete(cache.keys().next().value);
  cache.set(url, { time: Date.now() + 600000, value });
  return value;
}

const periods = { daily: "today", weekly: "this week", monthly: "this month" };
const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
function plainText(html = "") {
  return html.replace(/<[^>]*>/g, " ").replace(/&(amp|apos|quot|lt|gt|nbsp|#\d+|#x[\da-f]+);/gi, (m, k) => {
    if (k[0] !== "#") return entities[k.toLowerCase()];
    const code = k[1].toLowerCase() === "x" ? parseInt(k.slice(2), 16) : Number(k.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : m;
  }).replace(/\s+/g, " ").trim();
}

// GitHub's Trending page supplies period gains. Keep its order, never insert its HTML.
export function parseTrending(html, since) {
  if (!Object.hasOwn(periods, since)) throw Error("GitHub 热榜时间范围无效");
  const rows = [], seen = new Set();
  const growth = new RegExp("([\\d,]+) stars? " + periods[since] + "\\b", "i");
  let rank = 0;
  for (const [article] of html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/gi)) {
    const heading = article.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)?.[1];
    const id = heading?.match(/href=["']\/([\w.-]+\/[\w.-]+)["']/i)?.[1];
    if (!id || seen.has(id.toLowerCase()) || id.split("/").some(p => p === "." || p === "..")) continue;
    seen.add(id.toLowerCase());
    rank++;
    const starLink = article.match(/<a\b[^>]*href=["'][^"']*\/stargazers["'][^>]*>([\s\S]*?)<\/a>/i)?.[1];
    const total = plainText(starLink).match(/^[\d,]+$/)?.[0];
    const gain = plainText(article).match(growth)?.[1];
    if (!total || !gain) continue;
    const stars = Number(total.replaceAll(",", "")), gained = Number(gain.replaceAll(",", ""));
    if (!Number.isSafeInteger(stars) || !Number.isSafeInteger(gained)) continue;
    rows.push({
      id, title: id.split("/")[1], stars, rank, gained,
      desc: plainText(article.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1]).slice(0, 750),
      lang: plainText(article.match(/itemprop=["']programmingLanguage["'][^>]*>([^<]+)/i)?.[1]),
      topics: [], branch: "HEAD", imgs: [],
    });
  }
  if (!rows.length) throw Error("GitHub 热榜暂时不可用");
  return rows;
}

// Only pass a compact, plain-text excerpt to the client and the editor.
export function readmeExcerpt(md) {
  return md.replace(/<!--[\s\S]*?-->|\x60\x60\x60[\s\S]*?\x60\x60\x60/g, " ")
    .replace(/<[^>]*>|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+|[\x60#*|]/g, " ")
    .split(/\r?\n/).map(line => line.replace(/\s+/g, " ").trim())
    .filter(line => line.length > 3).join("\n").slice(0, 1800);
}

export async function github(p, s, signal) {
  if (p === "/trending") {
    const since = s.get("since") || "weekly";
    if (!Object.hasOwn(periods, since)) throw Error("GitHub 热榜时间范围无效");
    return get("https://github.com/trending?since=" + since, signal);
  }
  if (p === "/search") {
    let q = s.get("q")?.trim().slice(0, 160) || "stars:>2000";
    let j = await get(
      "https://api.github.com/search/repositories?per_page=24&page=" +
        Math.min(40, Number(s.get("page")) || 1) +
        "&sort=stars&q=" +
        encodeURIComponent(q + " archived:false"),
      signal,
    );
    return (
      j.items.map((x) => ({
        id: x.full_name,
        stars: x.stargazers_count,
        lang: x.language,
        title: x.name,
        desc: x.description || "",
        topics: x.topics,
        branch: x.default_branch,
        pushed: x.pushed_at,
        imgs: [],
      }))
    );
  }
  if (p === "/images" || p === "/readme" || p === "/inspect") {
    const id = s.get("id"),
      b = s.get("b");
    if (!id || !b || !/^[\w.-]+\/[\w.-]+$/.test(id) || !/^[-\w./]+$/.test(b)
        || [id,b].some(v => v.split("/").some(t => !t || t === "." || t === "..")))
      return p === "/images" ? [] : { imgs: [], excerpt: "" };
    const base = "https://raw.githubusercontent.com/" + id + "/" + b + "/";
    if (p === "/inspect") {
      const repo = "https://api.github.com/repos/" + id;
      switch (s.get("kind")) {
        case "release": {
          const data = await get(repo + "/releases/latest", signal);
          return { tag: data.tag_name, date: data.published_at,
            notes: readmeExcerpt(data.body || "").slice(0, 900) };
        }
        case "tree": {
          const data = await get(repo + "/git/trees/" + encodeURIComponent(b), signal);
          return data.tree.filter(x => x.type === "blob" && readable(x.path))
            .slice(0, 32).map(x => x.path);
        }
        case "file": {
          const path = s.get("path");
          if (!readable(path)) throw Error("GitHub 文件名无效");
          return readmeExcerpt(await get(base + encodeURIComponent(path), signal)).slice(0, 1200);
        }
        default: throw Error("GitHub 不支持此查询");
      }
    }
    let file = "README.md";
    const md = await get(base + file, signal).catch(error => {
      if (!error.message.includes("404")) throw error;
      file = "readme.md";
      return get(base + file, signal);
    });
    const urls = [
      ...md.matchAll(
        /!\[[^\]]*\]\(<?([^ )>]+)|<img[^>]*?\bsrc=["']([^"']+)/gi,
      ),
    ]
      .map((m) => m[1] || m[2])
      .filter(
        (x) =>
          !/badge|shields|logo|icon|\.svg|actions|sponsor|travis|avatar/i.test(
            x,
          ),
      )
      .map((x) => {
        try { return new URL(x.replace(/^\/(?!\/)/, ""), base); }
        catch { return null; }
      })
      .filter(
        (u) =>
          u && u.protocol === "https:" &&
          /(^|\.)(github\.com|githubusercontent\.com)$/.test(u.hostname),
      )
      .map((u) => u.href.replace("/blob/", "/raw/"));
    const imgs = [...new Set(urls)].slice(0, 6);
    return p === "/images" ? imgs : { imgs, excerpt: readmeExcerpt(md), file };
  }
}

function readable(path) {
  return typeof path === "string" &&
    /^[a-z0-9][a-z0-9_.-]{0,90}\.(md|rst|txt|toml|json|js|ts|rs|py|go)$/i.test(path);
}
