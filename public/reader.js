(() => {
  'use strict';

  const account = () => globalThis.xgitAccount;
  const user = () => account()?.user() || null;
  const get = path => account().request(path);
  const login = () => account().open();
  const validLogin = s => typeof s === 'string' && /^[a-z\d][a-z\d-]{0,38}$/i.test(s);
  const validRepo = s => typeof s === 'string' && /^[a-z\d][a-z\d-]{0,38}\/(?!\.{1,2}$)[a-z\d_.-]{1,100}$/i.test(s);
  const validId = n => Number.isSafeInteger(n) && n > 0;
  const same = (a, b) => !!a && typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  const owned = item => same(user()?.login, item?.user?.login);
  const repoPath = repo => '/repos/' + repo;
  const PAGE = 20;
  let dialog, writing = false;
  const stack = [];
  const current = () => stack[stack.length - 1];
  const isOpen = () => !!dialog?.open;

  // Remote values become text nodes, never action selectors or inline handlers.
  function el(tag, cls, ...children) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...children.filter(v => v != null && v !== false));
    return node;
  }
  const box = (...children) => el('div', 'xr-card', ...children);
  const row = (...children) => el('div', 'xr-row', ...children);
  const note = (...children) => el('div', 'xr-note', ...children);
  const heading = text => el('h2', 'xr-heading', text);
  const grow = (...children) => el('div', 'xr-grow', ...children);
  const meta = (...parts) => note(parts.filter(Boolean).join(' · '));
  function button(label, action, cls = '') {
    const b = el('button', 'xr-btn ' + cls, label);
    b.type = 'button';
    b.onclick = () => { if (b.isConnected && !writing) action(); };
    return b;
  }
  function external(path, label = 'GitHub ↗') {
    const a = el('a', 'xr-link', label);
    a.href = 'https://github.com/' + path;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }
  function avatar(person) {
    if (!/^https:\/\/(?:avatars\.githubusercontent\.com\/|github\.com\/[a-z\d-]+\.png(?:\?size=\d+)?$)/i.test(person?.avatar_url || '')) return null;
    const img = el('img', 'xr-avatar');
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.loading = 'lazy';
    img.src = person.avatar_url;
    return img;
  }
  function markdown(text, repo, images = true) {
    if (!text) return note('（没有正文）');
    const wrap = el('div', 'xr-copy');
    if (typeof globalThis.xgitMarkdown === 'function') {
      wrap.innerHTML = globalThis.xgitMarkdown(String(text), {repo, images});
      for (const a of wrap.querySelectorAll('a')) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
    } else wrap.append(el('div', 'xr-plain', String(text)));
    if (text.length > 200000) wrap.append(note('内容较长，仅显示前 20 万字符，请到 GitHub 阅读全文。'));
    return wrap;
  }
  function date(iso) {
    const d = new Date(iso);
    return !iso || isNaN(d) ? '' : d.toLocaleString('zh-CN', {
      year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  }
  function message(error) {
    return error?.message || '暂时无法读取，请检查网络。';
  }
  function status(text, cls = '') {
    const node = el('div', 'xr-status ' + cls, text);
    node.setAttribute('role', 'status');
    return node;
  }
  function tabs(page, choices) {
    const bar = el('div', 'xr-tabs');
    for (const [id, label] of choices) {
      const b = button(label, () => {
        if (page.tab !== id) go({view: page.view, repo: page.repo, tab: id}, true);
      });
      b.setAttribute('aria-pressed', String(page.tab === id));
      bar.append(b);
    }
    return bar;
  }

  function createDialog() {
    dialog = el('dialog');
    dialog.id = 'xgit-reader';
    dialog.setAttribute('aria-labelledby', 'xr-title');
    for (const type of ['click', 'dblclick', 'keydown', 'keyup', 'input', 'change', 'submit',
      'pointerdown', 'pointerup', 'touchstart', 'touchmove', 'touchend', 'wheel']) {
      dialog.addEventListener(type, event => event.stopPropagation());
    }
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      event.stopPropagation();
      back();
    });
    document.body.append(dialog);
  }
  function close() {
    if (writing) return;
    invalidate();
    stack.length = 0;
    dialog.close();
    dialog.replaceChildren();
  }
  function back() {
    if (!isOpen()) return false;
    if (writing) return true;
    if (stack.length < 2) close();
    else {
      dispose(stack.pop());
      display();
    }
    return true;
  }
  function open(repo) {
    if (writing) return;
    if (!dialog) createDialog();
    invalidate();
    stack.length = 0;
    go(repo == null ? {view: 'home', tab: 'stars'} : {view: 'repo', repo, tab: 'readme'});
    if (!isOpen()) dialog.showModal();
  }
  function dispose(p) {
    p.raw?.abort();
    p.root = p.scroll = p.raw = p.notice = null;
  }
  function invalidate() { stack.forEach(dispose); }
  function accountChanged() {
    if (!isOpen()) return;
    while (['compose', 'preview'].includes(current()?.view)) stack.pop();
    invalidate();
    display();
  }
  function go(page, replace = false) {
    if (current()) current().top = current().scroll.scrollTop;
    if (replace) dispose(stack.pop());
    if (stack.length >= 10) dispose(stack.shift());
    stack.push(page);
    display();
  }
  function display() {
    const p = current();
    if (!p) return;
    if (!p.root) {
      const titles = {
        home: 'GitHub 账号', events: `@${p.login} 的公开动态`, repo: '仓库阅读',
        issue: `Issue #${p.number}`, discussion: `讨论 #${p.number}`,
        compose: p.draft?.action, preview: '确认操作',
      };
      const title = el('strong', 'xr-title', titles[p.view]);
      title.id = 'xr-title';
      const bar = el('div', 'xr-bar', button('‹ 返回', back, 'xr-back'), title);
      if (!['home', 'compose', 'preview'].includes(p.view)) {
        bar.append(button('账号', () => go({view: 'home', tab: 'stars'})));
      }
      const end = button('×', close, 'xr-close');
      end.setAttribute('aria-label', '关闭阅读器');
      bar.append(end);
      const content = el('div', 'xr-content');
      p.scroll = el('div', 'xr-scroll', content);
      p.root = el('div', 'xr-page', bar, p.scroll);
      if ('repo' in p && p.view !== 'home' && !validRepo(p.repo)) {
        content.append(status('仓库地址无效，请使用 owner/repo。', 'xr-error'));
      } else {
        if (p.notice) content.append(status(p.notice, 'xr-success'));
        const render = {home, events, repo: repository, issue, discussion, compose, preview};
        render[p.view](p, content);
      }
    }
    dialog.replaceChildren(p.root);
    p.scroll.scrollTop = p.top || 0;
    p.root.querySelector('.xr-back').focus({preventScroll: true});
  }

  // Only idempotent reads use retry controls. Each loader owns its own DOM slot.
  function load(p, slot, render) {
    const root = p.root;
    async function run() {
      slot.replaceChildren(status('正在读取…', 'xr-loading'));
      try {
        const result = await render(() => root === p.root);
        if (root === p.root) slot.replaceChildren(result);
      } catch (error) {
        if (root !== p.root) return;
        slot.replaceChildren(status(message(error), 'xr-error'), button('重新读取', run, 'xr-wide'));
      }
    }
    run();
  }
  function pages(p, host, read, empty, first = 1) {
    const slot = el('div', 'xr-pager');
    host.append(slot);
    let shown = 0;
    function more(cursor) {
      load(p, slot, async active => {
        const {items, next} = await read(cursor);
        if (!active()) return;
        slot.before(...items);
        shown += items.length;
        if (next != null) return button('加载更多', () => more(next), 'xr-wide');
        return shown ? note('已读到末尾') : status(empty);
      });
    }
    more(first);
  }
  function list(p, host, path, render, empty) {
    pages(p, host, async n => {
      const sep = path.includes('?') ? '&' : '?';
      const result = await get(`${path}${sep}per_page=${PAGE}&page=${n}`);
      if (!Array.isArray(result)) throw new Error('GitHub 列表格式异常。');
      const more = result.hasNextPage ?? result.length === PAGE;
      return {items: result.map(render).filter(Boolean), next: more ? n + 1 : null};
    }, empty);
  }
  function cardButton(action, ...children) {
    const b = button('', action, 'xr-entry xr-card');
    b.replaceChildren(...children.filter(Boolean));
    return b;
  }
  function repoPage(repo, tab = 'readme') {
    go({view: 'repo', tab, repo});
  }
  function home(p, body) {
    const me = user();
    const address = el('input','xr-field');
    address.placeholder = 'owner/repo 或 GitHub 帖子网址';
    address.setAttribute('aria-label','打开公开仓库');
    address.autocomplete='off'; address.autocapitalize='off'; address.maxLength=500;
    const problem = note('');
    function visit() {
      const input = address.value.trim().replace(/^https:\/\/github\.com\//i,'').replace(/[?#].*$/,'').replace(/\/$/,'');
      const parts = input.split('/');
      const repo = parts.slice(0,2).join('/').replace(/\.git$/i,'');
      if (!validRepo(repo)) {problem.textContent='请填写 GitHub 仓库名，例如 mem0ai/mem0。';return;}
      const number=Number(parts[3]);
      if (validId(number) && ['issues','discussions'].includes(parts[2])) {
        go({view:parts[2]==='issues'?'issue':'discussion',repo,number});
      } else repoPage(repo,['issues','discussions','releases'].includes(parts[2])?parts[2]:'readme');
    }
    address.onkeydown=e=>{ if(e.key==='Enter' && !e.isComposing) visit(); };
    body.append(box(row(grow(address),button('打开项目',visit,'xr-soft')),problem));
    if (!me) {
      body.append(box(heading('连接 GitHub'),
        note('登录后可查看我的 Star、关注的开发者和收到的公开动态，也可以在公开仓库参与 Issue。'),
        button('登录 GitHub', login, 'xr-primary xr-wide')));
      return;
    }
    body.append(box(row(avatar(me), grow(heading('@' + me.login), external(me.login, '个人主页 ↗')),
      button('管理账号', login, 'xr-soft'))),
      tabs(p, [['stars', '我的 Star'], ['following', '我的关注'], ['feed', '收到的动态']]));
    if (p.tab === 'stars') {
      body.append(note('仅显示公开仓库，与本机收藏分开。'));
      list(p, body, '/user/starred', r => {
        if (!validRepo(r.full_name) || r.private !== false || (r.visibility && r.visibility !== 'public')) return null;
        return cardButton(() => repoPage(r.full_name), heading(r.full_name),
          r.description && el('div', 'xr-summary', r.description), meta(r.language, `★ ${r.stargazers_count ?? 0}`));
      }, '还没有为公开仓库加星。');
    } else if (p.tab === 'following') {
      list(p, body, '/user/following', person => {
        if (!validLogin(person.login)) return null;
        return cardButton(() => go({view: 'events', login: person.login}),
          row(avatar(person), grow(heading('@' + person.login)), note('公开动态 ›')));
      }, '尚未关注开发者。');
    } else {
      body.append(note('来自 GitHub 收到的公开事件，可能有延迟，与首页个性化推荐不同。'));
      eventList(p, body, `/users/${me.login}/received_events/public`);
    }
  }
  function events(p, body) {
    body.append(row(grow(heading('@' + p.login)), external(p.login, '个人主页 ↗')),
      note('仅显示 GitHub 近期公开事件，可能有延迟。'));
    eventList(p, body, `/users/${p.login}/events/public`);
  }
  function eventList(p, body, path) {
    const kinds = {
      WatchEvent: '加星', ForkEvent: '派生仓库', PushEvent: '推送提交', ReleaseEvent: '发布版本',
      IssuesEvent: '更新 Issue', IssueCommentEvent: '评论', PullRequestEvent: '更新合并请求',
      PullRequestReviewEvent: '评审合并请求', PullRequestReviewCommentEvent: '评论代码',
      CreateEvent: '创建', DeleteEvent: '删除', PublicEvent: '公开仓库', MemberEvent: '更新协作者',
      GollumEvent: '更新 Wiki', CommitCommentEvent: '评论提交', DiscussionEvent: '更新讨论',
    };
    list(p, body, path, event => {
      const repo = event.repo?.name;
      if (event.public !== true || !validRepo(repo)) return null;
      const data = event.payload || {};
      const target = data.issue || data.pull_request || data.discussion;
      const detail = target ? `#${target.number} ${target.title || ''}` : data.release?.tag_name || data.ref;
      const action = () => {
        if (validId(data.issue?.number) && !data.issue.pull_request) go({view: 'issue', repo, number: data.issue.number});
        else if (validId(data.discussion?.number)) go({view: 'discussion', repo, number: data.discussion.number});
        else repoPage(repo, event.type === 'ReleaseEvent' ? 'releases' : 'readme');
      };
      return cardButton(action, meta('@' + (event.actor?.login || '未知'), kinds[event.type] || '公开活动', date(event.created_at)),
        heading(repo), detail && el('div', 'xr-summary', detail));
    }, '暂无近期公开动态。');
  }

  function repository(p, body) {
    const {repo} = p;
    const star = el('div', 'xr-star');
    body.append(row(grow(heading(repo), external(repo, '公开仓库 ↗')), star),
      tabs(p, [['readme', 'README'], ['issues', 'Issues'], ['discussions', '讨论'], ['releases', '发布']]));
    if (user()) readStar(p, star);
    else star.append(button('登录加星', login, 'xr-soft'));
    if (p.tab === 'readme') {
      const slot = box();
      body.append(slot);
      load(p, slot, async active => {
        const text = await readme(p, active);
        if (active()) return markdown(text, repo);
      });
    } else if (p.tab === 'issues') issues(p, body);
    else if (p.tab === 'discussions') discussions(p, body);
    else releases(p, body);
  }
  async function readme(p, active) {
    // The anonymous raw endpoint works independently of REST rate limits.
    const {repo} = p;
    const controller = p.raw = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(`https://raw.githubusercontent.com/${repo}/HEAD/README.md`, {
        credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
      });
      if (response.ok && Number(response.headers?.get('content-length') || 0) <= 4 * 1024 * 1024) {
        const text = await response.text();
        if (text) return text;
      }
    } catch { /* Nonstandard names, CORS and timeouts fall through to the repository API. */ }
    finally { clearTimeout(timer); }
    if (!active()) return;
    const file = await get(`${repoPath(repo)}/readme`);
    if (!file?.content || file.encoding !== 'base64') throw new Error('README 为空或过大，请前往 GitHub 阅读。');
    return new TextDecoder().decode(Uint8Array.from(atob(file.content), ch => ch.charCodeAt(0)));
  }
  function readStar(p, slot) {
    const root = p.root;
    slot.replaceChildren(note('读取 Star…'));
    get(`/user/starred/${p.repo}`).then(() => result(true), error => {
      if (error?.status === 404) result(false);
      else if (root === p.root) slot.replaceChildren(button('重查 Star', () => readStar(p, slot), 'xr-soft'));
    });
    function result(starred) {
      if (root !== p.root) return;
      slot.replaceChildren(button(starred ? '★ 取消加星' : '☆ 加星', () => {
        const draft = {kind: 'star', action: starred ? '取消加星' : '加星', login: user()?.login, starred};
        go({view: 'preview', repo: p.repo, draft});
      }, starred ? 'xr-starred' : 'xr-soft'));
    }
  }
  function releases(p, body) {
    body.append(row(grow(heading('版本发布')), external(p.repo + '/releases')));
    list(p, body, `${repoPath(p.repo)}/releases`, release => {
      if (release.draft) return null;
      const tag = release.tag_name;
      const card = box(heading(release.name || tag), meta(release.prerelease ? '预发布' : '正式版', tag, date(release.published_at)));
      if (release.body) {
        const details = el('details', 'xr-release', el('summary', '', '版本说明'));
        details.addEventListener('toggle', () => {
          if (details.open && details.childElementCount === 1) details.append(markdown(release.body, p.repo));
        });
        card.append(details);
      }
      card.append(external(`${p.repo}/releases/tag/${encodeURIComponent(tag)}`, '在 GitHub 查看与下载 ↗'));
      return card;
    }, '尚未发布版本。');
  }
  function issues(p, body) {
    const {repo} = p;
    body.append(row(grow(external(`${repo}/issues`, '全部 Issues ↗')),
      button(user() ? '新建 Issue' : '登录发 Issue', () => edit(p, 'new'), 'xr-primary')),
      note('包含已关闭的 Issue，不含合并请求。'));
    list(p, body, `${repoPath(repo)}/issues?state=all`, item => {
      if (item.pull_request || !validId(item.number)) return null;
      return cardButton(() => go({view: 'issue', repo, number: item.number}),
        row(state(item), note(`#${item.number}`), note(`${item.comments || 0} 条评论`)), heading(item.title),
        meta(item.user?.login, date(item.created_at)));
    }, '暂无 Issue。');
  }
  function state(item) {
    const closed = item.state === 'closed';
    return el('span', 'xr-state' + (closed ? ' xr-closed' : ''), closed ? '已关闭' : '开放中');
  }
  function issue(p, body) {
    const {repo, number} = p;
    const path = `${repoPath(repo)}/issues/${number}`;
    const slot = el('div', 'xr-group');
    body.append(row(grow(heading(repo)), external(`${repo}/issues/${number}`)), slot);
    load(p, slot, async active => {
      const item = await get(path);
      if (!active()) return;
      if (item.pull_request || item.number !== number) return status('此条目不是 Issue，请在 GitHub 查看。');
      const head = row(state(item), grow(meta(item.user?.login, date(item.created_at))));
      if (owned(item)) head.append(button('编辑', () => edit(p, 'issue', item), 'xr-soft'));
      const group = el('div', 'xr-group', box(head, heading(item.title), markdown(item.body, repo)),
        row(grow(heading(`评论 · ${item.comments || 0}`)),
          button(user() ? '写评论' : '登录评论', () => edit(p, 'reply'), 'xr-primary')));
      if (item.comments !== 0) list(p, group, path + '/comments', comment => {
        const top = row(grow(meta(comment.user?.login, date(comment.created_at))));
        if (owned(comment) && validId(comment.id)) top.append(button('编辑', () => edit(p, 'comment', comment), 'xr-soft'));
        return box(top, markdown(comment.body, repo));
      }, '还没有评论。');
      else group.append(status('还没有评论。'));
      return group;
    });
  }

  const queries = {
    discussions: 'query ReaderDiscussions($owner:String!,$name:String!,$after:String){repository(owner:$owner,name:$name){isPrivate hasDiscussionsEnabled discussions(first:20,after:$after,orderBy:{field:UPDATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{number title updatedAt author{login} category{name} comments{totalCount}}}}}',
    discussion: 'query ReaderDiscussion($owner:String!,$name:String!,$number:Int!,$after:String){repository(owner:$owner,name:$name){isPrivate discussion(number:$number){number title body createdAt author{login} comments(first:20,after:$after){pageInfo{hasNextPage endCursor} edges{cursor node{id body createdAt author{login} replies(first:5){pageInfo{hasNextPage endCursor} nodes{body createdAt author{login}}}}}}}}}',
    replies: 'query ReaderReplies($owner:String!,$name:String!,$number:Int!,$parent:String,$after:String){repository(owner:$owner,name:$name){isPrivate discussion(number:$number){comments(first:1,after:$parent){nodes{id replies(first:20,after:$after){pageInfo{hasNextPage endCursor} nodes{body createdAt author{login}}}}}}}}',
  };
  async function graph(p, kind, after, parent) {
    const [owner, name] = p.repo.split('/');
    const variables = {owner, name, after};
    if (kind !== 'discussions') variables.number = p.number;
    if (kind === 'replies') variables.parent = parent;
    const response = await account().request('/graphql', {method: 'POST', body: {query: queries[kind], variables}});
    const repo = response?.data?.repository;
    if (repo?.isPrivate !== false || response.errors?.length) throw new Error('无法读取公开讨论，请检查账号权限或前往 GitHub。');
    return repo;
  }
  const cursor = connection => connection.pageInfo?.hasNextPage ? connection.pageInfo.endCursor : null;
  function discussionAccess(p, body) {
    const path = `${p.repo}/discussions` + (p.number ? '/' + p.number : '');
    body.append(row(grow(heading(p.number ? p.repo : 'Discussions')), external(path, '前往 GitHub 参与 ↗')));
    if (user()) return true;
    body.append(box(note('应用内阅读讨论需要登录，也可直接在 GitHub 查看。'), button('登录 GitHub', login, 'xr-primary')));
    return false;
  }
  function discussions(p, body) {
    if (!discussionAccess(p, body)) return;
    pages(p, body, async after => {
      const data = await graph(p, 'discussions', after);
      if (!data.hasDiscussionsEnabled) return {items: [status('仓库未开启讨论。')]};
      const items = data.discussions.nodes.filter(d => validId(d?.number)).map(d =>
        cardButton(() => go({view: 'discussion', repo: p.repo, number: d.number}),
          meta(d.category?.name, `#${d.number}`, `${d.comments?.totalCount || 0} 条评论`),
          heading(d.title), meta(d.author?.login, date(d.updatedAt))));
      return {items, next: cursor(data.discussions)};
    }, '还没有讨论。', null);
  }
  function discussion(p, body) {
    if (!discussionAccess(p, body)) return;
    const reply = r => el('div', 'xr-nested', meta(r.author?.login, date(r.createdAt)), markdown(r.body, p.repo));
    pages(p, body, async after => {
      const {discussion: d} = await graph(p, 'discussion', after);
      if (!d) throw new Error('找不到这条讨论。');
      const items = [];
      if (after === null) items.push(box(heading(d.title), meta(d.author?.login, date(d.createdAt)), markdown(d.body, p.repo)), heading('回复'));
      if (after === null && !d.comments.edges.length) items.push(status('还没有回复。'));
      d.comments.edges.forEach(({node}, i, edges) => {
        if (!node) return;
        const card = box(meta(node.author?.login, date(node.createdAt)), markdown(node.body, p.repo),
          ...node.replies.nodes.filter(Boolean).map(reply));
        const next = cursor(node.replies);
        if (next) {
          // Limit reply lookups to this public repository and verify the parent did not move.
          const parent = i ? edges[i - 1].cursor : after;
          const more = button('展开更多回复', () => {
            more.remove();
            pages(p, card, async token => {
              const result = await graph(p, 'replies', token, parent);
              const hit = result.discussion?.comments.nodes[0];
              if (hit?.id !== node.id) throw new Error('讨论顺序已变化，请返回后重新打开。');
              return {items: hit.replies.nodes.filter(Boolean).map(reply), next: cursor(hit.replies)};
            }, '没有更多回复。', next);
          }, 'xr-soft');
          card.append(more);
        }
        items.push(card);
      });
      return {items, next: cursor(d.comments)};
    }, '没有更多回复。', null);
  }

  const actions = {new: '新建 Issue', issue: '编辑 Issue', reply: '发表评论', comment: '编辑评论'};
  function edit(p, kind, original) {
    const me = user();
    if (!me) return login();
    if (original && !owned(original)) return;
    const draft = {kind, action: actions[kind], original, login: me.login, number: p.number};
    go({view: 'compose', repo: p.repo, draft});
  }
  function destination(p) {
    const d = p.draft;
    const number = d.number ? ` · Issue #${d.number}` : '';
    const comment = d.kind === 'comment' ? ` · 评论 #${d.original.id}` : '';
    return box(note(`@${d.login} 将在公开仓库执行「${d.action}」`), heading(p.repo + number + comment));
  }
  function compose(p, body) {
    const d = p.draft;
    const hasTitle = d.kind === 'new' || d.kind === 'issue';
    const title = el('input', 'xr-field');
    title.value = d.original?.title || '';
    title.placeholder = '简要描述问题';
    title.maxLength = 256;
    const input = el('textarea', 'xr-field');
    input.rows = 9;
    input.placeholder = '支持 Markdown，请勿输入令牌等敏感信息';
    input.maxLength = 65536;
    input.value = d.original?.body || '';
    const error = el('div', 'xr-error');
    error.setAttribute('role', 'alert');
    const review = button('预览并核对', () => {
      const subject = title.value.trim();
      if (hasTitle && !subject) return error.replaceChildren('请输入 Issue 标题。');
      if (!hasTitle && !input.value.trim()) return error.replaceChildren('评论不能为空。');
      if (!same(user()?.login, d.login)) return error.replaceChildren('账号已变更，请重新打开编辑页。');
      if (d.original && input.value === (d.original.body || '') && (!hasTitle || subject === d.original.title)) {
        return error.replaceChildren('尚未修改内容。');
      }
      error.replaceChildren();
      go({view: 'preview', repo: p.repo, draft: {...d, title: subject, body: input.value}});
    }, 'xr-primary xr-wide');
    body.append(destination(p), box(hasTitle && el('label', 'xr-label', '标题', title),
      el('label', 'xr-label', hasTitle ? '正文（可选）' : '评论', input), error,
      note('下一步仅预览，不会发送到 GitHub。'), review));
  }
  function preview(p, body) {
    const d = p.draft;
    body.append(destination(p));
    if (d.kind === 'star') {
      body.append(note(d.starred ? '确认后将从你的 GitHub Star 列表移除，不影响本机收藏。' :
        '确认后将加入你的 GitHub Star 列表，其他人可以看到。'));
    } else {
      const raw = el('details', 'xr-release', el('summary', '', '核对 Markdown 原文'), el('div', 'xr-plain', d.body));
      body.append(box(d.title && heading(d.title), markdown(d.body, p.repo, false), raw),
        note('确认后内容将公开。请检查标题、正文和链接，切勿提交个人信息或凭据。'));
    }
    const info = status('');
    const cancel = button(d.kind === 'star' ? '取消' : '返回修改', back, 'xr-soft');
    const confirm = button('确认' + d.action, async () => {
      if (current() !== p || confirm.disabled) return;
      writing = true;
      confirm.disabled = cancel.disabled = true;
      info.replaceChildren('正在核对公开仓库与账号…');
      let sent = false;
      let result;
      try {
        const {path, options} = await prepareWrite(p);
        if (current() !== p || !same(user()?.login, d.login)) throw new Error('账号已变更。');
        sent = true;
        info.replaceChildren('正在提交，请勿重复操作…');
        // Deliberately once only: a failed connection does not imply a failed write.
        result = await account().request(path, options);
      } catch (error) {
        info.classList.add('xr-error');
        info.replaceChildren(message(error) + (sent ? ' 未自动重发。请先在 GitHub 核实结果，避免重复提交。' : ' 未提交。'));
        confirm.remove();
        cancel.disabled = false;
        const target = p.repo + (d.number ? '/issues/' + d.number : d.kind === 'new' ? '/issues' : '');
        info.append(external(target, '在 GitHub 核实 ↗'));
        return;
      } finally {
        writing = false;
      }
      if (current() !== p) return;
      stack.pop();
      if (current()?.view === 'compose') stack.pop();
      invalidate();
      if (d.kind === 'new' && validId(result?.number)) stack.push({view: 'issue', repo: p.repo, number: result.number});
      current().notice = `${d.action}成功。`;
      current().top = 0;
      display();
    }, 'xr-primary');
    body.append(row(cancel, confirm), info);
  }
  async function prepareWrite(p) {
    const {repo, draft: d} = p;
    const base = repoPath(repo);
    const info = await get(base);
    if (info?.private !== false || (info.visibility && info.visibility !== 'public') || !same(info.full_name, repo)) {
      throw new Error('只能操作目标明确的公开仓库。');
    }
    if (d.kind === 'star') {
      return {path: '/user/starred/' + repo, options: {method: d.starred ? 'DELETE' : 'PUT'}};
    }
    const issuesPath = base + '/issues';
    const issuePath = issuesPath + '/' + d.number;
    const body = {body: d.body};
    if (d.kind === 'new' || d.kind === 'issue') body.title = d.title;
    if (d.kind === 'new') return {path: issuesPath, options: {method: 'POST', body}};
    if (!validId(d.number)) throw new Error('Issue 编号无效。');
    if (d.kind === 'reply') return {path: issuePath + '/comments', options: {method: 'POST', body}};
    const comment = d.kind === 'comment';
    const before = d.original;
    if (!['issue', 'comment'].includes(d.kind) || !owned(before) || (comment && !validId(before.id))) {
      throw new Error('只能编辑本人的 Issue 或评论。');
    }
    const path = comment ? `${issuesPath}/comments/${before.id}` : issuePath;
    const latest = await get(path);
    const matches = comment ? same(latest?.issue_url, 'https://api.github.com' + issuePath) :
      latest?.number === d.number && !latest.pull_request;
    if (!matches || !owned(latest) || latest.id !== before.id || latest.user.id !== before.user.id) {
      throw new Error('作者或目标不匹配，不能编辑该内容。');
    }
    if (latest.body !== before.body || latest.title !== before.title || latest.updated_at !== before.updated_at) {
      throw new Error('原内容已更新，请重新打开后再编辑。');
    }
    return {path, options: {method: 'PATCH', body}};
  }

  window.xgitReader = {open, accountChanged, isOpen, back};
})();
