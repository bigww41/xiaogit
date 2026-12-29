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

const repo = "huggingface/lerobot";
const card = 'article[data-id="' + repo + '"]';
const state = page => page.evaluate(() => JSON.parse(localStorage.xgit));
const nav = (page, name) => page.locator('aside [data-nav="' + name + '"]').click();
const idle = page => page.waitForSelector('[data-act=refresh]:enabled', { state: "attached" });

async function fixture(t, { initial = {}, mobile = false, search = () => [] } = {}) {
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

test("a like in another tab preserves a saved project and existing cards", async t => {
  const tab = await fixture(t);
  const a = await tab(), b = await tab();
  await a.locator(card + " h3").click();
  await a.locator('.actions [data-act="收藏"]').click();
  const original = await b.locator(card).elementHandle();
  await b.locator('article[data-id="blender/blender"] [data-act="点赞"]').click();
  await b.waitForFunction(() => JSON.parse(localStorage.xgit).like?.length);
  assert.equal(await original.evaluate(node => node.isConnected), true);
  assert.deepEqual((await state(b)).save, [repo]);
  assert.deepEqual((await state(a)).like, ["blender/blender"]);
  await nav(b, "收藏");
  assert.equal(await b.locator(card).count(), 1);
});

test("simultaneous likes from two tabs both survive a reload", async t => {
  const tab = await fixture(t);
  const a = await tab(), b = await tab();
  const like = (page, selector) =>
    page.locator(selector + ' [data-act="点赞"]').evaluate(el => el.click());
  await Promise.all([like(a, card), like(b, 'article[data-id="blender/blender"]')]);
  await a.waitForFunction(() => JSON.parse(localStorage.xgit).like?.length === 2);
  await a.reload();
  await idle(a);
  await nav(a, "我的");
  assert.equal(await a.locator("article").count(), 2);
});

test("closing search keeps preferences, removing an interest invalidates the feed", async t => {
  const calls = [];
  const tab = await fixture(t, {
    initial: { personal: true, pins: ["robotics"] },
    search: query => { calls.push(query); return []; },
  });
  const page = await tab();
  await page.fill("#query", "#robotics");
  await page.press("#query", "Enter");
  await page.click(".clear-search");
  assert.ok(!(await state(page)).general);
  assert.deepEqual((await state(page)).dismissed || [], []);
  assert.ok(await page.locator('#top [data-topic=robotics]').count());
  await nav(page, "我的");
  await page.click("#interests summary");
  await page.click("[data-act=removeInterest]");
  calls.length = 0;
  await nav(page, "发现");
  await idle(page);
  assert.ok(calls.length);
  assert.ok(calls.every(q => !q.includes("robotics")));
  assert.equal(await page.locator('#top [data-topic=robotics]').count(), 0);
});

test("live metadata updates the curated card without duplicating it", async t => {
  const tab = await fixture(t, { search: () => [{
    full_name: repo, name: "lerobot", description: "Fresh description",
    topics: ["robotics"], stargazers_count: 67890, default_branch: "main",
  }] });
  const page = await tab();
  assert.equal(await page.locator(card).count(), 1);
  await page.click(card + " h3");
  const detail = await page.innerText(".info .scroll");
  assert.match(detail, /67\D?890/);
  assert.match(detail, /Fresh description/);
  assert.match(detail, /机械臂/);
});

test("touch users can see the hide action before tapping", async t => {
  const tab = await fixture(t, { mobile: true });
  const page = await tab();
  const hide = page.locator(card + " .dots");
  assert.equal(await hide.evaluate(el => getComputedStyle(el).opacity), "1");
  await hide.tap();
  assert.equal(await page.locator(card).count(), 0);
});

test("keyword failure clears the previous batch and retry uses the new query", async t => {
  const queries = [];
  const tab = await fixture(t, {
    initial: { url: "https://model.invalid", model: "test" },
    search: query => {
      queries.push(query);
      return [{ full_name: "demo/example", name: "example", stargazers_count: 50,
        description: "Demo", topics: [], default_branch: "main" }];
    },
  });
  const page = await tab();
  const replies = ["robotics", "0|机械臂", null, "notes", "0|笔记"];
  await page.route("https://model.invalid/**", route => {
    const content = replies.shift();
    return route.fulfill({
      status: content ? 200 : 503,
      json: { choices: [{ message: { content } }] },
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await nav(page, "设置");
  await page.fill("#key", "test-only");
  await page.click("[data-act=apply]");
  await nav(page, "AI 探索");
  const explore = async text => {
    await page.fill("#ask", text);
    await page.click("[data-act=explore]");
    await page.waitForSelector("[data-act=explore]:enabled");
  };
  await explore("机器人");
  assert.equal(await page.locator("article").count(), 1);
  await explore("笔记软件");
  assert.match(await page.innerText("#result"), /503/);
  assert.equal(await page.locator(".ai-refresh").isVisible(), false);
  assert.equal(await page.locator("article").count(), 0);
  await explore("笔记软件");
  assert.match(queries.at(-1), /^notes /);
  assert.equal(await page.locator("article").count(), 1);
});

test("rate limiting includes a retry delay", async t => {
  const tab = await fixture(t);
  const page = await tab();
  await page.route("https://api.github.com/**", route => route.fulfill({
    status: 403, headers: { "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "Retry-After", "Retry-After": "45" },
  }));
  await page.fill("#query", "example");
  await page.press("#query", "Enter");
  await page.waitForSelector("#end [data-act=more]");
  assert.match(await page.innerText("#end"), /45 秒后重试/);
});
