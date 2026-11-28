"""Run against the local helper started by open-canvas.cmd; opens no folders."""
import http.client
import json
import unittest
from pathlib import Path

class DesktopHelperBoundaryTests(unittest.TestCase):
    def request(self, method, endpoint, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", 8766, timeout=6)
        try:
            connection.request(method, endpoint, body=body, headers=headers or {})
            result = connection.getresponse()
            return result.status, json.loads(result.read())
        finally:
            connection.close()

    def test_revision(self):
        code, result = self.request("GET", "/ping")
        self.assertEqual(code, 200)
        self.assertEqual(result["revision"], 3)

    def test_browser_requests_are_rejected(self):
        for headers in ({}, {"Origin":"http://127.0.0.1:8765", "X-Daguahub-Desktop":"1"},
                        {"Sec-Fetch-Site":"same-site", "X-Daguahub-Desktop":"1"},
                        {"Host":"elsewhere:8766", "X-Daguahub-Desktop":"1"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.request("POST", "/open", "{}", headers)[0], 403)

    def test_only_exact_asset_directory_is_allowed(self):
        root = Path(__file__).resolve().parents[2]
        for folder in (root, root / "daguahub/data/assets", root / "desktop-helper.ps1", root / "not-present"):
            with self.subTest(folder=folder):
                self.assertEqual(self.request("POST", "/open", json.dumps({"path":str(folder)}),
                                 {"X-Daguahub-Desktop":"1"})[0], 403)

    def test_malformed_json_and_other_routes(self):
        headers = {"X-Daguahub-Desktop":"1"}
        self.assertEqual(self.request("POST", "/open", "{bad", headers)[0], 400)
        self.assertEqual(self.request("POST", "/other", "{}", headers)[0], 404)
        self.assertEqual(self.request("GET", "/open", headers=headers)[0], 404)

if __name__ == "__main__":
    unittest.main()
