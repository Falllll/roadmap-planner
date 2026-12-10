# Roadmap Planner

A local-first desktop app for following a learning roadmap **and actually scheduling it**.
Build your own roadmap (sections → topics → checklist + video/article links), track progress,
and let the planner lay it out day by day, without notifications, accounts or a cloud backend.

![Roadmap view](docs/roadmap.png)

## Why

Roadmap sites tell you *what* to learn but not *when*. Calendar and to-do apps know *when* but
not *what*, and they keep nagging you with notifications. This app connects the two:

- the roadmap is the source of truth for **what's left**
- the scheduler turns it into a **day-by-day plan** built around the material (study sessions), not hour slots
- if you fall behind, the plan **shifts by itself**, and a pace card shows how far ahead or behind you are

## Features

- **Visual roadmap** with numbered study order, sections, topics and portfolio projects
- **Topic panel**: status (to do / in progress / done / skip), checklist, YouTube & article links
  (opened in your default browser), personal notes
- **Built-in editor**: add, edit, reorder and delete sections and topics; resources are plain
  `Title | URL | note` lines
- **Multiple roadmaps** with import/export as JSON, plus bundled templates
- **Scheduler**
  - study days of the week, sessions per day per roadmap, start date
  - **pin** a topic to a date to move it in the plan
  - **days off** and **agenda items** (interviews, deadlines…)
  - **daily blocks** shown every study day (e.g. "side project", "interview practice")
  - ahead/behind pace and estimated finish date per roadmap
- **Local-first**: everything is stored in `data/state.json` on your machine

| Topic panel | Schedule | Editor |
|---|---|---|
| ![Topic panel](docs/topic-panel.png) | ![Schedule](docs/schedule.png) | ![Editor](docs/editor.png) |

## Quick start

Requirements: **Python 3.9+** and Edge or Chrome (any OS). No `pip install`, no build step.

```bash
git clone https://github.com/<your-user>/roadmap-planner.git
cd roadmap-planner
python app.py            # opens the app window
```

On Windows you can also double-click `start.bat` (runs without a console window).

```bash
python app.py --no-window --port 8765   # server only, prints the URL to open
```

When the window is closed, the server stops on its own after ~1 minute.

## Roadmap JSON format

Exported files and templates use the same shape. Only `sections` is required.

```json
{
  "title": "Backend with Go",
  "description": "optional",
  "referenceUrl": "https://roadmap.sh/golang",
  "sections": [
    {
      "title": "Basics",
      "subtitle": "optional",
      "nodes": [
        {
          "type": "topic",
          "title": "Goroutines & channels",
          "description": "optional",
          "sessions": 2,
          "checklist": ["goroutines", "buffered channels", "select"],
          "resources": [
            { "title": "Concurrency in Go", "url": "https://www.youtube.com/watch?v=…", "note": "30 min" },
            { "title": "Effective Go", "url": "https://go.dev/doc/effective_go" }
          ]
        }
      ]
    }
  ]
}
```

- `type`: `topic` or `project`
- `sessions`: how many study sessions (days) the topic needs (1–50)
- YouTube URLs are shown as videos and everything else as articles. Non-http(s) links are dropped on import.

## How it works

```
app.py  ──  ThreadingHTTPServer on 127.0.0.1 (random port, per-run token)
 ├── GET  /                     static UI from web/
 ├── GET  /api/state            whole app state (JSON)
 ├── POST /api/state            atomic write → data/state.json
 ├── GET  /api/templates[/file] bundled roadmap templates
 ├── POST /api/open             open a link in the default browser
 └── POST /api/ping             heartbeat; server exits after the window closes

web/js/
 ├── model.js     ids, defaults, import validation, editor line parsers   (pure)
 ├── schedule.js  planner + pace, no DOM and no clock ("today" is passed in) (pure)
 └── main.js      rendering and event delegation (vanilla JS, ES modules)
```

Design choices:

- **Zero dependencies.** The Python standard library and vanilla JS keep it small and fast to start, with nothing to update.
- **Deterministic scheduler.** `buildPlan(state, today)` is a pure function, so the rules are unit-tested:
  topics keep their slot until finished, in-progress topics go first, pins hold a topic until its date,
  and days off shift everything.
- **Safe local server.** It binds to `127.0.0.1` only. API calls need a random per-run token. Static files
  are confined to `web/` and `templates/` (path traversal is blocked). Writes are atomic, and a corrupt
  state file is kept aside instead of being overwritten.
- **Imports are untrusted.** They are validated, unknown fields are dropped, ids are regenerated and links
  are restricted to http(s).

## Tests

```bash
python -m unittest discover -s tests   # HTTP server: auth, persistence, traversal, templates
npm test                               # scheduler & model (node:test, no packages)
```

CI runs both on every push (`.github/workflows/ci.yml`).

## Templates

| File | Content |
|---|---|
| `templates/ai-engineer.id.json` | AI Engineer path (in Indonesian): Python, math, ML, deep learning, LLMs, RAG, agents, production, plus 6 portfolio projects. Every link was checked when it was added. |
| `templates/example-git.json` | Tiny English example of the format |

The roadmap layout is inspired by [roadmap.sh](https://roadmap.sh). No roadmap.sh content is included:
templates are written from scratch, and `referenceUrl` only links to the matching roadmap.sh page.
Videos and articles belong to their creators. The app only links to them.

## License

MIT © 2026 Faldi Harido Fihan
