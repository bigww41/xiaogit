import { runSkill } from "./runtime.js";

export const skills = {
  explore: { steps: 50, tools: ["search", "readme", "release", "tree", "file"] },
  similar: { steps: 4, tools: ["search", "readme", "release"] },
};

// Rotate sources instead of spending three anonymous search calls per page.
// Each source advances its own page number within the 40-page rotation.
export function discoveryPool(cursor, now = Date.now()) {
  const day = days => new Date(now - days * 86400000).toISOString().slice(0, 10);
  const cycle = Math.floor((cursor - 1) / 5);
  const slot = (cursor - 1) % 5;
  if (slot === 1) return { query: "created:>=" + day(30) + " stars:>20", page: cycle + 1, label: "近 30 天新建" };
  if (slot === 3) return { query: "pushed:>=" + day(14) + " stars:30..500", page: cycle + 1, label: "近期活跃的小众项目" };
  return { query: "stars:>2000", page: 3 * cycle + slot / 2 + 1, label: "" };
}

// Keep useful near neighbours while avoiding runs of the same owner or topic.
// Never change the explicit ordering of a leaderboard or a user's search.
export function diversify(items, topic, prefix = []) {
  const rest = [...items], result = [];
  const owners = x => x.id.split("/")[0];
  let last = prefix.slice(-3);
  while (rest.length) {
    const i = rest.findIndex(x =>
      !last.slice(-2).some(y => owners(y) === owners(x)) &&
      (!topic(x) || last.length < 3 || !last.every(y => topic(y) === topic(x))));
    const [pick] = rest.splice(Math.max(0, i), 1);
    result.push(pick);
    last = [...last.slice(-2), pick];
  }
  return result;
}

