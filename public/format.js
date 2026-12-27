(() => {
  const md = window.markdownit({html:false,linkify:false,breaks:true});
  const repoMd = window.markdownit({html:true,linkify:false});
  const safe = (input,base) => {
    try {
      const u = new URL(input,base);
      if (u.protocol==='https:' && !u.username && !u.password) return u;
    } catch {}
  };
  window.xgitMarkdown = (text, {repo,images=false}={}) => {
    const source = String(text||'').slice(0,200000);
    const root = /^[\w-]+\/[\w.-]+$/.test(repo||'') ? `https://github.com/${repo}/blob/HEAD/` : undefined;
    const html = (images && root ? repoMd : md).render(source);
    const el = document.createElement('div');
    el.className='xg-md';
    const fragment = DOMPurify.sanitize(html, {
      RETURN_DOM_FRAGMENT:true, ALLOW_DATA_ATTR:false, ALLOW_ARIA_ATTR:false,
      ALLOWED_TAGS:['h1','h2','h3','h4','h5','h6','a','p','br','b','strong','i','em','s','del','hr','ul','ol','li','pre','code','kbd','blockquote','table','thead','tbody','tr','th','td','details','summary','sup','sub',...(images?['img']:[])],
      ALLOWED_ATTR:['href','src','alt','title','colspan','rowspan','start'],
    });
    for(const a of fragment.querySelectorAll('a')) {
      const u=safe(a.getAttribute('href')||'',root);
      if(!u) {a.replaceWith(...a.childNodes);continue;}
      a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';
    }
    for(const img of fragment.querySelectorAll('img')) {
      const u=safe(img.getAttribute('src')||'',root);
      if(!u || !/(^|\.)(github\.com|githubusercontent\.com)$/.test(u.hostname)) {img.replaceWith(img.alt||'');continue;}
      img.referrerPolicy='no-referrer'; img.loading='lazy';img.setAttribute('loading','lazy');
      img.src=u.href.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//,'https://raw.githubusercontent.com/$1/');
    }
    for(const table of fragment.querySelectorAll('table')) {
      const wrap=document.createElement('div');wrap.className='xg-table';table.replaceWith(wrap);wrap.append(table);
    }
    el.append(fragment);
    return el.outerHTML;
  };
})();
