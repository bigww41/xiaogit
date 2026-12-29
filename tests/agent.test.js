import { test } from "node:test";
import assert from "node:assert/strict";
import { compact, chatBody, completion } from "../public/agent/runtime.js";
import { research, diversify, discoveryPool, neighbours, searchTerms, trendingPeriod } from "../public/agent/discovery.js";
import { validateCard } from "../public/agent/cards.js";
import { readmeExcerpt, parseTrending, github } from "../github.mjs";
import { mergeTrends, trendFocus, trendNotes, trendSources } from "../public/agent/trends.js";

test("generic popularity requests select a time window without hijacking specific searches", () => {
  assert.equal(trendingPeriod("最近git上有什么比较火的项目"), "weekly");
  assert.equal(trendingPeriod("帮我找几个最近比较火的开源项目"), "weekly");
  assert.equal(trendingPeriod("今天 GitHub 上最火的开源项目？"), "daily");
  assert.equal(trendingPeriod("GitHub Trending this month"), "monthly");
  assert.equal(trendingPeriod("本周比较火的 Python 项目"), undefined);
  assert.equal(trendingPeriod("帮我找一个跟踪 GitHub Trending 的工具"), undefined);
  assert.equal(trendingPeriod("本地 AI 助手"), undefined);
});

test("Trending keeps rank and separates the period delta from total stars", async () => {
  const row = '<article class="Box-row"><h2><a href="/team/repo">repo</a></h2>' +
    '<p>A &amp; B</p><span itemprop="programmingLanguage">JS</span>' +
    '<a href="/team/repo/stargazers"><svg></svg> 11,180</a>' +
    '<span>1,234 stars this week</span></article>';
  const [entry] = parseTrending(row + row, "weekly");
  assert.equal(entry.id, "team/repo");
  assert.equal(entry.desc, "A & B");
  assert.equal(entry.stars, 11180);
  assert.equal(entry.gained, 1234);
  assert.equal(entry.rank, 1);
  assert.equal(parseTrending(row + row, "weekly").length, 1);
  assert.throws(() => parseTrending(row, "monthly"));
  assert.throws(() => parseTrending(row.replace('href="/team/repo"', 'href="//example.com/unsafe"'), "weekly"));
  await assert.rejects(github("/trending", new URLSearchParams({since:"../test"})));
});

test("cross-board comparison respects time windows, merges aliases and samples at most five projects", () => {
  const now = Date.UTC(2026, 0, 31);
  assert.deepEqual(trendSources("daily", now).map(s => s.key), ["daily", "weekly", "new"]);
  const sources = trendSources("monthly", now);
  assert.deepEqual(sources.map(s => s.key), ["monthly", "weekly", "new"]);
  assert.match(decodeURIComponent(sources[2].url), /created:>=2026-01-01 stars:>0/);
  sources[0].rows = Array.from({length: 9}, (_, i) => ({ id: "team/p" + i, rank: i + 1, gained: 23 }));
  sources[1].rows = [{ id: "TEAM/p8", rank: 1, gained: 14 }];
  sources[2].rows = [{ id: "org/new", stars: 321 }, { id: "team/p0", stars: 99, branch: "main" }];
  const merged = mergeTrends(sources);
  assert.equal(merged.length, 10);
  assert.equal(merged[0].item.branch, "main");
  assert.equal(merged[8].boards.length, 2);
  assert.deepEqual(trendFocus(merged).map(e => e.item.id), ["team/p0", "team/p8", "team/p1", "team/p2", "team/p3"]);
  const notes = trendNotes(JSON.stringify({ picks: [
    { i: 0, reason: "错位", quote: "specific phrase" },
    { i: 2, reason: "过短", quote: "spec" },
    { i: 2, reason: "通过", quote: "specific phrase" },
    { i: 2, reason: "重复", quote: "specific phrase" },
  ] }), [{ i: 2, readme: "A specific phrase." }]);
  assert.equal(notes.size, 1);
  assert.equal(notes.get(2).reason, "通过");
});

