// 仅隔离环境接收扩展消息。只读取侧边栏的状态和计数，不传递课程内容。
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !["status", "open"].includes(message?.type)) return;
  if (message.type === "open") document.dispatchEvent(new Event("scu-assistant:open"));
  const host = document.getElementById("scu-course-assistant");
  const panel = host?.shadowRoot;
  const text = selector => panel?.querySelector(selector)?.textContent || "";
  const connected = !!panel && !host.hidden && panel.querySelector("#waiting")?.hidden === true;
  reply({
    state: connected ? text("#state") : "等待自由选课",
    count: connected ? Number(text("#plan b")) : 0,
    round: connected ? Number(text("#round").match(/\d+/)?.[0] || 0) : 0,
    visible: !!panel && !host.hidden && panel.querySelector("aside")?.hidden === false
  });
});
