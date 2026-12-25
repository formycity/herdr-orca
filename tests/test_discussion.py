import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/better-changes"))
import cnb_cli
import hosting
import source_control as control


class Discussion(unittest.TestCase):
    def setUp(self):
        p = patch.object(hosting, "instances", return_value={})
        p.start()
        self.addCleanup(p.stop)
        self.s = dict(hosting.detect("git@cnb.cool:team/sub/demo.git"), head="abc",
                      identity="repo-id", branch="task", target="task", remote="origin")
        self.api = hosting.Forge(self.s)
        self.raw = dict(number="9", state="closed", title="变更", is_merged=True,
                        head=dict(ref="refs/heads/task", sha="abc", repo={"id": "7"}),
                        base=dict(ref="refs/heads/main", repo={"id": "7"}))

    def test_cnb_badge_and_proof(self):
        with patch.object(control, "snapshot", return_value=self.s), patch.object(
                cnb_cli, "call", return_value=[self.raw]) as call:
            pr = control.handle({"action": "badge"})["prs"][0]
            self.assertEqual(pr["url"], "https://cnb.cool/team/sub/demo/-/pulls/9")
            self.assertEqual(pr["state"], "MERGED")
            self.assertEqual(pr["identity"], self.s["identity"])
            self.assertEqual(pr["headRefName"], "task")
            self.assertIn("page_size=50", call.call_args.args[2])
            self.assertEqual(control.handle(dict(self.s, action="proof"))["pr"]["headRefOid"], "abc")
            self.raw["is_merged"] = False
            self.assertEqual(control.handle({"action": "badge"})["prs"][0]["state"], "CLOSED")
            self.assertIsNone(control.handle(dict(self.s, action="proof"))["pr"])
            self.raw["head"]["repo"]["id"] = "8"
            self.assertFalse(control.handle({"action": "badge"})["prs"])

    def test_cnb_write_commands(self):
        self.raw.update(state="open", is_merged=False)
        with patch.object(cnb_cli, "call", return_value=self.raw) as call:
            self.api.create(self.s, dict(title="测试", body="正文", draft=False), "main")
            self.assertEqual(call.call_args.args[-1]["head_repo"], "team/sub/demo")
            self.api.merge(self.s, dict(number=9, base="main"))
            args = cnb_cli.arguments(*call.call_args_list[-2].args)
            self.assertEqual(args[:2], ["pulls", "merge-pull"])
            self.assertEqual(json.loads(args[-1]), dict(merge_style="merge", force=False))
            self.raw["head"]["sha"] = "new"
            with self.assertRaises(ValueError):
                self.api.merge(self.s, dict(number=9, base="main"))

    def test_issues(self):
        for provider in ["GitLab", "Gitea", "Gitee", "CNB"]:
            with self.subTest(provider=provider):
                api = hosting.Forge(dict(provider=provider, server="https://forge.test", repo="a/b"), "test")
                number = "I23ABC" if provider == "Gitee" else 3
                issue = dict(number=number, iid=number, state="open", title="标题", body="正文", description="正文")
                with patch.object(api, "call", side_effect=[[issue], issue, [dict(body="你好")], {}, {}]) as call:
                    self.assertEqual(api.board(False, False, 1)[0]["number"], number)
                    data = dict(pr=False, number=number, action="discussion")
                    detail = api.discussion(data)
                    self.assertEqual(detail["comments"][0]["body"], "你好")
                    self.assertEqual(detail["item"]["body"], "正文")
                    api.discussion(dict(data, action="comment", body="评论"))
                    self.assertTrue(call.call_args.args[0].endswith("/notes" if api.lab else "/comments"))
                    api.discussion(dict(data, action="issueState", closed=True))
                    self.assertEqual(call.call_args.args[1], "PUT" if api.lab else "PATCH")
                    with self.assertRaises(ValueError):
                        api.discussion(dict(data, number="../test"))

    def test_identity_guard(self):
        with patch.object(control, "snapshot", return_value=self.s), patch.object(hosting.Forge, "call") as call:
            with self.assertRaises(RuntimeError):
                control.handle(dict(self.s, action="comment", identity="other"))
            call.assert_not_called()


if __name__ == "__main__":
    unittest.main()
