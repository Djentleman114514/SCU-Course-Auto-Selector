const { test } = require("node:test");
const assert = require("node:assert/strict");
const { A, B, setup, section } = require("./mock-page.cjs");

const C = "333333333";
const at = (kch, start, extra = {}) => ({
  ...section(kch), skxq: 1, skjc: start, cxjc: 2, ...extra
});
const reasons = s => Array.from(s.status().completed, item => [item.kch, item.reason]);
const submitted = s => s.submissions.map(item => item.selection[0]);

test("重复课程号按指定课序号的输入顺序选，成功后删除同课备选并按序继续", async () => {
  const s = setup({
    targets: [A, "02", A, "01", A, "", B, ""],
    availableOnly: true,
    list: k => [section(k), section(k, "02")]
  });
  await s.advance(3200);
  assert.equal(s.filter.checked, false);
  assert.deepEqual(submitted(s), [A + "_02"]);
  assert.equal(s.saved().length, 4);
  s.respond(s.submissions[0]);
  assert.deepEqual(s.saved(), [{ kch: B }]);
  assert.deepEqual(reasons(s), [[A, "selected"], [A, "sameCourse"], [A, "sameCourse"]]);
  await s.advance(8000);
  assert.deepEqual(s.queries, [A, B]);
  assert.deepEqual(submitted(s), [A + "_02", B + "_01"]);
});

test("首选班满员时选指定备选班，使用实际选中的时间判断冲突", async () => {
  const s = setup({
    targets: [A, "01", A, "02", B, ""],
    list: k => k === A ? [at(A, 1, { bkskyl: 0 }), at(A, 5, { kxh: "02" })] : [at(B, 1)]
  });
  await s.advance(5000);
  assert.deepEqual(submitted(s), [A + "_02"]);
  s.respond(s.submissions[0]);
  await s.advance(8000);
  assert.deepEqual(submitted(s), [A + "_02", B + "_01"]);
});

test("已查询过的零余量冲突课在成功响应到达时直接出队，不再查询", async () => {
  const s = setup({
    targets: [B, "", A, "", C, ""],
    list: k => [at(k, k === C ? 5 : 1, { bkskyl: k === B ? 0 : 1 })]
  });
  await s.advance(5000);
  assert.deepEqual(reasons(s), []);
  s.respond(s.submissions[0]);
  assert.deepEqual(s.saved(), [{ kch: C }]);
  assert.deepEqual(reasons(s), [[A, "selected"], [B, "conflict"]]);
  await s.advance(8000);
  assert.deepEqual(s.queries, [B, A, C]);
  assert.deepEqual(submitted(s), [A + "_01", C + "_01"]);
});

test("只排除直接重叠，不通过已排除的课程传递冲突", async () => {
  const s = setup({
    targets: [A, "", B, "", C, ""],
    list: k => [at(k, { [A]: 1, [B]: 2, [C]: 3 }[k])]
  });
  await s.advance(3200);
  s.respond(s.submissions[0]);
  await s.advance(10000);
  assert.deepEqual(submitted(s), [A + "_01", C + "_01"]);
  assert.deepEqual(reasons(s), [[A, "selected"], [B, "conflict"]]);
  s.respond(s.submissions[1]);
  assert.equal(s.status().stopped, true);
  assert.deepEqual(s.saved(), []);
});

test("任意班次时保留暂时满员的非冲突备选，出现余量才提交", async () => {
  let seats = 0;
  const s = setup({
    targets: [A, "", B, ""],
    list: k => k === A ? [at(A, 1)] : [at(B, 2), at(B, 6, { kxh: "02", bkskyl: seats })]
  });
  await s.advance(3200);
  s.respond(s.submissions[0]);
  await s.advance(8000);
  assert.deepEqual(s.saved(), [{ kch: B }]);
  assert.equal(s.submissions.length, 1);
  seats = 1;
  await s.advance(8000);
  assert.deepEqual(submitted(s), [A + "_01", B + "_02"]);
});

test("明确指定的班次冲突，不能偷偷换到同课程的其他班次", async () => {
  const s = setup({
    targets: [A, "", B, "01"],
    list: k => [at(k, 1), at(k, 5, { kxh: "02" })]
  });
  await s.advance(3200);
  s.respond(s.submissions[0]);
  await s.advance(15000);
  assert.deepEqual(submitted(s), [A + "_01"]);
  assert.deepEqual(reasons(s), [[A, "selected"], [B, "conflict"]]);
  assert.equal(s.status().stopped, true);
  assert.deepEqual(s.saved(), []);
});

