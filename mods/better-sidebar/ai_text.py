"""CLI adapters for branch names, commit messages and pull requests."""
from fnmatch import fnmatchcase
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from threading import Timer

TOOLS = {"codex": "Codex", "agy": "Antigravity", "claude": "Claude Code", "pi": "Pi", "omp": "OMP"}
MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/@+\[\]-]{0,159}")


def executable(cli):
    if cli not in TOOLS:
        raise ValueError("请选择支持的 CLI")
    name = cli + ".exe" if os.name == "nt" else cli
    path = shutil.which(name) or shutil.which(cli)
    if path:
        return path
    for folder in (".local/bin", ".bun/bin", ".npm-global/bin", ".cargo/bin"):
        local = Path.home() / folder / name
        if local.is_file() and os.access(local, os.X_OK):
            return str(local)
    return None


def inventory():
    return {key: title for key, title in TOOLS.items() if executable(key)}


def codex_models(binary, cwd, efforts=None):
    # app-server must keep stdin open until the last page has arrived.
    with subprocess.Popen([binary, "app-server"], cwd=cwd, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          encoding="utf-8", errors="replace") as proc:
        timeout = Timer(15, proc.kill)
        timeout.start()

        def send(**message):
            proc.stdin.write(json.dumps(message) + "\n")
            proc.stdin.flush()

        def request(seq, method, params):
            send(id=seq, method=method, params=params)
            for line in proc.stdout:
                item = json.loads(line)
                if item.get("id") == seq and "result" in item:
                    return item["result"]
                if item.get("id") == seq and "error" in item:
                    break
            raise RuntimeError("Codex 模型检测失败")

        try:
            request(1, "initialize", {"clientInfo": {"name": "herdr_orca", "version": "1.0"}})
            send(method="initialized")
            params = {"limit": 100, "includeHidden": False}
            names = []
            for seq in range(2, 12):
                page = request(seq, "model/list", params)
                for model in page["data"]:
                    if model.get("hidden"):
                        continue
                    name = model.get("model") or model.get("id")
                    names.append(name)
                    if efforts is not None:
                        levels = [row.get("reasoningEffort") for row in model.get("supportedReasoningEfforts") or []
                                  if isinstance(row, dict) and isinstance(row.get("reasoningEffort"), str)]
                        if levels:
                            efforts[name] = levels
                if not page.get("nextCursor"):
                    return names
                params["cursor"] = page["nextCursor"]
            return []
        finally:
            timeout.cancel()
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    proc.kill()


CLAUDE_FLAGS = ["--strict-mcp-config", "--settings", '{"disableAllHooks":true}']
PI_FLAGS = ["--no-extensions", "--no-mcp"]


def omp_filter(catalog, patterns):
    # OMP accepts selectors, bare ids, globs, thinking suffixes and fuzzy labels.
    # Like Orca, keep the catalog intact if we can't resolve the entire scope.
    if not isinstance(patterns, list):
        return list(catalog)
    rows = [(key, key.lower(), key.partition("/")[2].lower(), label.lower())
            for key, label in catalog.items()]
    selected = set()
    budget = 50000 // max(1, len(rows))
    for value in patterns:
        if not isinstance(value, str):
            return list(catalog)
        pattern = value.strip().lower()
        if not pattern:
            continue
        glob = re.search(r"[*?[]", pattern)
        budget -= 1 + (len(pattern) - glob.start() if glob else 0)
        if budget < 0 or re.search(r"^!|[!@?*+]\(|[{}\\]", pattern):
            return list(catalog)
        base = re.sub(r":(inherit|off|minimal|low|medium|high|xhigh|max|persistent|auto)$", "", pattern)
        matched = []
        for candidate in (pattern, base):
            if glob:
                matched = [k for k, full, bare, _ in rows if fnmatchcase(full, candidate)
                           or fnmatchcase(bare, candidate)]
            else:
                matched = [k for k, full, bare, _ in rows if candidate in (full, bare)]
            if matched:
                break
        if not matched and not glob and "/" not in base and "@" not in base:
            matched = [k for k, _, bare, label in rows if base in bare or base in label]
        if not matched:
            return list(catalog)
        selected.update(matched)
    return [k for k in catalog if k in selected] or list(catalog)


def omp_models(binary, cwd, main):
    def query(args, folder, timeout):
        result = subprocess.run([binary, *args, "--json"], cwd=folder, input="", capture_output=True,
                                encoding="utf-8", errors="replace", timeout=timeout)
        if result.returncode:
            return {}
        output = result.stdout
        return json.loads(output[output.index("{"):output.rindex("}") + 1])

    catalog = {}
    for row in query(["models"], cwd, 15).get("models", []):
        if not isinstance(row, dict):
            continue
        selector, provider, model, label = (row[k].strip() if isinstance(row.get(k), str) else ""
                                            for k in ("selector", "provider", "id", "name"))
        if not selector and provider and model:
            selector = provider + "/" + model
        if selector:
            catalog.setdefault(selector, label or selector)
    try:
        patterns = query(["config", "get", "enabledModels"], main or cwd, 5).get("value")
    except (ValueError, OSError, subprocess.TimeoutExpired):
        patterns = None
    return omp_filter(catalog, patterns)


