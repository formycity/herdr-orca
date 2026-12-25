import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/better-changes"))
import hosting
from hosting import detect, endpoint, Forge


class Hosting(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        config = Path(tmp.name) / "hosting.json"
        p = patch.object(hosting, "CONFIG", config)
        p.start()
        self.addCleanup(p.stop)
        config.write_text(json.dumps({"https://forge.local:8443/git": {"provider": "GitLab"},
                                      "https://tea.local": {"provider": "Gitea"}}))

    def test_remote(self):
        a = detect("https://forge.local:8443/git/group/sub/repo.git")
        self.assertEqual(a["repo"], "group/sub/repo")
        self.assertEqual(a, detect("ssh://git@forge.local:2222/group/sub/repo.git"))
        self.assertEqual(detect("git@tea.local:owner/repo.git")["provider"], "Gitea")
        self.assertEqual(detect("git@github.com:owner/repo.git")["repo"], "owner/repo")
        for url in ("https://forge.local/git/a/b", "https://tea.local.evil/a/b", "git@unknown:a/b",
                    "https://tea.local/../r", "https://forge.local:8443/other/group/repo", "/tmp/local.git"):
            self.assertNotIn("repo", detect(url))
        for url in ("http://forge.local", "https://test@forge.local", "https://forge.local/a/../b",
                    "https://forge.local/?a=1"):
            with self.assertRaises(ValueError):
                endpoint(url)

    def test_ambiguous_ssh(self):
        data = hosting.instances()
        data["https://tea.local:8443"] = {"provider": "GitLab"}
        hosting.CONFIG.write_text(json.dumps(data))
        self.assertNotIn("repo", detect("git@tea.local:a/b"))

    def test_invalid_review(self):
        s = dict(detect("git@tea.local:a/b"), target="topic", head="abc")
        api = Forge(s, "fake")
        item = dict(number=2, state="open", title="test", head=dict(ref="topic", sha="abc", repo=dict(id=2)),
                    base=dict(ref="main", repo=dict(id=1)))
        with patch.object(api, "call", side_effect=[[item], []]):
            self.assertIsNone(api.lookup(s))
        for change in ({"sha": "other", "repo": {"id": 1}}, {"ref": "other"}, {}):
            item["head"].update(change)
            with patch.object(api, "call", return_value=item) as call, self.assertRaises(ValueError):
                api.merge(s, dict(number=2, base="main"))
            self.assertEqual(call.call_count, 1)

    def test_local_http(self):
        for provider in ("GitLab", "Gitea", "Gitee"):
            with self.subTest(provider=provider):
                self.flow(provider)

    def flow(self, provider):
        requests = []
        lab = provider == "GitLab"
        tea = provider == "Gitea"
        review = (dict(iid=8, source_branch="feature/demo", target_branch="main", sha="abc",
                       source_project_id=1, target_project_id=1) if lab else
                  dict(number=8, head=dict(ref="feature/demo", sha="abc", repo=dict(id=1)),
                       base=dict(ref="main", repo=dict(id=1))))
        review.update(state="opened" if lab else "open", title="测试")

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def handle_request(self):
                data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
                requests.append((self.command, self.path, self.headers, data))
                if self.path.endswith("/merge"):
                    review["state"] = "merged"
                self.send_response(200)
                self.end_headers()
                result = ([] if "page=2" in self.path else [review]) if "?" in self.path else review
                self.wfile.write(json.dumps(result).encode())

            do_GET = do_POST = do_PUT = handle_request

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = Thread(target=server.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            try:
                s = dict(server="http://127.0.0.1:" + str(server.server_port), provider=provider,
                         repo="team/sub/repo" if lab else "team/repo", target="feature/demo", head="abc")
                api = Forge(s, "test-token")
                pr = api.create(s, dict(title="测试", body="说明", draft=False), "main")
                self.assertEqual(pr["number"], 8)
                self.assertEqual(api.lookup(s)["state"], "OPEN")
                self.assertEqual(api.merge(s, dict(number=8, base="main"))["state"], "MERGED")
                self.assertEqual(api.lookup(s)["state"], "MERGED")
                self.assertIsNone(api.lookup(dict(s, head="different")))
                path = ("/api/v4/projects/team%2Fsub%2Frepo/merge_requests" if lab else
                        ("/api/v1" if tea else "/api/v5") + "/repos/team/repo/pulls")
                self.assertEqual(requests[0][1], path)
                self.assertEqual(requests[0][3]["source_branch" if lab else "head"], s["target"])
                self.assertEqual(requests[3][:2], ("POST" if tea else "PUT", path + "/8/merge"))
                if lab or tea:
                    self.assertEqual(requests[3][3]["sha" if lab else "head_commit_id"], s["head"])
                for _, url, headers, _ in requests:
                    self.assertNotIn("test-token", url)
                    self.assertIn("test-token", headers["PRIVATE-TOKEN" if lab else "Authorization"])
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
