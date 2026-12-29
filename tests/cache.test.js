import { test } from "node:test";
import assert from "node:assert/strict";
import { chatBody, completion, usageSummary, compact } from "../public/agent/runtime.js";
import { research } from "../public/agent/discovery.js";

test("cache keys are stable, task-specific and restricted to OpenAI", () => {
  const request = (group, content, provider = "openai") =>
    chatBody("gpt-5.4-mini", [{ role: "user", content }], provider, true, group);
  const first = request("explore", "a");
  assert.equal(first.prompt_cache_key, "xiaogit-explore-v1");
  assert.equal(first.prompt_cache_key, request("explore", "b").prompt_cache_key);
  assert.notEqual(first.prompt_cache_key, request("similar", "a").prompt_cache_key);
  assert.ok(!("prompt_cache_key" in request("private/goal", "a")));
  for (const provider of ["openrouter", "deepseek"])
    assert.ok(!("prompt_cache_key" in request("explore", "a", provider)));
});

test("cache rate uses reported inputs, distinguishes missing from zero and never adds hits twice", () => {
  const result = usage => completion({ choices: [{ message: { content: "ok" } }], usage }, "m", "openai");
  const hit = result({ prompt_tokens: 3000, completion_tokens: 50,
    prompt_tokens_details: { cached_tokens: 2048 } });
  const miss = result({ prompt_tokens: 1000, completion_tokens: 25,
    prompt_tokens_details: { cached_tokens: 0 } });
  assert.equal(usageSummary([miss]).rate, 0);
  assert.equal(hit.tokens, 3050);
  assert.deepEqual(usageSummary([hit, miss]), { calls: 2, tokens: 4075, input: 4000,
    output: 75, measured: 2, measuredInput: 4000, cached: 2048, uncached: 1952, rate: 0.512, estimated: false });
  const old = { tokens: 250 };
  const partial = usageSummary([hit, miss, old]);
  assert.equal(partial.rate, 0.512);
  assert.equal(partial.input, undefined);
  assert.equal(partial.measured, 2);
  assert.equal(usageSummary([old]).rate, undefined);
  assert.equal(result({ prompt_tokens: 50, prompt_cache_hit_tokens: 35 }).cached, 35);
  assert.equal(result({ prompt_tokens: 50, prompt_cache_hit_tokens: 51 }).cached, undefined);
});

async function replay(actions, search, inspect) {
  const snapshots = [];
  const out = await research({
    mode: "explore", goal: "photo library", signal: new AbortController().signal, progress() {},
    think(messages) {
      snapshots.push(structuredClone(messages));
      const [tool, args] = actions.shift();
      return JSON.stringify({ tool, args, extra: "must not replay" });
    },
    search, inspect,
  });
  assert.equal(out.warning, undefined);
  return { snapshots, matches: out.matches };
}

test("six requests keep the previous messages intact and allow early finish", async () => {
  const first = { id: "demo/one", topics: [], desc: "First version" };
  const { snapshots, matches } = await replay([
    ["search", { query: "gallery" }], ["readme", { i: 0 }],
    ["search", { query: "albums" }], ["readme", { i: 1 }], ["release", { i: 0 }],
    ["finish", { picks: [{ i: 0, quote: "First version" }, { i: 1, quote: "Second" }] }],
  ], q => {
    if (q === "gallery") return [first];
    first.desc = "Metadata changed";
    return [first, { id: "demo/two", topics: [], desc: "Second" }];
  }, () => ({ excerpt: "ordinary public README" }));
  assert.equal(snapshots.length, 6);
  for (let i = 1; i < snapshots.length; i++) {
    assert.deepEqual(snapshots[i].slice(0, -2), snapshots[i - 1]);
    assert.deepEqual(snapshots[i].slice(-2).map(m => m.role), ["assistant", "user"]);
  }
  const last = snapshots.at(-1);
  assert.equal(JSON.parse(last.at(-1).content).next, undefined);
  assert.doesNotMatch(JSON.stringify(last), /must not replay|Metadata changed/);
  const ids = last.slice(1).flatMap(m => JSON.parse(m.content).candidates || []).map(x => x.id);
  assert.deepEqual(ids, ["demo/one", "demo/two"]);
  assert.deepEqual(matches.map(x => x.quote), ["First version", "Second"]);
});

