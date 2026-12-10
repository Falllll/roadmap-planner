// UI layer. Plain DOM + template strings, event delegation through data-action attributes.
import * as M from "./model.js";
import * as S from "./schedule.js";

const TOKEN = new URLSearchParams(location.search).get("t");
const HAS_SERVER = Boolean(TOKEN);                 // false when index.html is opened as a file
const LOCAL_KEY = "roadmap-planner-state";
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const STATUS_LABEL = { todo: "To do", doing: "In progress", done: "Done", skip: "Skip" };
const PLAN_WEEKS = 6;

let state;
const ui = { view: "roadmap", edit: false, drawer: null }; // drawer: { kind, id }
const today = () => S.toIso(new Date());

/* ---------------- persistence ---------------- */
async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Token": TOKEN || "" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function load() {
  let saved = null;
  try {
    saved = HAS_SERVER ? await api("/api/state") : JSON.parse(localStorage.getItem(LOCAL_KEY) || "null");
  } catch (e) {
    toast(`Could not load data: ${e.message}`);
  }
  const base = M.emptyState(today());
  state = saved && Array.isArray(saved.roadmaps)
    ? { ...base, ...saved, schedule: { ...base.schedule, ...(saved.schedule || {}) } }
    : base;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      if (HAS_SERVER) await api("/api/state", state);
      else localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
    } catch (e) {
      toast(`Save failed: ${e.message}`);
    }
  }, 300);
}

function commit() { save(); render(); }

/* ---------------- helpers ---------------- */
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (iso, opts = { weekday: "short", day: "numeric", month: "short" }) => S.parseIso(iso).toLocaleDateString(undefined, opts);

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2400);
}

async function openUrl(url) {
  if (HAS_SERVER) {
    try { await api("/api/open", { url }); return toast("Opened in your browser"); } catch { /* fall back */ }
  }
  window.open(url, "_blank", "noopener");
}

