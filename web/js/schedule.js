// Scheduling engine. Pure functions (no DOM, no clock) — `today` is always passed in,
// which keeps the planner deterministic and unit-testable.

const MAX_PLAN_DAYS = 365 * 3; // safety stop

export function toIso(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseIso(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso, n) {
  const d = parseIso(iso);
  d.setDate(d.getDate() + n);
  return toIso(d);
}

export function weekday(iso) {
  return parseIso(iso).getDay();
}

export function statusOf(progress, nodeId) {
  return progress[nodeId]?.status || "todo";
}

export function isClosed(progress, nodeId) {
  const s = statusOf(progress, nodeId);
  return s === "done" || s === "skip";
}

/** Fraction of the checklist ticked (0..1). Nodes without a checklist count as 0. */
export function checkedFraction(node, progress) {
  if (!node.checklist.length) return 0;
  const ticked = new Set(progress[node.id]?.checked || []);
  return node.checklist.filter((c) => ticked.has(c.id)).length / node.checklist.length;
}

export function remainingSessions(node, progress) {
  if (isClosed(progress, node.id)) return 0;
  if (statusOf(progress, node.id) !== "doing") return node.sessions;
  return Math.max(1, Math.ceil(node.sessions * (1 - checkedFraction(node, progress))));
}

/** Sessions already "earned": closed nodes fully, in-progress nodes by checklist. */
export function sessionsDone(roadmap, progress) {
  return roadmap.sections.flatMap((s) => s.nodes).reduce((sum, n) => {
    if (isClosed(progress, n.id)) return sum + n.sessions;
    if (statusOf(progress, n.id) === "doing") return sum + n.sessions * checkedFraction(n, progress);
    return sum;
  }, 0);
}

export function totalSessions(roadmap) {
  return roadmap.sections.flatMap((s) => s.nodes).reduce((sum, n) => sum + n.sessions, 0);
}

export function isStudyDay(iso, schedule) {
  return schedule.studyDays.includes(weekday(iso)) && !schedule.offDays.includes(iso);
}

/**
 * Builds a day-by-day plan across every roadmap whose plan is enabled.
 *
 * Rules (material-based, not time-based):
 *  - each roadmap gets `sessionsPerDay` sessions on every study day from its startDate
 *  - a node keeps the slot until its sessions are used up (no context switching)
 *  - a node pinned to a date is held back until that date, then jumps the queue
 *  - otherwise in-progress nodes go first, then roadmap order
 *  - events are attached to their date whether or not it is a study day
 *
 * @returns {Array<{date: string, study: boolean, off: boolean, items: Array, events: Array}>}
 */
export function buildPlan(state, todayIso, { maxDays = MAX_PLAN_DAYS } = {}) {
  const { schedule, progress } = state;
  const lanes = state.roadmaps
    .filter((rm) => rm.plan?.enabled)
    .map((rm) => {
      const nodes = rm.sections.flatMap((s) => s.nodes).filter((n) => !isClosed(progress, n.id));
      return {
        rm,
        // remaining sessions per node, consumed as the plan advances
        left: new Map(nodes.map((n) => [n.id, remainingSessions(n, progress)])),
        order: nodes,
        current: null,
      };
    })
    .filter((lane) => lane.order.length);

  const eventsByDate = new Map();
  for (const ev of schedule.events) {
    if (ev.date < todayIso) continue;
    if (!eventsByDate.has(ev.date)) eventsByDate.set(ev.date, []);
    eventsByDate.get(ev.date).push(ev);
  }
  const lastEventDate = [...eventsByDate.keys()].sort().pop() || todayIso;

  const pickNext = (lane, date) => {
    const pin = (n) => progress[n.id]?.pinDate || "";
    const ready = lane.order.filter((n) => lane.left.get(n.id) > 0 && pin(n) <= date);
    if (!ready.length) return null;
    const duePinned = ready.filter((n) => pin(n)).sort((a, b) => pin(a).localeCompare(pin(b)));
    if (duePinned.length) return duePinned[0];
    return ready.find((n) => statusOf(progress, n.id) === "doing") || ready[0];
  };

  const days = [];
  const anyStudyDay = schedule.studyDays.length > 0;
  for (let i = 0, date = todayIso; i < maxDays; i++, date = addDays(date, 1)) {
    const work = lanes.some((l) => [...l.left.values()].some((v) => v > 0));
    if ((!work || !anyStudyDay) && date > lastEventDate) break;

    const study = isStudyDay(date, schedule);
    const day = { date, study, off: schedule.offDays.includes(date), items: [], events: eventsByDate.get(date) || [] };
    if (study) {
      for (const lane of lanes) {
        if (date < lane.rm.plan.startDate) continue;
        for (let s = 0; s < (lane.rm.plan.sessionsPerDay || 1); s++) {
          const pinnedToday = lane.order.find((n) => progress[n.id]?.pinDate === date && lane.left.get(n.id) > 0);
          if (pinnedToday) lane.current = pinnedToday;               // a pin pre-empts the current node
          if (!lane.current || lane.left.get(lane.current.id) <= 0) lane.current = pickNext(lane, date);
          const node = lane.current;
          if (!node) break;
          const left = lane.left.get(node.id);
          day.items.push({
            roadmapId: lane.rm.id,
            nodeId: node.id,
            part: node.sessions - left + 1,   // 1-based session index within the node
            of: node.sessions,
          });
          lane.left.set(node.id, left - 1);
        }
      }
    }
    if (day.items.length || day.events.length || day.off) days.push(day);
  }
  return days;
}

/** Counts study days in [fromIso, toIsoExclusive). */
export function countStudyDays(fromIso, toIsoExclusive, schedule) {
  let n = 0;
  for (let d = fromIso, i = 0; d < toIsoExclusive && i < MAX_PLAN_DAYS * 2; d = addDays(d, 1), i++) {
    if (isStudyDay(d, schedule)) n++;
  }
  return n;
}

/** Ahead/behind vs. the ideal pace since the roadmap's start date. */
export function pace(roadmap, state, todayIso) {
  const total = totalSessions(roadmap);
  const perDay = roadmap.plan.sessionsPerDay || 1;
  const expected = Math.min(total, countStudyDays(roadmap.plan.startDate, todayIso, state.schedule) * perDay);
  const done = sessionsDone(roadmap, state.progress);
  return { total, expected, done, diff: Math.round((done - expected) * 10) / 10 };
}
