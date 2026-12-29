const cache = new Map();
async function get(url) {
  const hit = cache.get(url);
  if (hit && hit.time > Date.now()) return hit.value;
  let r;
  try {
    r = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(12000) });
  } catch (error) {
    throw Error(error.name === "TimeoutError"
      ? "GitHub 请求超时，请稍后重试"
      : "GitHub 连接失败，请检查网络或代理设置");
  }
  if (!r.ok) {
    const retry = Number(r.headers.get("retry-after"));
    const reset = Number(r.headers.get("x-ratelimit-reset"));
    if (r.status === 429 || (r.status === 403 &&
        (retry > 0 || r.headers.get("x-ratelimit-remaining") === "0"))) {
      const seconds = retry > 0 ? retry : Math.ceil(reset - Date.now() / 1000);
      throw Error("GitHub 请求次数受限，请" +
        (seconds > 0 ? seconds + " 秒后" : "稍后") + "重试");
    }
    throw Error("GitHub 暂时无法返回数据（" + r.status + "）");
  }
  const value = url.startsWith("https://api.")
    ? await r.json()
    : await r.text();
  if (cache.size > 150) cache.delete(cache.keys().next().value);
  cache.set(url, { time: Date.now() + 600000, value });
  return value;
}

export async function github(p, s) {
  if (p === "/search") {
    let q = s.get("q")?.trim().slice(0, 160) || "stars:>2000";
    let j = await get(
      "https://api.github.com/search/repositories?per_page=24&page=" +
        Math.min(40, Number(s.get("page")) || 1) +
        "&sort=stars&q=" +
        encodeURIComponent(q + " archived:false"),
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
        imgs: [],
      }))
    );
  }
  if (p === "/images") {
    const id = s.get("id"),
      b = s.get("b");
    if (!/^[\w.-]+\/[\w.-]+$/.test(id) || !/^[-\w.]+$/.test(b))
      return [];
    const base = "https://raw.githubusercontent.com/" + id + "/" + b + "/";
    const md = await get(base + "README.md").catch(() =>
      get(base + "readme.md"),
    );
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
      .map((x) => new URL(x.replace(/^\/(?!\/)/, ""), base))
      .filter(
        (u) =>
          u.protocol === "https:" &&
          /(^|\.)(github\.com|githubusercontent\.com)$/.test(u.hostname),
      )
      .map((u) => u.href.replace("/blob/", "/raw/"));
    return [...new Set(urls)].slice(0, 6);
  }
}
