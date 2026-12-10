"""Integration tests for the local HTTP server (standard library only).

Run:  python -m unittest discover -s tests
"""
import json
import sys
import tempfile
import threading
import unittest
import unittest.mock
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app  # noqa: E402


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.server, cls.token, _ = app.create_server(0, Path(cls.tmp.name), token="test-token")
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.tmp.cleanup()

    def request(self, path, body=None, token="test-token"):
        data = None if body is None else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method="POST" if data else "GET")
        req.add_header("Content-Type", "application/json")
        if token:
            req.add_header("X-Token", token)
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as err:
            return err.code, err.read()

    def test_serves_index(self):
        status, body = self.request("/", token=None)
        self.assertEqual(status, 200)
        self.assertIn(b"<title>Roadmap Planner</title>", body)

    def test_api_requires_token(self):
        self.assertEqual(self.request("/api/state", token=None)[0], 403)
        self.assertEqual(self.request("/api/state", token="wrong")[0], 403)
        self.assertEqual(self.request("/api/state", {"x": 1}, token=None)[0], 403)

    def test_state_round_trip(self):
        state = {"version": 1, "roadmaps": [], "note": "héllo"}
        self.assertEqual(self.request("/api/state", state)[0], 200)
        status, body = self.request("/api/state")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), state)

    def test_rejects_bad_state(self):
        self.assertEqual(self.request("/api/state", [1, 2])[0], 400)

    def test_open_only_allows_http(self):
        self.assertEqual(self.request("/api/open", {"url": "file:///etc/passwd"})[0], 400)

    def test_path_traversal_is_blocked(self):
        self.assertEqual(self.request("/../app.py", token=None)[0], 404)
        self.assertEqual(self.request("/api/templates/..%2Fapp.py")[0], 404)

    def test_templates_listed_and_valid(self):
        status, body = self.request("/api/templates")
        self.assertEqual(status, 200)
        items = json.loads(body)
        self.assertTrue(items)
        for item in items:
            status, raw = self.request(f"/api/templates/{item['file']}")
            self.assertEqual(status, 200)
            self.assertIsInstance(json.loads(raw)["sections"], list)


class DataDirTest(unittest.TestCase):
    def test_env_override_wins(self):
        with unittest.mock.patch.dict("os.environ", {"ROADMAP_PLANNER_DATA": "/tmp/rp-x"}):
            self.assertEqual(app.default_data_dir(), Path("/tmp/rp-x"))

    def test_source_run_uses_local_data_folder(self):
        with unittest.mock.patch.dict("os.environ", {}, clear=True), unittest.mock.patch.object(app, "FROZEN", False):
            self.assertEqual(app.default_data_dir(), app.SOURCE_DIR / "data")

    def test_installed_build_uses_app_data_folder(self):
        with unittest.mock.patch.dict("os.environ", {"LOCALAPPDATA": "C:/Users/x/AppData/Local"}, clear=True), \
                unittest.mock.patch.object(app, "FROZEN", True), unittest.mock.patch.object(app.sys, "platform", "win32"):
            self.assertEqual(app.default_data_dir(), Path("C:/Users/x/AppData/Local") / "RoadmapPlanner")


if __name__ == "__main__":
    unittest.main()
