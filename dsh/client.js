window.__ModuleLoader__.load({
  id: "dsh-xiaogit",
  factory(require) {
    const h = require("react").createElement;
    const url = "https://bigww41.github.io/xiaogit/";
    function Panel() {
      return h("div", {style:{display:"flex", flexDirection:"column", height:"100%", minHeight:0, width:"100%"}},
        h("a", {href:url, target:"_blank", rel:"noopener noreferrer", style:{padding:"6px 14px", fontSize:12, alignSelf:"flex-end"}}, "在浏览器打开小Git书 ↗"),
        h("iframe", {title:"小Git书", src:url, referrerPolicy:"no-referrer",
          sandbox:"allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads",
          style:{border:0, width:"100%", flex:1, minHeight:"65vh"}}));
    }
    function Icon({size=16}={}) {
      return h("svg",{width:size,height:size,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:2},
        h("path",{d:"M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15"}));
    }
    return {
      inject:["slots"],
      apply(ctx) {
        ctx.slots.inject("main", () => ctx.slots.register({name:"main", key:"xiaogit"},Panel));
        ctx.slots.inject("sidebar.panellist", () => ctx.slots.register({
          name:"sidebar.panellist", id:"xiaogit", order:21, label:"小Git书"
        },Icon));
      }
    };
  }
});
