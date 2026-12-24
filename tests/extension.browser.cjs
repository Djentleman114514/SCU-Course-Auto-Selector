// 可选浏览器回归测试。使用临时用户配置和内存页面，拦截全部网络请求。
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const { writeFileSync } = require("node:fs");
const toolbar = require("./toolbar.cjs");
const dir = path.resolve(__dirname, "../dist/SCU-Course-Assistant");
const url = "https://zhjw.scu.edu.cn/student/courseSelect/test";
const A = "105267020", B = "104563030";
const fixture = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<style>body { padding:32px;font:16px sans-serif;background:#f1f4f7 } iframe {border:none;background:white;width:65%;height:500px}</style>
<h2>自由选课 · 离线模拟</h2><div id="yzm_area" style="display:none"><input id="submitCode"></div>
<script>
const handlers = new Set();
function jq(doc) {
  return {
    on(name,fn) {handlers.add({name,fn,doc})},
    off(namespace) {for(const h of handlers) if(h.doc===doc&&h.name.endsWith(namespace))handlers.delete(h)}
  }
}
jq.fn={jquery:"mock"};
window.jQuery=jq;
function fire(doc,type,...args) {
  for(const h of [...handlers]) if(h.doc===doc&&h.name.split(".")[0]===type)h.fn({},...args)
}
window.queries=[];window.submitted=[];
window.showCourses=()=>{
  const frame=document.createElement("iframe");
  frame.id="ifra";
  document.body.append(frame);
  const d=frame.contentDocument;
  frame.contentWindow.jQuery=jq;
  d.body.innerHTML='<style>body{padding:20px;font:14px sans-serif} td {padding:12px;border-bottom:1px solid #eee}</style><input id="kch"><button id="queryButton">查询</button><label><input checked type="checkbox">有课余量的课程</label><table><tbody id="xirxkxkbody"></tbody></table>';
  function render(codes) {
    const body=d.querySelector("tbody");
    body.replaceChildren();
    for(const kch of codes) {
      const kcm=kch==="${A}"?"计算机网络":"大学英语";
      const kxh=kch==="${A}"?"02":"01";
      const row=body.insertRow();
      row.innerHTML='<td><input type="checkbox" name="kcId"></td><td>'+kch+'</td><td>'+kcm+'</td><td>'+kxh+' 班</td>';
      row.querySelector("input").value=JSON.stringify({kch,kxh,kcm,bkskyl:window.seats ?? 1,skxq:1,skjc:1,cxjc:2,zcsm:"1-16周"});
    }
  }
  render(["${A}","${B}"]);
  d.querySelector("button").onclick=()=>{
    const kch=d.querySelector("#kch").value;
    queries.push(kch);
    const xhr={status:200}, req={url:"/query",data:{kch}};
    fire(d,"ajaxSend",xhr,req);
    const hidden=window.seats===0 && d.querySelector("label input").checked;
    render(hidden ? [] : [kch]);
    fire(d,"ajaxSuccess",xhr,req,{success:!hidden});
    fire(d,"ajaxComplete",xhr,req);
  };
  window.tijiao=()=>{
    const value=d.querySelector('[name="kcId"]:checked').value;
    submitted.push(JSON.parse(value));
    const xhr={status:200}, req={url:"/student/courseSelect/selectCourse/checkInputCodeAndSubmit",data:value};
    fire(document,"ajaxSend",xhr,req);
    if(!window.hold)fire(document,"ajaxSuccess",xhr,req,{result:window.result||"ok"});
  };
};
</script></html>`;

async function run(channel) {
  const ctx = await chromium.launchPersistentContext("", {
    channel, headless: true, viewport: {width: 1280, height: 858},
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging", "--disable-background-networking",
      "--disable-sync", "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    const cdp = await ctx.browser().newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", { path: dir });
    const outside = "https://example.invalid/";
    await ctx.route(/^https?:/, route => [url, outside].includes(route.request().url()) ?
      route.fulfill({ contentType: "text/html; charset=utf-8", body: fixture }) : route.abort());
    const page = ctx.pages()[0] || await ctx.newPage();
    await page.bringToFront();
    page.setDefaultTimeout(16000);
    const errors = [];
    page.on("pageerror", error => { errors.push(error); console.error(error); });
    const panel = page.locator("#scu-course-assistant");
    // 直接用鼠标点击元素中心。无头 Edge 在后台可能暂停 requestAnimationFrame。
    const press = async target => {
      await target.waitFor();
      const box = await target.boundingBox();
      assert.ok(box?.width && box.height);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    };
    const click = id => press(panel.locator("#" + id));
    const fill = async (selector, value) => {
      const input = panel.locator(selector);
      await press(input);
      await input.evaluate(element => element.select());
      await page.keyboard.insertText(value);
    };
    const frame = page.frameLocator("#ifra");
    const addFirst = async () => {
      const button = frame.locator("[data-scu-add]").first();
      await press(button);
      await panel.locator(".item").first().waitFor();
    };
    const body = () => page.evaluate(() => window.showCourses());
    const state = text => panel.locator("#state").filter({hasText:text}).waitFor({ timeout: 26000 });
    const count = () => page.evaluate(() => [queries.length, submitted.length]);
    const screenshot = async name => {
      if (!process.env.SCU_PREVIEW || channel !== "chrome") return;
      const box = await panel.boundingBox();
      writeFileSync(path.join(process.env.SCU_PREVIEW, name + ".png"), await page.screenshot({
        clip: { x: box.x-16, y: box.y-16, width: box.width+32, height: box.height+32 }
      }));
    };
    const popup = () => toolbar(cdp, id, page.url());
    await page.goto(outside);
    let menu = await popup();
    await menu.wait("当前标签页未连接");
    assert.equal(await menu.visible(), false);
    await menu.close();
    await page.goto(url);
    assert.equal(await panel.count(), 0);
    menu = await popup();
    await menu.wait("等待自由选课");
    await menu.close(true);
    await panel.locator("#waiting").waitFor();
    assert.equal(await panel.locator("#run").isVisible(), false);
    menu = await popup();
    await menu.wait("等待自由选课");
    await body();
    await menu.wait("准备就绪");
    await menu.close();
    await panel.waitFor();
    await screenshot("idle");
    await addFirst();
    assert.equal(await frame.locator('[name="kcId"]:checked').count(), 0);
    await click("mode");
    await fill("textarea", `${A} 02\n${B}`);
    await click("add");
    assert.match(await panel.locator("#error").textContent(), /已在/);
    await fill("textarea", `${A} 01\n${B}`);
    await click("add");
    await click("mode");
    await press(panel.locator('button[title="上移"]').nth(1));
    assert.match(await panel.locator(".item").first().textContent(), /01 班/);
    await press(panel.locator('button[title="下移"]').first());
    await screenshot("plan");
    await click("collapse");
    menu = await popup();
    await menu.wait("待选 3 个班次");
    if (process.env.SCU_PREVIEW && channel === "chrome") await menu.screenshot();
    await menu.close(true);
    await panel.locator("aside").waitFor();
    assert.deepEqual(await count(), [0,0]);
    await page.reload();
    await body();
    await panel.waitFor();
    assert.equal(await panel.locator(".item").count(), 3);
    assert.deepEqual(await count(), [0,0]);
    await click("run");
    await page.waitForFunction(() => queries.length > 0, null, { polling: 50 });
    await click("run");
    await state("已暂停");
    await click("collapse");
    menu = await popup();
    await menu.wait("已暂停");
    await menu.close(true);
    await state("已暂停");
    assert.deepEqual(await count(), [1,0]);
    await click("run");
    menu = await popup();
    await menu.wait("监控中");
    await menu.close();
    await state("处理完成");
    assert.deepEqual(await count(), [3,1]);
    await click("history");
    assert.deepEqual(await panel.locator(".success, .reason").allTextContents(), ["选中成功","同课移除","时间冲突"]);
    await screenshot("done");
    page.once("dialog", d => d.accept());
    await click("reset");
    await page.evaluate(() => {
      document.getElementById("yzm_area").style.display="block";
      window.seats = 0;
    });
    const filter = frame.locator("label input");
    await filter.check();
    await fill("#number", A);
    await fill("#section", "02");
    await click("add");
    await click("run");
    await page.waitForFunction(() => queries.length === 4, null, { polling: 50 });
    assert.equal(await filter.isChecked(), false);
    assert.deepEqual(await count(), [4,1]);
    await page.evaluate(() => { window.seats = 1; });
    await state("等待验证码");
    menu = await popup();
    await menu.wait("等待验证码");
    await menu.close(true);
    assert.deepEqual(await count(), [5,1]);
    await page.evaluate(() => { document.getElementById("submitCode").value="1234"; window.tijiao(); });
    await state("处理完成");
    assert.deepEqual(await count(), [5,2]);
    page.once("dialog", d => d.accept());
    await click("reset");
    await page.evaluate(() => { window.hold = true; });
    await addFirst();
    await click("run");
    await state("正在提交");
    await page.reload();
    await body();
    await state("请核对结果");
    let asked = false;
    page.once("dialog", d => { asked = true; return d.dismiss(); });
    await click("run");
    assert.ok(asked);
    assert.deepEqual(await count(), [0,0]);
    await page.setViewportSize({width: 375, height: 520});
    assert.ok(await panel.locator("#run").isVisible());
    await page.evaluate(() => document.querySelector("iframe").remove());
    await panel.waitFor({state:"hidden"});
    assert.deepEqual(errors, []);
    console.log(channel,ctx.browser().version(),"通过");
  } finally { await ctx.close(); }
}
(async () => {
  const results = await Promise.allSettled(["chrome", "msedge"].map(run));
  for (const result of results) if (result.status === "rejected") {
    console.error(result.reason);
    process.exitCode = 1;
  }
})();