function download(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "roadmap";
const prog = (nodeId) => (state.progress[nodeId] ||= { status: "todo", checked: [], note: "", pinDate: "" });
const activeRoadmap = () => state.roadmaps.find((r) => r.id === state.activeRoadmapId) || state.roadmaps[0] || null;
const roadmapById = (id) => state.roadmaps.find((r) => r.id === id);

function locateNode(nodeId) {
  for (const rm of state.roadmaps) {
    for (const sec of rm.sections) {
      const idx = sec.nodes.findIndex((n) => n.id === nodeId);
      if (idx >= 0) return { rm, sec, node: sec.nodes[idx], idx };
    }
  }
  return null;
}
function locateSection(secId) {
  for (const rm of state.roadmaps) {
    const idx = rm.sections.findIndex((s) => s.id === secId);
    if (idx >= 0) return { rm, sec: rm.sections[idx], idx };
  }
  return null;
}
function orderMap(rm) {
  const map = new Map();
  M.allNodes(rm).forEach((n, i) => map.set(n.id, i + 1));
  return map;
}
function move(arr, idx, dir) {
  const j = idx + dir;
  if (j < 0 || j >= arr.length) return;
  [arr[idx], arr[j]] = [arr[j], arr[idx]];
}

/* ---------------- header ---------------- */
function renderHeader() {
  const rm = activeRoadmap();
  $("#rm-select").innerHTML = state.roadmaps.length
    ? state.roadmaps.map((r) => `<option value="${r.id}" ${rm && r.id === rm.id ? "selected" : ""}>${esc(r.title)}</option>`).join("")
    : "<option>No roadmap yet</option>";
  $("#rm-select").disabled = !state.roadmaps.length;
  const total = rm ? S.totalSessions(rm) : 0;
  const done = rm ? S.sessionsDone(rm, state.progress) : 0;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const nodes = rm ? M.allNodes(rm) : [];
  $("#progress-bar").style.width = `${pct}%`;
  $("#progress-text").textContent = rm
    ? `${nodes.filter((n) => S.isClosed(state.progress, n.id)).length}/${nodes.length} topics · ${pct}% of ${total} sessions`
    : "Create a roadmap to get started";
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === ui.view));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${ui.view}`));
}

/* ---------------- roadmap view ---------------- */
function nodeCard(n, order, side) {
  const p = state.progress[n.id];
  const st = p?.status || "todo";
  const ticked = n.checklist.filter((c) => p?.checked?.includes(c.id)).length;
  const videos = n.resources.filter((r) => r.kind === "video").length;
  const meta = [
    `${n.sessions} session${n.sessions > 1 ? "s" : ""}`,
    n.resources.length ? `${videos} video · ${n.resources.length - videos} link` : "",
    ticked ? `${ticked}/${n.checklist.length} ✓` : "",
    p?.pinDate ? `📌 ${fmtDate(p.pinDate)}` : "",
  ].filter(Boolean).join(" · ");
  const editBar = ui.edit ? `
    <span class="edit-bar">
      <span role="button" data-action="move-node" data-id="${n.id}" data-dir="-1" title="Move up">↑</span>
      <span role="button" data-action="move-node" data-id="${n.id}" data-dir="1" title="Move down">↓</span>
    </span>` : "";
  return `<button class="node ${side} ${st} ${n.type === "project" ? "proj" : ""}" data-action="open-node" data-id="${n.id}">
      <span class="idx">${order}</span>
      <span class="t">${esc(n.title)}${st === "done" ? '<span class="badge check">✓</span>' : ""}</span>
      <span class="meta">${esc(meta)}</span>${editBar}
    </button>`;
}

function renderRoadmapView() {
  const el = $("#view-roadmap");
  const rm = activeRoadmap();
  if (!rm) {
    el.innerHTML = `<div class="empty card">
      <h2>No roadmap yet</h2>
      <p>Build your own learning path, import a JSON file, or start from a template.</p>
      <button class="btn primary" data-action="view" data-view="manage">Create or import a roadmap</button>
    </div>`;
    return;
  }
  const order = orderMap(rm);
  const sections = rm.sections.map((sec, si) => {
    const topics = sec.nodes.filter((n) => n.type === "topic");
    const projects = sec.nodes.filter((n) => n.type === "project");
    const closed = sec.nodes.filter((n) => S.isClosed(state.progress, n.id)).length;
    const grid = topics.map((n, i) =>
      nodeCard(n, order.get(n.id), i % 2 ? "right" : "left").replace("<button ", `<button style="grid-row:${Math.floor(i / 2) + 1}" `)).join("");
    const secEdit = ui.edit ? `<div class="sec-tools">
        <button class="btn small" data-action="edit-section" data-id="${sec.id}">Edit</button>
        <button class="btn small" data-action="move-section" data-id="${sec.id}" data-dir="-1">↑</button>
        <button class="btn small" data-action="move-section" data-id="${sec.id}" data-dir="1">↓</button>
        <button class="btn small" data-action="add-node" data-id="${sec.id}" data-type="topic">+ Topic</button>
        <button class="btn small" data-action="add-node" data-id="${sec.id}" data-type="project">+ Project</button>
      </div>` : "";
    return `<div class="sec">
      <div class="sec-head">
        <span class="sec-num">${si + 1}</span><span class="sec-prog">${closed}/${sec.nodes.length}</span>
        <h2>${esc(sec.title)}</h2>${sec.subtitle ? `<small>${esc(sec.subtitle)}</small>` : ""}
      </div>${secEdit}
      <div class="sec-grid">${grid}</div>
      ${projects.map((n) => `<div class="proj-row">${nodeCard(n, order.get(n.id), "")}</div>`).join("")}
      ${!sec.nodes.length ? '<p class="muted center">Empty section — add a topic in edit mode.</p>' : ""}
    </div>`;
  }).join("");

  el.innerHTML = `
    <div class="rm-toolbar">
      <div>
        <h2 class="rm-title"><i class="swatch" style="background:${esc(rm.color)}"></i>${esc(rm.title)}</h2>
        ${rm.description ? `<p class="muted">${esc(rm.description)}</p>` : ""}
      </div>
      <div class="row">
        ${rm.referenceUrl ? `<button class="btn" data-action="open-url" data-url="${esc(rm.referenceUrl)}">Reference ↗</button>` : ""}
        ${ui.edit ? `<button class="btn" data-action="edit-roadmap" data-id="${rm.id}">Roadmap details</button>` : ""}
        <button class="btn ${ui.edit ? "primary" : ""}" data-action="toggle-edit">${ui.edit ? "Done editing" : "✎ Edit"}</button>
      </div>
    </div>
    <div class="legend">
      <span><i class="dot todo"></i>To do</span><span><i class="dot doing"></i>In progress</span>
      <span><i class="dot done"></i>Done</span><span><i class="dot skip"></i>Skipped</span>
      <span><i class="dot proj"></i>Project</span>
      <span class="muted">${ui.edit ? "Edit mode: click a card to edit it." : "Click a topic for resources and its checklist. Numbers show the study order."}</span>
    </div>
    <div class="rm">${sections}</div>
    ${ui.edit ? '<div class="center"><button class="btn primary" data-action="add-section">+ Add section</button></div>' : ""}
    ${!rm.sections.length && !ui.edit ? '<p class="center muted">This roadmap is empty. Click “✎ Edit” to add sections and topics.</p>' : ""}`;
}

/* ---------------- schedule view ---------------- */
function renderScheduleView() {
  const el = $("#view-schedule");
  const t = today();
  const plan = S.buildPlan(state, t);
  const blocks = state.schedule.dailyBlocks;
  const first = plan.find((d) => d.items.length);
  const enabled = state.roadmaps.filter((r) => r.plan.enabled);

  const itemLine = (it) => {
    const loc = locateNode(it.nodeId);
    if (!loc) return "";
    return `<button class="plan-item" data-action="open-node" data-id="${it.nodeId}">
      <i class="swatch" style="background:${esc(loc.rm.color)}"></i>${esc(loc.node.title)}${it.of > 1 ? ` <span class="muted">(${it.part}/${it.of})</span>` : ""}
    </button>`;
  };

  const todayCard = first ? `
    <div class="card today">
      <h2>${first.date === t ? "Today" : "Next study day"} — ${fmtDate(first.date)}</h2>
      ${first.items.map((it) => {
        const loc = locateNode(it.nodeId);
        const p = state.progress[it.nodeId];
        const todo = loc ? loc.node.checklist.filter((c) => !p?.checked?.includes(c.id)).slice(0, 5) : [];
        return `<div class="block"><span class="tag">Study</span><div>${itemLine(it)}
          ${todo.length ? `<ul>${todo.map((c) => `<li>${esc(c.text)}</li>`).join("")}</ul>` : ""}</div></div>`;
      }).join("")}
      ${blocks.map((b) => `<div class="block"><span class="tag other">Daily</span><div>${esc(b)}</div></div>`).join("")}
      ${first.events.map((e) => `<div class="block"><span class="tag event">Agenda</span><div>${esc(e.title)}</div></div>`).join("")}
    </div>` : `<div class="card today"><h2>Nothing scheduled</h2>
      <p class="muted">${state.roadmaps.length ? "Every scheduled roadmap is finished, or no roadmap has scheduling turned on (see Roadmaps)." : "Create a roadmap first."}</p></div>`;

  const paceCards = enabled.map((rm) => {
    const p = S.pace(rm, state, t);
    const lastDay = [...plan].reverse().find((d) => d.items.some((i) => i.roadmapId === rm.id));
    const label = p.diff > 0 ? `🚀 ${p.diff} sessions ahead` : p.diff < 0 ? `⚠️ ${Math.abs(p.diff)} sessions behind` : "✅ On track";
    return `<div class="card pace ${p.diff < 0 ? "behind" : "ahead"}">
      <h3><i class="swatch" style="background:${esc(rm.color)}"></i>${esc(rm.title)} — ${label}</h3>
      <div class="muted">Started ${fmtDate(rm.plan.startDate)} · expected ${p.expected} · done ${Math.round(p.done * 10) / 10} of ${p.total} sessions ·
      ${lastDay ? `finish ≈ <b>${fmtDate(lastDay.date, { day: "numeric", month: "short", year: "numeric" })}</b>` : "finished 🎉"}</div>
    </div>`;
  }).join("");

  const horizon = S.addDays(t, PLAN_WEEKS * 7);
  const weeks = new Map();
  plan.filter((d) => d.date < horizon).forEach((d) => {
    const dow = (S.weekday(d.date) + 6) % 7;
    const monday = S.addDays(d.date, -dow);
    if (!weeks.has(monday)) weeks.set(monday, []);
    weeks.get(monday).push(d);
  });
  const planHtml = [...weeks.entries()].map(([monday, days]) => `
    <div class="week"><h3>Week of ${fmtDate(monday)}</h3>
    ${days.map((d) => `
      <div class="day ${d.date === t ? "is-today" : ""} ${d.off ? "is-off" : ""}">
        <span class="date">${fmtDate(d.date)}</span>
        <span class="items">
          ${d.off ? '<span class="off-label">Day off</span>' : ""}
          ${d.items.map(itemLine).join("")}
          ${d.items.length ? blocks.map((b) => `<span class="other">${esc(b)}</span>`).join("") : ""}
          ${d.events.map((e) => `<span class="event">📅 ${esc(e.title)} <button class="x" data-action="delete-event" data-id="${e.id}" title="Remove">✕</button></span>`).join("")}
        </span>
        <button class="btn small ghost" data-action="toggle-off" data-date="${d.date}">${d.off ? "Undo day off" : "Day off"}</button>
      </div>`).join("")}
    </div>`).join("");

  const s = state.schedule;
  el.innerHTML = `
    <div class="sched-grid">
      <div>${todayCard}${paceCards}
        <h2 class="h-sub">Next ${PLAN_WEEKS} weeks</h2>
        ${planHtml || '<p class="muted">No study days in range.</p>'}
      </div>
      <aside>
        <div class="card">
          <h3>Study days</h3>
          <div class="days">${[1, 2, 3, 4, 5, 6, 0].map((d) =>
            `<label><input type="checkbox" data-action="study-day" value="${d}" ${s.studyDays.includes(d) ? "checked" : ""}>${DAY_SHORT[d]}</label>`).join("")}</div>
          <h3>Daily blocks</h3>
          <p class="muted small">Shown on every study day — e.g. a side project or interview practice. One per line.</p>
          <textarea id="daily-blocks" rows="3">${esc(s.dailyBlocks.join("\n"))}</textarea>
          <button class="btn small" data-action="save-blocks">Save blocks</button>
        </div>
        <form class="card" data-form="event">
          <h3>Add agenda</h3>
          <input type="date" name="date" value="${t}" min="${t}" required>
          <input type="text" name="title" placeholder="e.g. Interview at 10:00" maxlength="120" required>
          <button class="btn small primary">Add</button>
        </form>
        <form class="card" data-form="offday">
          <h3>Day off</h3>
          <p class="muted small">No study on this date — the plan shifts automatically.</p>
          <input type="date" name="date" value="${t}" min="${t}" required>
          <button class="btn small">Mark day off</button>
        </form>
        <p class="muted small">Pin a topic to a date from its panel (📌) to move it in the plan.</p>
      </aside>
    </div>`;
}

/* ---------------- manage view ---------------- */
let templates = null;
async function loadTemplates() {
  if (templates || !HAS_SERVER) return;
  try { templates = await api("/api/templates"); } catch { templates = []; }
  if (ui.view === "manage") renderManageView();
}

function renderManageView() {
  const el = $("#view-manage");
  const t = today();
  const cards = state.roadmaps.map((rm) => {
    const total = S.totalSessions(rm);
    const pct = total ? Math.round((S.sessionsDone(rm, state.progress) / total) * 100) : 0;
    return `<div class="card rm-card">
      <div class="rm-card-head">
        <h3><i class="swatch" style="background:${esc(rm.color)}"></i>${esc(rm.title)}</h3>
        <span class="muted">${M.allNodes(rm).length} topics · ${total} sessions · ${pct}%</span>
      </div>
      <div class="rm-card-plan">
        <label class="inline"><input type="checkbox" data-action="plan-enabled" data-id="${rm.id}" ${rm.plan.enabled ? "checked" : ""}> Include in schedule</label>
        <label class="inline">Start <input type="date" data-action="plan-start" data-id="${rm.id}" value="${esc(rm.plan.startDate)}"></label>
        <label class="inline">Sessions/day <select data-action="plan-per-day" data-id="${rm.id}">
          ${[1, 2, 3].map((n) => `<option ${rm.plan.sessionsPerDay === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      </div>
      <div class="row">
        <button class="btn small primary" data-action="open-roadmap" data-id="${rm.id}">Open</button>
        <button class="btn small" data-action="edit-roadmap" data-id="${rm.id}">Details</button>
        <button class="btn small" data-action="export-roadmap" data-id="${rm.id}">Export JSON</button>
        <button class="btn small danger" data-action="delete-roadmap" data-id="${rm.id}">Delete</button>
      </div>
    </div>`;
  }).join("");

  const tpl = templates === null
    ? '<p class="muted">Loading templates…</p>'
    : templates.length
      ? templates.map((x) => `<div class="tpl"><div><b>${esc(x.title)}</b>${x.language ? ` <span class="pill">${esc(x.language)}</span>` : ""}<br><span class="muted small">${esc(x.description)}</span></div>
          <button class="btn small" data-action="add-template" data-file="${esc(x.file)}">Add</button></div>`).join("")
      : '<p class="muted">No templates found.</p>';

  el.innerHTML = `
    <div class="sched-grid">
      <div>
        <h2 class="h-sub">Your roadmaps</h2>
        ${cards || '<p class="muted">No roadmaps yet.</p>'}
      </div>
      <aside>
        <form class="card" data-form="new-roadmap">
          <h3>New roadmap</h3>
          <input type="text" name="title" placeholder="e.g. Backend with Go" maxlength="120" required>
          <button class="btn small primary">Create</button>
        </form>
        <div class="card">
          <h3>Import</h3>
          <p class="muted small">A roadmap JSON exported from this app (or written by hand — see README).</p>
          <input type="file" accept="application/json,.json" data-action="import-file">
        </div>
        <div class="card"><h3>Templates</h3>${tpl}</div>
        <p class="muted small">Started ${fmtDate(state.createdAt || t, { day: "numeric", month: "short", year: "numeric" })} · data stays on this computer.</p>
      </aside>
    </div>`;
}

