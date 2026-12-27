// node android/research-test.mjs [--live]  (Node 18+, no dependencies)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../public/research.js', import.meta.url), 'utf8');
const storage = new Map(), calls = [];
const localStorage = {
  getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k)
};
const question = '分析一下使用场景', info = {lang: 'Python', desc: '项目简介', topics: ['memory']};
const raw = 'https://raw.githubusercontent.com/test/repo/HEAD/';
const api = 'https://api.github.com/repos/test/repo';
const routes = new Map();
const mock = async (url, init) => {
  calls.push({url, init});
  const data = routes.get(url) ?? 404;
  if (typeof data === 'function') return data(init);
  if (typeof data === 'number') return new Response(null, {status: data});
  return typeof data === 'string' ? new Response(data) : Response.json(data);
};
function moduleFor(fetch, options = {}) {
  const env = {fetch, localStorage, TextDecoder, AbortController, setTimeout, clearTimeout, ...options};
  runInNewContext(source, env);
  return env.xgitResearch;
}
const research = moduleFor(mock);
const load = opts => research.load('test/repo', {question, info, ...opts});
const md = `![stars](https://img.shields.io/stars.svg)
## Introduction
Project description.
\`\`\`python
# Use cases
fake_heading()
\`\`\`
## Old news
${'Old release. '.repeat(100)}
${'News bulletin.\n'.repeat(850)}
## Use cases
Customer support with ticket history
### Special cases
Predict maintenance.
## Architecture
CPU backend and speech recognizer.
## Deploy with Docker
Run with Kubernetes.
[Architecture](./design/system-architecture.md#data)
[x](../../credentials.py) [z](https://outside.test/code.py) [x](.env) [x](secret/main.py)`;
routes.set(raw + 'README.md', md);
let note = await load();
assert.equal(calls.length, 1);
assert.equal(calls[0].url, raw + 'README.md');
assert.equal(note.desc, info.desc);
assert.equal(note.language, info.lang);
assert.match(note.readme, /^# Use cases\nCustomer support/);
assert.match(note.readme, /Predict maintenance/);
assert.doesNotMatch(note.readme, /shields|fake_heading/);
assert.equal(note.files.length, 0);
assert.ok(JSON.stringify(note).length <= 4500);
assert.match((await load({question: '部署要求'})).readme, /^# Deploy with Docker/);
assert.match((await moduleFor(mock).load('test/repo', {question: '架构设计'})).readme, /^# Architecture/);
assert.equal(calls.length, 1);

routes.set(api + '/git/trees/HEAD?recursive=1', {tree: [
  'README.md', 'docs/README.md', '.env', 'credentials.py', 'secret/main.py', '../src/core.py',
  'src/config.py', 'pyproject.toml', 'src/core.py', 'src/key.pem', 'src/index.py?redirect', 'https://outside.test/app.py'
].map(path => ({path, type: 'blob'}))});
routes.set(raw + 'design/system-architecture.md', '# Architecture\n' + 'Async graph engine.\n'.repeat(300));
routes.set(raw + 'pyproject.toml', '[project]\ndependencies = ["fastapi"]\n' + '1234'.repeat(900));
routes.set(raw + 'src/core.py', 'import os\nclass Engine:\n' + '    pass\n'.repeat(500));
note = await load({deep: true});
assert.equal(note.files.length, 3);
assert.match(note.files[0].text, /Async graph/);
assert.match(note.files[1].text, /fastapi/);
assert.match(note.files[2].text, /class Engine/);
assert.equal(note.issues.length, 0);
assert.equal(calls.length, 5);
assert.ok(JSON.stringify(note).length <= 9000);
assert.match(note.readme, /Customer support/);
await load({deep: true});
assert.equal(calls.length, 5);
routes.set(raw + 'README.md', '# Introduction\nUpdated data.');
assert.match((await load({refresh: true})).readme, /Updated/);
assert.equal(calls.length, 6);
research.clear();
assert.equal(storage.size, 0);
assert.equal((await research.load('owner/..')).issues.length, 1);
assert.equal(calls.length, 6);

routes.set(raw + 'README.md', '<!DOCTYPE html><html>Not found</html>');
routes.set(api + '/readme', 403);
routes.set(raw + 'readme.md', '# Use Cases\nRobot planning.');
routes.set(api + '/git/trees/HEAD?recursive=1', 403);
routes.set(raw + 'repo/__init__.py', 'from .module import Planner');
note = await load({deep: true});
assert.match(note.readme, /Robot planning/);
assert.match(note.issues.join(), /访问受限/);
assert.equal(note.files.length, 2);
routes.clear();
routes.set(api + '/readme', '# Introduction\nAPI fallback');
assert.match((await load({refresh: true})).readme, /API fallback/);
routes.clear();
routes.set(api, {description: 'Only metadata'});
note = await research.load('test/repo', {refresh: true});
assert.equal(note.readme, '');
assert.equal(note.desc, 'Only metadata');
assert.match(note.issues.join(), /README/);
routes.set(raw + 'README.md', '# Features\nRetry successful.');
assert.match((await load()).readme, /Retry successful/);
const future = moduleFor(mock, {Date: {now: () => Date.now() + 3600000}});
routes.set(raw + 'README.md', 'New after TTL');
assert.match((await future.load('test/repo')).readme, /after TTL/);
routes.set(raw + 'README.md', ({signal}) => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(Error('aborted')));
}));
const timed = moduleFor(mock, {setTimeout: fn => setTimeout(fn, 5)});
assert.match((await timed.load('test/repo', {refresh: true, info})).issues.join(), /超时/);
const noise = '\x01'.repeat(10000);
routes.set(raw + 'README.md', '# Use cases\nDetails' + noise);
routes.set(raw + 'src/core.py', 'class Core:\n' + noise);
routes.set(raw + 'pyproject.toml', '[project]\n' + noise);
routes.set(raw + 'docs/architecture.md', '# Concepts\nDetails' + noise);
routes.set(api + '/git/trees/HEAD?recursive=1', {tree: [{type: 'blob', path: 'src/core.py'}]});
for (const deep of [false, true]) {
  const data = await load({refresh: true, deep, info: {desc: noise, lang: noise, topics: Array(10).fill(noise)}});
  assert.ok(JSON.stringify(data).length <= (deep ? 9000 : 4500));
}
for (const {url, init} of calls) {
  assert.ok(url.startsWith(raw) || url.startsWith(api));
  assert.doesNotMatch(url, /outside|secret|credential|\.env|config\.py|\.\./);
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'error');
  assert.equal(init.referrerPolicy, 'no-referrer');
  assert.equal(Object.keys(init.headers).join(), 'Accept');
}
console.log('PASS offline: raw priority, fallback, ranking, deep files, JSON budgets, cache/TTL, retry, timeout and URL safety');

if (process.argv.includes('--live')) {
  const live = moduleFor(fetch);
  live.clear();
  for (const [id, pattern] of [
    ['mem0ai/mem0', /Customer Support|Healthcare|Productivity & Gaming/i],
    ['hindsightai/hindsight', /Per-User Memories|conversational AI agents|autonomously/i],
    ['topoteretes/cognee', /Company Brain|Give agents memory|Ground agents/i]
  ]) {
    for (const deep of [false, true]) {
      const result = await live.load(id, {question, deep});
      const sample = result.readme.split('\n').find(s => pattern.test(s));
      const length = JSON.stringify(result).length;
      console.log(id, deep ? 'deep' : 'normal', length, sample?.slice(0, 130),
        result.files.map(f => f.path), result.issues);
      if (!sample || length > (deep ? 9000 : 4500) || deep !== !!result.files.length) process.exitCode = 1;
    }
  }
  if (!process.exitCode) console.log('PASS live: 3 repositories × normal/deep');
}
