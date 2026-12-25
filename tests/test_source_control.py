import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/better-changes"))
import source_control as sc
from source_control import git, snapshot, handle


class GitFlow(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(tmp.name)
        git("init", "--bare", "-b", "main", "remote.git")
        self.remote = str(Path("remote.git").resolve())
        git("init", "-b", "main", "中文 test")
        os.chdir("中文 test")
        self.identity()
        self.commit("initial")
        git("remote", "add", "origin", self.remote)
        git("push", "-u", "origin", "main")
        git("switch", "-c", "feat/demo")

    def test_project_shared_by_worktrees(self):
        main = snapshot()["projectRoot"]
        git("worktree", "add", "-b", "topic", "../new folder")
        os.chdir("../new folder")
        state = snapshot()
        self.assertTrue(state["linked"])
        self.assertEqual(state["projectRoot"], main)

    def identity(self):
        git("config", "user.name", "Test")
        git("config", "user.email", "test@example.invalid")
        git("config", "commit.gpgsign", "false")

    def commit(self, name, text="ok"):
        Path(name).write_text(text, encoding="utf-8")
        git("add", name)
        git("commit", "-m", name)

    def act(self, action, **params):
        return handle(dict(snapshot(), action=action, **params))

    def other(self, name, text="ok"):
        if not Path("../other").exists():
            git("clone", "-b", "feat/demo", self.remote, "../other")
        os.chdir("../other")
        self.identity()
        self.commit(name, text)
        git("push")
        os.chdir("../中文 test")

    def test_sync(self):
        self.commit("first")
        self.act("push")
        self.other("second")
        self.act("fetch")
        self.assertEqual(snapshot()["behind"], 1)
        Path("pending").touch()
        with self.assertRaisesRegex(RuntimeError, "stash"):
            self.act("pull")
        Path("pending").unlink()
        self.act("pull")
        self.assertTrue(Path("second").exists())
        self.other("third")
        self.commit("local")
        result = self.act("sync")
        self.assertNotIn("third", os.listdir())
        self.assertEqual(snapshot()["ahead"], 1)
        self.act("sync", merge=result["merge"])
        self.assertTrue(Path("third").exists())
        self.assertEqual(git("rev-parse", "HEAD"), git("rev-parse", "@{u}"))

    def test_conflict_does_not_push(self):
        self.act("push")
        self.other("initial", "remote")
        self.commit("initial", "local")
        sha = self.act("sync")["merge"]
        with self.assertRaises(RuntimeError):
            self.act("sync", merge=sha)
        self.assertEqual(git("rev-parse", "@{u}"), sha)
        self.assertIn("UU initial", git("status", "--porcelain"))

    def test_inherited_main(self):
        git("branch", "--set-upstream-to=origin/main")
        main = git("rev-parse", "origin/main")
        self.commit("feature")
        self.act("push")
        self.assertEqual(git("rev-parse", "origin/main"), main)
        self.assertEqual(git("rev-parse", "--abbrev-ref", "@{u}"), "origin/feat/demo")

    def test_default_branch_remote_check(self):
        git("switch", "main")
        self.commit("local")
        tip = git("rev-parse", "HEAD")
        self.assertEqual(self.act("refreshTarget"), {})
        self.assertEqual(snapshot()["ahead"], 1)
        git("clone", self.remote, "../second")
        git("-C", "../second", "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
            "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "remote")
        git("-C", "../second", "push", "origin", "main", "HEAD:other")
        self.assertEqual(snapshot()["behind"], 0)
        self.assertTrue(self.act("refreshTarget")["changed"])
        state = snapshot()
        self.assertEqual((state["ahead"], state["behind"]), (1, 1))
        self.assertEqual(git("rev-parse", "HEAD"), tip)
        self.assertEqual(git("rev-parse", "origin/main"), git("-C", "../second", "rev-parse", "HEAD"))
        self.assertFalse(git("branch", "-r", "--list", "origin/other"))
        self.assertFalse(git("status", "--porcelain"))
        self.assertIn("merge", self.act("sync"))

    def test_missing_tracking_ref(self):
        self.assertTrue(self.act("refreshTarget")["missing"])
        git("switch", "main")
        git("branch", "-m", "dev")
        git("push", "-u", "origin", "dev")
        git("remote", "set-head", "origin", "dev")
        self.commit("local")
        git("update-ref", "-d", "refs/remotes/origin/dev")
        self.assertFalse(snapshot()["tracked"])
        self.assertTrue(self.act("refreshTarget")["changed"])
        state = snapshot()
        self.assertEqual((state["base"], state["tracked"], state["ahead"]), ("dev", True, 1))
        self.assertEqual(git("rev-parse", "origin/dev"), git("rev-parse", "HEAD~1"))

    def test_stale(self):
        old = snapshot()
        git("switch", "main")
        with self.assertRaisesRegex(RuntimeError, "changed"):
            handle(dict(old, action="push"))

    def test_ai(self):
        Path(".env").write_text("EXCLUDE_ME")
        Path("demo").write_text("token = hidden_value\nvisible")
        git("add", ".")
        with patch.object(sc.ai_text, "ask", return_value="feat: demo") as ai:
            self.assertEqual(self.act("message")["title"], "feat: demo")
            prompt = ai.call_args.args[0]
            self.assertIn("visible", prompt)
            self.assertNotIn("hidden_value", prompt)
            self.assertNotIn("EXCLUDE_ME", prompt)

    def test_pr(self):
        self.commit("change")
        self.act("push")
        real_run = sc.run
        calls = []

        def fake(*args, body=None):
            if args[0] == "git":
                return real_run(*args)
            self.assertEqual(args[:2], ("gh", "pr"))
            if args[2] == "list":
                return "[]"
            calls.append((args, body))
            return "https://github.com/example/demo/pull/12"

        state = dict(snapshot(), repo="example/demo")
        with patch.object(sc, "snapshot", return_value=state), patch.object(sc, "run", side_effect=fake):
            for draft in (True, False):
                result = self.act("create", draft=draft, title="标题", body="line\n中文", base="main")
                self.assertEqual(result["pr"]["number"], 12)
                args, body = calls[-1]
                self.assertEqual("--draft" in args, draft)
                self.assertEqual(body, "line\n中文")
            with patch.object(sc, "existing", return_value={"number": 11}):
                self.assertEqual(self.act("create")["pr"]["number"], 11)
            self.assertEqual(len(calls), 2)


if __name__ == "__main__":
    unittest.main()
