import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/better-changes"))
import source_control as sc
from source_control import git, snapshot, handle


class Recovery(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(folder.name)
        git("init", "-q", "-b", "main")
        git("config", "user.name", "Test")
        git("config", "user.email", "demo@example.invalid")
        git("config", "commit.gpgsign", "false")
        self.file = Path("空 格.txt")
        self.write("base")
        git("switch", "-c", "topic")
        self.write("topic")
        git("switch", "main")
        self.write("main")
        self.base = git("rev-parse", "HEAD")
        git("switch", "topic")
        self.head = git("rev-parse", "HEAD")

    def write(self, text):
        self.file.write_text(text + "\n", encoding="utf-8")
        git("add", "--", str(self.file))
        git("commit", "-qm", text)

    def conflict(self, kind="merge"):
        with self.assertRaises(RuntimeError):
            git(kind, "main")
        state = snapshot()
        self.assertEqual(state["pause"]["kind"], kind)
        return state

    def test_local_agent_and_continue(self):
        state = self.conflict()
        with patch.object(sc.ai_text, "executable", return_value="/path/agent"):
            for cli in sc.ai_text.TOOLS:
                result = handle(dict(state, action="conflictAI", cli=cli, model="demo/test"))
                self.assertEqual(result["folder"], os.getcwd())
                self.assertEqual(result["argv"][:3], ["/path/agent", "--model", "demo/test"])
                prompt = result["argv"][-1]
                self.assertIn("禁止推送", prompt)
                self.assertIn("git merge --continue", prompt)
                self.assertIn(str(self.file), prompt)
        with self.assertRaisesRegex(ValueError, "未解决"):
            handle(dict(state, action="continueGit"))
        git("add", "--", str(self.file))
        with self.assertRaisesRegex(ValueError, "标记"):
            handle(dict(state, action="continueGit"))
        self.file.write_text("both\n")
        git("add", "--", str(self.file))
        handle(dict(state, action="continueGit"))
        self.assertEqual(git("show", "-s", "--format=%P"), self.head + " " + self.base)
        self.assertIsNone(snapshot()["pause"])

    def test_abort_stale_and_lock(self):
        state = self.conflict()
        lock = Path(git("rev-parse", "--git-path", "index.lock"))
        lock.touch()
        with self.assertRaisesRegex(RuntimeError, "索引"):
            handle(dict(state, action="abortGit"))
        lock.unlink()
        handle(dict(state, action="abortGit"))
        self.assertEqual(git("rev-parse", "HEAD"), self.head)
        self.assertEqual(git("status", "--porcelain"), "")
        self.conflict()
        with self.assertRaisesRegex(ValueError, "操作已变化"):
            handle(dict(state, action="abortGit"))

    def test_rebase_and_cherry_pick(self):
        for kind in ("rebase", "cherry-pick"):
            state = self.conflict(kind)
            handle(dict(state, action="abortGit"))
            self.assertEqual(git("branch", "--show-current"), "topic")
            self.assertEqual(git("rev-parse", "HEAD"), self.head)

    def test_detached_continue(self):
        state = self.conflict("rebase")
        self.assertFalse(state["branch"])
        self.file.write_text("both\n")
        git("add", "--", str(self.file))
        handle(dict(state, action="continueGit"))
        self.assertEqual(git("branch", "--show-current"), "topic")
        self.assertIsNone(snapshot()["pause"])

    def test_review_without_mutation(self):
        git("remote", "add", "origin", "https://github.com/fixture/example.git")
        state = snapshot()
        item = dict(number=7, state="OPEN", headRefName="topic", headRefOid=self.head,
                    baseRefName="main", baseRefOid=self.base, isCrossRepository=False)
        q = dict(state, action="reviewConflict", base="main", number=7)
        run = sc.run

        def fake(*args, **kw):
            if args[0] == "git":
                return run(*args, **kw)
            self.assertEqual(args[:4], ("gh", "pr", "view", "7"))
            return json.dumps(item)

        with patch.object(sc, "run", side_effect=fake), patch.object(sc.ai_text, "executable", return_value="codex"):
            preview = handle(q)["summary"]
            self.assertEqual(preview["files"], [str(self.file)])
            self.assertEqual(preview["behind"], 1)
            request = dict(q, action="conflictAI", oid=preview["oid"], cli="codex")
            prompt = handle(request)["argv"][-1]
            self.assertIn("git merge --no-ff --no-edit " + self.base, prompt)
            self.assertIsNone(snapshot()["pause"])
            self.assertEqual(git("status", "--porcelain"), "")
            with self.assertRaises(ValueError):
                handle(dict(request, oid="0"*40))
            Path("unrelated").write_text("keep")
            with self.assertRaisesRegex(ValueError, "未提交"):
                handle(request)
            item.update(isCrossRepository=True)
            with self.assertRaisesRegex(ValueError, "源分支"):
                handle(q)
            item.update(isCrossRepository=False, headRefOid=self.base)
            with self.assertRaisesRegex(ValueError, "请求已变化"):
                handle(request)