test("early finish gets one review of at most three validated repositories and preserves the prefix", async () => {
  const actions = [
    { tool: "search", args: { query: "notes" } },
    { tool: "finish", args: { picks: [999, 3, 3, 1, 2, 0].map(i => ({ i, reason: "初选" })) } },
    { tool: "finish", args: { picks: [{ i: 1, reason: "可离线使用", quote: "works offline" }] } },
  ];
  const messages = [], reads = [];
  const result = await research({
    mode: "explore", goal: "本地笔记", signal: new AbortController().signal, progress() {},
    think(m) { messages.push(m); return JSON.stringify(actions.shift()); },
    search: () => Array.from({ length: 4 }, (_, i) => ({ id: "notes/" + i, topics: [], desc: "note app" })),
    inspect(item, kind) {
      reads.push([item.id, kind]);
      if (item.id === "notes/3") throw Error("offline");
      return { excerpt: item.id === "notes/1" ? "This app works offline." : "x".repeat(660) + "tail" };
    },
  });
  assert.equal(messages.length, 3);
  assert.deepEqual(messages[2].slice(0, -2), messages[1]);
  assert.deepEqual(reads, ["3", "1", "2"].map(i => ["notes/" + i, "readme"]));
  assert.match(messages[2].at(-1).content, /works offline.*必须 finish/);
  assert.doesNotMatch(messages[2].at(-1).content, /tail|初选|999/);
  assert.equal(result.matches[0].item.id, "notes/1");
  assert.equal(result.matches[0].source, "README");
});

test("a failed final review keeps preliminary results, and exhausted budgets skip review", async () => {
  for (const canReview of [false, true]) {
    let calls = 0, reads = 0;
    const result = await research({
      mode: "explore", goal: "相册", signal: new AbortController().signal, progress() {}, canReview: () => canReview,
      think() {
        if (++calls === 1) return JSON.stringify({ tool: "search", args: { query: "album" } });
        if (calls === 2) return JSON.stringify({ tool: "finish", args: { picks: [{ i: 1 }] } });
        throw Error("复核失败");
      },
      search: () => [0, 1].map(i => ({ id: "album/" + i, topics: [], desc: "album" })),
      inspect() { reads++; return { excerpt: "Photo albums" }; },
    });
    assert.equal(calls, canReview ? 3 : 2);
    assert.equal(reads, canReview ? 1 : 0);
    assert.equal(result.matches[0].item.id, "album/1");
    assert.equal(!!result.warning, canReview);
  }
});

test("chat requests use provider-specific limits and only request JSON for tool calls", () => {
  const free = chatBody("openrouter/free", [], "openrouter", true);
  assert.equal(free.reasoning.enabled, false);
  assert.ok(free.max_tokens > 600);
  assert.equal(free.response_format.type, "json_object");
  const paid = chatBody("gpt-5.4-mini", [], "openai");
  assert.ok(paid.max_completion_tokens);
  assert.equal(paid.store, false);
  for (const field of ["max_tokens", "thinking", "response_format", "reasoning"])
    assert.ok(!(field in paid));
  assert.equal(chatBody("deepseek-flash", [], "deepseek").thinking.type, "disabled");
});

test("incomplete replies retain token counts without exposing reasoning or retrying paid requests", () => {
  const data = { choices: [{ finish_reason: "length", message: { content: null, reasoning: "private" } }],
    usage: { completion_tokens: 600, total_tokens: 1754 } };
  const result = completion(data, "openrouter/free", "openrouter");
  assert.equal(result.retryable, true);
  assert.equal(result.tokens, 1754);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.equal(completion(data, "gpt-5.4-mini", "openai").retryable, false);
  data.choices[0].finish_reason = "content_filter";
  assert.equal(completion(data, "openrouter/free", "openrouter").retryable, false);
});

test("readme excerpts omit comments, image markup and fenced code", () => {
  const md = "<!-- skip -->\n# Public notes\n![badge](https://example.com)\n```js\nsecret\n```\nKeep this";
  assert.equal(readmeExcerpt(md), "Public notes\nKeep this");
});