def list_models(cli, binary, cwd, efforts=None):
    if cli == "codex":
        return codex_models(binary, cwd, efforts)
    body = ""
    if cli == "claude":
        args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json",
                "--verbose", *CLAUDE_FLAGS]
        body = json.dumps({"type": "control_request", "request_id": "herdr-models",
                           "request": {"subtype": "list_models"}}) + "\n"
    elif cli == "pi":
        args = [*PI_FLAGS, "--list-models"]
    else:
        args = ["models"]
    result = subprocess.run([binary, *args], cwd=cwd, input=body, capture_output=True,
                            encoding="utf-8", errors="replace", timeout=15)
    if result.returncode:
        return []
    rows = result.stdout.splitlines()
    if cli == "claude":
        for line in rows:
            if "control_response" not in line or not line.startswith("{"):
                continue
            event = json.loads(line).get("response", {})
            if event.get("subtype") == "success":
                return [m["value"] for m in event["response"]["models"] if m.get("value") != "default"]
        return []
    if cli == "pi":
        return [f"{r[0]}/{r[1]}" for r in map(str.split, rows) if len(r) >= 6 and r[0] != "provider"]
    return [s.split("\t", 1)[0] for s in rows if "\t" in s]


def models(cli, main=""):
    binary = executable(cli)
    if not binary:
        return {"installed": False, "models": []}
    efforts = {}
    with tempfile.TemporaryDirectory() as cwd:
        names = omp_models(binary, cwd, main) if cli == "omp" else list_models(cli, binary, cwd, efforts)
    return {"installed": True, "efforts": efforts, "models": list(dict.fromkeys(
        n for n in names if isinstance(n, str) and MODEL.fullmatch(n) and n.lower() not in ("id", "model")
    ))}


def ask_codex(prompt, model, binary):
    args = [binary, "exec", "--ephemeral", "--ignore-user-config", "--no-subagents",
            "--skip-git-repo-check", "-s", "read-only", "-c", 'web_search="disabled"',
            *(["--model", model] if model else ["-c", 'model_reasoning_effort="low"'])]
    for feature in ("shell_tool", "apps", "plugins", "hooks", "memories"):
        args.extend(["--disable", feature])
    with tempfile.TemporaryDirectory() as cwd:
        try:
            result = subprocess.run(args + ["-"], cwd=cwd, input=prompt,
                                    capture_output=True, encoding="utf-8", timeout=60)
        except (OSError, subprocess.TimeoutExpired):
            raise RuntimeError("Codex 不可用或调用超时") from None
    if result.returncode or not result.stdout.strip():
        raise RuntimeError("Codex 生成失败，请检查登录状态和模型")
    return result.stdout.strip()


def agy_response(output):
    for line in reversed(output.splitlines()):
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if isinstance(event, dict) and event.get("event") == "result":
            result = event.get("result") or {}
            text = result.get("response")
            return text.strip() if result.get("status") == "SUCCESS" and isinstance(text, str) else ""
    return ""


def ask(prompt, cli, model):
    if not isinstance(model, str) or (model and not MODEL.fullmatch(model)):
        raise ValueError("模型 ID 格式无效")
    binary = executable(cli)
    if not binary:
        raise RuntimeError(f"未找到 {TOOLS[cli]}，请检查安装和 PATH")
    if cli == "codex":
        return ask_codex(prompt, model, binary)
    if cli == "claude":
        args = ["-p", "--output-format", "text", "--no-session-persistence", "--tools", "",
                *CLAUDE_FLAGS]
    elif cli == "pi":
        args = ["--print", "--no-session", "--no-tools", "--no-skills", "--no-context-files",
                *PI_FLAGS, "--mode", "text"]
    elif cli == "omp":
        # Avoid OMP's extra thinking-capability probes for short Git text.
        args = ["--print", "--no-session", "--no-tools", "--no-extensions", "--no-skills",
                "--no-rules", "--no-title", "--thinking", "off", "--mode", "text"]
    else:
        deny = ["read_file", "write_file", "command", "mcp", "read_url", "execute_url", "unsandboxed"]
        policy = {"agentMode": "", "toolPermission": "strict", "allowNonWorkspaceAccess": False,
                  "disableSlashCommands": True,
                  "permissions": {"allow": [], "ask": [], "deny": [f"{name}(*)" for name in deny]}}
        args = ["--print=", "--input-format=stream-json", "--output-format=stream-json",
                "--sandbox", "--disable-slash-commands", "--settings", json.dumps(policy)]
        prompt = json.dumps({"event": "user", "message": {"role": "user", "content": [
            {"type": "text", "text": prompt}]}}) + "\n"
    if model:
        args.extend(["--model", model])
    with tempfile.TemporaryDirectory() as cwd:
        if cli == "omp":
            prompt_file = Path(cwd) / "prompt.txt"
            prompt_file.write_text(prompt, encoding="utf-8")
            args.append("@" + str(prompt_file))
            prompt = ""
        try:
            result = subprocess.run([binary, *args], cwd=cwd, input=prompt, capture_output=True,
                                    encoding="utf-8", errors="replace", timeout=60)
        except (OSError, subprocess.TimeoutExpired):
            raise RuntimeError(f"{TOOLS[cli]} 不可用或调用超时") from None
    text = agy_response(result.stdout) if cli == "agy" else result.stdout.strip()
    if result.returncode or not text:
        raise RuntimeError(f"{TOOLS[cli]} 生成失败，请检查登录状态和模型")
    return text
