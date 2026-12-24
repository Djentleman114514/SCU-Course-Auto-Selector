const { test } = require("node:test");
const assert = require("node:assert/strict");
const { A, B, setup, section } = require("./mock-page.cjs");

function paused(s, count = 0) {
  assert.equal(s.status().manualPause, true);
  assert.equal(s.submissions.length, count);
  assert.equal(s.saved()[0].kch, A);
}

test("只监控一个课程号时保持筛选关闭，满员继续等待，出现余量才提交", async () => {
  let seats = 0;
  const s = setup({ availableOnly: false, list: k => [section(k, "01", seats)] });
  await s.advance(3500);
  assert.equal(s.filter.checked, false);
  assert.deepEqual(s.queries, [A]);
  assert.equal(s.status().manualPause, false);
  assert.equal(s.submissions.length, 0);
  seats = 1;
  await s.advance(8000);
  assert.deepEqual(s.queries, [A, A]);
  assert.deepEqual(s.submissions.map(sub => sub.selection), [[A + "_01"]]);
});

test("按指定课序号选择，成功后自动续选并跳过零余量班次", async () => {
  const s = setup({
    targets: [A, "02", B, ""],
    availableOnly: false,
    list: k => [section(k, "01", k === A ? 1 : 0), section(k, "02")]
  });
  await s.advance(2500);
  assert.deepEqual(s.submissions[0].selection, [A + "_02"]);
  s.respond(s.submissions[0]);
  assert.deepEqual(s.saved(), [{ kch: B }]);
  await s.advance(7500);
  assert.deepEqual(s.submissions[1].selection, [B + "_02"]);
  s.respond(s.submissions[1]);
  assert.equal(s.status().stopped, true);
  assert.deepEqual(s.saved(), []);
});

for (const queryMode of ["429", "noRequest", "timeout", "login", "parsererror",
  "completeOnly", "stale", "error", "errorText"]) {
  test("查询异常时暂停，不使用旧表格 " + queryMode, async () => {
    const s = setup({ queryMode });
    s.render([section(A)]);
    await s.advance(25000);
    paused(s);
    assert.deepEqual(s.queries, [A]);
  });
}

for (const data of ["id=" + A, "kch=0" + A + "0", "kch=" + A + "&kch=" + B]) {
  test("不将其他字段、部分匹配或重复参数当作查询 " + data, async () => {
    const s = setup({ queryRequest: () => ({ url: "/other", data }) });
    await s.advance(5000);
    paused(s);
  });
}

for (const [name, request] of Object.entries({
  url: { url: "/query?kch=" + A },
  json: { url: "/query", data: JSON.stringify({ kch: A }) },
  form: { url: "/query", data: new URLSearchParams({ kch: A }) },
  object: { url: "/query", data: { kch: A } }
})) {
  test("精确识别课程字段 " + name, async () => {
    const s = setup({ queryRequest: () => request });
    await s.advance(2500);
    assert.deepEqual(s.submissions[0].selection, [A + "_01"]);
  });
}

test("渲染晚于最低查询间隔，绝不提交旧行", async () => {
  const s = setup({ renderDelay: 2300, list: k => [section(k, "02")] });
  s.render([section(A)]);
  await s.advance(3500);
  assert.deepEqual(s.submissions.map(sub => sub.selection), [[A + "_02"]]);
});

test("第一班禁用时继续选择同课程可用班次", async () => {
  const s = setup({ list: k => [section(k, "01", 1, true), section(k, "02")] });
  await s.advance(15000);
  assert.deepEqual(s.submissions.map(sub => sub.selection), [[A + "_02"]]);
});

for (const kind of ["禁用", "零余量", "空表"]) {
  test("首门课程" + kind + "时按顺序查询下一门，保留最低间隔", async () => {
    const s = setup({
      targets: [A, "", B, ""],
      availableOnly: false,
      list: k => k === B ? [section(B)] : kind === "空表" ? []
        : [section(A, "01", kind === "零余量" ? 0 : 1, kind === "禁用")]
    });
    await s.advance(1799);
    assert.deepEqual(s.queries, [A]);
    await s.advance(3000);
    assert.deepEqual(s.queries, [A, B]);
    assert.deepEqual(s.submissions[0].selection, [B + "_01"]);
  });
}

