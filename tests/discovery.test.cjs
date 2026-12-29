// npm ci && npx playwright install chromium && npm test
// Set PLAYWRIGHT_CHANNEL=chrome to use an installed Google Chrome instead.
const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const path = require("node:path");

let browser;
before(async () => {
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
});
after(() => browser?.close());

const nav = (page, name) => page.locator('aside [data-nav="' + name + '"]').click();
const idle = page => page.waitForSelector('[data-act=refresh]:enabled', { state: "attached" });

async function fixture(t, { initial = {}, mobile = false, search = () => [], readme } = {}) {
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
    : {});
  t.after(() => ctx.close());
  ctx.setDefaultTimeout(5000);
  await ctx.addInitScript(data => {
    if (!localStorage.xgit) localStorage.xgit = JSON.stringify({ ack: 1, ...data });
  }, initial);
  await ctx.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "app.invalid")
      return route.fulfill({ path: path.join(__dirname, "../docs/index.html") });
    if (url.hostname === "raw.githubusercontent.com" && readme)
      return route.fulfill({ body: readme(url), headers: { "Access-Control-Allow-Origin": "*" } });
    if (url.hostname === "api.github.com")
      return route.fulfill({
        json: { items: search(url.searchParams.get("q")) },
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    return route.abort();
  });
  return async () => {
    const page = await ctx.newPage();
    await page.goto("https://app.invalid/");
    await idle(page);
    return page;
  };
}

function sampleRepo(n) {
  return { full_name: "demo/item" + n, name: "item" + n, description: "Photo manager " + n,
    stargazers_count: 3000, topics: ["gallery"], default_branch: "main" };
}

for (const outcome of ["success", "empty", "budget"]) {
  test("quick search recovers an empty query and tracks incomplete replies: " + outcome, async t => {
    const queries = [], calls = [];
    const page = await (await fixture(t, {
      initial: { url: "https://openrouter.ai/api/v1", model: "openrouter/free",
        budget: outcome === "budget" ? 700 : 5000 },
      search(query) {
        queries.push(query);
        return query.startsWith("ai assistant ") ? [sampleRepo(1), sampleRepo(2)] : [];
      },
    }))();
    await page.route("https://openrouter.ai/**", route => {
      calls.push(route.request().postDataJSON());
      const content = calls.length === 1 ? "personal tool memory" :
        calls.length === 3 && outcome === "success" ? "1|本地助手" : null;
      return route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: {
        choices: [{ message: { content }, finish_reason: content ? "stop" : "length" }],
        usage: { total_tokens: content ? 100 : 600 },
      } });
    });
    await nav(page, "设置");
    await page.fill("#key", "test-only");
    await page.click("[data-act=apply]");
    await nav(page, "AI 探索");
    await page.fill("#ask", "寻找有本地记忆的 AI 助手");
    await page.click("[data-act=explore]");
    await page.waitForSelector("[data-act=explore]:enabled");
    const result = await page.innerText("#result");
    assert.match(queries.at(-1), /^ai assistant /);
    assert.equal(calls.length, outcome === "budget" ? 2 : 3);
    assert.ok(calls.every(c => c.reasoning.enabled === false));
    assert.match(result, outcome === "success" ? /AI 筛选/ : /本地偏好排序/);
    assert.doesNotMatch(result, /推荐 \d/);
    const total = outcome === "budget" ? 700 : outcome === "success" ? 800 : 1300;
    assert.ok(result.includes(total + " Tokens"));
    assert.match(await page.innerText("#runUsage summary"), /未提供/);
    assert.equal(await page.locator("article").count(), outcome === "success" ? 1 : 2);
  });
}

