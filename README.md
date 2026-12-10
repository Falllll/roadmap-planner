<p align="center"><img src="assets/icon.png" width="72" alt=""></p>

# Roadmap Planner

A local-first desktop app for following a learning roadmap **and actually scheduling it**.
Build your own roadmap (sections → topics → checklist + video/article links), track progress,
and let the planner lay it out day by day, without notifications, accounts or a cloud backend.

<p align="center">
  <a href="https://github.com/Falllll/roadmap-planner/releases/latest/download/RoadmapPlanner-Setup.exe"><b>⬇ Download for Windows</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Falllll/roadmap-planner/releases/latest/download/RoadmapPlanner-windows-portable.zip">Portable .zip</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Falllll/roadmap-planner/releases">All releases</a>
</p>
<p align="center"><sub>No Python needed: download, install, done. Windows 10/11.</sub></p>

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

## Download (Windows)

1. Download **[RoadmapPlanner-Setup.exe](https://github.com/Falllll/roadmap-planner/releases/latest/download/RoadmapPlanner-Setup.exe)** and run it. No admin rights or Python needed.
   - Prefer no installer? Download the **[portable .zip](https://github.com/Falllll/roadmap-planner/releases/latest/download/RoadmapPlanner-windows-portable.zip)**, unzip it, and run `RoadmapPlanner.exe`.
2. Start **Roadmap Planner** from the Start menu or the desktop shortcut.

The app is not code-signed, so Windows SmartScreen may warn on first run: click **More info → Run anyway**.
Your data is stored in `%LOCALAPPDATA%\RoadmapPlanner\state.json` and is kept when you uninstall or update. To update, download and run the installer again.
The app window uses Microsoft Edge, which ships with Windows 10 and 11.

## Run from source

Requirements: **Python 3.9+** and Edge or Chrome (any OS). No `pip install` and no build step.

```bash
git clone https://github.com/Falllll/roadmap-planner.git
cd roadmap-planner
python app.py                            # opens the app window
python app.py --no-window --port 8765    # server only, prints the URL
```

On Windows you can also double-click `start.bat`. When run from source, data goes to `./data/`.
After the window is closed, the server stops on its own within about a minute.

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
python -m unittest discover -s tests   # HTTP server: auth, persistence, traversal, templates, data folder
npm test                               # scheduler & model (node:test, no packages)
```

CI runs both on every push (`.github/workflows/ci.yml`).

## Releasing

Pushing a version tag builds and publishes the Windows release automatically (`.github/workflows/release.yml`):

```bash
git tag v1.0.0
git push origin v1.0.0
```

The pipeline runs the tests, bundles the app with **PyInstaller** (`packaging/build.py`), builds the installer with
**Inno Setup** (`packaging/installer.iss`), and attaches the installer and a portable zip to a GitHub Release.
Keep `__version__` in `app.py` in step with the tag.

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