// Only route broad, unfiltered popularity questions to the full leaderboard.
// Keep topic constraints and requests for a trend-tracking tool in regular search.
export function trendingPeriod(goal) {
  const text = goal.normalize("NFKC").toLowerCase().trim();
  if (!/热榜|热门|最热|较热|很热|火[爆热]?|流行|人气|爆款|trending|\bpopular\b|\bhot\b/.test(text)) return;
  const rest = text
    .replace(/github|git|开源|\b(?:repositories|repos?|projects?|trending|popular|hot|on|what(?:['’]s)?|are|the|show me)\b/g, "")
    .replace(/最近|近期|现在|目前|今天|今日|本周|这周|本月|这个月|近[一1]周|近7天|近30天|today|weekly|daily|monthly|this week|this month/g, "")
    .replace(/排行榜|热榜|热门|流行|人气|爆款|火爆|火热|项目|仓库|比较|一些|几个|哪些|什么|啥|推荐|看看|帮我|给我|请问|列出|找找|找/g, "")
    .replace(/[\s，。？！、,.?!的有在上最很火热高吗呢呀下了啊]/g, "");
  if (rest) return;
  if (/今天|今日|today|daily/.test(text)) return "daily";
  if (/本月|这个月|近30天|this month|monthly/.test(text)) return "monthly";
  return "weekly";
}

const phrases = [
  [/相册|照片|相片/, "photo gallery"], [/语音|转写|字幕/, "speech recognition"],
  [/笔记|知识库/, "notes"], [/机器人|机械臂/, "robotics"], [/文件传输|传文件/, "file sharing"],
  [/画图|绘图|白板/, "diagram"], [/游戏/, "game"], [/视频/, "video"],
  [/文档|转换/, "document converter"], [/助手|智能体/, "ai assistant"],
  [/制作|硬件/, "hardware"], [/设计/, "design"], [/音乐|音频/, "audio"],
];

export function localQuery(text) {
  const phrase = phrases.find(([pattern]) => pattern.test(text))?.[1];
  return phrase || text.trim().slice(0, 90);
}

// Never send a full user prompt to GitHub as a fallback for an AI search.
export function broaderQuery(goal, query) {
  if (typeof goal !== "string" || query.includes(":")) return "";
  const phrase = phrases.find(([pattern]) => pattern.test(goal))?.[1];
  if (phrase) return phrase === query.toLowerCase() ? "" : phrase;
  const words = query.trim().split(/\s+/);
  return words.length > 2 ? words.slice(0, 2).join(" ") : "";
}

export function searchTerms(raw, goal) {
  const terms = (raw.split(/\r?\n/).find(line => /[a-z]/i.test(line)) || "")
    .replace(/\b(?:open[ -]?source|github|repositories|projects?)\b/gi, " ")
    .match(/[a-zA-Z0-9][a-zA-Z0-9-]*/g) || [];
  const query = terms.slice(0, 3).join(" ").slice(0, 60);
  if (!query || /^(?:(?:local|ai|personal|self-hosted|tool|tools)\s*)+$/i.test(query))
    return broaderQuery(goal, "") || query;
  return query;
}

export function relatedTopics(source, tags) {
  const generic = new Set(["app", "open-source", "github", "android", "ios", "macos",
    "windows", "linux", "docker", "python", "flutter", "typescript", "javascript",
    "nodejs", "react", "rust", "java", source.lang?.toLowerCase()]);
  return tags(source).filter(t => !generic.has(t));
}
export function neighbours(source, projects, tags) {
  const topics = new Set(relatedTopics(source, tags));
  return projects.filter(item => item.id !== source.id).map(item => {
    const shared = relatedTopics(item, tags).filter(t => topics.has(t));
    const score = shared.length * 4 + Number(shared.length && source.lang === item.lang);
    return { item, score, why: "#" + shared[0] };
  }).filter(x => x.score).sort((a, b) => b.score - a.score);
}

const finishPrompt = [
  "只能使用候选项目的数字编号 i，优先核实用户的明确条件。无法核实的条件明确写「未确认」。",
  '结束用 {"tool":"finish","args":{"picks":[{"i":0,"reason":"中文推荐理由，限48字","quote":"资料中连续的一小段原文"}]}}，最多推荐6项。引用不得改写。',
].join("\n");
const prompt = [
  "你是开源项目研究助手。先搜索，依据需要调整关键词、检查资料。证据充分或继续查询无法补充信息时立即 finish。最多搜索三次，不得把用户隐私写入查询。",
  '搜索时用 1 至 3 个英文关键词，不要把全部条件拼进搜索词。例：{"tool":"search","args":{"query":"photo gallery"}}。用简介与文档核实其余条件。',
  finishPrompt,
].join("\n");

export async function research({ mode, goal, search, inspect, think, signal, progress, excluded, canReview = () => true }) {
  const items = [], evidence = new Map(), paths = new Map();
  const seen = new Set(excluded ? [excluded.toLowerCase()] : []);
  let searches = 0, inspected = false, preliminary;
  function candidate(i) {
    if (!Number.isInteger(i) || !items[i]) throw Error("项目编号无效");
    return items[i];
  }
  function cite(i, label, text, file) {
    if (!evidence.has(i)) evidence.set(i, []);
    evidence.get(i).push({ label, text, file });
  }
  const tools = {
    search: {
      description: '{"query":"简短 GitHub 搜索词，可用 topic: 或 language:"}',
      validate(args) {
        const q = args?.query;
        if (typeof q !== "string" || !q.trim() || q.length > 100 ||
            !/^[\p{L}\p{N} #+.<>_:"=-]+$/u.test(q)) throw Error("搜索词无效");
        return { query: q.trim() };
      },
      label: ({ query }) => "搜索 " + query,
      async execute({ query }, signal) {
        if (++searches > 3) throw Error("已达到搜索次数上限");
        let page = await search(query, signal);
        const alternative = !page.length && searches < 3 && broaderQuery(goal, query);
        if (alternative) {
          signal.throwIfAborted();
          searches++;
          page = await search(alternative, signal);
        }
        const candidates = [];
        for (const item of page) {
          const id = item.id.toLowerCase();
          if (seen.has(id)) continue;
          seen.add(id);
          const i = items.length, desc = item.desc.slice(0, 155);
          cite(i, "仓库简介", desc);
          candidates.push({ i, id: item.id, stars: item.stars, lang: item.lang,
            topics: item.topics.slice(0, 4), desc });
          items.push(item);
          if (candidates.length === 8) break;
        }
        return { candidates, result: (alternative ? "原搜索无结果，改搜 " + alternative + "，" : "") +
          "新增 " + candidates.length + " 个候选" };
      },
    },
  };
  for (const [kind, label] of Object.entries({
    readme: "阅读 README", release: "查看最新发布", tree: "列出根目录可读文件", file: "阅读根目录文件",
  })) {
    tools[kind] = {
      description: label + (kind === "file" ? ' {"i":0,"path":"必须来自 tree"}' : ' {"i":0}'),
      validate(args) {
        const i = args?.i;
        candidate(i);
        if (kind !== "file") return { i };
        if (!paths.get(i)?.includes(args.path)) throw Error("文件不在允许范围内");
        return { i, path: args.path };
      },
      label: ({ i }) => label + " · " + candidate(i).id,
      async execute({ i, path }, signal) {
        try {
          if (kind !== "tree") inspected = true;
          const data = await inspect(candidate(i), kind, path, signal);
          if (kind === "tree") paths.set(i, data);
          const result = kind === "readme" ? data.excerpt :
            kind === "file" ? data : JSON.stringify(data);
          if (result) cite(i, kind === "readme" ? "README" : label, result, path || data.file);
          return { result: result || "无可用资料" };
        } catch (error) {
          signal.throwIfAborted();
          return { result: "资料暂时不可用" };
        }
      },
    };
  }
  function finish(args) {
    if (!Array.isArray(args?.picks)) throw Error("模型未选择项目");
    const selected = new Map();
    for (const pick of args.picks) {
      const i = pick?.i;
      if (!Number.isInteger(i) || !items[i] || selected.has(i)) continue;
      const quote = typeof pick.quote === "string" ? pick.quote.trim().slice(0, 160) : "";
      const source = quote.length >= 4 && evidence.get(i).findLast(e => e.text.includes(quote));
      selected.set(i, { item: items[i], reason: String(pick.reason || "").slice(0, 75),
        quote: source ? quote : "", source: source?.label, file: source?.file });
      if (selected.size === 6) break;
    }
    if (!selected.size && items.length) throw Error("模型没有选出匹配项目");
    return { matches: [...selected.values()], count: items.length };
  }
  async function review(result, step) {
    if (mode !== "explore" || inspected || !inspect || !result.matches.length || !canReview()) return;
    const ids = result.matches.map(m => items.indexOf(m.item));
    const selected = ids.slice(0, 3);
    progress(step, "正在补查 " + selected.length + " 个项目的 README");
    const reads = await Promise.allSettled(selected.map(async i => {
      const data = await inspect(candidate(i), "readme", undefined, signal);
      const excerpt = data.excerpt?.trim().slice(0, 650);
      if (!excerpt) return;
      cite(i, "README", excerpt, data.file);
      return { i, excerpt };
    }));
    signal.throwIfAborted();
    const docs = reads.map(r => r.value).filter(Boolean);
    progress(step, docs.length ? "补充阅读 README · " + docs.map(d => items[d.i].id).join("、") :
      "未获取到 README，仅参考仓库简介");
    if (!docs.length) return;
    preliminary = result;
    return {
      args: { picks: ids.map(i => ({ i })) },
      result: "请结合补充的 README 复核推荐，优先引用其中的连续原文。无法核实的条件标明未确认。\n" +
        JSON.stringify(docs),
    };
  }
  try {
    return await runSkill({ skill: { ...skills[mode], prompt }, goal, tools, think, signal, progress, finish, review });
  } catch (error) {
    signal.throwIfAborted();
    if (preliminary) return { ...preliminary, warning: error.message + "，仅展示复核前的初选" };
    if (!items.length) throw error;
    return { matches: items.slice(0, 6).map(item => ({ item })), count: items.length,
      warning: error.message + "，仅展示已检索到的候选" };
  }
}