for (const [name, first, next, conflict] of [
  ["同节次不同星期", {}, { skxq: 2 }, false],
  ["相邻节次", {}, { skjc: 3 }, false],
  ["包含结束节次", {}, { skjc: 2 }, true],
  ["周次范围分离", { zcsm: "第1-8周" }, { zcsm: "9-16周" }, false],
  ["单双周错开", { zcsm: "1-16周（单周）" }, { zcsm: "1-16周(双)" }, false],
  ["离散周次交集", { zcsm: "1,3,5,7周" }, { zcsm: "7-10周" }, true],
  ["按位串区分单双周", { skzc: "10101010" }, { skzc: "01010101" }, false],
  ["位串与周次文本有交集", { skzc: "00110000" }, { zcsm: "4-8周" }, true]
]) {
  test("冲突判定 " + name, async () => {
    const s = setup({
      targets: [A, "", B, ""],
      list: k => [at(k, 1, k === A ? first : next)]
    });
    await s.advance(3200);
    s.respond(s.submissions[0]);
    await s.advance(8000);
    assert.equal(s.submissions.length, conflict ? 1 : 2);
    assert.equal(s.status().stopped, conflict);
    assert.equal(reasons(s).some(([, reason]) => reason === "conflict"), conflict);
  });
}

test("同一班次有多行上课时间，任意一次重叠即排除", async () => {
  const s = setup({
    targets: [A, "", B, ""],
    list: k => k === A ? [at(A, 1), at(A, 7)] : [at(B, 4), at(B, 8)]
  });
  await s.advance(3200);
  s.respond(s.submissions[0]);
  await s.advance(8000);
  assert.deepEqual(reasons(s), [[A, "selected"], [B, "conflict"]]);
  assert.equal(s.submissions.length, 1);
});

test("周次无法解析时保留疑似冲突目标，继续选择可确认的其他课程", async () => {
  const s = setup({
    targets: [A, "", B, "", C, ""],
    list: k => k === B ? [at(B, 1, { zcsm: "待定" })] : [at(k, k === A ? 1 : 5)]
  });
  await s.advance(3200);
  s.respond(s.submissions[0]);
  await s.advance(10000);
  assert.deepEqual(submitted(s), [A + "_01", C + "_01"]);
  s.respond(s.submissions[1]);
  assert.deepEqual(s.saved(), [{ kch: B }]);
});

test("失败或未知提交不会占用时段，也不会移除同课备选", async () => {
  const s = setup({ targets: [A, "", A, "02", B, ""], list: k => [at(k, 1)] });
  await s.advance(3200);
  s.respond(s.submissions[0], "余量不足");
  await s.advance(6000);
  s.respond(s.submissions[1], null, 500);
  assert.deepEqual(reasons(s), []);
  assert.equal(s.saved().length, 3);
});

test("刷新后继续待选队列，已选时段仍然生效", async () => {
  const list = k => [at(k, 1)];
  const s = setup({ targets: [A, "", B, ""], list });
  await s.advance(3200);
  s.respond(s.submissions[0]);
  s.win.stopCourseMonitor();
  const fresh = setup({ store: s.store, list });
  await fresh.advance(10000);
  assert.deepEqual(fresh.queries, [B]);
  assert.equal(fresh.submissions.length, 0);
  assert.deepEqual(reasons(fresh), [[A, "selected"], [B, "conflict"]]);
  assert.deepEqual(fresh.saved(), []);
});

test("提交之前上课时间发生变化，暂停且不提交", async () => {
  const s = setup({ targets: [A, "", B, ""], availableOnly: true });
  await s.advance(2800);
  s.boxes()[0].value = JSON.stringify(at(A, 5));
  await s.advance(1000);
  assert.equal(s.status().manualPause, true);
  assert.equal(s.submissions.length, 0);
});

test("两个已选时段都生效，排除与第二门重叠的剩余目标", async () => {
  const s = setup({
    targets: [A, "", B, "", C, ""],
    list: k => [at(k, { [A]: 1, [B]: 5, [C]: 6 }[k])]
  });
  await s.advance(3200);
  s.respond(s.submissions[0]);
  await s.advance(8000);
  s.respond(s.submissions[1]);
  await s.advance(8000);
  assert.deepEqual(submitted(s), [A + "_01", B + "_01"]);
  assert.deepEqual(reasons(s), [[A, "selected"], [B, "selected"], [C, "conflict"]]);
  assert.equal(s.status().stopped, true);
});

test("重新输入队列仍保留已选时段，reset 清空所有进度", async () => {
  const s = setup({
    targets: [A, "", B, "", "", A, "", C, "", B, ""],
    list: k => [at(k, k === B ? 7 : 1)]
  });
  await s.advance(3200);
  s.respond(s.submissions[0]);
  s.win.reselectCourses();
  await s.advance(5000);
  assert.deepEqual(s.queries, [A, C, B]);
  assert.deepEqual(submitted(s), [A + "_01", B + "_01"]);
  assert.deepEqual(s.saved(), [{ kch: B }]);
  s.win.reset();
  assert.deepEqual(reasons(s), []);
  assert.deepEqual(s.saved(), []);
  assert.equal(s.status().remaining.length, 0);
});