/* ---------------- drawer ---------------- */
function openDrawer(kind, id) {
  ui.drawer = { kind, id };
  renderDrawer();
  $("#drawer").classList.add("open");
  $("#scrim").classList.add("open");
  $("#drawer").scrollTop = 0;
}
function closeDrawer() {
  ui.drawer = null;
  $("#drawer").classList.remove("open");
  $("#scrim").classList.remove("open");
}

function renderDrawer() {
  if (!ui.drawer) return;
  const { kind, id } = ui.drawer;
  const body = $("#drawer-body");
  if (kind === "node") body.innerHTML = nodePanel(id);
  else if (kind === "node-edit") body.innerHTML = nodeEditForm(id);
  else if (kind === "section-edit") body.innerHTML = sectionEditForm(id);
  else if (kind === "roadmap-edit") body.innerHTML = roadmapEditForm(id);
}

function nodePanel(id) {
  const loc = locateNode(id);
  if (!loc) return "<p>Topic not found.</p>";
  const { rm, sec, node } = loc;
  const p = state.progress[id] || {};
  const st = p.status || "todo";
  const resources = (kind) => node.resources.filter((r) => r.kind === kind).map((r) => `
    <button class="link" data-action="open-url" data-url="${esc(r.url)}">
      <span class="ico ${kind === "video" ? "" : "doc"}">${kind === "video" ? "▶" : "DOC"}</span>
      <span><span class="lt">${esc(r.title)}</span><span class="ls">${esc(r.note || new URL(r.url).hostname)}</span></span>
    </button>`).join("");
  const videos = resources("video");
  const articles = resources("article");
  return `
    <div class="crumbs">${esc(rm.title)} · ${esc(sec.title)} · #${orderMap(rm).get(id)}</div>
    <h2>${esc(node.title)}</h2>
    ${node.description ? `<p>${esc(node.description)}</p>` : ""}
    <div class="pills"><span class="pill">${node.sessions} session${node.sessions > 1 ? "s" : ""}</span>
      ${node.type === "project" ? '<span class="pill proj">Project</span>' : ""}</div>
    <div class="status">${M.STATUSES.map((s) =>
      `<button data-action="set-status" data-status="${s}" class="${s === st ? "on" : ""}" data-s="${s}">${STATUS_LABEL[s]}</button>`).join("")}</div>
    <div class="pin">
      <label>📌 Start on <input type="date" data-action="pin-date" value="${esc(p.pinDate || "")}"></label>
      ${p.pinDate ? '<button class="btn small ghost" data-action="clear-pin">Unpin</button>' : '<span class="muted small">Pin to move this topic to a specific date.</span>'}
    </div>
    ${node.checklist.length ? `<h3>${node.type === "project" ? "Build steps" : "Checklist"}</h3>
      <div class="checks">${node.checklist.map((c) => {
        const on = p.checked?.includes(c.id);
        return `<label class="${on ? "on" : ""}"><input type="checkbox" data-action="check" data-item="${c.id}" ${on ? "checked" : ""}><span>${esc(c.text)}</span></label>`;
      }).join("")}</div>` : ""}
    ${videos ? `<h3>Videos</h3><div class="links">${videos}</div>` : ""}
    ${articles ? `<h3>Articles & docs</h3><div class="links">${articles}</div>` : ""}
    <h3>Notes</h3>
    <textarea data-action="note" placeholder="What clicked, what is still confusing, extra links…">${esc(p.note || "")}</textarea>
    <div class="row drawer-foot"><button class="btn small" data-action="edit-node" data-id="${id}">✎ Edit topic</button></div>`;
}

