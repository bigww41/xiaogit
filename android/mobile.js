import { github } from "./github.js";

const bridge = window.XGitBridge;
document.querySelector('.logo').addEventListener('click', event => event.preventDefault());
let sequence = 0;
const requests = new Map();
window.xgitReply = (id, status, encoded) => {
  const pending = requests.get(id);
  if (!pending) return;
  requests.delete(id);
  clearTimeout(pending.timer);
  if (status !== 200) {
    const errors = {401:"密钥无效或已过期", 402:"模型余额不足", 403:"无权使用该模型", 404:"请检查 API 地址和模型名称", 429:"请求过多或额度不足"};
    return pending.reject(Error(errors[status] || (status ? `接口返回 ${status}，请检查配置` : "连接失败，请检查网络与服务地址")));
  }
  const bytes = Uint8Array.from(atob(encoded), c=>c.charCodeAt(0));
  pending.resolve(new Response(bytes, {status}));
};
function call(action, base, body) {
  return new Promise((resolve,reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { requests.delete(id); reject(Error("请求超时，请重试")); }, action === "translate" ? 22000 : 80000);
    requests.set(id, { resolve, reject, timer });
    if (action === "github") bridge.github(id, base, body);
    else bridge.request(id, action, base, body);
  });
}
window.xgitMobile = Object.freeze({
  has: base => bridge.has(base),
  saved: () => bridge.saved(),
  clear: () => bridge.clear(),
  configure(base, key, save) {
    const error = bridge.configure(base, key, save);
    if (error) throw Error(error);
  },
  chat: (base, body) => call("chat", base, body),
  github: (action, params = {}) => call("github", action, JSON.stringify(params)).then(r=>r.json()),
  translate: texts => call("translate", "", JSON.stringify({texts})).then(r=>r.json()),
});
window.xiaogitStandalone = async url => {
  if (url === "/data.json") return (await fetch(url)).json();
  if (url === "/status") return { ready: false };
  const {pathname, searchParams} = new URL(url, location.origin);
  return github(pathname, searchParams);
};
if (!AbortSignal.timeout) AbortSignal.timeout = ms => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
};
document.addEventListener("input", e => {
  if (e.target.matches('input[type="range"]')) e.target.nextElementSibling.value = e.target.value + "%";
});
window.xgitBack = () => {
  if (window.xgitAccount?.back()) return true;
  if (window.xgitReader?.isOpen()) { window.xgitReader.back(); return true; }
  const open = [...document.querySelectorAll('dialog[open]')].reverse();
  if (open.length) {
    const modal = open[0];
    if (modal.id === 'notice' && !document.querySelector('#firstChoices').hidden) return false;
    modal.close(); return true;
  }
  const home = document.querySelector('aside [data-nav="发现"]');
  if (home && !home.classList.contains('active')) { home.click(); return true; }
  return false;
};
import("./app.js").catch(() => {
  document.getElementById("top").textContent = "加载失败，请更新 Android 系统 WebView 后重新打开。";
});
