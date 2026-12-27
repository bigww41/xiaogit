(() => {
  const modal = document.createElement('dialog');
  modal.id='ghLogin'; modal.setAttribute('aria-label','连接 GitHub 账号');
  document.body.append(modal);
  const $ = s => modal.querySelector(s);
  const messages = {
    0:'无法确认网络响应，请刷新核实后再操作', 400:'请求无效，请检查 Client ID 并启用 Device Flow',
    401:'请连接 GitHub 账号，或重新授权',403:'访问被拒绝，请检查授权范围和仓库权限',
    404:'未找到内容或无权访问',409:'账号或内容已变化，请刷新',413:'内容过大，请到 GitHub 阅读',
    422:'GitHub 未接受内容，请检查输入和仓库规则',429:'GitHub 请求已达限额，请稍后重试',507:'无法加密保存，请取消勾选后重试',
  };
  function error(status, message) { return Object.assign(Error(message || messages[status] || `GitHub 返回 ${status}`),{status}); }
  let profile=null, session='', revision=0, attempt=0, timer, started=false;
  const native = () => window.xgitMobile?.github;
  async function invoke(action, data) {
    const result = await native()(action,data);
    if (!(result.status>=200 && result.status<300)) throw error(result.status);
    return result.data;
  }
  function setProfile(p) {
    revision++; profile = p?.login ? { login:p.login,saved:!!p.saved,avatar_url:`https://github.com/${p.login}.png?size=80` } : null;
    document.querySelector('#ghHome')?.classList.toggle('signed-in',!!profile);
  }
  const repoPattern = /^[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+$/;
  async function http(path, method='GET', body, token=session) {
    const stamp=revision;
    let data;
    if (native() && profile) {
      data = await invoke('api',{path,method,body,as:profile.login});
    } else {
      const headers={Accept:'application/vnd.github+json'};
      if (token) headers.Authorization = 'Bearer '+token;
      if (body) headers['Content-Type']='application/json';
      const r=await fetch('https://api.github.com'+path,{method,body:body?JSON.stringify(body):undefined,headers,
        credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)}).catch(()=>{throw error(0)});
      if(!r.ok) throw error(r.headers.get('X-RateLimit-Remaining')==='0'?429:r.status);
      data=r.status===204 ? true : await r.json();
    }
    if (stamp!==revision) throw error(409);
    return data;
  }
  async function request(path,{method='GET',body}={}) {
    if (path.includes('..') || path.includes('/./') || !/^\/[\w./-]+(?:\?[\w=&]+)?$/.test(path)) throw error(400);
    const stamp=revision, route=path.split('?')[0];
    const star=route.match(/^\/user\/starred\/([\w-]+\/[\w.-]+)$/);
    const match=route.match(/^\/repos\/([\w-]+\/[\w.-]+)(\/.*)?$/);
    const graphql=route==='/graphql' && method==='POST';
    const vars=body?.variables;
    if (graphql && (!/^query Reader(Discussions|Discussion|Replies)\b/.test(body.query.trim()) || /\b(mutation|subscription)\b/.test(body.query))) throw error(403);
    const repo = graphql ? `${vars.owner}/${vars.name}` : match?.[1] || star?.[1];
    if (repo && (!repoPattern.test(repo) || repo.endsWith('/.'))) throw error(400);
    if (!repo && !(method==='GET' && /^\/(user\/(starred|following)|users\/[\w-]+\/(received_events|events)\/public)$/.test(route))) throw error(403);
    if (!profile && (method!=='GET' || route.startsWith('/user/'))) throw error(401);
    if (match && method==='GET' && match[2] && !/^\/(readme|releases|git\/trees\/HEAD|issues(?:\/\d+(?:\/comments)?|\/comments\/\d+)?)$/.test(match[2])) throw error(403);
    if (repo && profile) {
      const meta=await http('/repos/'+repo);
      if(meta.private!==false || (meta.visibility && meta.visibility!=='public') || meta.full_name?.toLowerCase()!==repo.toLowerCase()) throw error(403,'只支持公开仓库');
      if (method==='GET' && match && !match[2]) return meta;
    }
    if (method!=='GET' && !graphql) {
      if (path!==route) throw error(403);
      if (star && ['PUT','DELETE'].includes(method)) body=undefined;
      else if (match && ((method==='POST' && /^\/issues(?:\/\d+\/comments)?$/.test(match[2])) ||
          (method==='PATCH' && /^\/issues\/(?:comments\/)?\d+$/.test(match[2])))) {
        if (method==='PATCH') {
          const prev=await http(route);
          if(prev.pull_request || prev.user?.login?.toLowerCase()!==profile.login.toLowerCase()) throw error(403,'只能编辑自己发表的 Issue 或评论');
        }
        body={body:String(body.body??''),...(!match[2].includes('comments')?{title:String(body.title||'').trim()}:{})};
      } else throw error(403);
    }
    if (revision!==stamp) throw error(409);
    const data=await http(path,method,body);
    if (graphql && data.data?.repository?.isPrivate) throw error(403);
    if (route==='/user/starred') {
      const items=data.filter(r=>r.private===false); items.hasNextPage=data.length===20; return items;
    }
    return data;
  }
  function abort() { clearTimeout(timer); attempt++; }
  function dismiss() { abort(); modal.close(); }
  function status(text) { if ($('#ghMsg')) $('#ghMsg').textContent=text; }
  function done(p) {setProfile(p);dismiss();window.xgitReader?.accountChanged();}
  async function login(device) {
    abort(); const seq=attempt, remember=!!$('#ghKeep')?.checked;
    const button=$('#ghConnect'); button.disabled=true;
    try {
      status('正在连接 GitHub…');
      if (!device) {
        const token=$('#ghToken').value.trim(); $('#ghToken').value='';
        if (!/^[A-Za-z0-9_.-]{12,512}$/.test(token)) throw error(401,'请填写 GitHub 个人访问令牌，不是登录密码');
        const result=native()?await invoke('token',{token,remember}):await http('/user','GET',undefined,token);
        if(seq!==attempt)return;
        if(!native()) session=token;
        return done(result);
      }
      const auth=await invoke('begin',{client:$('#ghClient').value.trim()});
      if(seq!==attempt)return;
      let delay=Math.max(5,auth.interval)*1000;
      const expiry=Date.now()+auth.expires_in*1000;
      $('#ghCode').hidden=false; $('#ghCode b').textContent=auth.user_code;
      status('在 GitHub 官网核对账号和权限，授权后切回此处。');
      const poll=async()=>{
        if(seq!==attempt)return;
        try {
          if(Date.now()>=expiry)throw error(400,'授权码过期，请重新获取');
          const p=await invoke('poll',{remember});
          if(seq!==attempt)return;
          if(p.login)return done(p);
          if(p.error==='slow_down')delay+=5000;
          else if(p.error!=='authorization_pending')throw error(400,'授权已取消或过期，请重新获取');
          timer=setTimeout(poll,delay);
        }catch(e){if(seq===attempt){status(e.message);button.disabled=false;}}
      };
      timer=setTimeout(poll,delay);
    } catch(e){ if(seq===attempt){status(e.message);button.disabled=false;} }
  }
  function open() {
    const device=!!native();
    modal.innerHTML=`<div class="gh-top row"><strong>GitHub 账号</strong><button class="push pill" id="ghDismiss">关闭</button></div>
      <div class="gh-body">${profile ? `<h3 id="ghName"></h3><p>${profile.saved?'已在设备上加密保存':'仅在本次运行有效'}。退出只会清除本机凭据。如需撤销授权，请前往 GitHub 设置。</p><button id="ghLogout" class="pill">退出并移除凭据</button><a href="https://github.com/settings/applications" target="_blank" rel="noopener noreferrer">管理 GitHub 授权 ↗</a>` : `
      <p>同步 GitHub Star、查看关注动态、在公开仓库发 Issue 和评论。本机收藏独立保存，不自动加星。凭据只发送至 GitHub，不提供给 AI。</p>
      ${device?`<div class="row"><button id="useDevice" class="pill">官网授权</button><button id="usePat" class="pill">个人令牌</button></div>
      <section id="ghDevice"><p>本地自签版没有共享的 OAuth 身份。请使用自己的 OAuth App，开启 Device Flow，填写公开的 Client ID。无需 Client Secret。</p>
      <a href="https://github.com/settings/developers" target="_blank" rel="noopener noreferrer">管理 GitHub OAuth Apps ↗</a>
      <input id="ghClient" placeholder="OAuth App Client ID" autocomplete="off"><small>请求 public_repo 和 read:discussion；public_repo 包含公开仓库写权限，授权前请核对范围。</small>
      <div id="ghCode" hidden><b></b><a href="https://github.com/login/device" target="_blank" rel="noopener noreferrer">前往 GitHub 输入设备码 ↗</a></div></section>`:''}
      <section id="ghPat" ${device?'hidden':''}><p>仅在此处填 GitHub 访问令牌，勿填账号密码或 AI 密钥。按需授予最小权限：账号 Starring 读写、公开仓库 Issues 读写、Discussions 读取。细粒度令牌对他人仓库的操作可能受限。</p>
      <a href="https://github.com/settings/tokens?type=beta" target="_blank" rel="noopener noreferrer">在 GitHub 创建个人令牌 ↗</a>
      <input type="password" id="ghToken" placeholder="GitHub 访问令牌" autocomplete="off"></section>
      ${device?'<label><input id="ghKeep" type="checkbox"> 在 Android 密钥库保护下保存</label>':'<small>网页仅在本次页面使用，刷新后需要重连。</small>'}
      <button class="primary" id="ghConnect">${device?'获取设备码':'连接账号'}</button>`}<p role="status" id="ghMsg"></p></div>`;
    modal.showModal();
    $('#ghDismiss').onclick=cancel;
    if(profile){
      $('#ghName').textContent='@'+profile.login;
      $('#ghLogout').onclick=async()=>{try{await clear(); dismiss();window.xgitReader?.accountChanged();}catch(e){status(e.message);}};
    }else{
      if(device) for(const choice of ['usePat','useDevice']) $('#'+choice).onclick=()=>{
        abort();invoke('cancel').catch(()=>{});const pat=choice==='usePat';
        $('#ghDevice').hidden=pat;$('#ghPat').hidden=!pat;$('#ghCode').hidden=true;
        $('#ghToken').value='';$('#ghConnect').textContent=pat?'连接账号':'获取设备码';$('#ghConnect').disabled=false;status('');
      };
      $('#ghConnect').onclick=()=>login($('#ghPat').hidden);
    }
  }
  function cancel(){ if(!profile&&native())invoke('cancel').catch(()=>{}); dismiss(); modal.replaceChildren(); }
  modal.onclick=e=>{e.stopPropagation();if(e.target===modal)cancel();};
  modal.oncancel=e=>{e.preventDefault();cancel();};
  async function clear(){ abort();session='';if(native())await invoke('logout');setProfile(null); }
  async function init(){
    if(started)return;started=true;
    if(native())try{setProfile(await invoke('current'));}catch{setProfile(null);}
  }
  window.xgitAccount=Object.freeze({user:()=>profile,request,open,clear,init,back(){if(!modal.open)return false;cancel();return true;}});
})();