test("deep exploration can use 49 tools and reserves turn 50 for the final answer", async () => {
  const actions = ["photos", "albums", "gallery"].map(query => ["search", { query }]);
  for (let i = 0; i < 23; i++) actions.push(["readme", { i }], ["release", { i }]);
  actions.push(["finish", { picks: [{ i: 0, quote: "early evidence" }] }]);
  let inspected = 0;
  const { snapshots, matches } = await replay(actions, query =>
    Array.from({ length: 8 }, (_, i) => ({
      id: query + "/" + "p".repeat(90) + i, topics: ["photo"], desc: "d".repeat(155),
    })), (_, kind) => {
      inspected++;
      return kind === "readme" ? { excerpt: "r".repeat(1750) + "early evidence" } :
        { notes: "v".repeat(900) };
    });
  assert.equal(snapshots.length, 50);
  assert.equal(inspected, 46);
  assert.equal(matches[0].quote, "early evidence");
  for (const messages of snapshots) {
    assert.deepEqual(messages.slice(0, 2), snapshots[0]);
    assert.ok(JSON.stringify({ messages, key: "", json: true, group: "explore" }).length < 35000);
  }
  const final = snapshots.at(-1);
  assert.match(JSON.parse(final.at(-1).content).next, /必须 finish/);
  assert.match(JSON.parse(final.at(-1).content).result, /v{900}/);
  const ids = final.slice(1).flatMap(m => JSON.parse(m.content).candidates || []).map(x => x.i);
  assert.deepEqual(ids, Array.from({ length: 24 }, (_, i) => i));
});

test("long file paths can be evicted while the search and newest turn stay intact", () => {
  const search = { tool: "search", args: { query: "photos" }, result: "ok",
    candidates: [{ i: 0, id: "example/photos", desc: "photos" }] };
  const reads = Array.from({ length: 24 }, (_, i) => ({
    tool: "file", args: { i: 0, path: "x".repeat(75) + i + ".md" }, result: "y".repeat(500),
  }));
  const next = compact([search, ...reads], 1600);
  assert.ok(next.length < reads.length);
  assert.ok(JSON.stringify(next).length <= 1600);
  assert.equal(next[0].candidates[0].id, "example/photos");
  assert.deepEqual(next.at(-1), reads.at(-1));
});

test("a second compaction works when earlier candidates already contain only IDs", () => {
  const candidates = Array.from({ length: 5 }, (_, i) =>
    ({ i, id: "test/sample-" + i, desc: "d".repeat(150) }));
  const first = compact([{ tool: "search", args: { query: "q" }, result: "ok", candidates }], 480);
  assert.deepEqual(first[0].candidates, candidates.map(({ i, id }) => ({ i, id })));
  const next = compact([...first, { tool: "readme", args: { i: 1 }, result: "r".repeat(300) }], 480);
  assert.deepEqual(next[0], first[0]);
  assert.ok(JSON.stringify(next).length <= 480);
});

test("compaction retains candidate IDs, goal, current observation and original evidence", async () => {
  const { snapshots, matches } = await replay([
    ["search", { query: "photos" }], ...[0, 1, 2, 3].map(i => ["readme", { i }]),
    ["finish", { picks: [{ i: 0, quote: "evidence 0" }] }],
  ], () => Array.from({ length: 8 }, (_, i) =>
    ({ id: "test/r" + i, topics: [], desc: "d".repeat(155) })),
  x => ({ excerpt: "x".repeat(1760) + "evidence " + x.id.at(-1) }));
  const last = snapshots.at(-1);
  assert.deepEqual(last.slice(0, 2), snapshots[0]);
  assert.equal(JSON.parse(last[3].content).candidates.at(-1).i, 7);
  assert.match(last.at(-1).content, /evidence 3/);
  assert.match(JSON.stringify(last), /节选/);
  assert.equal(matches[0].quote, "evidence 0");
});
