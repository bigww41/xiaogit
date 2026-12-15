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
  .replace('<link rel="stylesheet" href="/style.css" />',()=>'<style>'+read("public/style.css")+'</style>')
  .replace('<script src="/icons.js"></script>',()=>'<script>'+read("node_modules/lucide/dist/umd/lucide.min.js")+'</script>')
  .replace('<script type="module" src="/app.js"></script>',()=>'<script type="module">'+script.replaceAll('</script','<\\/script')+'</script>');
fs.mkdirSync("docs",{recursive:true});
fs.writeFileSync("docs/index.html",html);
fs.copyFileSync("node_modules/lucide/LICENSE","docs/lucide-LICENSE.txt");

fs.copyFileSync("docs/index.html","workbuddy/skills/xiaogit/xiaogit.html");
fs.copyFileSync("docs/lucide-LICENSE.txt","workbuddy/skills/xiaogit/lucide-LICENSE.txt");
