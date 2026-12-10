import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlan, pace, remainingSessions, addDays, weekday } from "../web/js/schedule.js";
import { emptyState, normalizeRoadmap, exportRoadmap, parseResourceLines, parseChecklistLines, youTubeId } from "../web/js/model.js";

const MONDAY = "2026-12-07";

function fixture({ sessions = [1, 2, 1], perDay = 1 } = {}) {
  const state = emptyState(MONDAY);
  const rm = normalizeRoadmap({
    title: "Test",
    sections: [{ title: "S", nodes: sessions.map((s, i) => ({ title: `T${i + 1}`, sessions: s, checklist: ["a", "b"] })) }],
  }, MONDAY);
  rm.plan.startDate = MONDAY;
  rm.plan.sessionsPerDay = perDay;
  state.roadmaps.push(rm);
  const ids = rm.sections[0].nodes.map((n) => n.id);
  return { state, rm, ids };
}
const studyItems = (plan) => plan.flatMap((d) => d.items.map((i) => ({ date: d.date, ...i })));

test("one session per study day, nodes keep their slot until finished", () => {
  const { state, ids } = fixture();
  const items = studyItems(buildPlan(state, MONDAY));
  assert.deepEqual(items.map((i) => [i.date, i.nodeId, i.part]), [
    ["2026-12-07", ids[0], 1],
    ["2026-12-08", ids[1], 1],
    ["2026-12-09", ids[1], 2],
    ["2026-12-10", ids[2], 1],
  ]);
});

test("weekends are skipped with the default Mon–Fri study days", () => {
  const { state } = fixture({ sessions: [6] });
  const dates = studyItems(buildPlan(state, MONDAY)).map((i) => i.date);
  assert.ok(dates.every((d) => ![0, 6].includes(weekday(d))));
  assert.equal(dates.at(-1), "2026-12-14"); // 5 weekdays, then next Monday
});

test("a day off shifts the plan by one study day", () => {
  const { state, ids } = fixture();
  state.schedule.offDays.push("2026-12-08");
  const items = studyItems(buildPlan(state, MONDAY));
  assert.equal(items[1].date, "2026-12-09");
  assert.equal(items[1].nodeId, ids[1]);
});

test("done and skipped topics are not scheduled", () => {
  const { state, ids } = fixture();
  state.progress[ids[0]] = { status: "done", checked: [] };
  state.progress[ids[1]] = { status: "skip", checked: [] };
  const items = studyItems(buildPlan(state, MONDAY));
  assert.deepEqual(items.map((i) => i.nodeId), [ids[2]]);
});

test("a pinned topic waits for its date, then takes the slot", () => {
  const { state, ids } = fixture({ sessions: [1, 1, 1] });
  state.progress[ids[0]] = { status: "todo", checked: [], pinDate: "2026-12-10" };
  const items = studyItems(buildPlan(state, MONDAY));
  assert.deepEqual(items.map((i) => [i.date, i.nodeId]), [
    ["2026-12-07", ids[1]],
    ["2026-12-08", ids[2]],
    ["2026-12-10", ids[0]],
  ]);
});

test("in-progress topics jump the queue and count their checklist", () => {
  const { state, rm, ids } = fixture({ sessions: [1, 4] });
  const node = rm.sections[0].nodes[1];
  state.progress[ids[1]] = { status: "doing", checked: [node.checklist[0].id] };
  assert.equal(remainingSessions(node, state.progress), 2);
  const items = studyItems(buildPlan(state, MONDAY));
  assert.deepEqual(items.map((i) => [i.nodeId, i.part]), [[ids[1], 3], [ids[1], 4], [ids[0], 1]]);
});

test("sessionsPerDay > 1 schedules several sessions a day", () => {
  const { state } = fixture({ sessions: [1, 1, 1, 1], perDay: 2 });
  const plan = buildPlan(state, MONDAY);
  assert.equal(plan.length, 2);
  assert.equal(plan[0].items.length, 2);
});

test("events appear even after study is finished; no study days means no study items", () => {
  const { state } = fixture({ sessions: [1] });
  state.schedule.events.push({ id: "e1", date: addDays(MONDAY, 20), title: "Interview" });
  let plan = buildPlan(state, MONDAY);
  assert.equal(plan.at(-1).events[0].title, "Interview");
  state.schedule.studyDays = [];
  plan = buildPlan(state, MONDAY);
  assert.equal(studyItems(plan).length, 0);
  assert.equal(plan.length, 1);
});

test("pace compares done sessions with study days elapsed", () => {
  const { state, rm, ids } = fixture();
  state.progress[ids[0]] = { status: "done", checked: [] };
  const p = pace(rm, state, "2026-12-10"); // Mon, Tue, Wed elapsed = 3 expected
  assert.deepEqual([p.expected, p.done, p.diff, p.total], [3, 1, -2, 4]);
});

test("normalizeRoadmap cleans input and export round-trips", () => {
  const raw = {
    title: "X", evil: "<script>",
    sections: [{ title: "S", nodes: [{ title: "N", sessions: 999, checklist: ["a", "", 3],
      resources: [{ title: "v", url: "https://youtu.be/aircAruvnKk" }, { title: "bad", url: "javascript:alert(1)" }] }] }],
  };
  const rm = normalizeRoadmap(raw, MONDAY);
  const n = rm.sections[0].nodes[0];
  assert.equal(n.sessions, 50);
  assert.deepEqual(n.checklist.map((c) => c.text), ["a"]);
  assert.equal(n.resources.length, 1);
  assert.equal(n.resources[0].kind, "video");
  assert.equal("evil" in rm, false);
  const again = normalizeRoadmap(exportRoadmap(rm), MONDAY);
  assert.deepEqual(exportRoadmap(again), exportRoadmap(rm));
  assert.throws(() => normalizeRoadmap({ title: "no sections" }, MONDAY));
});

test("editor line parsers keep ids of unchanged lines", () => {
  const prevChecks = parseChecklistLines("one\ntwo");
  const nextChecks = parseChecklistLines("one\nthree", prevChecks);
  assert.equal(nextChecks[0].id, prevChecks[0].id);
  assert.notEqual(nextChecks[1].id, prevChecks[1].id);

  const res = parseResourceLines("Intro | https://www.youtube.com/watch?v=aircAruvnKk | 18 min\nno link here\nDocs|https://example.com");
  assert.deepEqual(res.map((r) => [r.title, r.kind, r.note]), [["Intro", "video", "18 min"], ["Docs", "article", ""]]);

  const piped = parseResourceLines("Vectors | Chapter 1 | https://youtu.be/fNk_zzaMoSs | EN · 3Blue1Brown");
  assert.deepEqual([piped[0].title, piped[0].note], ["Vectors | Chapter 1", "EN · 3Blue1Brown"]);
});

test("youTubeId handles common URL shapes", () => {
  assert.equal(youTubeId("https://www.youtube.com/watch?v=aircAruvnKk&t=10"), "aircAruvnKk");
  assert.equal(youTubeId("https://youtu.be/aircAruvnKk"), "aircAruvnKk");
  assert.equal(youTubeId("https://www.youtube.com/shorts/aircAruvnKk"), "aircAruvnKk");
  assert.equal(youTubeId("https://example.com/watch?v=x"), null);
});
