// ==UserScript==
// @name         SCU Course Monitor - Basic Flow
// @namespace    scu-course-monitor
// @version      1.2.1
// @description  四川大学自由选课监控，按课序号选择班次，选中后排除同课及冲突班次
// @match        https://*.scu.edu.cn/*
// @grant        none
// ==/UserScript==

// ============================================================================
// 用户课程配置：不需要填写课程号，也不需要修改本区内容。
//
// 运行后，脚本会用弹窗逐门询问课程号。输入一门后按 Enter 继续输入下一门；
// 留空或点击“取消”后，脚本按输入顺序开始监控。
//
// 成功选到一门课后，脚本会自动保存剩余课程。回到自由选课页面重新运行脚本，
// 即可继续监控，无需重新输入。
// 同一课程号的多个课序号互为备选。选中后只排除与实际选中班次冲突的时段。
// ============================================================================
(() => {
"use strict";
// ==MonitorCore==
const SCU_COURSE_MONITOR_CONFIG = {
  queryMinInterval: 1800,
  queryStartTimeout: 3000,
  queryResponseTimeout: 15000,
  roundWaitTime: 5000,
  beforeSubmitWaitTime: 400,
  submitResponseTimeout: 15000
};

// 选课窗口可能在进入自由选课后才加载，也可能在查询之间被替换。
function getContext() {
  const parent = top.document;
  const frames = new Set([parent.getElementById("ifra"), parent.getElementById("iframe-xk"),
    ...(parent.querySelectorAll?.("iframe") || [])]);
  for (const frame of frames) {
    const doc = frame?.contentDocument;
    const input = doc?.getElementById("kch");
    const queryButton = doc?.getElementById("queryButton");
    const tbody = doc?.getElementById("xirxkxkbody");
    if (input && queryButton && tbody) {
      return { doc, win: frame.contentWindow, input, queryButton, tbody };
    }
  }
  return null;
}

function createCourseMonitor(panel) {
  const { console, alert } = panel || window;
  if (!panel) {
    try {
      window.__scuCourseMonitor?.stop?.();
    } catch (_) {}
  }

  const CONFIG = SCU_COURSE_MONITOR_CONFIG;
  const SUBMIT_URL_KEY = "/student/courseSelect/selectCourse/checkInputCodeAndSubmit";
  const STORAGE_KEY = "scu_basic_course_flow_remaining_v1";
  const RESET_BUTTON_ID = "scu-course-monitor-reset-button";
  const formatTarget = target => target.kxh ? `${target.kch}_${target.kxh}` : target.kch;
  const collectCourses = () => {
    const collected = [];
    let number = 1;

    while (true) {
      const input = window.prompt(
        `请输入第 ${number} 门课程的课程号（例如 105267020）。\n` +
        "输入后按 Enter 继续添加下一门；留空或点击取消后开始监控。\n\n" +
        `当前已输入：${collected.map(formatTarget).join("、") || "无"}`
      );
      if (input === null || input.trim() === "") break;

      const kch = input.trim();
      if (!/^\d+$/.test(kch)) {
        alert("请输入纯数字的课程号（例如 105267020）。");
        continue;
      }
      const sequenceInput = window.prompt(
        `课程号 ${kch} 的课序号（可选，例如 01）。\n留空或取消表示接受任意班次。\n可重复输入同一课程号添加其他备选班次，选中一个后其余班次退出队列。`
      );
      const kxh = sequenceInput === null ? "" : sequenceInput.trim();
      if (kxh && !/^\d+$/.test(kxh)) {
        alert("课序号应为纯数字（例如 01）；请重新输入这门课程。");
        continue;
      }
      const target = kxh ? { kch, kxh } : { kch };
      if (collected.some(item => item.kch === kch && (item.kxh || "") === kxh)) {
        alert(`课程 ${formatTarget(target)} 已输入，无需重复添加。`);
        continue;
      }
      collected.push(target);
      number += 1;
    }

    return collected;
  };
  const normalizeCourses = values => Array.isArray(values) ? values
    .map(value => typeof value === "string" ? { kch: value } : value)
    .map(value => ({ kch: String(value?.kch || "").trim(), kxh: String(value?.kxh || "").trim() }))
    .filter(value => /^\d+$/.test(value.kch) && (!value.kxh || /^\d+$/.test(value.kxh)))
    .map(value => value.kxh ? value : { kch: value.kch }) : [];
  const loadProgress = () => {
    try {
      const raw = top.sessionStorage.getItem(STORAGE_KEY);
      const parsed = raw && JSON.parse(raw);
      return {
        courses: normalizeCourses(parsed?.courses || parsed?.courseNumbers),
        completed: Array.isArray(parsed?.completed) ? parsed.completed : [],
        verify: typeof parsed?.verify === "string" ? parsed.verify : ""
      };
    } catch (_) {
      return { courses: [], completed: [] };
    }
  };
  const saveCourses = courses => {
    try {
      if (courses.length === 0) {
        top.sessionStorage.removeItem(STORAGE_KEY);
      } else {
        top.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
          courses,
          completed,
          verify,
          updatedAt: new Date().toISOString()
        }));
      }
    } catch (error) {
      console.warn("剩余课程保存失败：", error);
    }
  };
  const { courses: savedCourses, completed: savedCompleted, verify: savedVerify } = loadProgress();
  let verify = savedVerify || "";
  const continueSavedCourses = savedCourses.length > 0 && (Boolean(panel) || window.confirm(
    `检测到上次未完成的课程：\n${savedCourses.map(formatTarget).join("、")}\n\n` +
    "点击“确定”继续监控这些课程；点击“取消”重新输入课程号。"
  ));
  if (!panel && continueSavedCourses && verify && !window.confirm(
    `请先核对 ${verify} 尚未选中且没有提交在途，再确认继续。`
  )) return;
  if (!panel) verify = "";
  let courses = panel || continueSavedCourses ? savedCourses : collectCourses();
  let completed = continueSavedCourses ? savedCompleted : [];
  // 仅缓存班次的时间，不保存网页节点或余量。每次提交仍以本次查询为准。
  const catalog = new Map();
  const selected = () => completed.filter(item => item.reason === "selected");
  const needsSchedule = () => selected().length > 0 || new Set(courses.map(item => item.kch)).size > 1;
  const state = {
    stopped: Boolean(panel),
    roundRunning: false,
    submitInProgress: false,
    manualPause: false,
    roundNumber: 0,
    timer: null,
    submitTimer: null,
    activeQuery: null,
    pending: null,
    revision: 0
  };
  const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  if (!panel && courses.length === 0) {
    if (savedCourses.length > 0 && !continueSavedCourses) {
      saveCourses([]);
    }
    console.error("未输入课程号，脚本未启动。");
    return;
  }

  if (!panel) saveCourses(courses);

  const findAvailableOnlyCheckbox = doc => {
    const boxes = [...doc.querySelectorAll('input[type="checkbox"]')]
      .filter(checkbox => checkbox.name !== "kcId");
    const matches = node => /有课?余量的课程/.test((node.innerText || node.textContent || "").replace(/\s+/g, ""));
    const labeled = boxes.find(box => [...(box.labels || [])].some(matches));
    if (labeled) return labeled;
    // 未关联 label 时，从最近的文字容器开始找，避免误点同一行的其他筛选框。
    for (const box of boxes) {
      let node = box;
      for (let level = 0; level < 5 && node; level++, node = node.parentElement) {
        if (node !== box && node.querySelectorAll('input[type="checkbox"]').length > 1) break;
        if (matches(node)) return box;
      }
    }
  };

  const disableAvailabilityFilter = async doc => {
    const checkbox = findAvailableOnlyCheckbox(doc);
    if (!checkbox) throw new Error("未找到“有课余量的课程”筛选框。");
    // 单门蹲守也要查到满员班次，否则页面可能直接返回查询失败。
    if (!checkbox.checked) return;
    console.log("关闭余量筛选，包含暂时满员的班次。");
    checkbox.click();
    await sleep(600);
    if (findAvailableOnlyCheckbox(doc)?.checked !== false) {
      throw new Error("无法确认“有课余量的课程”筛选已关闭。");
    }
  };

  const setInputValue = (input, value) => {
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const createQueryError = (message, status = 0) => {
    const error = new Error(message);
    error.isCourseQueryError = true;
    error.status = status;
    return error;
  };

  const getAjaxEventTargets = context => {
    const targets = [];
    const addTarget = (win, doc) => {
      const jq = win?.jQuery || win?.$;
      if (!jq || typeof jq !== "function" || !jq.fn?.jquery || !doc) return;
      if (targets.some(item => item.doc === doc && item.jq === jq)) return;
      targets.push({ jq, doc, eventTarget: jq(doc) });
    };
    addTarget(context.win, context.doc);
    addTarget(top, top.document);
    return targets;
  };

  // 保留重复参数，避免只取第一个值而误认含多个目标的请求。
  const readRequest = (settings, doc) => {
    try {
      if (!settings?.url) return null;
      const url = new URL(settings.url, doc.baseURI);
      if (url.origin !== new URL(doc.baseURI).origin) return null;
      let data = settings.data;
      if (typeof data === "string") {
        const body = data.trimStart();
        data = body.startsWith("[") || body.startsWith("{") ? JSON.parse(body) : new URLSearchParams(body);
      }
      if (Array.isArray(data)) {
        if (data.length !== 1) return null;
        data = data[0];
      }
      const entries = [...url.searchParams];
      if (data) entries.push(...(typeof data.entries === "function" ? data.entries() : Object.entries(data)));
      const values = key => entries.filter(([name]) => name === key).map(([, value]) => value);
      return { path: url.pathname, values };
    } catch (_) {
      return null;
    }
  };

  const matchesId = (value, expected) =>
    (typeof value === "string" || typeof value === "number") && String(value) === expected;

  const matchesSubmission = (request, candidate) => {
    const ids = request.values("kcId");
    const numbers = request.values("kch");
    const sections = request.values("kxh");
    if (ids.length) {
      if (ids.length !== 1 || numbers.length || sections.length) return false;
      try {
        const item = typeof ids[0] === "string" ? JSON.parse(ids[0]) : ids[0];
        return matchesId(item?.kch, candidate.kch) && matchesId(item?.kxh, candidate.kxh);
      } catch (_) { return false; }
    }
    return numbers.length === 1 && sections.length === 1 &&
      matchesId(numbers[0], candidate.kch) && matchesId(sections[0], candidate.kxh);
  };

  const readPayload = data => {
    if (typeof data !== "string") return data;
    try { return JSON.parse(data); } catch (_) { return null; }
  };

  let queryPath = null;

  const waitForQueryResponse = (context, course) => new Promise((resolve, reject) => {
    if (state.activeQuery) {
      reject(createQueryError(`上一项查询仍未结束：${state.activeQuery.target}`));
      return;
    }

    const ajaxTargets = getAjaxEventTargets(context);
    if (ajaxTargets.length === 0) {
      reject(createQueryError("未找到页面 jQuery，无法等待真实查询结果。"));
      return;
    }

    const namespace = `.scuCourseQueryWait${Date.now()}`;
    let request = null;
    let startTimer = null;
    let responseTimer = null;
    let settled = false;

    const cleanup = () => {
      if (startTimer) clearTimeout(startTimer);
      if (responseTimer) clearTimeout(responseTimer);
      for (const { eventTarget } of ajaxTargets) eventTarget.off(namespace);
      state.activeQuery = null;
    };
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(value);
    };
    const describeHttpFailure = status => {
      if (status === 401) return "查询返回 401，登录状态可能已经失效。";
      if (status === 403) return "查询返回 403，服务器拒绝了本次请求。";
      if (status === 429) return "查询返回 429，请求可能过于频繁。";
      if (status >= 500) return `查询返回 ${status}，服务器暂时不可用。`;
      return `查询请求失败（HTTP ${status || "未知"}）。`;
    };

    state.activeQuery = {
      target: formatTarget(course),
      cancel() {
        finish(createQueryError("本次查询已取消。"));
        try { request?.xhr.abort?.(); } catch (_) {}
      }
    };
    for (const { eventTarget, doc } of ajaxTargets) {
      eventTarget.on(`ajaxSend${namespace}`, (_event, xhr, settings) => {
        const parsed = readRequest(settings, doc);
        if (!parsed || parsed.path.endsWith(SUBMIT_URL_KEY) || (queryPath && parsed.path !== queryPath)) return;
        const numbers = parsed.values("kch");
        if (numbers.length !== 1 || !matchesId(numbers[0], course.kch)) return;
        if (request) {
          if (request.xhr !== xhr) finish(createQueryError("同时捕获到多个匹配的查询，无法确认结果。"));
          return;
        }
        request = {
          xhr, settings, path: parsed.path, success: false,
          previous: new Set(context.tbody.querySelectorAll('input[name="kcId"]'))
        };
        state.activeQuery.xhr = xhr;
        if (startTimer) clearTimeout(startTimer);
        responseTimer = setTimeout(() => {
          const timedOutXhr = request?.xhr;
          finish(createQueryError(
            `查询 ${formatTarget(course)} 超过 ${CONFIG.queryResponseTimeout / 1000} 秒仍未完成。`
          ));
          try { timedOutXhr?.abort?.(); } catch (_) {}
        }, CONFIG.queryResponseTimeout);
      });

      eventTarget.on(`ajaxError${namespace}`, (_event, xhr) => {
        if (request?.xhr !== xhr) return;
        finish(createQueryError(xhr.status === 200 ? "课程查询响应解析失败。" :
          describeHttpFailure(xhr.status), xhr.status));
      });
      eventTarget.on(`ajaxSuccess${namespace}`, (_event, xhr, _settings, data) => {
        if (request?.xhr !== xhr) return;
        const payload = readPayload(data);
        if (payload?.success === false || payload?.error || payload?.result === false ||
            (typeof payload?.result === "string" && /^(error|fail|failed|false)$/i.test(payload.result))) {
          finish(createQueryError("页面返回查询失败。"));
          return;
        }
        request.success = true;
      });
      eventTarget.on(`ajaxComplete${namespace}`, (_event, xhr) => {
        if (!request || xhr !== request.xhr) return;
        const status = Number(xhr.status) || 0;
        const responseUrl = String(xhr.responseURL || request.settings?.url || "");
        const responseText = String(xhr.responseText || "");
        if (/\/login(?:[/?#]|$)|authserver/i.test(responseUrl) ||
            /<title[^>]*>[^<]*(?:登录|login)/i.test(responseText)) {
          finish(createQueryError("查询响应跳转到了登录页面，登录状态可能已经失效。", status));
        } else if (status < 200 || status >= 300) {
          finish(createQueryError(describeHttpFailure(status), status));
        } else if (!request.success) {
          finish(createQueryError("未能确认查询成功。"));
        } else {
          finish(null, request);
        }
      });
    }

    startTimer = setTimeout(() => {
      finish(createQueryError(
        `点击查询后 ${CONFIG.queryStartTimeout / 1000} 秒内未捕获到页面 AJAX 请求。`
      ));
    }, CONFIG.queryStartTimeout);
    try {
      context.queryButton.click();
    } catch (error) {
      finish(createQueryError(`无法触发课程查询：${error.message || error}`));
    }
  });

  const parseWeeks = data => {
    // skzc 从第 1 周起逐位表示是否上课。没有可用位串时解析周次说明。
    const mask = String(data.skzc ?? "").trim();
    if (/^[01]+$/.test(mask) && mask.includes("1")) {
      return [...mask].flatMap((bit, index) => bit === "1" ? [index + 1] : []);
    }
    const text = String(data.zcsm ?? "").replace(/[\s第周()（）]/g, "");
    const weeks = new Set();
    for (const part of text.split(/[,，、;；]/)) {
      const match = /^(\d+)(?:[-~～至—](\d+))?([单双])?$/.exec(part);
      if (!match) return null;
      const start = Number(match[1]);
      const end = Number(match[2] || match[1]);
      if (start < 1 || end < start || end > 53) return null;
      for (let week = start; week <= end; week++) {
        if (!match[3] || week % 2 === (match[3] === "单" ? 1 : 0)) weeks.add(week);
      }
    }
    return weeks.size ? [...weeks] : null;
  };

  const parseSlot = data => {
    const day = Number(data.skxq);
    const start = Number(data.skjc);
    const count = Number(data.cxjc);
    if (![day, start, count].every(Number.isSafeInteger) ||
        day < 1 || day > 7 || start < 1 || count < 1) return null;
    return { day, start, end: start + count - 1, weeks: parseWeeks(data) };
  };

  // 只和已选班次直接比较，不通过未选的中间课程传递冲突。
  const scheduleStatus = slots => {
    let unknown = !slots.length || slots.some(slot => !slot);
    for (const { slots: occupied } of selected()) {
      if (!occupied?.length) unknown = true;
      for (const a of slots) {
        for (const b of occupied || []) {
          if (!a || !b) {
            unknown = true;
            continue;
          }
          if (a.day !== b.day || a.end < b.start || b.end < a.start) continue;
          if (!a.weeks || !b.weeks) unknown = true;
          else if (a.weeks.some(week => b.weeks.includes(week))) return "conflict";
        }
      }
    }
    return unknown ? "unknown" : "free";
  };

  const updateQueue = pending => {
    if (pending) {
      const { kch, kxh, slots } = pending.candidate;
      completed.push({ kch, kxh, slots, reason: "selected" });
    }
    const previousLength = courses.length;
    courses = courses.filter(course => {
      if (course === pending?.course) return false;
      const sameCourse = selected().some(item => item.kch === course.kch);
      const sections = (catalog.get(course.kch) || []).filter(item => !course.kxh || item.kxh === course.kxh);
      if (!sameCourse && (!sections.length || !sections.every(item => scheduleStatus(item.slots) === "conflict"))) {
        return true;
      }
      completed.push({ ...course, reason: sameCourse ? "sameCourse" : "conflict" });
      console.log("已完成并移出队列", formatTarget(course), sameCourse ? "同一课程已选中" : "与已选班次时间冲突");
      return false;
    });
    if (pending || courses.length !== previousLength) saveCourses(courses);
    if (!courses.length) state.stopped = true;
  };

  const parseCourseRow = row => {
    const checkbox = row.querySelector('input[type="checkbox"][name="kcId"]');
    if (!checkbox?.value) return null;
    try {
      const data = JSON.parse(checkbox.value);
      if (!data.kch || !data.kxh) return null;
      return {
        row,
        checkbox,
        kch: String(data.kch),
        kxh: String(data.kxh),
        name: data.kcm || "未命名课程",
        slot: parseSlot(data),
        availableSeats: Number(data.bkskyl)
      };
    } catch (error) {
      console.warn("无法解析课程行数据：", error);
      return null;
    }
  };

  const readSections = tbody => {
    const rows = [...tbody.querySelectorAll("tr")].map(parseCourseRow).filter(Boolean);
    const schedules = new Map();
    for (const { kch, kxh, slot } of rows) {
      const key = kch + "_" + kxh;
      if (!schedules.has(key)) schedules.set(key, []);
      schedules.get(key).push(slot);
    }
    return rows.map(item => ({ ...item, slots: schedules.get(formatTarget(item)) }));
  };

  const clearSubmitTimer = () => {
    if (state.submitTimer) clearTimeout(state.submitTimer);
    state.submitTimer = null;
  };

  const uncheckPending = () => {
    if (!state.pending?.checkedByScript) return;
    const { checkbox, row, kch, kxh } = state.pending.candidate;
    const current = parseCourseRow(row);
    if (checkbox.isConnected && checkbox.checked && current?.checkbox === checkbox &&
        current.kch === kch && current.kxh === kxh) {
      checkbox.click();
      console.log(`↩️ 已取消勾选：${state.pending.target}`);
    }
  };

  const scheduleNextRound = delay => {
    if (state.stopped || state.roundRunning || state.submitInProgress || state.manualPause) return;
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      runRound().catch(error => {
        console.error("监控异常：", error);
      });
    }, delay);
  };

  const captchaIsMissing = () => {
    const area = top.document.getElementById("yzm_area");
    const input = top.document.getElementById("submitCode");
    const required = area && top.getComputedStyle(area).display !== "none";
    return required && !input?.value.trim();
  };

  const selectionMatches = candidate => {
    const context = getContext();
    const { checkbox, row } = candidate;
    if (!context || context.input.value !== candidate.kch || !checkbox.isConnected ||
        !context.tbody.contains(row) || checkbox.disabled) return false;
    const checked = context.doc.querySelectorAll('input[type="checkbox"][name="kcId"]:checked');
    if (checked.length !== 1 || checked[0] !== checkbox) return false;
    const current = readSections(context.tbody).find(item => item.checkbox === checkbox);
    return current?.row === row && current.kch === candidate.kch &&
      current.kxh === candidate.kxh && Number.isFinite(current.availableSeats) && current.availableSeats > 0 &&
      JSON.stringify(current.slots) === JSON.stringify(candidate.slots);
  };

  const pauseSubmission = (message, phase = "unknown") => {
    clearSubmitTimer();
    state.pending.phase = phase;
    if (panel && ["unknown", "manual"].includes(phase)) {
      verify = state.pending.target;
      saveCourses(courses);
    }
    state.manualPause = true;
    state.submitInProgress = false;
    const warning = phase === "unknown" ? "\n请先核对已选课程。确认未选中后才可调用 resumeCourseMonitor()。" : "";
    alert(`${state.pending.target} 已暂停。\n${message}${warning}`);
  };

  const startSubmitTimer = pending => {
    clearSubmitTimer();
    state.submitTimer = setTimeout(() => {
      if (state.pending === pending) pauseSubmission("提交超时，结果尚未确认。");
    }, CONFIG.submitResponseTimeout);
  };

  const finishSubmission = (pending, data) => {
    const payload = readPayload(data);
    const result = payload?.result;
    // 只有明确的余量不足才可重试。身份、冲突、限流和未知响应均交给用户核实。
    const full = ["课余量不足", "余量不足", "选课人数已满"].includes(result);
    if (result === "ok" && (payload.success === false || payload.error)) {
      pauseSubmission("服务器返回的提交状态互相矛盾。");
      return;
    }
    if (result !== "ok" && !full) {
      pauseSubmission(typeof result === "string" && result ? result : "无法确认提交结果。");
      return;
    }
    clearSubmitTimer();
    verify = "";
    if (full && panel) saveCourses(courses);
    if (!full) {
      updateQueue(pending);
      console.log(`✅ 选课成功：${pending.target} ${pending.name}`);
    }
    if (courses.length) uncheckPending();
    state.pending = null;
    state.submitInProgress = false;
    state.manualPause = false;
    if (courses.length) {
      scheduleNextRound(full ? 3000 : CONFIG.roundWaitTime);
    } else {
      state.stopped = true;
      alert(`选课成功：\n${pending.target} ${pending.name}\n\n已无待选目标，同课备选和冲突目标已移出队列。`);
    }
  };

  const submitNamespace = ".scuBasicCourseFlow";
  let submitTargets = [];
  const removeAjaxHooks = () => {
    for (const { eventTarget } of submitTargets) eventTarget.off(submitNamespace);
    submitTargets = [];
  };

  const installAjaxHooks = () => {
    removeAjaxHooks();
    submitTargets = getAjaxEventTargets(getContext() || {});
    if (!submitTargets.length) throw new Error("未找到页面 jQuery，无法确认提交结果。");

    const ownsResponse = xhr => {
      const pending = state.pending;
      return !state.stopped && pending?.revision === state.revision &&
        pending.phase === "sent" && pending.xhr === xhr;
    };

    for (const { eventTarget, doc } of submitTargets) {
      eventTarget.on(`ajaxSend${submitNamespace}`, (_event, xhr, settings) => {
        const pending = state.pending;
        if (state.stopped || pending?.revision !== state.revision || pending.phase === "unknown") return;
        const request = readRequest(settings, doc);
        if (!request?.path.endsWith(SUBMIT_URL_KEY) || pending.xhr === xhr) return;
        if (!["sending", "manual"].includes(pending.phase) ||
            !matchesSubmission(request, pending.candidate) || !selectionMatches(pending.candidate)) {
          pauseSubmission("捕获到无法与当前班次唯一对应的提交请求。");
          return;
        }
        pending.xhr = xhr;
        pending.phase = "sent";
        state.submitInProgress = true;
        startSubmitTimer(pending);
      });
      eventTarget.on(`ajaxSuccess${submitNamespace}`, (_event, xhr, _settings, data) => {
        if (!ownsResponse(xhr)) return;
        if (!(xhr.status >= 200 && xhr.status < 300)) {
          pauseSubmission("提交返回异常状态。");
          return;
        }
        finishSubmission(state.pending, data);
      });
      eventTarget.on(`ajaxError${submitNamespace}`, (_event, xhr) => {
        if (ownsResponse(xhr)) pauseSubmission(`提交请求异常（HTTP ${xhr.status || "未知"}）。`);
      });
    }
  };

  async function selectAndSubmit(candidate, course, revision) {
    if (state.stopped || state.submitInProgress || state.manualPause || revision !== state.revision) return;
    const context = getContext();
    if (!context) throw new Error("提交前未找到课程列表。");
    const checked = [...context.doc.querySelectorAll('input[type="checkbox"][name="kcId"]:checked')];
    if (checked.some(checkbox => checkbox !== candidate.checkbox)) {
      state.manualPause = true;
      alert("检测到页面上已有其他课程被勾选。为避免误提交，脚本已暂停。");
      return;
    }
    // iframe 可能在两轮间重新加载，勾选前重新绑定当前文档。
    installAjaxHooks();
    const pending = {
      candidate, course, revision, xhr: null, phase: "preparing",
      target: `${candidate.kch}_${candidate.kxh}`, name: candidate.name,
      checkedByScript: !candidate.checkbox.checked
    };
    state.pending = pending;
    const preparing = () => !state.stopped && revision === state.revision &&
      state.pending === pending && pending.phase === "preparing";
    if (pending.checkedByScript) candidate.checkbox.click();
    await sleep(250);
    if (!preparing()) return;
    if (!selectionMatches(candidate)) {
      pauseSubmission("自动勾选状态异常，未提交。", "blocked");
      return;
    }
    candidate.row.style.backgroundColor = "yellow";
    candidate.row.scrollIntoView({ behavior: "smooth", block: "center" });
    if (!captchaIsMissing()) {
      state.submitInProgress = true;
      await sleep(CONFIG.beforeSubmitWaitTime);
    }
    if (!preparing()) return;
    if (!selectionMatches(candidate)) {
      pauseSubmission("提交前课程、余量或勾选状态发生变化，未提交。", "blocked");
      return;
    }
    if (captchaIsMissing()) {
      pauseSubmission("请填写验证码后手动提交当前班次，脚本将核对提交结果。", "manual");
      return;
    }
    if (typeof top.tijiao !== "function") {
      pauseSubmission("未找到页面的提交函数 tijiao()，未提交。", "blocked");
      return;
    }

    // 先启用超时保护，以覆盖同步响应和页面未真正发出请求两种情况。
    pending.phase = "sending";
    if (panel) {
      verify = pending.target;
      saveCourses(courses);
    }
    startSubmitTimer(pending);
    try {
      top.tijiao();
    } catch (error) {
      if (state.pending === pending) pauseSubmission(`调用提交函数失败：${error.message || error}`);
    }
  }

  const queryAvailableCandidates = async (course, revision) => {
    const doc = getContext()?.doc;
    if (!doc) throw new Error("找不到课程号输入框、查询按钮或课程列表。");
    await disableAvailabilityFilter(doc);
    if (state.stopped || revision !== state.revision) return [];
    const context = getContext();
    if (context?.doc !== doc) throw new Error("查询前选课页面发生变化。");
    console.log(`🔎 查询 ${formatTarget(course)}…`);
    setInputValue(context.input, course.kch);
    const queryStartedAt = Date.now();
    const request = await waitForQueryResponse(context, course);
    await sleep(0);
    const minimumWaitRemaining = CONFIG.queryMinInterval - (Date.now() - queryStartedAt);
    if (minimumWaitRemaining > 0) await sleep(minimumWaitRemaining);

    // 页面可能在 ajaxComplete 后才替换表格。旧节点即使课程号相同也不能用于提交。
    const deadline = Date.now() + CONFIG.queryStartTimeout;
    while (!state.stopped && revision === state.revision) {
      const current = getContext();
      if (current?.doc !== context.doc || current.input.value !== course.kch) {
        throw new Error("查询期间页面或课程号发生变化。");
      }
      if (findAvailableOnlyCheckbox(current.doc)?.checked !== false) {
        throw new Error("余量筛选发生变化，无法确认全部班次。");
      }
      const boxes = [...current.tbody.querySelectorAll('input[name="kcId"]')];
      if (!boxes.length) {
        catalog.delete(course.kch);
        return [];
      }
      if (!boxes.some(box => request.previous.has(box))) {
        const sections = readSections(current.tbody);
        if (sections.length !== boxes.length || sections.some(item =>
          item.kch !== course.kch || !Number.isFinite(item.availableSeats))) {
          throw new Error("无法确认表格中的课程号或余量。");
        }
        // 首次由查询按钮、精确参数及刷新后的课程行确认路径，后续只接受该路径。
        queryPath = request.path;
        const checkTime = needsSchedule();
        if (checkTime) {
          catalog.set(course.kch, sections.map(({ kxh, slots }) => ({ kxh, slots })));
          updateQueue();
          if (!courses.includes(course)) return [];
        }
        const candidates = sections.filter(item => item.availableSeats > 0 &&
          (!course.kxh || item.kxh === course.kxh) && (!checkTime || scheduleStatus(item.slots) === "free"));
        if (checkTime && sections.some(item => scheduleStatus(item.slots) === "unknown")) {
          console.warn("无法核对部分班次时间，保留待选但跳过这些班次。", formatTarget(course));
        }
        console.log(`${formatTarget(course)}：符合条件的班次 ${candidates.length} 个。`);
        return candidates;
      }
      if (Date.now() >= deadline) throw new Error("未能确认课程表已刷新。");
      await sleep(100);
    }
    return [];
  };

  async function runRound() {
    if (state.stopped || state.roundRunning || state.submitInProgress || state.manualPause) return;
    const revision = state.revision;
    state.roundRunning = true;
    state.roundNumber += 1;
    try {
      console.log(`\n========== 第 ${state.roundNumber} 轮基础监控 ==========`);
      for (const course of courses) {
        if (state.stopped || state.manualPause || revision !== state.revision) return;
        if (!courses.includes(course)) continue;
        const candidates = await queryAvailableCandidates(course, revision);
        if (!courses.length && revision === state.revision) {
          alert("剩余目标均与已选班次冲突，已移出队列并停止监控。");
          return;
        }
        if (state.stopped || revision !== state.revision) return;
        const candidate = candidates.find(item => !item.checkbox.disabled);
        if (candidate) {
          await selectAndSubmit(candidate, course, revision);
          return;
        }
      }
      console.log("本轮未发现目标课程余量。\n");
    } catch (error) {
      if (!state.stopped && revision === state.revision) {
        state.submitInProgress = false;
        state.manualPause = true;
        console.error("查询流程已暂停：", error);
        alert(
          `查询流程已暂停：\n${error.message || error}\n\n` +
          "请检查网络、登录状态和页面提示；确认后可调用 resumeCourseMonitor()。"
        );
      }
    } finally {
      state.roundRunning = false;
      if (!state.stopped && !state.submitInProgress && !state.manualPause) {
        scheduleNextRound(CONFIG.roundWaitTime);
      }
    }
  }

  const stopMonitor = () => {
    state.stopped = true;
    state.revision += 1;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    state.activeQuery?.cancel();
    clearSubmitTimer();
    removeAjaxHooks();
    if (["sending", "sent"].includes(state.pending?.phase)) {
      state.pending.phase = "unknown";
      state.manualPause = true;
    }
    if (panel && state.pending?.phase === "preparing") {
      uncheckPending();
      state.pending = null;
    }
    state.submitInProgress = false;
    console.log("🛑 已停止基础选课流程。");
  };

  const resumeMonitor = () => {
    if (state.submitInProgress || (!state.manualPause && !state.stopped) || !courses.length) return;
    const retryTarget = verify || (["unknown", "manual"].includes(state.pending?.phase) && state.pending.target);
    if (retryTarget && !window.confirm(
      `请先核对已选课程。确认 ${retryTarget} 尚未选中且没有提交在途，才可继续重试。\n已选中或结果不明时请取消。`
    )) return;
    try {
      installAjaxHooks();
    } catch (error) {
      alert(`无法恢复选课流程：${error.message}`);
      return;
    }
    if (panel) {
      verify = "";
      saveCourses(courses);
    }
    state.revision += 1;
    uncheckPending();
    clearSubmitTimer();
    state.pending = null;
    state.submitInProgress = false;
    state.manualPause = false;
    state.stopped = false;
    console.log(panel && !state.roundNumber ? "已开始监控。" : "▶️ 已恢复基础选课流程。");
    scheduleNextRound(0);
  };

  const resetCourseMonitorProgress = () => {
    try {
      top.sessionStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    stopMonitor();
    if (panel) {
      uncheckPending();
      state.pending = null;
      state.manualPause = false;
      state.roundNumber = 0;
      verify = "";
    }
    completed = [];
    courses = [];
    catalog.clear();
    if (!panel) alert("已清空保存的剩余课程。请重新运行脚本并输入新的课程号。");
  };

  const reselectCourses = () => {
    if (state.submitInProgress) {
      alert("正在等待提交结果，请在结果明确后再重新选择课程。");
      return;
    }

    const pendingWarning = state.pending
      ? "\n\n当前有已勾选或结果待确认的课程。如已手动提交，请先确认选课结果。"
      : "";
    if (!window.confirm(`是否停止当前监控并重新输入课程？${pendingWarning}`)) return;

    const nextCourses = collectCourses();
    if (nextCourses.length === 0) {
      alert("未输入新课程，已保留原待选课程。");
      return;
    }

    stopMonitor();
    uncheckPending();
    state.pending = null;
    state.submitInProgress = false;
    state.manualPause = false;
    state.stopped = false;
    state.roundNumber = 0;
    courses = nextCourses;
    completed = selected();
    catalog.clear();
    updateQueue();
    if (!courses.length) {
      alert("输入的课程均已选中。");
      return;
    }
    saveCourses(courses);
    try {
      installAjaxHooks();
    } catch (error) {
      state.stopped = true;
      console.error("无法恢复选课流程：", error);
      alert("无法恢复选课流程，请确认当前仍在自由选课页面后重新运行脚本。");
      return;
    }
    console.log(`🔄 已更新待选课程：${courses.map(formatTarget).join("、")}`);
    scheduleNextRound(0);
  };

  const installResetButton = () => {
    top.document.getElementById(RESET_BUTTON_ID)?.remove();
    const button = top.document.createElement("button");
    button.id = RESET_BUTTON_ID;
    button.type = "button";
    button.textContent = "重新选择课程";
    button.title = "停止当前监控并重新输入待选课程";
    Object.assign(button.style, {
      position: "fixed",
      right: "20px",
      bottom: "20px",
      zIndex: "2147483647",
      padding: "10px 16px",
      border: "1px solid #2457a7",
      borderRadius: "6px",
      background: "#2f6fce",
      color: "#fff",
      fontSize: "14px",
      lineHeight: "20px",
      cursor: "pointer",
      boxShadow: "0 2px 8px rgba(0, 0, 0, 0.2)"
    });
    button.addEventListener("click", reselectCourses);
    top.document.body.appendChild(button);
  };

  // 侧边栏只在用户明确启动时绑定请求监听。编辑计划不会启动查询。
  if (panel) {
    return {
      stop: stopMonitor,
      resume: resumeMonitor,
      reset: resetCourseMonitorProgress,
      status: () => ({
        stopped: state.stopped, paused: state.manualPause, round: state.roundNumber,
        phase: state.pending?.phase, verify, courses, completed
      }),
      edit(next) {
        if ((!state.stopped && !state.manualPause) || state.submitInProgress) return false;
        const normalized = normalizeCourses(next);
        if (normalized.length !== next.length) return false;
        if (verify && !normalized.some(c => c.kch === verify.split("_")[0])) {
          if (!window.confirm(`请先核对 ${verify} 的提交结果。确认移除这个课程号的待选记录？`)) return false;
          verify = "";
        }
        if (!state.stopped || state.pending) stopMonitor();
        uncheckPending();
        state.pending = null;
        state.manualPause = false;
        courses = normalized;
        catalog.clear();
        updateQueue();
        saveCourses(courses);
        return true;
      }
    };
  }

  try {
    installAjaxHooks();
  } catch (error) {
    console.error("无法启动基础选课流程：", error);
    return;
  }

  window.stopCourseMonitor = stopMonitor;
  window.__courseMonitorStop = stopMonitor;
  window.resumeCourseMonitor = resumeMonitor;
  window.reset = resetCourseMonitorProgress;
  window.resetCourseMonitorProgress = resetCourseMonitorProgress;
  window.reselectCourses = reselectCourses;
  window.courseMonitorStatus = () => ({
    ...state, config: CONFIG,
    remaining: courses.map(formatTarget),
    completed: completed.map(({ kch, kxh, reason }) => ({ kch, kxh, reason }))
  });
  window.__scuCourseMonitor = {
    stop: stopMonitor,
    resume: resumeMonitor,
    reset: resetCourseMonitorProgress,
    reselect: reselectCourses,
    status: window.courseMonitorStatus
  };

  installResetButton();
  console.log("🚀 SCU Course Monitor 已启动，同课备选和时间冲突检查已启用。");
  console.log("🚀 发现第一门有余量课程后将自动勾选并提交；成功后继续监控剩余课程。");
  console.log("停止：stopCourseMonitor()；恢复：resumeCourseMonitor()；右下角按钮可重新选择课程。");
  scheduleNextRound(0);
}
// ==/MonitorCore==
createCourseMonitor();
})();
