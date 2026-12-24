const { test } = require("node:test");
const assert = require("node:assert/strict");
const { A, B, setup, section } = require("./mock-page.cjs");
const sidebar = options => setup({ sidebar: true, ...options });

test("单独蹲守满员班次时每轮关闭余量筛选，退课后只提交指定班次", async () => {
  let seats = 0;
  const filters = [];
  const s = sidebar({
    availableOnly: true,
    queryRequest(kch) {
      filters.push(s.filter.checked);
      return { url: "/query", data: { kch } };
    },
    list: k => [section(k, "01"), section(k, "02", seats, !seats)]
  });
  s.filter.innerText = "有余量的课程";
  s.monitor.edit([{ kch: A, kxh: "02" }]);
  s.monitor.resume();
  await s.advance(3500);
  assert.deepEqual(filters, [false]);
  assert.equal(s.status().paused, false);
  assert.deepEqual(s.saved(), [{ kch: A, kxh: "02" }]);
  assert.equal(s.submissions.length, 0);

  s.filter.checked = true;
  seats = 1;
  await s.advance(8000);
  assert.deepEqual(filters, [false, false]);
  assert.deepEqual(s.submissions.map(sub => sub.selection), [[A + "_02"]]);
  s.respond(s.submissions[0]);
  assert.deepEqual(s.saved(), []);
});

test("扩展编辑与恢复计划时不会自动查询，不向学校页面注册全局命令", async () => {
  const s = sidebar();
  assert.equal(s.win.reset, undefined);
  assert.equal(s.win.__scuCourseMonitor, undefined);
  assert.equal(s.monitor.edit([{ kch: A, kxh: "02" }, { kch: A }]), true);
  assert.equal(s.monitor.edit([{ kch: "abc" }]), false);
  const fresh = sidebar({ store: s.store });
  await fresh.advance(30000);
  assert.deepEqual(fresh.saved(), [{ kch: A, kxh: "02" }, { kch: A }]);
  assert.deepEqual(fresh.queries, []);
  assert.equal(fresh.status().stopped, true);
});

test("扩展运行期间拒绝修改，停止后取消提交准备并允许编辑", async () => {
  const s = sidebar();
  s.monitor.edit([{ kch: A }]);
  s.monitor.resume();
  await s.advance(2200);
  assert.equal(s.boxes()[0].checked, true);
  assert.equal(s.monitor.edit([{ kch: B }]), false);
  s.monitor.stop();
  assert.equal(s.boxes()[0].checked, false);
  assert.equal(s.monitor.edit([{ kch: B }]), true);
  await s.advance(20000);
  assert.equal(s.submissions.length, 0);
  assert.deepEqual(s.saved(), [{ kch: B }]);
});

test("扩展编辑队列仍保留已选时段，重置后允许重新规划", async () => {
  const s = sidebar({ list: k => [{ ...section(k), skxq: 1 }] });
  s.monitor.edit([{ kch: A }, { kch: B }]);
  s.monitor.resume();
  await s.advance(3200);
  s.respond(s.submissions[0]);
  s.monitor.stop();
  s.monitor.edit([{ kch: B, kxh: "01" }]);
  s.monitor.resume();
  await s.advance(10000);
  assert.equal(s.submissions.length, 1);
  assert.deepEqual(Array.from(s.status().completed, c => c.reason), ["selected", "conflict"]);
  s.monitor.reset();
  assert.equal(s.status().completed.length, 0);
  assert.equal(s.status().round, 0);
  assert.deepEqual(s.saved(), []);
});

for (const state of ["在途", "未知", "验证码"]) {
  test("刷新后拒绝重复提交，取消确认仍保留待核对标记：" + state, async () => {
    const s = sidebar({ captcha: state === "验证码" });
    s.monitor.edit([{ kch: A }]);
    s.monitor.resume();
    await s.advance(2600);
    if (state === "未知") s.respond(s.submissions[0], "未知");
    const fresh = sidebar({ store: s.store });
    fresh.win.confirm = () => false;
    assert.equal(fresh.monitor.edit([{ kch: B }]), false);
    fresh.monitor.resume();
    await fresh.advance(30000);
    assert.equal(fresh.status().verify, A + "_01");
    assert.deepEqual(fresh.queries, []);
    fresh.win.confirm = () => true;
    fresh.monitor.resume();
    await fresh.advance(2600);
    fresh.respond(fresh.submissions[0]);
    assert.equal(fresh.status().verify, "");
    assert.equal(fresh.store.size, 0);
  });
}
