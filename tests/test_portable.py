import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "mods/better-sidebar")]
import install
import task_branch as branch


class Migration(unittest.TestCase):
    def test_paths(self):
        self.assertEqual(branch.canonical(r"\\?\C:\中文 目录\Repo"), "c:/中文 目录/repo")
        self.assertEqual(branch.canonical(r"\\?\UNC\Server\Share\A"), "//server/share/a")
        self.assertEqual(branch.canonical("/tmp/Case"), "/tmp/Case")

    def test_install_and_restore(self):
        with tempfile.TemporaryDirectory() as tmp:
            profile = Path(tmp).resolve() / "用户 a" / "herdr-app"
            (profile / "layouts").mkdir(parents=True)
            (profile / "layouts/main.json").write_bytes(b"{}")
            old = b'{"global":{"ctrl-n":"original"},"layout:orca":{"ctrl-8":"my.action"}}'
            keys = profile / "keys.json"
            keys.write_bytes(old)
            for mac in (True, False):
                backup = install.install(profile, mac=mac)
                self.assertEqual(len(list((profile / 'mods').glob('*/mod.json'))), 24)
                bindings = json.loads(keys.read_bytes())
                self.assertEqual(bindings["global"], {"ctrl-n":"original"})
                self.assertEqual(bindings[install.SCOPE]["ctrl-8"], "my.action")
                key = "cmd-n" if mac else "ctrl-n"
                self.assertEqual(bindings[install.SCOPE][key], "mod.open:new-worktree")
                self.assertIsNone(install.install(profile, mac=mac))
                install.rollback(profile, backup)
                self.assertEqual(keys.read_bytes(), old)
                self.assertEqual((profile / "layouts/main.json").read_bytes(), b"{}")
                self.assertFalse((profile / "layouts/orca.json").exists())

    def test_english_only(self):
        for text in ("fix/中文", "fix/test 汉字", "feat/../bad", "fix/a\ninvalid", ""):
            with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, text)):
                with self.assertRaises(RuntimeError):
                    branch.branch_name("修复数量翻倍")

    def test_git(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            def git(*args):
                return subprocess.check_output(["git", "-C", str(root), *args], text=True).strip()
            git("init", "-q", "-b", "main")
            git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "init")
            for name in ("falcon", "otter", "seal", "puffin"):
                path = root / name
                git("worktree", "add", "-q", "-b", name, str(path))
                marker = str((path / ".git").stat().st_ino)
                if name == "seal":
                    git("update-ref", "refs/remotes/origin/seal", "HEAD")
                def ai(_, choice):
                    if name == "puffin":
                        git("-C", str(path), "branch", "-m", "manual")
                    return "fix/duplicate-scans"
                with patch.object(branch, "branch_name", side_effect=ai):
                    branch.rename(path, name, marker, "修复重复扫码")
                expected = {"falcon":"fix/duplicate-scans", "otter":"fix/duplicate-scans-otter",
                            "seal":"seal", "puffin":"manual"}
                self.assertEqual(git("-C", str(path), "branch", "--show-current"), expected[name])


if __name__ == "__main__":
    unittest.main()
