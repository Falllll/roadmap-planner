// Data model helpers: ids, defaults, validation of imported roadmaps.
// Pure functions only (no DOM) so they can be unit-tested with `node --test`.

export const STATE_VERSION = 1;
export const NODE_TYPES = ["topic", "project"];
export const STATUSES = ["todo", "doing", "done", "skip"];
export const PALETTE = ["#f59e0b", "#3b82f6", "#10b981", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#64748b"];

const MAX_SESSIONS = 50;

export function uid(prefix = "id") {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-4)}`;
}

export function emptyState(todayIso) {
  return {
    version: STATE_VERSION,
    activeRoadmapId: null,
    roadmaps: [],
    progress: {},              // nodeId -> { status, checked: [itemId], note, pinDate }
    schedule: {
      studyDays: [1, 2, 3, 4, 5],  // 0 = Sunday
      dailyBlocks: [],             // free-text blocks shown every study day
      events: [],                  // { id, date, title }
      offDays: [],                 // ISO dates with no study
    },
    createdAt: todayIso,
  };
}

export function newRoadmap(title, todayIso, color = PALETTE[0]) {
  return {
    id: uid("rm"),
    title: title.trim() || "Untitled roadmap",
    description: "",
    referenceUrl: "",
    color,
    plan: { enabled: true, startDate: todayIso, sessionsPerDay: 1 },
    sections: [],
  };
}

export function newSection(title = "New section") {
  return { id: uid("sec"), title, subtitle: "", nodes: [] };
}

export function newNode(type = "topic") {
  return {
    id: uid("node"),
    type: NODE_TYPES.includes(type) ? type : "topic",
    title: type === "project" ? "New project" : "New topic",
    description: "",
    sessions: 1,
    checklist: [],
    resources: [],
  };
}

const str = (v, max = 2000) => (typeof v === "string" ? v.slice(0, max) : "");
const isHttpUrl = (u) => {
  try { return ["http:", "https:"].includes(new URL(u).protocol); } catch { return false; }
};

/** Returns the YouTube video id for watch / youtu.be / shorts / embed URLs, else null. */
export function youTubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    if (host === "youtu.be") return u.pathname.slice(1, 12) || null;
    if (host === "youtube.com") {
      if (u.searchParams.get("v")) return u.searchParams.get("v");
      const m = u.pathname.match(/^\/(shorts|embed|live)\/([\w-]{11})/);
      return m ? m[2] : null;
    }
  } catch { /* not a URL */ }
  return null;
}

export function resourceKind(url) {
  return youTubeId(url) ? "video" : "article";
}

/**
 * Validates and cleans a roadmap coming from an import or a template.
 * Unknown fields are dropped, ids are regenerated (so importing twice never collides),
 * invalid links are removed. Throws on input that is not a roadmap at all.
 */
export function normalizeRoadmap(raw, todayIso, color) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.sections)) {
    throw new Error("Not a roadmap file: missing \"sections\" array");
  }
  const rm = newRoadmap(str(raw.title, 120) || "Imported roadmap", todayIso, color);
  rm.description = str(raw.description, 1000);
  rm.referenceUrl = isHttpUrl(raw.referenceUrl) ? raw.referenceUrl : "";
  rm.sections = raw.sections.filter((s) => s && typeof s === "object").map((s) => ({
    id: uid("sec"),
    title: str(s.title, 120) || "Section",
    subtitle: str(s.subtitle, 240),
    nodes: (Array.isArray(s.nodes) ? s.nodes : []).filter((n) => n && typeof n === "object").map((n) => ({
      id: uid("node"),
      type: NODE_TYPES.includes(n.type) ? n.type : "topic",
      title: str(n.title, 160) || "Topic",
      description: str(n.description, 2000),
      sessions: Math.min(MAX_SESSIONS, Math.max(1, Math.round(Number(n.sessions) || 1))),
      checklist: (Array.isArray(n.checklist) ? n.checklist : [])
        .map((c) => str(typeof c === "string" ? c : c?.text, 300).trim())
        .filter(Boolean)
        .map((text) => ({ id: uid("chk"), text })),
      resources: (Array.isArray(n.resources) ? n.resources : [])
        .filter((r) => r && isHttpUrl(r.url))
        .map((r) => ({
          id: uid("res"),
          title: str(r.title, 200) || r.url,
          url: r.url,
          note: str(r.note, 200),
          kind: resourceKind(r.url),
        })),
    })),
  }));
  return rm;
}

/** Export shape: no ids, no progress — just the shareable roadmap content. */
export function exportRoadmap(rm) {
  return {
    title: rm.title,
    description: rm.description,
    referenceUrl: rm.referenceUrl,
    sections: rm.sections.map((s) => ({
      title: s.title,
      subtitle: s.subtitle,
      nodes: s.nodes.map((n) => ({
        type: n.type,
        title: n.title,
        description: n.description,
        sessions: n.sessions,
        checklist: n.checklist.map((c) => c.text),
        resources: n.resources.map((r) => ({ title: r.title, url: r.url, note: r.note })),
      })),
    })),
  };
}

/** Parses the editor's "one resource per line" textarea: `Title | https://url | note`. */
export function parseResourceLines(text, previous = []) {
  const byUrl = new Map(previous.map((r) => [r.url, r]));
  return text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    // the URL is the anchor: everything before it is the title (titles may contain "|"), after it the note
    const parts = line.split("|").map((p) => p.trim());
    const at = parts.findIndex(isHttpUrl);
    if (at < 0) return null;
    const url = parts[at];
    const old = byUrl.get(url);
    return {
      id: old?.id || uid("res"),
      title: parts.slice(0, at).join(" | ") || old?.title || url,
      url,
      note: parts.slice(at + 1).join(" | "),
      kind: resourceKind(url),
    };
  }).filter(Boolean);
}

export function resourcesToLines(resources) {
  return resources.map((r) => [r.title, r.url, r.note].filter(Boolean).join(" | ")).join("\n");
}

/** Keeps checklist item ids (and therefore ticks) for lines whose text did not change. */
export function parseChecklistLines(text, previous = []) {
  const byText = new Map(previous.map((c) => [c.text, c]));
  return text.split("\n").map((t) => t.trim()).filter(Boolean)
    .map((t) => byText.get(t) || { id: uid("chk"), text: t });
}

export function allNodes(rm) {
  return rm.sections.flatMap((s) => s.nodes);
}
