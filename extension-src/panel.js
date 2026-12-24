// 与监控核心一起打包到 MAIN 的私有作用域，避免在教务系统注册全局命令。
if (window !== top || document.getElementById("scu-course-assistant")) return;

const paths = {
  cap: "M2 9l10-5 10 5-10 5z M6 12v5l6 3 6-3v-5 M22 9v7",
  close: "M6 6l12 12M6 18 18 6", collapse: "M5 12h14",
  plus: "M12 5v14M5 12h14", play: "M7 4l13 8-13 8z",
  pause: "M8 5v14M16 5v14", stop: "M5 5h14v14H5z",
  up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6",
  list: "M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1",
  pulse: "M2 12h5l3-8 4 16 3-8h5",
  reset: "M3 5v6h6M3 11a9 9 0 1 1 2 7",
  info: "M12 11v5M12 7.5v.2 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0"
};
const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const host = document.createElement("div");
host.id = "scu-course-assistant";
const root = host.attachShadow({ mode: "open" });
const $ = selector => root.querySelector(selector);
const sheet = new CSSStyleSheet();
sheet.replaceSync(panelCSS);
root.adoptedStyleSheets = [sheet];
// 只有静态模板和内置图标使用 HTML。页面数据和日志均作为纯文本加入。
root.innerHTML = `
<button id="open" hidden>${icon("cap")}<span>选课助手</span></button>
<aside aria-label="川大选课助手">
  <header>
    <div class="line"><span class="logo">${icon("cap")}</span><h1>川大选课助手</h1>
      <button id="collapse" title="收起侧边栏，保持当前运行状态" aria-label="收起">${icon("collapse")}</button>
    </div>
    <div class="line status"><span id="state" role="status"></span><span id="round"></span></div>
  </header>
  <section id="waiting" hidden>
    <h2>请进入「自由选课」</h2>
    <p>登录教务系统后，进入自由选课页面，将课程类别设为「全部」。识别到课程表后，这里会自动显示待选计划。</p>
    <small>如果已经进入，请等课程表加载完成，或刷新页面后重试。</small>
  </section>
  <div id="body">
    <div id="notice" role="alert" hidden></div>
    <section>
      <div class="line tabs">
        <button id="plan">待选 <b>0</b></button><button id="history">处理记录 <b>0</b></button>
        <button id="reset" title="清空待选及已选时段">${icon("reset")}重置</button>
      </div>
      <div id="items"></div>
      <div id="editor">
        <div class="line"><h2>添加课程</h2><button id="mode">${icon("list")}<span>批量导入</span></button></div>
        <form>
          <div id="single">
            <label>课程号<input id="number" inputmode="numeric" placeholder="如 105267020" autocomplete="off"></label>
            <label>课序号<input id="section" inputmode="numeric" placeholder="任意班次" autocomplete="off"></label>
          </div>
          <label hidden id="multi">每行一门，课序号可省略<textarea rows="3" placeholder="105267020 02&#10;105267020 01&#10;104563030"></textarea></label>
          <button id="add">${icon("plus")}加入待选</button>
        </form>
        <div id="error" role="alert"></div>
      </div>
    </section>
    <section id="activity">
      <div class="line"><h2>${icon("pulse")}运行日志</h2><button id="clear">清除</button></div>
      <div id="logs" role="log"></div>
    </section>
  </div>
  <footer>
    <div class="hint">${icon("info")}<span>请将课程类别设为「全部」。开始后，符合条件的班次将自动提交。</span></div>
    <div class="line"><button id="run"></button><button id="stop">${icon("stop")}停止</button></div>
  </footer>
</aside>`;

const make = (tag, text, cls) => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const label = c => c.kch + (c.kxh ? " · " + c.kxh + " 班" : " · 任意班次");
const key = c => c.kch + "_" + (c.kxh || "");
let history = false;
let monitor;
let lastView;
let lastStatus;
let warning = "";
let currentBody;
let pausedByUser = false;
let dragIndex = null;
const names = new Map();

function log(kind, ...parts) {
  const text = parts.map(p => p?.message || String(p)).join(" ").trim()
    .replace(/^[🔎✅🛑▶️↩=\s]+|=+$/gu, "").trim()
    .replaceAll("基础选课流程", "监控").replace("基础监控", "查询");
  const line = make("div", "", kind);
  line.append(make("time", new Date().toTimeString().slice(0, 8)), make("span", text));
  const logs = $("#logs");
  logs.prepend(line);
  if (logs.children.length > 100) logs.lastChild.remove();
}