function nodeEditForm(id) {
  const loc = locateNode(id);
  if (!loc) return "<p>Topic not found.</p>";
  const { node } = loc;
  return `
    <div class="crumbs">Edit topic</div>
    <form data-form="node" data-id="${id}" class="form">
      <label>Title <input name="title" value="${esc(node.title)}" maxlength="160" required></label>
      <label>Type <select name="type">
        <option value="topic" ${node.type === "topic" ? "selected" : ""}>Topic</option>
        <option value="project" ${node.type === "project" ? "selected" : ""}>Project</option></select></label>
      <label>Sessions (study days it needs) <input name="sessions" type="number" min="1" max="50" value="${node.sessions}"></label>
      <label>Description <textarea name="description" rows="3" maxlength="2000">${esc(node.description)}</textarea></label>
      <label>Checklist — one item per line <textarea name="checklist" rows="5">${esc(node.checklist.map((c) => c.text).join("\n"))}</textarea></label>
      <label>Resources — one per line: <code>Title | https://link | note</code>
        <textarea name="resources" rows="6" placeholder="Intro video | https://www.youtube.com/watch?v=… | 10 min">${esc(M.resourcesToLines(node.resources))}</textarea></label>
      <p class="muted small">YouTube links show up as videos, everything else as articles.</p>
      <div class="row">
        <button class="btn primary">Save</button>
        <button type="button" class="btn" data-action="open-node" data-id="${id}">Cancel</button>
        <span class="grow"></span>
        <button type="button" class="btn danger" data-action="delete-node" data-id="${id}">Delete</button>
      </div>
    </form>`;
}