test("only verbatim evidence from the specified project is accepted", () => {
  const input = { id: "a/b", desc: "Photo gallery", readme: "An app with albums" };
  const card = { id: "a/b", title: "自建相册", summary: "管理照片", quote: "with albums" };
  assert.equal(validateCard(card, input).source, "README");
  assert.equal(validateCard({ ...card, id: "a/another" }, input), undefined);
  assert.equal(validateCard({ ...card, quote: "free to use" }, input), undefined);
});

test("generic model keywords keep the user's project type", () => {
  assert.equal(searchTerms("open source AI", "个人部署的 AI 助手"), "ai assistant");
  assert.equal(searchTerms("local AI", "AI 助手"), "ai assistant");
  assert.equal(searchTerms("photo gallery\nmore words", "相册"), "photo gallery");
});

test("repeated tool calls switch to a final answer without another GitHub request", async () => {
  let searches = 0;
  const actions = [
    { tool: "search", args: { query: "gallery" } },
    { tool: "search", args: { query: "gallery" } },
    { tool: "finish", args: { picks: [{ i: 0, quote: "photo gallery" }] } },
  ];
  const result = await research({
    mode: "explore", goal: "相册", signal: new AbortController().signal,
    progress() {}, think: messages => {
      if (actions.length === 1) {
        assert.match(messages[0].content, /finish/);
        assert.match(JSON.parse(messages.at(-1).content).next, /必须 finish/);
      }
      return JSON.stringify(actions.shift());
    },
    search: () => {
      searches++;
      return [{ id: "test/one", desc: "photo gallery", topics: [] }];
    },
  });
  assert.equal(searches, 1);
  assert.equal(result.matches[0].quote, "photo gallery");
});

test("a tool request cannot read a file outside the selected public project tree", async () => {
  const actions = [
    { tool: "search", args: { query: "test" } },
    { tool: "tree", args: { i: 0 } },
    { tool: "file", args: { i: 0, path: "../private.txt" } },
  ];
  const calls = [];
  const result = await research({
    mode: "explore", goal: "test", signal: new AbortController().signal,
    progress() {}, think: () => JSON.stringify(actions.shift()),
    search: () => [{ id: "test/one", desc: "text", topics: [] }],
    inspect: (_, kind) => { calls.push(kind); return ["README.md"]; },
  });
  assert.deepEqual(calls, ["tree"]);
  assert.match(result.warning, /允许范围/);
});

test("compaction preserves the most recent observation and tool references", () => {
  const history = Array.from({ length: 5 }, (_, i) =>
    ({ tool: "readme", args: { i }, result: "x".repeat(1700), summary: "已查阅" }));
  const next = compact(history, 3000);
  assert.equal(compact(next, 3000), next);
  assert.equal(history[0].result.length, 1700);
  assert.ok(JSON.stringify(next).length <= 3000);
  assert.deepEqual(next.at(-1), history.at(-1));
  assert.equal(next[0].summary, undefined);
  assert.equal(next[0].result, "已查阅");
});

test("rotating sources advance independently and ranking preserves the set", () => {
  const pages = Array.from({ length: 40 }, (_, i) => discoveryPool(i + 1, Date.UTC(2026, 1, 5)));
  assert.equal(new Set(pages.map(p => p.query + "/" + p.page)).size, 40);
  assert.ok(pages.some(p => p.query.includes("pushed:")));
  const raw = ["a/1", "a/2", "b/1", "c/1"].map(id => ({ id }));
  const ranked = diversify(raw, () => "");
  assert.equal(ranked[1].id, "b/1");
  assert.deepEqual(new Set(ranked), new Set(raw));
});

test("similarity requires a shared topic beyond language, platform or category", () => {
  const base = { id: "a/one", lang: "Python", cat: "效率", topics: ["python", "windows", "notes"] };
  const unrelated = { ...base, id: "b/two", topics: ["windows", "python", "photo"] };
  const similar = { ...base, id: "c/three", lang: "Go", topics: ["notes"] };
  const matches = neighbours(base, [base, unrelated, similar], item => item.topics);
  assert.deepEqual(matches.map(match => match.item.id), ["c/three"]);
});