for (const [name, change] of Object.entries({
  改选: s => s.boxes().forEach(b => b.click()),
  多选: s => s.boxes()[1].click(),
  表格刷新: s => s.render([section(A)]),
  禁用: s => { s.boxes()[0].disabled = true; },
  课序号变化: s => { s.boxes()[0].value = JSON.stringify(section(A, "02")); },
  余量归零: s => { s.boxes()[0].value = JSON.stringify(section(A, "01", 0)); },
  出现验证码: s => s.showCaptcha()
})) {
  test("提交前最后 400ms 发生变化时暂停 " + name, async () => {
    const s = setup({ targets: [A, "01"], list: k => [section(k), section(k, "02")] });
    await s.advance(2200);
    assert.equal(s.status().submitInProgress, true);
    change(s);
    await s.advance(20000);
    paused(s);
  });
}

test("验证码暂停，手动提交原班次后仍可确认成功", async () => {
  const s = setup({ captcha: true });
  await s.advance(20000);
  paused(s);
  s.respond(s.send());
  assert.deepEqual(s.saved(), []);
});

test("验证码暂停后手动改选，不能把原目标记为成功", async () => {
  const s = setup({ targets: [A, "01"], list: k => [section(k), section(k, "02")], captcha: true });
  await s.advance(2500);
  s.boxes().forEach(b => b.click());
  s.respond(s.send());
  assert.deepEqual(s.saved(), [{ kch: A, kxh: "01" }]);
});

for (const code of [0, 401, 403, 429, 500]) {
  test("提交异常时不自动重试 " + code, async () => {
    const s = setup();
    await s.advance(2500);
    s.respond(s.submissions[0], null, code);
    await s.advance(30000);
    paused(s, 1);
    assert.deepEqual(s.queries, [A]);
  });
}

test("未知响应保留进度，未确认时恢复命令不能重试", async () => {
  const s = setup();
  await s.advance(2500);
  s.respond(s.submissions[0], "未知返回值");
  s.win.confirm = () => false;
  s.win.resumeCourseMonitor();
  await s.advance(30000);
  paused(s, 1);
});

test("明确余量不足可以继续监控", async () => {
  const s = setup();
  await s.advance(2500);
  s.respond(s.submissions[0], "课余量不足");
  await s.advance(8000);
  assert.equal(s.submissions.length, 2);
});

test("停止后恢复仍能确认成功", async () => {
  const s = setup();
  s.win.stopCourseMonitor();
  s.win.resumeCourseMonitor();
  await s.advance(2500);
  s.respond(s.submissions[0]);
  assert.deepEqual(s.saved(), []);
});

test("勾选后等待提交期间停止，不能发出提交", async () => {
  const s = setup();
  await s.advance(2200);
  s.win.stopCourseMonitor();
  await s.advance(30000);
  assert.equal(s.submissions.length, 0);
  assert.deepEqual(s.queries, [A]);
});

test("提交超时后暂停，迟到响应不能把新目标记为成功", async () => {
  const s = setup({ targets: [A, "", "", B, ""] });
  await s.advance(18000);
  paused(s, 1);
  s.win.reselectCourses();
  await s.advance(2500);
  assert.deepEqual(s.submissions[1].selection, [B + "_01"]);
  s.respond(s.submissions[0]);
  assert.deepEqual(s.saved(), [{ kch: B }]);
  s.respond(s.submissions[1]);
  assert.deepEqual(s.saved(), []);
});

for (const [name, data] of Object.entries({
  其他课程: { kch: B, kxh: "01" },
  其他班次: "kch=" + A + "&kxh=02",
  缺课序号: "kch=" + A,
  多门课程: "kch=" + A + "&kxh=01&kch=" + B + "&kxh=02",
  无法解析: "kcId=unknown",
  混合字段: new URLSearchParams({ kch: A, kxh: "01", kcId: JSON.stringify(section(B)) })
})) {
  test("无法唯一绑定的请求不记为成功 " + name, async () => {
    const s = setup();
    s.win.tijiao = () => s.send(data);
    await s.advance(2500);
    s.respond(s.submissions[0]);
    await s.advance(20000);
    paused(s, 1);
  });
}

