import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/better-changes"))
import source_control
from source_control import ai_text


class Generation(unittest.TestCase):
    def test_invalid_options(self):
        with patch.object(subprocess, "run") as run:
            for cli, model in [("custom", ""), ("codex", "--help"), ("agy", "a\nb"), ("claude", "a & b")]:
                with self.assertRaises(ValueError):
                    ai_text.ask("diff", cli, model)
            run.assert_not_called()

    def test_missing_cli_never_falls_back(self):
        with patch.object(ai_text, "executable", return_value=None), patch.object(subprocess, "run") as run:
            self.assertFalse(ai_text.models("claude")["installed"])
            with self.assertRaisesRegex(RuntimeError, "Claude Code"):
                ai_text.ask("diff", "claude", "")
            run.assert_not_called()

    def test_models(self):
        with patch.object(ai_text, "executable", return_value="agy"), patch.object(subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, "Loading...\nx-1\tX\nx-1\tX\n")
            self.assertEqual(source_control.handle(dict(action="aiModels", cli="agy"))["models"], ["x-1"])
            self.assertEqual(run.call_args.args[0], ["agy", "models"])

    def test_codex_discovery(self):
        with patch.object(subprocess, "Popen") as popen:
            server = popen.return_value.__enter__.return_value
            server.poll.return_value = None
            server.stdout = iter(map(json.dumps, [
                {"id": 1, "result": {}},
                {"method": "notice"},
                {"id": 2, "result": {"data": [{"model": "one", "supportedReasoningEfforts": [
                    {"reasoningEffort": "low"}, {"reasoningEffort": "high"}]}, {"model": "old", "hidden": True}],
                                     "nextCursor": "page2"}},
                {"id": 3, "result": {"data": [{"id": "two"}]}}
            ]))
            efforts = {}
            self.assertEqual(ai_text.codex_models("codex", "/tmp", efforts), ["one", "two"])
            self.assertEqual(efforts, {"one": ["low", "high"]})
            requests = [json.loads(call.args[0]) for call in server.stdin.write.call_args_list]
            self.assertEqual(requests[-1]["params"]["cursor"], "page2")
            server.terminate.assert_called_once()

    def test_claude_pi_discovery(self):
        with patch.object(subprocess, "run") as run:
            event = {"type": "control_response", "response": {
                "subtype": "success", "response": {"models": [{"value": "default"}, {"value": "demo"}]}}}
            run.return_value = subprocess.CompletedProcess([], 0, json.dumps(event))
            self.assertEqual(ai_text.list_models("claude", "claude", "/tmp"), ["demo"])
            self.assertIn("list_models", run.call_args.kwargs["input"])
            run.return_value = subprocess.CompletedProcess([], 0, "provider model ctx max think image\na one 1 2 y n")
            self.assertEqual(ai_text.list_models("pi", "pi", "/tmp"), ["a/one"])

    def test_omp_scope(self):
        catalog = {"x/one": "First", "x/two": "Second", "y/two": "Other"}
        self.assertEqual(ai_text.omp_filter(catalog, ["X/*:low"]), ["x/one", "x/two"])
        self.assertEqual(ai_text.omp_filter(catalog, ["two"]), ["x/two", "y/two"])
        self.assertEqual(ai_text.omp_filter(catalog, ["first"]), ["x/one"])
        self.assertEqual(ai_text.omp_filter(catalog, ["x/one", "@unknown"]), list(catalog))
        with patch.object(ai_text, "executable", return_value="omp"), patch.object(subprocess, "run") as run:
            run.side_effect = [
                subprocess.CompletedProcess([], 0, 'Notice\n{"models":[{"selector":"x/one"},{"provider":"x","id":"two"}]}'),
                subprocess.CompletedProcess([], 0, '{"value":["x/two:high"]}')]
            self.assertEqual(source_control.handle(dict(action="aiModels", cli="omp", main="/repo"))["models"],
                             ["x/two"])
            self.assertEqual(run.call_args.args[0], ["omp", "config", "get", "enabledModels", "--json"])
            self.assertEqual(run.call_args.kwargs["cwd"], "/repo")

    def test_commands(self):
        for cli in ai_text.TOOLS:
            for model in ["", "demo-1"]:
                with self.subTest(cli=cli, model=model), patch.object(ai_text, "executable", return_value=cli), \
                        patch.object(subprocess, "run") as run:
                    output = "title"
                    if cli == "agy":
                        output = json.dumps(dict(event="result", result=dict(status="SUCCESS", response="title")))
                    run.return_value = subprocess.CompletedProcess([], 0, output)
                    if cli == "omp":
                        def check_file(args, **kwargs):
                            self.assertIn("--no-tools", args)
                            self.assertIn("--no-title", args)
                            self.assertEqual(args[args.index("--thinking") + 1], "off")
                            self.assertTrue(args[-1].startswith("@"))
                            self.assertEqual(Path(args[-1][1:]).read_text(encoding="utf-8"), "sample diff")
                            return run.return_value
                        run.side_effect = check_file
                    self.assertEqual(ai_text.ask("sample diff", cli, model), "title")
                    args = run.call_args.args[0]
                    if cli == "omp":
                        self.assertFalse(Path(args[-1][1:]).exists())
                    else:
                        self.assertIn("sample diff", run.call_args.kwargs["input"])
                    self.assertNotIn("sample diff", " ".join(args))
                    self.assertEqual("--model" in args, bool(model))
                    if model:
                        self.assertEqual(args[args.index("--model") + 1], model)
                    if cli == "claude":
                        self.assertEqual(args[args.index("--tools") + 1], "")
                    if cli == "agy":
                        self.assertIn("--sandbox", args)
                        self.assertIn("command(*)", args[args.index("--settings") + 1])

    def test_failed_result(self):
        event = dict(event="result", result=dict(status="ERROR", response="error"))
        self.assertEqual(ai_text.agy_response(json.dumps(event)), "")
