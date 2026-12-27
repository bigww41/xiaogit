// Public repository text only. Never follow a URL supplied by a document or API response.
(() => {
  'use strict';
  const key = 'xgit.research.v1', ttl = 30 * 60 * 1000, capacity = 1200000;
  let cache = [], generation = 0;
  try {
    const saved = localStorage.getItem(key);
    if (saved && saved.length <= capacity) {
      cache = JSON.parse(saved).filter(r => Array.isArray(r) && typeof r[0] === 'string' &&
        Number.isFinite(r[1]) && typeof r[2] === 'string').slice(-60);
    }
  } catch { /* Private browsing or invalid old data: memory only. */ }

  function clear() {
    generation++;
    cache = [];
    try { localStorage.removeItem(key); } catch {}
  }

  // Store successful raw materials, not question-specific excerpts or errors.
  function save() {
    let size = 2;
    cache = cache.slice(-60).reverse().filter(row => {
      if (Date.now() - row[1] >= ttl) return false;
      const n = JSON.stringify(row).length + 1;
      if (size + n > capacity) return false;
      size += n;
      return true;
    }).reverse();
    try { localStorage.setItem(key, JSON.stringify(cache)); } catch {}
  }

  async function request(url, deadline, json = false) {
    const ms = Math.min(4500, deadline - Date.now());
    if (ms <= 0) throw Error('超时');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
      const res = await fetch(url, {
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: json ? 'application/vnd.github+json' : 'application/vnd.github.raw+json' }
      });
      if (!res.ok || res.redirected || /text\/html/i.test(res.headers.get('content-type'))) {
        res.body?.cancel().catch(() => {});
        if (!res.ok) throw Error([403, 429].includes(res.status) ? '访问受限' : `HTTP ${res.status}`);
        throw Error('响应异常');
      }
      let text = '';
      const limit = json ? 5000000 : 210000;
      if (res.body?.getReader && typeof TextDecoder !== 'undefined') {
        const reader = res.body.getReader(), decoder = new TextDecoder();
        let bytes = 0;
        while (bytes < limit) {
          const {value, done} = await reader.read();
          if (done) break;
          text += decoder.decode(value.subarray(0, limit - bytes), {stream: true});
          bytes += value.length;
        }
        if (bytes >= limit) reader.cancel().catch(() => {});
        text += decoder.decode();
      } else text = (await res.text()).slice(0, limit);
      if (json) return JSON.parse(text);
      if (url.endsWith('/readme') && /^\s*\{/.test(text) && /"(?:content|download_url|encoding)"\s*:/.test(text)) throw Error('响应异常');
      if (!text.trim() || text.includes('\0') || /^\s*(?:<!doctype|<html\b|404:|bad gateway|not found\s*$|version https:\/\/git-lfs)/i.test(text) ||
          /^\s*\{\s*"(?:message|error|download_url)"\s*:/.test(text)) throw Error('响应异常');
      return text;
    } catch (e) {
      if (controller.signal.aborted) throw Error('超时');
      if (/^(超时|响应异常|访问受限|HTTP \d+)$/.test(e.message)) throw e;
      throw Error('网络或响应异常');
    } finally { clearTimeout(timer); }
  }

  const uses = /use[ _-]?cases?|when to use|applications?\b|scenarios?|best for|ideal for|who (?:is|uses)|suitable for|适用|场景|用途|用例|应用领域/i;
  const features = /capabilit|features?|what (?:is|it does)|why |introduction|overview|highlights|功能|特点|能力|介绍|概述/i;
  const design = /architect|how .*works|design|concepts?|implementation|workflow|pipeline|components?|internals|架构|设计|原理|流程|模块|实现/i;
  const install = /deploy|docker|self.host|install|quick.?start|getting.started|requirements|configuration|setup|production|部署|安装|环境|配置|自托管/i;
  const examples = /examples?|usage|tutorial|integrat|sdk|quick.?start|demo|示例|教程|用法|接入|集成/i;
  const topics = [uses, features, design, install, examples, /performance|benchmarks?|latency|性能|评测|速度|成本/i,
    /license|licensing|商用|协议|许可/i, /limitation|trade.off|caveat|限制|缺点|局限/i];

  function relevance(question) {
    const focus = topics.filter(r => r.test(question));
    if (/适合|能做什么|选型|对比|比较/.test(question)) focus.push(uses);
    if (/源码|技术路线|技术栈/.test(question)) focus.push(design);
    if (/怎么用|如何用|上手/.test(question)) focus.push(examples);
    if (!focus.length) focus.push(features, uses, design);
    const words = question.toLowerCase().match(/[a-z][\w+-]{2,}|[\u4e00-\u9fff]{2,8}/g)?.slice(0, 12) || [];
    return (title, body = '') => {
      let score = focus.some(r => r.test(title)) ? 80 : focus.some(r => r.test(body)) ? 30 : 0;
      if (uses.test(title)) score += 16;
      if (features.test(title) || design.test(title)) score += 12;
      if (/sponsor|donate|contributors?|citation|star history|community|赞助|致谢/i.test(title)) score -= 100;
      const s = (title + ' ' + body).toLowerCase();
      return score + words.filter(w => s.includes(w)).length * 10;
    };
  }

  function excerpt(md, score, budget) {
    const sections = [], headings = [];
    let fence = '', lines = [], length = 0, code = false;
    function flush() {
      if (!lines.length) return;
      const body = lines.join('\n'), title = headings.filter(Boolean).join(' / ');
      const rank = score(title, code ? '' : body) + (sections.length ? 0 : 10) - (code ? 35 : 0);
      sections.push({rank, text: (title ? `# ${title}\n` : '') + body});
      lines = []; length = 0;
    }
    for (let line of md.replace(/<!--[\s\S]*?(?:-->|$)/g, '').split(/\r?\n/)) {
      line = line.replace(/^>\s?/, '');
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker && (!fence || marker[1].startsWith(fence))) {
        flush(); fence = fence ? '' : marker[1]; continue;
      }
      const isCode = !!fence || /^(?: {4}|\t)/.test(line);
      if (isCode !== code) { flush(); code = isCode; }
      if (!code) {
        if (/shields\.io|badgen\.net|badge\.svg|trendshift\.io|star-history\.com|^\s*[-*]?\s*\[[^\]]+\]\(#/i.test(line)) continue;
        line = line.replace(/!\[[^\]]{0,300}\]\([^)]{0,1200}\)/g, '')
          .replace(/\[([^\]]{0,400})\]\([^)]{0,1200}\)/g, '$1').replace(/<[^>]{1,1500}>/g, '')
          .replace(/\*\*/g, '').trim();
        const h = line.match(/^(#{1,6})\s+(.+)/);
        if (h) {
          flush(); headings.length = h[1].length; headings[headings.length - 1] = h[2].slice(0, 100); continue;
        }
        if (!/[\p{L}\d]/u.test(line) || /^(join (discord|slack)|learn more|demo|docs)$/i.test(line)) continue;
      }
      if (!line.trim()) continue;
      if (length + line.length > 1000) flush();
      lines.push(line.slice(0, 1050)); length += line.length;
    }
    flush();
    return sections.sort((a, b) => b.rank - a.rank).filter(s => s.rank >= 0 || s === sections[0])
      .map(s => s.text).join('\n…\n').slice(0, budget).trim();
  }

  const manifest = /^(pyproject\.toml|requirements\.txt|package\.json|cargo\.toml|go\.mod|pom\.xml|build\.gradle(?:\.kts)?|composer\.json|gemfile)$/i;
  function kind(path) {
    if (typeof path !== 'string' || path.length > 145 || !/^[\w-][\w./-]*$/.test(path) ||
        /\/\.|\.\.|\/\/|(?:^|\/)(?:tests?|vendor|node_modules|dist|build|generated|fixtures?|migrations?|__tests__)\/|secret|credentials?|private|tokens?|password|passwd|api[-_]?key|\.env|(?:^|\/)(?:env|config|settings|keys?|auth|readme)\b/i.test(path)) return -1;
    const name = path.split('/').pop();
    if (manifest.test(name)) return 1;
    if (/\.(mdx?|rst)$/i.test(name) && /architecture|overview|design|concepts?|how.it.works|use.cases?|getting.started|deploy|docker|installation|quickstart|intro|features|internals/i.test(path)) return 0;
    if (/\.(py|[cm]?[jt]sx?|go|rs|java|kt|cpp|c|cs|rb|php|swift)$/i.test(name) && !/\.(min|test|spec|d)\./i.test(name)) return 2;
    return -1;
  }

  function candidates(paths, md, lang, name, score) {
    const groups = [[], [], []];
    for (const path of new Set(paths)) {
      const k = kind(path);
      if (k < 0) continue;
      let rank = -path.length / 10 - path.split('/').length * 3;
      if (k === 0) rank += score(path.replace(/[-_]/g, ' ')) + (design.test(path) ? 65 : 0);
      if (k === 1 && /pyproject|package\.json/i.test(path)) rank += 5;
      if (k === 2) {
        if (/(^|\/)(main|core|index|lib|app|engine|memory_engine|pipeline)\./i.test(path)) rank += 24;
        if (/(?:^|\/)(src|core|engine|memory)\//i.test(path)) rank += 18;
        if (/docs|website|examples?|demo|scripts?|cli\/|bench|cookbook|frontend|plugins?/i.test(path)) rank -= 55;
        if (/__init__\.py$/i.test(path)) rank -= 12;
        if (path.startsWith(name + '/')) rank += 12;
      }
      groups[k].push({path, rank});
    }
    const python = /python/i.test(lang) || /```python|pip install/i.test(md);
    const fallback = [ ['docs/architecture.md', 'ARCHITECTURE.md'], ['package.json', 'pyproject.toml'], ['src/index.ts', 'src/index.js'] ];
    if (python) {
      fallback[1] = ['pyproject.toml', 'requirements.txt'];
      fallback[2] = [`${name}/__init__.py`, 'main.py'];
    } else if (/^go$/i.test(lang)) { fallback[1].unshift('go.mod'); fallback[2] = ['main.go', `cmd/${name}/main.go`]; }
    else if (/rust/i.test(lang)) { fallback[1].unshift('Cargo.toml'); fallback[2] = ['src/lib.rs', 'src/main.rs']; }
    return groups.map((g, i) => [...new Set([...g.sort((a, b) => b.rank - a.rank).map(x => x.path), ...fallback[i]])].filter(p => kind(p) === i).slice(0, 2));
  }

  function snippet(text, type, score) {
    if (!type) return excerpt(text, score, 1550);
    const start = type === 1 ? text.search(/^[ \t]*(?:"dependencies"|dependencies\s*=|\[dependencies\]|require\s*\(|<dependencies>)/im) :
      text.search(/^[ \t]*(?:export\s+)?(?:public\s+|pub\s+)?(?:async\s+)?(?:class|fn|func|function|def|struct|interface)\s+/m);
    return text.slice(Math.max(0, start), Math.max(0, start) + (type === 1 ? 1050 : 1650)).trim();
  }

  async function load(id, {question = '', deep = false, info, refresh = false} = {}) {
    const out = {id, desc: '', language: '', topics: [], readme: '', files: [], issues: []};
    if (typeof id !== 'string' || !/^[a-z\d][a-z\d-]{0,38}\/[a-z\d_.-]{1,100}$/i.test(id) || /\/\.{1,2}$/.test(id)) {
      return {...out, id: '', issues: ['仓库名无效']};
    }
    const epoch = generation, deadline = Date.now() + (deep ? 13500 : 8500);
    const raw = `https://raw.githubusercontent.com/${id}/HEAD/`, api = `https://api.github.com/repos/${id}`;
    const score = relevance(String(question).slice(0, 1500));
    const prefix = id.toLowerCase() + ':';
    if (refresh) cache = cache.filter(([k]) => !k.startsWith(prefix));
    const read = k => cache.find(([s, t]) => s === prefix + k && t <= Date.now() && Date.now() - t < ttl)?.[2];
    function put(k, value) {
      if (epoch !== generation) return;
      cache = cache.filter(([s]) => s !== prefix + k);
      cache.push([prefix + k, Date.now(), value]);
    }
    const get = async url => request(url, deadline);
    let md = read('readme'), error = '';
    if (!md) {
      try { md = await get(raw + 'README.md'); } catch (e) { error = e.message; }
      if (!md) {
        const branch = info?.branch;
        const alt = typeof branch === 'string' && /^[\w-]{1,80}$/.test(branch) && branch !== 'HEAD'
          ? raw.replace(/HEAD\/$/, `${branch}/README.md`) : raw + 'README.rst';
        try {
          md = await Promise.any([api + '/readme', raw + 'readme.md', alt].map(get));
        } catch (e) {
          if (e.errors?.some(x => x.message === '访问受限')) error = '访问受限';
        }
      }
    }
    if (!md) {
      out.issues.push(`README 未读到（${error}）`);
      if (!info) try { info = await request(api, deadline, true); } catch {}
    }
    out.desc = String(info?.desc || info?.description || '').slice(0, 360);
    out.language = String(info?.lang || info?.language || '').slice(0, 40);
    if (Array.isArray(info?.topics)) out.topics = info.topics.slice(0, 10).map(t => String(t).slice(0, 40));
    md ||= '';
    out.readme = excerpt(md, score, 4500);
    if (out.readme && !read('readme')) put('readme', md);
    if (md && !out.readme) out.issues.push('README 无可用正文');
    if (deep) {
      let paths = read('tree')?.split('\n');
      if (!paths) {
        try {
          // Signed-in readers may use their quota for a verified public tree.
          // Raw file downloads stay anonymous; credentials never reach prompts.
          const account = globalThis.xgitAccount;
          let data;
          if (account?.user()) {
            let timer;
            try {
              data = await Promise.race([account.request(`/repos/${id}/git/trees/HEAD?recursive=1`),
                new Promise((_,reject) => {timer=setTimeout(()=>reject(Error('超时')),Math.min(5000,deadline-Date.now()));})]);
            } catch { throw Error('访问受限或超时'); }
            finally { clearTimeout(timer); }
          } else data = await request(api + '/git/trees/HEAD?recursive=1', deadline, true);
          paths = data.tree.filter(x => x.type === 'blob' && x.mode !== '120000' && kind(x.path) >= 0).map(x => x.path);
          const tree = paths.join('\n');
          if (tree) put('tree', tree.length <= 260000 ? tree : tree.slice(0, tree.lastIndexOf('\n', 260000)));
          if (data.truncated) out.issues.push('目录不完整');
        } catch (e) { out.issues.push(`目录未读到（${e.message}），尝试常见路径`); }
      }
      const links = [...md.matchAll(/\]\((?:\.\/)?([\w./-]{1,145})(?:#[^)]*)?\)/g)].map(m => m[1]);
      const groups = candidates([...(paths || []), ...links], md, out.language, id.split('/')[1].replace(/-/g, '_'), score);
      const files = await Promise.all(groups.map(async (group, type) => {
        for (const path of group) {
          const url = raw + path;
          let text = read(path);
          if (!text) {
            try { text = await get(url); put(path, text); } catch { continue; }
          }
          const part = snippet(text, type, score);
          if (part && text !== md) return {path, url, text: part};
        }
      }));
      files.forEach((file, i) => {
        if (file) out.files.push(file);
        else out.issues.push(['补充文档', '依赖清单', '源码'][i] + '未读到');
      });
    }
    if (epoch === generation) save();
    // Include metadata, URLs and JSON escaping in the per-repository budget.
    const budget = deep ? 9000 : 4500;
    let extra = JSON.stringify(out).length - budget;
    for (const [obj, field] of [[out, 'readme'], ...out.files.map(f => [f, 'text'])]) {
      if (extra <= 0) break;
      const before = JSON.stringify(obj[field]).length;
      const keep = Math.min(obj[field].length, field === 'readme' ? 2000 : 400);
      obj[field] = obj[field].slice(0, Math.max(keep, obj[field].length - extra));
      extra -= before - JSON.stringify(obj[field]).length;
    }
    // Even malformed strings consisting entirely of escaped control characters must fit.
    if (JSON.stringify(out).length > budget) {
      out.desc = out.desc.slice(0, 120);
      out.topics = out.topics.slice(0, 3);
      out.readme = out.readme.slice(0, deep ? 500 : 300);
      for (const file of out.files) file.text = file.text.slice(0, 120);
    }
    return out;
  }

  globalThis.xgitResearch = {load, clear};
})();