function sectionEditForm(id) {
  const loc = locateSection(id);
  if (!loc) return "<p>Section not found.</p>";
  return `
    <div class="crumbs">Edit section</div>
    <form data-form="section" data-id="${id}" class="form">
      <label>Title <input name="title" value="${esc(loc.sec.title)}" maxlength="120" required></label>
      <label>Subtitle <input name="subtitle" value="${esc(loc.sec.subtitle)}" maxlength="240"></label>
      <div class="row">
        <button class="btn primary">Save</button>
        <span class="grow"></span>
        <button type="button" class="btn danger" data-action="delete-section" data-id="${id}">Delete section</button>
      </div>
    </form>`;
}

function roadmapEditForm(id) {
  const rm = roadmapById(id);
  if (!rm) return "<p>Roadmap not found.</p>";
  return `
    <div class="crumbs">Roadmap details</div>
    <form data-form="roadmap" data-id="${id}" class="form">
      <label>Title <input name="title" value="${esc(rm.title)}" maxlength="120" required></label>
      <label>Description <textarea name="description" rows="3" maxlength="1000">${esc(rm.description)}</textarea></label>
      <label>Reference link (e.g. the matching roadmap.sh page) <input name="referenceUrl" type="url" value="${esc(rm.referenceUrl)}" placeholder="https://roadmap.sh/ai-engineer"></label>
      <label>Color <span class="colors">${M.PALETTE.map((c) =>
        `<label class="color"><input type="radio" name="color" value="${c}" ${rm.color === c ? "checked" : ""}><i style="background:${c}"></i></label>`).join("")}</span></label>
      <div class="row"><button class="btn primary">Save</button></div>
    </form>`;
}

