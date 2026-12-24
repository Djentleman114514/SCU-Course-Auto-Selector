// 运行仓库内的用户脚本或扩展核心。时间、DOM、jQuery 事件和存储均在内存中模拟。
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const source = readFileSync(join(__dirname, "../scu-course-monitor.user.js"), "utf8");
const A = "111111111", B = "222222222";
const submitURL = "/student/courseSelect/selectCourse/checkInputCodeAndSubmit";

function section(kch, kxh = "01", bkskyl = 1, disabled = false) {
  return { kch, kxh, bkskyl, disabled, skxq: kch === A ? 1 : 2, skjc: 1, cxjc: 2, zcsm: "1-16周" };
}

function setup({
  targets = [A, ""], list = k => [section(k)], captcha = false,
  queryMode = "normal", queryRequest = k => ({ url: "/query", data: "kch=" + k }),
  renderDelay = 0, submitInFrame = false, availableOnly = false, store = new Map(), sidebar = false
} = {}) {
  const timers = new Map(), events = new Set();
  const queries = [], submissions = [], alerts = [];
  let time = 0, sequence = 0, rows = [];

  function setTimeout(fn, delay = 0) {
    timers.set(++sequence, { fn, at: time + delay });
    return sequence;
  }

  async function advance(ms) {
    const end = time + ms;
    for (let i = 0; i < 1000; i++) {
      // 每个计时器之间让 vm 内的 Promise 链执行完毕。
      await new Promise(resolve => setImmediate(resolve));
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) {
        time = end;
        return;
      }
      const [id, timer] = next;
      timers.delete(id);
      time = timer.at;
      timer.fn();
    }
    throw Error("计时器未收敛");
  }

  const jq = doc => ({
    on(name, fn) { events.add({ doc, name, fn }); },
    off(name) {
      for (const h of events) {
        if (h.doc === doc && (name.startsWith(".") ? h.name.endsWith(name) : h.name === name)) {
          events.delete(h);
        }
      }
    }
  });
  jq.fn = { jquery: "mock" };
  function emit(doc, name, ...args) {
    for (const h of [...events]) {
      if (doc === h.doc && h.name.split(".")[0] === name) h.fn({}, ...args);
    }
  }

  const input = { value: "", focus() {}, dispatchEvent() {} };
  const filter = {
    name: "available", innerText: "有课余量的课程", checked: availableOnly,
    click() { this.checked = !this.checked; }
  };
  const boxes = () => rows.map(row => row.box);
  const checked = () => boxes().filter(b => b.checked);
  function render(data) {
    rows = data.map(({ disabled, ...s }, i) => {
      const box = {
        id: "row" + i, name: "kcId", checked: false, disabled, value: JSON.stringify(s),
        get isConnected() { return boxes().includes(this); },
        click() { if (!this.disabled) this.checked = !this.checked; }
      };
      return { box, style: {}, scrollIntoView() {}, querySelector: () => box };
    });
  }

  const button = { click() {
    const k = input.value;
    queries.push(k);
    if (queryMode === "noRequest") return;
    const req = queryRequest(k);
    const xhr = {
      status: queryMode === "429" ? 429 : 200,
      responseText: queryMode === "login" ? "<title>登录</title>" : "{}",
      abort() { this.aborted = true; }
    };
    emit(doc, "ajaxSend", xhr, req);
    if (queryMode === "timeout") return;
    setTimeout(() => {
      if (xhr.aborted) return;
      if (["normal", "error", "errorText"].includes(queryMode)) {
        if (renderDelay) setTimeout(() => render(list(k)), renderDelay);
        else render(list(k));
      }
      if (queryMode === "parsererror" || xhr.status >= 400) {
        emit(doc, "ajaxError", xhr, req, "error");
      } else if (queryMode !== "completeOnly") {
        const data = { error: { success: false }, errorText: '{"result":"error"}' }[queryMode];
        emit(doc, "ajaxSuccess", xhr, req, data ?? {});
      }
      emit(doc, "ajaxComplete", xhr, req);
    }, 10);
  } };
  const tbody = {
    querySelectorAll: s => s === "tr" ? rows : boxes(),
    contains: el => rows.includes(el) || boxes().includes(el)
  };
  const doc = {
    baseURI: "https://test.invalid/selection/",
    getElementById: id => ({ queryButton: button, kch: input, xirxkxkbody: tbody })[id]
      || boxes().find(b => b.id === id),
    querySelectorAll: s => s.includes(":checked") ? checked() : [filter, ...boxes()]
  };
  const frame = { contentDocument: doc, contentWindow: { jQuery: jq } };
  const parent = {
    baseURI: doc.baseURI,
    getElementById(id) {
      if (id === "ifra") return frame;
      if (id === "yzm_area" && captcha) return {};
    },
    createElement: () => ({ style: {}, addEventListener() {} }),
    body: { appendChild() {} }
  };

  function send(data = checked().map(b => b.value).join(","), url = submitURL) {
    const req = { url, data };
    const xhr = { status: 0 };
    const selection = checked().map(b => {
      const { kch, kxh } = JSON.parse(b.value);
      return kch + "_" + kxh;
    });
    const sub = { xhr, req, selection, doc: submitInFrame ? doc : parent };
    submissions.push(sub);
    emit(sub.doc, "ajaxSend", xhr, req);
    return sub;
  }

  function respond(sub, result = "ok", status = 200, payload = { result }) {
    const { xhr, req } = sub;
    xhr.status = status;
    if (status === 200) emit(sub.doc, "ajaxSuccess", xhr, req, payload);
    else emit(sub.doc, "ajaxError", xhr, req, "error");
    emit(sub.doc, "ajaxComplete", xhr, req);
  }

  const win = {
    Date: class extends Date { static now() { return time; } },
    Event, URL, URLSearchParams, setTimeout, clearTimeout: id => timers.delete(id),
    document: parent, jQuery: jq,
    sessionStorage: {
      getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)
    },
    getComputedStyle: () => ({ display: "block" }),
    prompt: () => targets.shift() ?? null, confirm: () => true, alert: s => alerts.push(s),
    console: { log() {}, warn() {}, error() {} }, tijiao: send
  };
  win.window = win.top = win;
  const monitor = sidebar
    ? vm.runInNewContext(require("../scripts/build.cjs").monitorCore() +
      "\ncreateCourseMonitor({ console, alert });", win)
    : vm.runInNewContext(source, win, { filename: "scu-course-monitor.user.js" });
  return {
    monitor, win, queries, submissions, alerts, advance, respond, send, render, boxes, input, filter, store,
    showCaptcha() { captcha = true; },
    status: () => sidebar ? monitor.status() : win.courseMonitorStatus(),
    saved: () => JSON.parse([...store.values()][0] || "{}").courses || []
  };
}
module.exports = { A, B, section, setup };
