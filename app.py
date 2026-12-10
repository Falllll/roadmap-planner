"""Roadmap Planner — local-first learning roadmap & schedule app.

Standard library only. Starts a small HTTP server on 127.0.0.1 and opens the UI
in an Edge/Chrome "app" window (or the default browser as a fallback).

    python app.py              # start and open the window
    python app.py --no-window  # server only (prints the URL)
    python app.py --port 8765  # fixed port

Installed builds (PyInstaller) keep user data in the OS app-data folder,
e.g. %LOCALAPPDATA%\\RoadmapPlanner on Windows.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import secrets
import shutil
import subprocess
import sys
import threading
import time
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

__version__ = "1.0.0"

FROZEN = getattr(sys, "frozen", False)  # True inside the PyInstaller build
SOURCE_DIR = Path(__file__).resolve().parent
RESOURCE_DIR = Path(getattr(sys, "_MEIPASS", SOURCE_DIR))  # bundled web/ and templates/ live here
WEB_DIR = RESOURCE_DIR / "web"
TEMPLATE_DIR = RESOURCE_DIR / "templates"


def default_data_dir() -> Path:
    """Where user data lives: ./data when run from source, the OS app-data folder when installed."""
    override = os.environ.get("ROADMAP_PLANNER_DATA")
    if override:
        return Path(override)
    if not FROZEN:
        return SOURCE_DIR / "data"
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / "RoadmapPlanner"


DATA_DIR = default_data_dir()

MAX_BODY_BYTES = 5 * 1024 * 1024
HEARTBEAT_TIMEOUT_S = 75  # the UI pings every 20 s
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}

log = logging.getLogger("roadmap-planner")


class Store:
    """Persists the whole app state as one JSON document (atomic writes)."""

    def __init__(self, data_dir: Path) -> None:
        self.path = data_dir / "state.json"
        self._lock = threading.Lock()

    def read(self) -> dict:
        if not self.path.exists():
            return {}
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            broken = self.path.with_name(f"state.broken-{int(time.time())}.json")
            self.path.replace(broken)  # keep it for inspection, never silently drop progress
            log.exception("state.json unreadable, moved to %s", broken.name)
            return {}

    def write(self, state: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        with self._lock:
            tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
            os.replace(tmp, self.path)


def list_templates() -> list[dict]:
    items = []
    for f in sorted(TEMPLATE_DIR.glob("*.json")):
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            log.warning("skipping invalid template %s", f.name)
            continue
        items.append({
            "file": f.name,
            "title": data.get("title", f.stem),
            "description": data.get("description", ""),
            "language": data.get("language", ""),
        })
    return items


def make_handler(store: Store, token: str, app_state: dict) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        server_version = "RoadmapPlanner/1.0"

        def log_message(self, fmt: str, *args) -> None:
            log.debug("%s - %s", self.address_string(), fmt % args)

        # ---------- helpers ----------
        def _send(self, status: int, body: bytes, ctype: str = "application/json; charset=utf-8") -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            self.wfile.write(body)

        def _json(self, status: int, payload) -> None:
            self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"))

        def _authorized(self) -> bool:
            return secrets.compare_digest(self.headers.get("X-Token", ""), token)

        def _body(self):
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY_BYTES:
                return None
            try:
                return json.loads(self.rfile.read(length).decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                return None

        # ---------- routes ----------
        def do_GET(self) -> None:
            path = unquote(urlparse(self.path).path)
            if path.startswith("/api/"):
                if not self._authorized():
                    return self._json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
                if path == "/api/state":
                    return self._json(HTTPStatus.OK, store.read())
                if path == "/api/templates":
                    return self._json(HTTPStatus.OK, list_templates())
                if path.startswith("/api/templates/"):
                    return self._serve_file(TEMPLATE_DIR, path.removeprefix("/api/templates/"))
                return self._json(HTTPStatus.NOT_FOUND, {"error": "not found"})
            self._serve_file(WEB_DIR, "index.html" if path in ("", "/") else path.lstrip("/"))

        def do_POST(self) -> None:
            path = urlparse(self.path).path
            if not self._authorized():
                return self._json(HTTPStatus.FORBIDDEN, {"error": "forbidden"})
            if path == "/api/ping":
                app_state["last_ping"] = time.monotonic()
                return self._json(HTTPStatus.OK, {"ok": True})
            payload = self._body()
            if payload is None:
                return self._json(HTTPStatus.BAD_REQUEST, {"error": "invalid json body"})
            if path == "/api/state":
                if not isinstance(payload, dict):
                    return self._json(HTTPStatus.BAD_REQUEST, {"error": "state must be an object"})
                store.write(payload)
                return self._json(HTTPStatus.OK, {"ok": True})
            if path == "/api/open":
                url = str(payload.get("url", ""))
                if urlparse(url).scheme not in ("http", "https"):
                    return self._json(HTTPStatus.BAD_REQUEST, {"error": "only http(s) links"})
                webbrowser.open(url)  # user's default browser keeps their logins
                return self._json(HTTPStatus.OK, {"ok": True})
            self._json(HTTPStatus.NOT_FOUND, {"error": "not found"})

        def _serve_file(self, root: Path, rel: str) -> None:
            target = (root / rel).resolve()
            if root.resolve() not in target.parents or not target.is_file():
                return self._json(HTTPStatus.NOT_FOUND, {"error": "not found"})
            ctype = CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream")
            self._send(HTTPStatus.OK, target.read_bytes(), ctype)

    return Handler


def create_server(port: int = 0, data_dir: Path = DATA_DIR, token: str | None = None):
    """Build (but do not start) the server. Returns (server, token, app_state)."""
    token = token or secrets.token_urlsafe(24)
    app_state = {"last_ping": time.monotonic()}
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(Store(data_dir), token, app_state))
    return server, token, app_state


def find_browser() -> str | None:
    names = ["msedge", "microsoft-edge", "google-chrome", "chrome", "chromium", "chromium-browser"]
    candidates = [shutil.which(n) for n in names]
    for env in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
        root = os.environ.get(env)
        if root:
            candidates += [
                str(Path(root) / "Microsoft/Edge/Application/msedge.exe"),
                str(Path(root) / "Google/Chrome/Application/chrome.exe"),
            ]
    return next((c for c in candidates if c and Path(c).is_file()), None)


def open_window(url: str) -> subprocess.Popen | None:
    browser = find_browser()
    if browser is None:
        webbrowser.open(url)
        return None
    profile = DATA_DIR / ".window-profile"  # separate profile = separate process we can watch
    profile.mkdir(parents=True, exist_ok=True)
    return subprocess.Popen([
        browser, f"--app={url}", f"--user-data-dir={profile}",
        "--window-size=1320,880", "--no-first-run", "--no-default-browser-check",
    ])


def shutdown_when_closed(server, proc, app_state) -> None:
    time.sleep(HEARTBEAT_TIMEOUT_S)
    while True:
        window_gone = proc is None or proc.poll() is not None
        stale = time.monotonic() - app_state["last_ping"] > HEARTBEAT_TIMEOUT_S
        if window_gone and stale:
            log.info("window closed, shutting down")
            server.shutdown()
            return
        time.sleep(5)


def main() -> None:
    parser = argparse.ArgumentParser(description="Roadmap Planner")
    parser.add_argument("--port", type=int, default=0, help="port (default: random free port)")
    parser.add_argument("--no-window", action="store_true", help="do not open a window")
    parser.add_argument("--version", action="version", version=f"Roadmap Planner {__version__}")
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(filename=DATA_DIR / "app.log", level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")

    server, token, app_state = create_server(args.port)
    url = f"http://127.0.0.1:{server.server_address[1]}/?t={token}"
    log.info("serving on %s", url.split("?")[0])
    if args.no_window:
        if sys.stdout:  # windowed builds have no console
            print(f"Roadmap Planner running at {url}  (Ctrl+C to stop)", flush=True)
    else:
        proc = open_window(url)
        threading.Thread(target=shutdown_when_closed, args=(server, proc, app_state), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
