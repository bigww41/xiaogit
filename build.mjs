import fs from "node:fs";
import { build } from "esbuild";
const read = path => fs.readFileSync(path, "utf8");
const entry = `
import { github } from "./github.mjs";
globalThis.xiaogitStandalone = async (url, signal) => {
  if (url === "/data.json") return ${read("public/data.json")};
  if (url === "/status") return {ready:false};
  const {pathname, searchParams} = new URL(url,"https://localhost");
  return github(pathname, searchParams, signal);
};
await import("./public/app.js");
`;
const bundle = await build({
  stdin: { contents: entry, resolveDir: process.cwd() },
  bundle: true, format: "esm", write: false, charset: "utf8",
});
const script = bundle.outputFiles[0].text;
const html = read("public/index.html")
  .replace('<link rel="stylesheet" href="/style.css" />',()=>'<style>'+read("public/style.css")+'</style>')
  .replace('<script src="/icons.js"></script>',()=>'<script>'+read("node_modules/lucide/dist/umd/lucide.min.js")+'</script>')
  .replace('<script type="module" src="/app.js"></script>',()=>'<script type="module">'+script.replaceAll('</script','<\\/script')+'</script>');
fs.mkdirSync("docs",{recursive:true});
const licenses = read("LICENSE")+"\n"+read("node_modules/lucide/LICENSE");
fs.writeFileSync("docs/index.html",html+"\n<!--\n"+licenses+"\n-->\n");
for (const file of ["docs/LICENSE.txt","dsh/LICENSE","workbuddy/LICENSE","workbuddy/skills/xiaogit/LICENSE"]) fs.copyFileSync("LICENSE",file);
fs.copyFileSync("node_modules/lucide/LICENSE","docs/lucide-LICENSE.txt");

fs.copyFileSync("docs/index.html","workbuddy/skills/xiaogit/xiaogit.html");
fs.copyFileSync("docs/lucide-LICENSE.txt","workbuddy/skills/xiaogit/lucide-LICENSE.txt");
const notice = html.split('<h2 id="noticeTitle">')[1].split('<div class="prefs" id="firstChoices">')[0]
  .replace(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g, "[$2]($1)")
  .replace(/<[^>]*>/g, "").split("\n").map(line => line.trim()).filter(Boolean);
fs.writeFileSync("NOTICE.md", "# "+notice.join("\n\n")+"\n");