function notify(message) {
  warning = message.replace("调用 resumeCourseMonitor()", "点击「继续监控」");
  log("warn", warning);
  toggle(false);
  $("#body").scrollTop = 0;
  render();
}
function toggle(collapsed) {
  $("aside").hidden = collapsed;
  $("#open").hidden = !collapsed;
}
$("#collapse").onclick = () => toggle(true);
$("#open").onclick = () => toggle(false);
$("#clear").onclick = () => $("#logs").replaceChildren();
$("#mode").onclick = () => {
  const batch = $("#multi").hidden;
  $("#single").hidden = batch;
  $("#multi").hidden = !batch;
  $("#mode span").textContent = batch ? "单门添加" : "批量导入";
  $("#error").textContent = "";
  $(batch ? "textarea" : "#number").focus();
};
$("#plan").onclick = () => { history = false; render(); };
$("#history").onclick = () => { history = true; render(); };

function editable(s) {
  return (s.stopped || s.paused) && !["sending", "sent"].includes(s.phase);
}
function edit(next) {
  if (!monitor.edit(next)) return false;
  $("#error").textContent = "";
  history = false;
  warning = "";
  render();
  return true;
}
function add(entries) {
  const s = monitor.status();
  if (!editable(s)) return false;
  history = false;
  toggle(false);
  render();
  const next = [...s.courses];
  const seen = new Set(next.map(key));
  for (const [index, item] of entries.entries()) {
    let error;
    if (!item) error = "第 " + (index + 1) + " 行格式不正确，请填写数字课程号和可选课序号。";
    else if (seen.has(key(item))) error = label(item) + " 已在待选列表中。";
    else if (s.completed.some(c => c.reason === "selected" && c.kch === item.kch)) {
      error = item.kch + " 已选中。如已手动退课，请先重置记录。";
    }
    if (error) {
      $("#error").textContent = error;
      $("#error").scrollIntoView({ block: "nearest" });
      return false;
    }
    seen.add(key(item));
    next.push(item);
  }
  if (!edit(next)) return false;
  $("#items").scrollTop = $("#items").scrollHeight;
  log("normal", "已添加 " + entries.length + " 个待选班次");
  return true;
}
$("form").onsubmit = event => {
  event.preventDefault();
  const batch = !$("#multi").hidden;
  let entries;
  if (batch) {
    entries = $("textarea").value.trim().split(/\n/).filter(line => line.trim()).map(line => {
      const m = /^(\d+)(?:[\s,，_]+(\d+))?$/.exec(line.trim());
      return m && { kch: m[1], kxh: m[2] };
    });
    if (!entries.length) entries.push(null);
  } else {
    const kch = $("#number").value.trim(), kxh = $("#section").value.trim();
    entries = [/^\d+$/.test(kch) && /^\d*$/.test(kxh) ? { kch, kxh } : null];
  }
  if (add(entries)) {
    if (batch) $("textarea").value = "";
    else $("#number").value = $("#section").value = "";
    $(batch ? "textarea" : "#number").focus();
  }
};

