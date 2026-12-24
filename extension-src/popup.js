const $ = selector => document.querySelector(selector);
$("#version").textContent = "v" + chrome.runtime.getManifest().version;

const hints = new Map([
  ["等待自由选课", "已连接教务系统。请进入「自由选课」，等待课程表加载。"],
  ["准备就绪", "已连接自由选课，可在侧边栏管理待选班次。"],
  ["监控中", "正在按顺序查询课程。请保持选课标签页打开。"],
  ["正在提交", "正在等待教务系统确认，请勿重复提交。"],
  ["等待验证码", "请在教务系统填写验证码，手动提交当前班次。"],
  ["请核对结果", "请先核对已选课程和在途提交，再决定是否继续。"],
  ["已暂停", "请在侧边栏查看提示，确认后可继续监控。"],
  ["已停止", "监控已停止，待选计划已保留。"],
  ["处理完成", "待选队列已清空。请在侧边栏查看处理记录。"]
]);

let previous;
function display(state, hint, data) {
  const view = [state, hint, data?.count, data?.round].join("|");
  if (previous === view) return;
  previous = view;
  const title = $("#status");
  title.textContent = state;
  title.dataset.tone = !data ? "idle" :
    ["等待自由选课", "已暂停", "请核对结果", "等待验证码"].includes(state) ? "wait" : "ok";
  $("#hint").textContent = hint;
  $("#show").hidden = !data;
  $("#summary").hidden = !data || state === "等待自由选课";
  if (data) {
    $("#remaining").textContent = "待选 " + data.count + " 个班次";
    $("#round").textContent = data.round ? "第 " + data.round + " 轮" : "尚未查询";
  }
}

// 固定到用户点击图标时的标签页，避免切换标签后误操作另一份计划。
const currentTab = chrome.tabs.query({ active: true, currentWindow: true }).then(tabs => tabs[0]?.id);
let revision = 0;
let opening = false;
async function refresh(type) {
  if (opening) return;
  opening = type === "open";
  const request = ++revision;
  try {
    const id = await currentTab;
    const data = await chrome.tabs.sendMessage(id, { type }, { frameId: 0 });
    if (request !== revision) return;
    if (!hints.has(data?.state) || (type === "open" && !data.visible)) {
      display("请刷新教务页面", "侧边栏尚未加载。刷新页面后，请重新点击扩展图标。");
      return;
    }
    if (type === "open") return window.close();
    display(data.state, hints.get(data.state), data);
  } catch {
    if (request !== revision) return;
    display("当前标签页未连接", "请在 zhjw.scu.edu.cn 或 xk.scu.edu.cn 打开助手。若已进入教务系统，请检查扩展的网站访问权限并刷新页面。");
  } finally {
    if (request === revision) opening = false;
  }
}
$("#show").onclick = () => refresh("open");
refresh("status");
setInterval(() => refresh("status"), 1000);