test("iframe 中同步返回成功，正确识别表单中的 kcId，清除超时计时器", async () => {
  const s = setup({ submitInFrame: true });
  s.win.tijiao = () => s.respond(s.send(new URLSearchParams({ kcId: s.boxes()[0].value })));
  await s.advance(25000);
  assert.deepEqual(s.saved(), []);
  assert.equal(s.status().submitTimer, null);
  assert.equal(s.alerts.length, 1);
});

test("同接口不同请求对象的成功和错误都不会影响当前提交", async () => {
  const s = setup();
  await s.advance(2500);
  const current = s.submissions[0];
  const unrelated = { ...current, xhr: {} };
  s.respond(unrelated);
  s.respond(unrelated, null, 429);
  assert.equal(s.status().submitInProgress, true);
  assert.deepEqual(s.saved(), [{ kch: A }]);
  s.respond(current);
  assert.deepEqual(s.saved(), []);
});

test("停止时有提交在途，忽略迟到成功且取消恢复后不重试", async () => {
  const s = setup();
  await s.advance(2500);
  s.win.stopCourseMonitor();
  s.respond(s.submissions[0]);
  s.win.confirm = () => false;
  s.win.resumeCourseMonitor();
  await s.advance(30000);
  paused(s, 1);
  assert.equal(s.status().stopped, true);
});

test("停止后立即恢复，旧轮次不得继续提交", async () => {
  const s = setup();
  await s.advance(2200);
  s.win.stopCourseMonitor();
  s.win.resumeCourseMonitor();
  await s.advance(500);
  assert.equal(s.submissions.length, 0);
  await s.advance(8000);
  assert.equal(s.submissions.length, 1);
  s.respond(s.submissions[0]);
  assert.deepEqual(s.saved(), []);
});

test("查询在途时重新配置，取消旧请求，旧轮次不能勾选", async () => {
  const s = setup({ targets: [A, "", "", B, ""] });
  await s.advance(1);
  const old = s.status().activeQuery.xhr;
  s.win.reselectCourses();
  await s.advance(10000);
  assert.equal(old.aborted, true);
  assert.deepEqual(s.submissions.map(sub => sub.selection), [[B + "_01"]]);
});

test("等待提交期间发生手动提交，不再发出第二次提交", async () => {
  const s = setup();
  await s.advance(2200);
  s.respond(s.send());
  await s.advance(20000);
  paused(s, 1);
});

test("提交函数抛出异常时保留课程并暂停", async () => {
  const s = setup();
  s.win.tijiao = () => { throw Error("模拟页面异常"); };
  await s.advance(30000);
  paused(s);
  assert.deepEqual(s.queries, [A]);
});

test("同一查询参数改用其他路径时不沿用此前查询结果", async () => {
  const s = setup({
    targets: [A, "", B, ""],
    list: k => [section(k, "01", k === A ? 0 : 1)],
    queryRequest: k => ({ url: k === A ? "/query" : "/other", data: { kch: k } })
  });
  await s.advance(10000);
  paused(s);
});

test("无余量且持续空表仍能按轮次正常轮询", async () => {
  const s = setup({ list: () => [] });
  await s.advance(6799);
  assert.deepEqual(s.queries, [A]);
  await s.advance(1);
  assert.deepEqual(s.queries, [A, A]);
  assert.equal(s.submissions.length, 0);
});

test("成功标记与错误信息互相冲突时不删除课程", async () => {
  const s = setup();
  await s.advance(2500);
  s.respond(s.submissions[0], "ok", 200, { result: "ok", success: false });
  await s.advance(20000);
  paused(s, 1);
});

test("提交超时后即使原请求迟到成功也保持暂停", async () => {
  const s = setup();
  await s.advance(18000);
  paused(s, 1);
  s.respond(s.submissions[0]);
  await s.advance(20000);
  paused(s, 1);
});

test("提交返回 JSON 字符串时可以确认原班次", async () => {
  const s = setup();
  await s.advance(2500);
  s.respond(s.submissions[0], "ok", 200, '{"result":"ok"}');
  assert.deepEqual(s.saved(), []);
});