function reorder(from, to) {
  const next = [...monitor.status().courses];
  const [item] = next.splice(from, 1);
  if (to !== null) next.splice(to, 0, item);
  edit(next);
}
function renderItems(s, canEdit) {
  const list = $("#items");
  list.replaceChildren();
  const entries = history ? s.completed : s.courses;
  if (!entries.length) {
    list.append(make("div", history ? "选中和移除的班次会显示在这里" :
      "在课程表点击「加入待选」，或在下方添加", "empty"));
    return;
  }
  entries.forEach((c, i) => {
    const row = make("div", "", "item");
    const detail = make("div", "", "detail");
    detail.append(make("strong", names.get(c.kch) || c.kch),
      make("small", names.has(c.kch) ? label(c) : c.kxh ? c.kxh + " 班" : "任意班次"));
    row.append(make("span", String(i + 1).padStart(2, "0"), "rank"), detail);
    if (history) {
      row.append(make("span", { selected: "选中成功", conflict: "时间冲突", sameCourse: "同课移除" }[c.reason],
        c.reason === "selected" ? "success" : "reason"));
    } else if (canEdit) {
      for (const [action, title, to] of [["up", "上移", i - 1], ["down", "下移", i + 1], ["close", "移除", null]]) {
        const button = make("button", "");
        button.innerHTML = icon(action);
        button.title = title;
        button.setAttribute("aria-label", title + label(c));
        button.disabled = to < 0 || to >= entries.length;
        button.onclick = () => reorder(i, to);
        row.append(button);
      }
      row.draggable = true;
      row.ondragstart = e => { dragIndex = i; e.dataTransfer.effectAllowed = "move"; };
      row.ondragover = e => {
        if (dragIndex === null) return;
        e.preventDefault();
        row.classList.add("over");
      };
      row.ondragleave = () => row.classList.remove("over");
      row.ondragend = () => { dragIndex = null; };
      row.ondrop = e => {
        e.preventDefault();
        row.classList.remove("over");
        if (dragIndex !== null && dragIndex !== i) reorder(dragIndex, i);
        dragIndex = null;
      };
    }
    list.append(row);
  });
  if (!history && entries.length > 1) list.append(make("small", "从上到下依次查询，同一课程只选一个班次。", "order"));
}

$("#run").onclick = () => {
  const s = monitor.status();
  if (!editable(s)) {
    pausedByUser = true;
    monitor.stop();
  } else {
    if (!getContext()) return notify("请先返回自由选课页面。");
    if (window.__scuCourseMonitor) return notify("检测到旧版脚本，请停用油猴选课脚本并刷新页面。");
    const previous = warning;
    warning = "";
    monitor.resume();
    const next = monitor.status();
    if (next.stopped || next.paused) warning ||= previous;
    else {
      pausedByUser = false;
      history = false;
    }
  }
  render();
};
$("#stop").onclick = () => {
  pausedByUser = false;
  monitor.stop();
  render();
};
$("#reset").onclick = () => {
  const cautions = monitor.status().verify ? "请先核对待确认的提交结果。已发出的请求无法撤销。\n" : "";
  if (!window.confirm(cautions + "清空待选、处理记录和已选时段？这不会退选学校系统中的课程。")) return;
  monitor.reset();
  warning = "";
  pausedByUser = history = false;
  $("#error").textContent = "";
  $("form").reset();
  log("normal", "已清空计划和记录");
  render();
};

function render() {
  const s = monitor.status();
  lastStatus = s;
  const canEdit = editable(s);
  const waiting = ["sending", "sent"].includes(s.phase);
  const done = !s.courses.length && s.completed.length;
  const paused = s.paused || pausedByUser;
  const state = waiting ? "正在提交" : s.phase === "manual" && !s.stopped ? "等待验证码" :
    s.verify ? "请核对结果" : done ? "处理完成" : !canEdit ? "监控中" :
    paused ? "已暂停" : s.round ? "已停止" : "准备就绪";
  const view = [s.courses, s.completed, canEdit, history];
  if (!lastView || view.some((v, i) => v !== lastView[i]) || lastView.count !== s.completed.length) {
    renderItems(s, canEdit);
    lastView = view;
    lastView.count = s.completed.length;
  }
  $("#plan b").textContent = s.courses.length;
  $("#history b").textContent = s.completed.length;
  $("#plan").setAttribute("aria-pressed", !history);
  $("#history").setAttribute("aria-pressed", history);
  $("#editor").hidden = history || !canEdit;
  $("#reset").disabled = !canEdit || (!s.courses.length && !s.completed.length);
  $("#state").textContent = state;
  $("#open span").textContent = state === "准备就绪" ? "选课助手" : state;
  $("#round").textContent = s.round ? "第 " + s.round + " 轮" : "自由选课";
  const info = s.verify && !waiting && (s.stopped || s.phase !== "manual")
    ? s.verify + " 结果待确认。请先核对已选课程，避免重复提交。" : "";
  if (waiting || (!canEdit && !s.paused)) warning = "";
  const notice = s.stopped && info ? info : warning || info;
  $("#notice").hidden = !notice;
  $("#notice").textContent = notice;
  $("#notice").classList.toggle("ok", Boolean(done));
  const action = !canEdit ? "暂停监控" : paused || s.verify ? "继续监控" : "开始监控";
  if ($("#run").textContent !== action) $("#run").innerHTML = icon(canEdit ? "play" : "pause") + action;
  $("#run").disabled = !s.courses.length || waiting;
  $("#stop").disabled = s.stopped && !pausedByUser;
  $("#stop").title = waiting ? "停止无法撤销已发出的提交" : "保留待选计划";
  syncButtons(s, canEdit);
}

