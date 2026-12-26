import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/better-config"))
import codex_profile


class CodexProfileTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)

    def test_profile_does_not_modify_user_config(self):
        main = self.home / "config.toml"
        main.write_bytes(b'model_reasoning_effort = "low"\n')
        with patch.dict(os.environ, {"CODEX_HOME": str(self.home)}), \
                patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, b"codex-cli 0.180.0")):
            self.assertTrue(codex_profile.prepare("xhigh"))
            self.assertTrue(codex_profile.prepare("xhigh"))
            self.assertTrue(codex_profile.prepare("high"))
        self.assertEqual(main.read_bytes(), b'model_reasoning_effort = "low"\n')
        for level in ("high", "xhigh"):
            self.assertEqual((self.home / f"herdr-orca-effort-{level}.config.toml").read_bytes(),
                             f'model_reasoning_effort = "{level}"\n'.encode())

    def test_older_cli_does_not_write_profiles(self):
        with patch.dict(os.environ, {"CODEX_HOME": str(self.home)}), \
                patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, b"codex-cli 0.133.0")):
            self.assertFalse(codex_profile.prepare("high"))
        self.assertEqual(list(self.home.iterdir()), [])

    def test_collision_and_invalid_level(self):
        existing = self.home / "herdr-orca-effort-high.config.toml"
        existing.write_bytes(b"# user settings")
        self.assertFalse(codex_profile.ensure_profile(self.home, "high"))
        self.assertFalse(codex_profile.ensure_profile(self.home, "../low"))
        self.assertEqual(existing.read_bytes(), b"# user settings")
