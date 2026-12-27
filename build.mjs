import fs from "node:fs";
const read = path => fs.readFileSync(path, "utf8");
const script = `
${read("github.mjs")}
globalThis.xiaogitStandalone = async url => {
  if (url === "/data.json") return ${read("public/data.json")};
  if (url === "/status") return {ready:false};
  const {pathname, searchParams} = new URL(url,"https://localhost");
  return github(pathname, searchParams);
};
${read("public/app.js")}
`;
const html = read("public/index.html")
  .replace(/<link rel="stylesheet" href="\/(reader|extras)\.css" \/>/g,(_,n)=>'<style>'+read('public/'+n+'.css')+'</style>')
  .replace(/<script src="\/(md|purify|format|account|research|reader)\.js"><\/script>/g,(_,n)=>{
    const asset = n==='md'?'node_modules/markdown-it/dist/browser/markdown-it.umd.min.js':n==='purify'?'node_modules/dompurify/dist/purify.min.js':'public/'+n+'.js';
    return '<script>'+read(asset).replaceAll('</script','<\\/script')+'</script>';
  })
  .replace('<link rel="stylesheet" href="/style.css" />',()=>'<style>'+read("public/style.css")+'</style>')
  .replace('<script src="/icons.js"></script>',()=>'<script>'+read("node_modules/lucide/dist/umd/lucide.min.js")+'</script>')
  .replace('<script type="module" src="/app.js"></script>',()=>'<script type="module">'+script.replaceAll('</script','<\\/script')+'</script>');
fs.mkdirSync("docs",{recursive:true});
const licenses = [read('LICENSE'),...['lucide','markdown-it','dompurify','entities','linkify-it','mdurl','argparse','uc.micro','punycode.js'].flatMap(n=>fs.readdirSync('node_modules/'+n).filter(file=>file.startsWith('LICENSE')).map(file=>n+'\n'+read('node_modules/'+n+'/'+file)))].join('\n');
fs.writeFileSync("docs/index.html",html+"\n<!--\n"+licenses+"\n-->\n");
for (const file of ["docs/LICENSE.txt","dsh/LICENSE","workbuddy/LICENSE","workbuddy/skills/xiaogit/LICENSE"]) fs.copyFileSync("LICENSE",file);
fs.copyFileSync("node_modules/lucide/LICENSE","docs/lucide-LICENSE.txt");

fs.copyFileSync("docs/index.html","workbuddy/skills/xiaogit/xiaogit.html");
fs.copyFileSync("docs/lucide-LICENSE.txt","workbuddy/skills/xiaogit/lucide-LICENSE.txt");
const notice = html.split('<h2 id="noticeTitle">')[1].split('<div class="prefs" id="firstChoices">')[0]
  .replace(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g, "[$2]($1)")
  .replace(/<[^>]*>/g, "").split("\n").map(line => line.trim()).filter(Boolean);
fs.writeFileSync("NOTICE.md", "# "+notice.join("\n\n")+"\n");