async function connect(page, respond, auto = false) {
  await page.route("https://model.invalid/**", async route => {
    const request = route.request().postDataJSON();
    const text = await respond(request.messages);
    await route.fulfill({ json: { choices: [{ message: { content: JSON.stringify(text) } }],
      usage: { total_tokens: 250 } }, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await nav(page, "设置");
  await page.fill("#url", "https://model.invalid");
  await page.fill("#key", "test-only");
  if (auto) await page.check("#autoCards");
  await page.click("[data-act=apply]");
}

test("opt-in card batches reuse README and cached results, and preserve the original", async t => {
  const reads = [], requests = [];
  const tab = await fixture(t, {
    initial: { personal: true, prompt: "PRIVATE-USER-PROMPT", pins: ["robotics"] },
    search: () => [1, 2, 3].map(sampleRepo),
    readme: url => { reads.push(url.pathname); return "Self-hosted photo and video gallery."; },
  });
  const page = await tab();
  const item = page.locator('article[data-id="demo/item1"]');
  await item.scrollIntoViewIfNeeded();
  assert.equal(await item.locator("h3").innerText(), "item1");
  await connect(page, messages => {
    requests.push(messages);
    return JSON.parse(messages[1].content).map(row => ({
      id: row.id, title: "自建相册", summary: "管理照片和视频", tags: ["相册"],
      quote: "Self-hosted photo",
    }));
  }, true);
  await nav(page, "发现");
  await item.scrollIntoViewIfNeeded();
  await item.locator(".edition-badge").waitFor();
  const serialized = JSON.stringify(requests);
  assert.doesNotMatch(serialized, /PRIVATE-USER-PROMPT|robotics|test-only/);
  assert.match(serialized, /Self-hosted photo/);
  assert.ok(requests.some(m => JSON.parse(m[1].content).length > 1));
  assert.equal(reads.filter(s => s.includes("/item1/")).length, 1);
  await item.locator('[data-act="original"]').click();
  assert.equal(await item.locator("h3").innerText(), "item1");
  await item.locator('[data-act="original"]').click();
  assert.equal(await item.locator("h3").innerText(), "自建相册");
  await page.reload();
  await idle(page);
  await item.scrollIntoViewIfNeeded();
  await item.locator(".edition-badge").waitFor();
  await connect(page, () => { requests.push("unexpected"); return []; }, true);
  await nav(page, "发现");
  await item.scrollIntoViewIfNeeded();
  await item.locator(".edition-badge").waitFor();
  assert.ok(!requests.includes("unexpected"));
  assert.doesNotMatch(await page.evaluate(() => localStorage.xgit), /test-only|自建相册/);
});

test("deep search follows model tool choices and shows only sourced quotations", async t => {
  const tab = await fixture(t, {
    initial: { recording: true, restore: true },
    search: q => q.startsWith("gallery ") ? [sampleRepo(1), sampleRepo(2)] : [],
    readme: () => "Native photo backup for Windows",
  });
  const page = await tab();
  const answers = [
    { tool: "search", args: { query: "gallery" } },
    { tool: "readme", args: { i: 0 } },
    { tool: "finish", args: { picks: [
      { i: 0, quote: "Native photo backup", reason: "可备份照片" },
      { i: 1, quote: "Nonexistent claim", reason: "待核验" },
      { i: 100, reason: "无效项目" },
    ] } },
  ];
  await connect(page, () => answers.shift());
  await nav(page, "AI 探索");
  await page.click("[data-act=deepMode]");
  assert.match(await page.innerText("#modeHint"), /最多 50 轮/);
  await page.fill("#ask", "自建相册");
  await page.click("[data-act=explore]");
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.equal(answers.length, 0);
  assert.equal(await page.locator("article").count(), 2);
  assert.match(await page.innerText("#steps"), /阅读 README/);
  await page.click('article[data-id="demo/item1"] h3');
  assert.equal(await page.textContent("#edition blockquote"), "Native photo backup");
  await page.click('[data-act="关闭"]');
  await page.click('article[data-id="demo/item2"] h3');
  assert.equal(await page.locator("#edition blockquote").count(), 0);
  await page.click('[data-act="关闭"]');
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
  assert.equal(await page.evaluate(() => localStorage.getItem("xgitPage")), null);
  await page.check("#resumeResearch input");
  await page.reload();
  await page.waitForSelector("article");
  assert.equal(await page.inputValue("#ask"), "自建相册");
  assert.equal(await page.locator("article").count(), 2);
  assert.doesNotMatch(await page.evaluate(() => localStorage.xgitPage), /for Windows|test-only|Nonexistent claim/);
});

test("short AI selections can expand the full retrieved set without any extra model calls", async t => {
  const page = await (await fixture(t, {
    search: q => q.startsWith("gallery ") ? Array.from({length:24}, (_, i) => sampleRepo(i)) : [],
  }))();
  let calls = 0;
  await connect(page, () => ++calls === 1 ? { tool: "search", args: { query: "gallery" } } :
    { tool: "finish", args: { picks: [0,1,2].map(i => ({i, reason:"相册"})) } });
  await nav(page, "AI 探索");
  await page.click("[data-act=deepMode]");
  await page.fill("#ask", "照片库");
  await page.click("[data-act=explore]");
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.match(await page.innerText("#result"), /检索到 24 个.*8 个候选中推荐 3 个/);
  assert.equal(await page.locator("article").count(), 3);
  assert.match(await page.innerText("#alternates"), /其余 21 个/);
  await page.click("#alternates button");
  assert.equal(await page.locator("article").count(), 24);
  assert.equal(await page.locator(".batch-divider").count(), 1);
  assert.equal(await page.locator('article[data-id="demo/item0"]').count(), 1);
  await page.click("#alternates button");
  assert.equal(await page.locator("article").count(), 3);
  await page.click("[data-act=quickMode]");
  assert.equal(await page.locator("#alternates button").count(), 0);
  assert.equal(calls, 2);
});

test("quick popularity requests show the entire weekly list even with a model connected", async t => {
  const page = await (await fixture(t))();
  let calls = 0;
  await connect(page, () => { calls++; return {}; });
  const html = Array.from({length: 15}, (_, i) =>
    '<article><h2><a href="/team/repo' + i + '">Project</a></h2>' +
    '<a href="/team/repo' + i + '/stargazers">7,000</a>' +
    '<span>321 stars this week</span></article>').join("");
  await page.route("https://github.com/trending?since=weekly", route =>
    route.fulfill({ body: html, headers: { "Access-Control-Allow-Origin": "*" } }));
  await nav(page, "AI 探索");
  await page.fill("#ask", "最近git上有什么比较火的项目");
  assert.match(await page.innerText("#modeHint"), /本周榜.*不调用模型/);
  await page.click("[data-act=explore]");
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.match(await page.innerText("#result"), /本周榜.*15 个项目/);
  assert.equal(await page.locator("article").count(), 15);
  assert.match(await page.locator("article").nth(14).innerText(), /#15 · 本周新增 321/);
  assert.equal(calls, 0);
});

test("deep trends compare two boards, show results before AI and keep only cited notes", async t => {
  const page = await (await fixture(t, {
    initial: { personal: true, recording: true, restore: true, prompt: "PRIVATE-PROMPT" },
    search: q => q.startsWith("created:>=") ? [sampleRepo(2), sampleRepo(4)] : [],
    readme: u => "Self-hosted tools for " + u.pathname.split("/")[2] + " and friends",
  }))();
  let complete;
  const waiting = new Promise(resolve => { complete = resolve; });
  const requests = [];
  await connect(page, messages => { requests.push(messages); return waiting; });
  await page.route("https://github.com/trending**", route => {
    const week = route.request().url().endsWith("weekly");
    const body = (week ? [1, 2] : [3, 2]).map(i =>
      '<article><h2><a href="/demo/item' + i + '">repo</a></h2>' +
      '<a href="/demo/item' + i + '/stargazers">3,000</a>' +
      '<span>' + (week ? "112 stars this week" : "783 stars this month") + '</span></article>').join("");
    return route.fulfill({ body, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await nav(page, "AI 探索");
  await page.click("[data-act=deepMode]");
  await page.click('[data-act=example]:has-text("本周热门项目")');
  assert.match(await page.innerText("#modeHint"), /本周榜和本月榜.*README/);
  const sent = page.waitForRequest("https://model.invalid/**");
  await page.click("[data-act=explore]");
  await sent;
  assert.equal(await page.locator("article").count(), 4);
  assert.match(await page.innerText("#result"), /去重后 4 个/);
  assert.equal(await page.locator("#result a").count(), 3);
  await page.click('#alternates button:has-text("双榜")');
  assert.equal(await page.locator("article").count(), 1);
  assert.match(await page.innerText("article"), /本周新增 112[\s\S]*本月新增 783[\s\S]*累计 3,000/);
  complete({ picks: [
    { i: 0, reason: "适合自托管", quote: "Self-hosted tools for item1" },
    { i: 1, reason: "错用其他项目引文", quote: "Self-hosted tools for item1" },
    { i: 999, reason: "无效", quote: "Self-hosted tools" },
  ] });
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.equal(await page.locator("article").count(), 1);
  assert.doesNotMatch(await page.innerText("article"), /错用/);
  await page.click('#alternates button:has-text("本月榜")');
  assert.equal(await page.locator("article").first().getAttribute("data-id"), "demo/item3");
  await page.click('#alternates button:has-text("新建")');
  assert.equal(await page.locator("article").count(), 2);
  await page.click('#alternates button:has-text("AI 解读")');
  assert.equal(await page.locator("article").count(), 1);
  await page.click("article h3");
  assert.match(await page.innerText("#edition"), /本周新增.*\n[\s\S]*适合自托管/);
  assert.equal(await page.textContent("#edition blockquote"), "Self-hosted tools for item1");
  await page.click('[data-act="关闭"]');
  assert.match(await page.innerText("#runUsage"), /1 次调用/);
  assert.equal(requests.length, 1);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE-PROMPT|test-only|本周热门项目/);
  await page.check("#resumeResearch input");
  await page.reload();
  await page.waitForSelector("article");
  assert.equal(await page.locator("article").count(), 1);
  assert.match(await page.innerText('#alternates [aria-pressed="true"]'), /AI 解读/);
  assert.doesNotMatch(await page.evaluate(() => localStorage.xgitPage), /PRIVATE-PROMPT|test-only|and friends/);
  await page.click('#alternates button:has-text("全部")');
  assert.equal(await page.locator("article").count(), 4);
  assert.equal(requests.length, 1);
  await page.click("[data-act=quickMode]");
  assert.equal(await page.locator("#alternates button").count(), 0);
});

test("cancelling trend notes keeps the real results and discards late model output", async t => {
  const page = await (await fixture(t, {
    search: q => q.startsWith("created:>=") ? [sampleRepo(1)] : [],
    readme: () => "Photo manager with backup",
  }))();
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  await connect(page, () => waiting);
  await nav(page, "AI 探索");
  await page.click("[data-act=deepMode]");
  await page.fill("#ask", "本月热门项目");
  const sent = page.waitForRequest("https://model.invalid/**");
  await page.click("[data-act=explore]");
  await sent;
  await page.click("[data-act=cancelResearch]");
  await page.waitForSelector("[data-act=explore]:enabled");
  release({ picks: [{ i: 0, reason: "过时解读", quote: "Photo manager" }] });
  assert.match(await page.innerText("#result"), /已停止.*保留.*1 个/);
  assert.equal(await page.locator("article").count(), 1);
  assert.doesNotMatch(await page.innerText("article"), /过时解读/);
});

test("deep trends still show fresh projects when both boards fail and no model is connected", async t => {
  const page = await (await fixture(t, {
    search: q => q.startsWith("created:>=") ? [sampleRepo(1), sampleRepo(2)] : [],
    initial: { hide: ["demo/item2"] },
  }))();
  await nav(page, "AI 探索");
  await page.click("[data-act=deepMode]");
  await page.fill("#ask", "今天最火的项目");
  await page.click("[data-act=explore]");
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.match(await page.innerText("#result"), /今日榜.*暂不可用.*本周榜.*暂不可用.*去重后 1 个.*未连接模型/);
  assert.match(await page.innerText("article"), /近 1 天新建.*累计 3,000/);
  assert.doesNotMatch(await page.innerText("article"), /新增/);
});

test("if Trending is unavailable the new-repo proxy is labelled and does not claim growth", async t => {
  const page = await (await fixture(t, {
    search: q => q.startsWith("created:>=") ? [sampleRepo(7)] : [],
  }))();
  await nav(page, "AI 探索");
  await page.fill("#ask", "今天最火的项目");
  await page.click("[data-act=explore]");
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.match(await page.innerText("#result"), /暂不可用.*累计 Star/);
  assert.doesNotMatch(await page.locator("article").first().innerText(), /新增/);
});

test("cache panel and daily log report per-run usage without saving agent messages", async t => {
  const page = await (await fixture(t, {
    initial: { url: "https://api.openai.com/v1", model: "gpt-5.4-mini" },
    mobile: true, search: q => q.startsWith("gallery ") ? [sampleRepo(1)] : [],
  }))();
  const requests = [];
  await page.route("https://api.openai.com/**", route => {
    requests.push(route.request().postDataJSON());
    const first = requests.length === 1;
    const action = first ? { tool: "search", args: { query: "gallery" } } :
      { tool: "finish", args: { picks: [{ i: 0, reason: "管理照片" }] } };
    return route.fulfill({ headers: { "Access-Control-Allow-Origin": "*" }, json: {
      choices: [{ message: { content: JSON.stringify(action) } }],
      usage: { prompt_tokens: first ? 1000 : 3000, completion_tokens: 50,
        prompt_tokens_details: { cached_tokens: first ? 0 : 2048 } },
    } });
  });
  await page.locator('[data-nav="设置"]:visible').first().click();
  await page.fill("#key", "sample-key");
  await page.click("[data-act=apply]");
  await page.locator('[data-nav="AI 探索"]:visible').first().click();
  await page.click("[data-act=deepMode]");
  await page.fill("#ask", "PRIVATE-TEST-GOAL");
  await page.click("[data-act=explore]");
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.equal(requests.length, 2);
  assert.equal(requests[0].prompt_cache_key, "xiaogit-explore-v1");
  assert.deepEqual(requests[1].messages.slice(0, 2), requests[0].messages);
  assert.match(await page.innerText("#result"), /4100 Tokens/);
  assert.match(await page.innerText("#runUsage summary"), /51\.2%/);
  await page.click("#runUsage summary");
  assert.deepEqual(await page.locator("#runUsage dd").allTextContents(), ["4,000", "2,048", "1,952", "100"]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.click('[data-act="quickMode"]');
  assert.equal(await page.locator("#runUsage details").count(), 0);
  await page.locator('[data-nav="设置"]:visible').first().click();
  assert.match(await page.innerText(".panel .usage summary"), /51\.2%/);
  assert.match(await page.innerText(".panel"), /已缓存 2048/);
  assert.doesNotMatch(await page.evaluate(() => localStorage.xgit), /PRIVATE-TEST-GOAL|sample-key|Photo manager/);
});

test("preview and similar search work without an API key", async t => {
  const tab = await fixture(t, { search: q => q.startsWith("topic:markdown ") ? [sampleRepo(1)] : [] });
  const page = await tab();
  await page.click("[data-act=previewCards]");
  await page.click("[data-act=previewRaw]");
  assert.equal(await page.locator("article h3").first().innerText(), "markitdown");
  await page.click("[data-act=previewChinese]");
  await page.locator("article h3").first().click();
  await page.click("[data-act=similar]");
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.match(await page.innerText("#result"), /未调用模型/);
  assert.equal(await page.locator('article[data-id="microsoft/markitdown"]').count(), 0);
  assert.equal(await page.locator('article[data-id="demo/item1"]').count(), 1);
});

test("stopping an active research job cancels the turn without adding results", async t => {
  const page = await (await fixture(t))();
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  await connect(page, () => waiting);
  await nav(page, "AI 探索");
  await page.click("[data-act=deepMode]");
  await page.fill("#ask", "笔记");
  const sent = page.waitForRequest("https://model.invalid/**");
  await page.click("[data-act=explore]");
  await sent;
  await page.click("[data-act=cancelResearch]");
  await page.waitForSelector("[data-act=explore]:enabled");
  release({ tool: "search", args: { query: "notes" } });
  assert.match(await page.innerText("#result"), /已停止/);
  assert.equal(await page.locator("article").count(), 0);
});

test("budget exhaustion keeps real candidates but stops sending prompts", async t => {
  const page = await (await fixture(t, {
    initial: { budget: 200 },
    search: q => q.startsWith("notes ") ? [sampleRepo(1)] : [],
  }))();
  let calls = 0;
  await connect(page, () => {
    calls++;
    return { tool: "search", args: { query: "notes" } };
  });
  await nav(page, "AI 探索");
  await page.click("[data-act=deepMode]");
  await page.fill("#ask", "笔记");
  await page.click("[data-act=explore]");
  await page.waitForSelector("[data-act=explore]:enabled");
  assert.equal(calls, 1);
  assert.match(await page.innerText("#result"), /预算/);
  assert.equal(await page.locator("article").count(), 1);
});