// 仅添加按钮，不勾选、不改写学校的表格数据。表格被替换后重新绑定。
const rowButtons = new Map();
function syncButtons(s, canEdit) {
  const queued = new Set(s.courses.map(key));
  for (const [button, entry] of rowButtons) {
    if (!button.isConnected || !currentBody?.contains(button)) { rowButtons.delete(button); continue; }
    const included = queued.has(key(entry));
    const text = included ? "已加入" : "＋ 加入待选";
    if (button.textContent !== text) button.textContent = text;
    if (button.disabled !== (included || !canEdit)) {
      button.disabled = included || !canEdit;
      button.style.opacity = button.disabled ? ".55" : "1";
    }
  }
}
function attachRows() {
  if (!currentBody) return;
  for (const box of currentBody.querySelectorAll('input[type="checkbox"][name="kcId"]')) {
    const cell = box.closest("td");
    if (!cell) continue;
    const existing = cell.querySelector("[data-scu-add]");
    if (existing && rowButtons.get(existing)?.box === box && rowButtons.get(existing).value === box.value) continue;
    existing?.remove();
    let data;
    try { data = JSON.parse(box.value); } catch { continue; }
    if (!/^\d+$/.test(data?.kch) || !/^\d+$/.test(data?.kxh)) continue;
    const entry = { kch: String(data.kch), kxh: String(data.kxh) };
    if (typeof data.kcm === "string" && data.kcm && names.get(entry.kch) !== data.kcm) {
      names.set(entry.kch, data.kcm);
      lastView = null;
    }
    const button = box.ownerDocument.createElement("button");
    button.type = "button";
    button.dataset.scuAdd = "";
    button.title = label(entry);
    button.style.cssText = "font:12px/22px sans-serif;white-space:nowrap;margin:2px 4px;padding:0 6px;border:1px solid #afd8ca;border-radius:5px;background:#ecf8f1;color:#155749;cursor:pointer";
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      if (!box.isConnected || rowButtons.get(button)?.value !== box.value) {
        attachRows();
        return;
      }
      add([entry]);
    };
    cell.append(button);
    rowButtons.set(button, { ...entry, box, value: box.value });
  }
  render();
}
const rows = new MutationObserver(changes => {
  if (changes.some(change => !change.target.closest?.("[data-scu-add]"))) attachRows();
});
function connect(open = false) {
  const body = getContext()?.tbody;
  if (!body && !open && !currentBody) return;
  if (!host.isConnected) document.body.append(host);
  if (body && !monitor) {
    monitor = createCourseMonitor({
      console: { log: (...args) => log("normal", ...args), warn: (...args) => log("warn", ...args),
        error: (...args) => log("warn", ...args) },
      alert: notify
    });
    log("normal", monitor.status().courses.length ? "已恢复待选计划，等待手动开始" : "已连接自由选课页面");
  }
  if (currentBody !== body) {
    rows.disconnect();
    for (const button of rowButtons.keys()) button.remove();
    rowButtons.clear();
    currentBody = body;
    if (body) {
      rows.observe(body, { childList: true, subtree: true, attributeFilter: ["value"] });
      attachRows();
    } else {
      monitor.stop();
      toggle(true);
    }
  }
  if (host.hidden !== (!body && !open)) host.hidden = !body && !open;
  if (open) toggle(false);
  if ($("#waiting").hidden !== Boolean(body)) {
    $("#waiting").hidden = Boolean(body);
    $("#body").hidden = $("footer").hidden = !body;
  }
  if (!body) {
    lastStatus = null;
    $("#state").textContent = $("#open span").textContent = "等待自由选课";
    $("#round").textContent = "";
    return;
  }
  const s = monitor.status();
  if (!lastStatus || Object.keys(s).some(k => s[k] !== lastStatus[k])) render();
}
// 工具栏仅可展开面板，查询与提交仍须由用户在侧边栏启动。
document.addEventListener("scu-assistant:open", () => connect(true));
connect();
setInterval(connect, 800);
