// 工具栏弹窗有独立的调试目标，Playwright 不会将其列为普通标签页。
const { setTimeout: delay } = require("node:timers/promises");
const { writeFileSync } = require("node:fs");
const path = require("node:path");

async function until(read, label, timeout = 5000) {
  const end = Date.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await delay(100);
  } while (Date.now() < end);
  throw Error("等待超时：" + label);
}

module.exports = async function toolbar(cdp, id, tabUrl) {
  const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
  const tab = targetInfos.find(t => t.url === tabUrl);
  await cdp.send("Extensions.triggerAction", { id, targetId: tab.targetId });
  const findPopup = async () => (await cdp.send("Target.getTargets")).targetInfos
    .find(t => t.url === "chrome-extension://" + id + "/popup.html");
  const { targetId } = await until(findPopup, "打开工具栏弹窗");
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: false });
  let sequence = 0;
  function send(method, params) {
    const key = ++sequence;
    return new Promise((resolve, reject) => {
      function finish(error, value) {
        clearTimeout(timer);
        cdp.off("Target.receivedMessageFromTarget", receive);
        if (error) reject(error);
        else resolve(value);
      }
      function receive(event) {
        if (event.sessionId !== sessionId) return;
        const msg = JSON.parse(event.message);
        if (msg.id === key) finish(msg.error && Error(msg.error.message), msg.result);
      }
      const timer = setTimeout(() => finish(Error(method + " 超时")), 5000);
      cdp.on("Target.receivedMessageFromTarget", receive);
      cdp.send("Target.sendMessageToTarget", {
        sessionId, message: JSON.stringify({ id: key, method, params })
      }).catch(finish);
    });
  }
  const evaluate = async expression => (await send("Runtime.evaluate", { expression })).result.value;
  return {
    wait: text => until(async () => (await evaluate("document.body?.innerText"))?.includes(text), text),
    visible: () => evaluate("!document.getElementById('show').hidden"),
    async close(expand = false) {
      await evaluate(expand ? "document.getElementById('show').click()" : "window.close()");
      await until(async () => !(await findPopup()), "关闭工具栏弹窗");
    },
    async screenshot() {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(path.join(process.env.SCU_PREVIEW, "toolbar.png"), Buffer.from(data, "base64"));
    }
  };
};