/* ---------------- render ---------------- */
function render() {
  renderHeader();
  if (ui.view === "roadmap") renderRoadmapView();
  if (ui.view === "schedule") renderScheduleView();
  if (ui.view === "manage") renderManageView();
  renderDrawer();
}

/* ---------------- actions ---------------- */
function setStatus(nodeId, status) {
  const loc = locateNode(nodeId);
  const p = prog(nodeId);
  p.status = status;
  if (status === "done" && loc) p.checked = loc.node.checklist.map((c) => c.id);
  commit();
}

function toggleCheck(nodeId, itemId, on) {
  const loc = locateNode(nodeId);
  const p = prog(nodeId);
  p.checked = on ? [...new Set([...p.checked, itemId])] : p.checked.filter((x) => x !== itemId);
  const all = loc.node.checklist.every((c) => p.checked.includes(c.id));
  if (all) p.status = "done";                                  // last tick finishes the topic
  else if (p.checked.length && p.status === "todo") p.status = "doing";
  else if (p.status === "done") p.status = "doing";
  commit();
}

function addRoadmap(rm) {
  state.roadmaps.push(rm);
  state.activeRoadmapId = rm.id;
  commit();
}

const actions = {
  view: (el) => { ui.view = el.dataset.view; if (ui.view === "manage") loadTemplates(); render(); window.scrollTo(0, 0); },
  "toggle-edit": () => { ui.edit = !ui.edit; closeDrawer(); render(); },
  continue: () => {
    const plan = S.buildPlan(state, today());
    const first = plan.find((d) => d.items.length)?.items[0];
    if (!first) return toast("Nothing left to study 🎉");
    state.activeRoadmapId = first.roadmapId;
    ui.view = "roadmap"; ui.edit = false;
    render();
    document.querySelector(`.node[data-id="${first.nodeId}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    openDrawer("node", first.nodeId);
  },
  "open-node": (el) => openDrawer(ui.edit ? "node-edit" : "node", el.dataset.id),
  "edit-node": (el) => openDrawer("node-edit", el.dataset.id),
  "set-status": (el) => setStatus(ui.drawer.id, el.dataset.status),
  "clear-pin": () => { prog(ui.drawer.id).pinDate = ""; commit(); },
  "open-url": (el) => openUrl(el.dataset.url),
  "move-node": (el) => { const l = locateNode(el.dataset.id); move(l.sec.nodes, l.idx, Number(el.dataset.dir)); commit(); },
  "delete-node": (el) => {
    const l = locateNode(el.dataset.id);
    if (!confirm(`Delete “${l.node.title}”?`)) return;
    l.sec.nodes.splice(l.idx, 1);
    delete state.progress[l.node.id];
    closeDrawer(); commit();
  },
  "add-node": (el) => {
    const l = locateSection(el.dataset.id);
    const n = M.newNode(el.dataset.type);
    l.sec.nodes.push(n);
    commit(); openDrawer("node-edit", n.id);
  },
  "add-section": () => {
    const rm = activeRoadmap();
    const sec = M.newSection();
    rm.sections.push(sec);
    commit(); openDrawer("section-edit", sec.id);
  },
  "edit-section": (el) => openDrawer("section-edit", el.dataset.id),
  "move-section": (el) => { const l = locateSection(el.dataset.id); move(l.rm.sections, l.idx, Number(el.dataset.dir)); commit(); },
  "delete-section": (el) => {
    const l = locateSection(el.dataset.id);
    if (!confirm(`Delete section “${l.sec.title}” and its ${l.sec.nodes.length} topics?`)) return;
    l.sec.nodes.forEach((n) => delete state.progress[n.id]);
    l.rm.sections.splice(l.idx, 1);
    closeDrawer(); commit();
  },
  "edit-roadmap": (el) => openDrawer("roadmap-edit", el.dataset.id),
  "open-roadmap": (el) => { state.activeRoadmapId = el.dataset.id; ui.view = "roadmap"; commit(); },
  "export-roadmap": (el) => { const rm = roadmapById(el.dataset.id); download(`${slug(rm.title)}.json`, M.exportRoadmap(rm)); },
  "delete-roadmap": (el) => {
    const rm = roadmapById(el.dataset.id);
    if (!confirm(`Delete roadmap “${rm.title}” and all its progress? Export it first if you want a backup.`)) return;
    M.allNodes(rm).forEach((n) => delete state.progress[n.id]);
    state.roadmaps = state.roadmaps.filter((r) => r.id !== rm.id);
    if (state.activeRoadmapId === rm.id) state.activeRoadmapId = state.roadmaps[0]?.id || null;
    commit();
  },
  "add-template": async (el) => {
    try {
      const raw = await api(`/api/templates/${encodeURIComponent(el.dataset.file)}`);
      addRoadmap(M.normalizeRoadmap(raw, today(), M.PALETTE[state.roadmaps.length % M.PALETTE.length]));
      toast("Template added");
    } catch (e) { toast(`Could not add template: ${e.message}`); }
  },
  "save-blocks": () => {
    state.schedule.dailyBlocks = $("#daily-blocks").value.split("\n").map((s) => s.trim()).filter(Boolean);
    commit(); toast("Daily blocks saved");
  },
  "delete-event": (el) => { state.schedule.events = state.schedule.events.filter((e) => e.id !== el.dataset.id); commit(); },
  "toggle-off": (el) => {
    const d = el.dataset.date; const off = state.schedule.offDays;
    state.schedule.offDays = off.includes(d) ? off.filter((x) => x !== d) : [...off, d].sort();
    commit();
  },
};

const changeActions = {
  "rm-select": (el) => { state.activeRoadmapId = el.value; closeDrawer(); commit(); },
  check: (el) => toggleCheck(ui.drawer.id, el.dataset.item, el.checked),
  "pin-date": (el) => { prog(ui.drawer.id).pinDate = el.value; commit(); },
  "study-day": () => {
    state.schedule.studyDays = [...document.querySelectorAll('[data-action="study-day"]:checked')].map((i) => Number(i.value));
    commit();
  },
  "plan-enabled": (el) => { roadmapById(el.dataset.id).plan.enabled = el.checked; commit(); },
  "plan-start": (el) => { if (el.value) { roadmapById(el.dataset.id).plan.startDate = el.value; commit(); } },
  "plan-per-day": (el) => { roadmapById(el.dataset.id).plan.sessionsPerDay = Number(el.value); commit(); },
  "import-file": async (el) => {
    const file = el.files?.[0];
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      addRoadmap(M.normalizeRoadmap(raw, today(), M.PALETTE[state.roadmaps.length % M.PALETTE.length]));
      toast(`Imported “${file.name}”`);
    } catch (e) { toast(`Import failed: ${e.message}`); }
    el.value = "";
  },
};

const forms = {
  node: (form, data) => {
    const { node } = locateNode(form.dataset.id);
    node.title = data.get("title").trim() || node.title;
    node.type = M.NODE_TYPES.includes(data.get("type")) ? data.get("type") : "topic";
    node.sessions = Math.min(50, Math.max(1, Math.round(Number(data.get("sessions")) || 1)));
    node.description = data.get("description").trim();
    node.checklist = M.parseChecklistLines(data.get("checklist"), node.checklist);
    node.resources = M.parseResourceLines(data.get("resources"), node.resources);
    const p = state.progress[node.id];
    if (p) p.checked = p.checked.filter((idc) => node.checklist.some((c) => c.id === idc));
    commit(); openDrawer("node", node.id); toast("Saved");
  },
  section: (form, data) => {
    const { sec } = locateSection(form.dataset.id);
    sec.title = data.get("title").trim() || sec.title;
    sec.subtitle = data.get("subtitle").trim();
    closeDrawer(); commit();
  },
  roadmap: (form, data) => {
    const rm = roadmapById(form.dataset.id);
    rm.title = data.get("title").trim() || rm.title;
    rm.description = data.get("description").trim();
    const ref = data.get("referenceUrl").trim();
    rm.referenceUrl = /^https?:\/\//.test(ref) ? ref : "";
    rm.color = data.get("color") || rm.color;
    closeDrawer(); commit();
  },
  "new-roadmap": (form, data) => {
    addRoadmap(M.newRoadmap(data.get("title"), today(), M.PALETTE[state.roadmaps.length % M.PALETTE.length]));
    ui.view = "roadmap"; ui.edit = true; render();
  },
  event: (form, data) => {
    state.schedule.events.push({ id: M.uid("ev"), date: data.get("date"), title: data.get("title").trim() });
    state.schedule.events.sort((a, b) => a.date.localeCompare(b.date));
    commit(); toast("Agenda added");
  },
  offday: (form, data) => {
    const d = data.get("date");
    if (!state.schedule.offDays.includes(d)) state.schedule.offDays = [...state.schedule.offDays, d].sort();
    commit(); toast("Day off added");
  },
};

function bind() {
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el || el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") return;
    const fn = actions[el.dataset.action];
    if (fn) { e.preventDefault(); e.stopPropagation(); fn(el); }
  });
  document.addEventListener("change", (e) => {
    const key = e.target.id === "rm-select" ? "rm-select" : e.target.dataset.action;
    changeActions[key]?.(e.target);
  });
  document.addEventListener("input", (e) => {
    if (e.target.dataset.action !== "note" || !ui.drawer) return;
    prog(ui.drawer.id).note = e.target.value;
    save();                                     // no re-render while typing
  });
  document.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-form]");
    if (!form) return;
    e.preventDefault();
    forms[form.dataset.form]?.(form, new FormData(form));
  });
  $("#drawer-close").addEventListener("click", closeDrawer);
  $("#scrim").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
}

function heartbeat() {   // lets app.py stop its server after the window is closed
  if (!HAS_SERVER) return;
  const ping = () => api("/api/ping", {}).catch(() => {});
  ping();
  setInterval(ping, 20000);
}

async function init() {
  await load();
  bind();
  render();
  heartbeat();
  if (!HAS_SERVER) toast("Browser mode: data is kept in this browser only");
  if (!state.roadmaps.length) { ui.view = "manage"; loadTemplates(); render(); }
  save();
}

init();
