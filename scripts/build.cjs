// 无需安装依赖。将用户脚本中的同一份核心与侧边栏封装到一个私有作用域。
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const src = path.join(root, "extension-src");
const read = file => fs.readFileSync(file, "utf8");

function monitorCore() {
  const script = read(path.join(root, "scu-course-monitor.user.js"));
  const core = script.split("// ==MonitorCore==")[1]?.split("// ==/MonitorCore==")[0];
  if (!core || !script.includes("// ==/MonitorCore==")) throw Error("找不到选课核心");
  return core;
}

function bundle() {
  const css = read(path.join(src, "panel.css"));
  const panel = read(path.join(src, "panel.js"));
  return `(() => {
  "use strict";
  const panelCSS = ${JSON.stringify(css)};
  ${monitorCore()}
  ${panel}
})();\n`;
}

if (require.main === module) {
  const out = path.join(root, "dist", "SCU-Course-Assistant");
  fs.mkdirSync(out, { recursive: true });
  for (const file of ["manifest.json", "popup.html", "popup.js", "bridge.js", "安装说明.txt"]) {
    fs.copyFileSync(path.join(src, file), path.join(out, file));
  }
  fs.cpSync(path.join(src, "icons"), path.join(out, "icons"), { recursive: true });
  fs.writeFileSync(path.join(out, "assistant.js"), bundle());
  fs.copyFileSync(path.join(root, "LICENSE"), path.join(out, "LICENSE"));
  console.log(out);
}
module.exports = { bundle, monitorCore };
