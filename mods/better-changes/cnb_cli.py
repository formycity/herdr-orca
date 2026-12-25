"""复用 CNB 官方 CLI 的登录会话，适配 CNB OpenAPI 的返回格式。"""
import json
from pathlib import Path
import shutil
import subprocess
from urllib.parse import parse_qsl, urlsplit

RUNTIME = Path(__file__).with_name("cnb-runtime.json")


def command():
    if RUNTIME.exists():
        argv = json.loads(RUNTIME.read_text(encoding="utf-8"))
        if argv and all(Path(part).is_file() for part in argv):
            return argv
    cli = shutil.which("cnb")
    if cli and Path(cli).suffix.lower() not in (".cmd", ".bat"):
        return [cli]
    raise ValueError("未找到 CNB CLI，请安装后重新运行安装程序，或在托管平台绑定令牌")


def arguments(repo, project, path, method, data):
    if path == "/user":
        return ["users", "get-user-info", "--verbose"]
    url = urlsplit(path)
    if not url.path.startswith(project + "/"):
        raise ValueError("CNB 仓库路径不匹配")
    parts = url.path[len(project) + 1:].split("/")
    module = parts[0]
    noun = "pull" if module == "pulls" else "issue"
    if len(parts) == 1:
        tool = "list-" + module if method == "GET" else "post-pull" if noun == "pull" else "create-issue"
    elif len(parts) == 2:
        tool = "get-" + noun if method == "GET" else "update-issue"
    elif parts[2] == "comments":
        tool = "list-" + noun + "-comments" if method == "GET" else "post-" + noun + "-comment"
    elif parts[2] == "merge" and method == "PUT":
        tool = "merge-pull"
    else:
        raise ValueError("未知 CNB 操作")
    args = [module, tool, "--verbose", "--repo", repo]
    if len(parts) > 1:
        args.extend(["--number", parts[1]])
    for key, value in parse_qsl(url.query):
        args.extend(["--" + key.replace("_", "-"), value])
    if data is not None:
        args.extend(["--data", json.dumps(data, ensure_ascii=False)])
    return args


def call(repo, project, path, method="GET", data=None):
    args = arguments(repo, project, path, method, data)
    proc = subprocess.run(command() + args, cwd=RUNTIME.parent, capture_output=True, stdin=subprocess.DEVNULL,
                          timeout=25, encoding="utf-8", errors="replace")
    try:
        result = json.loads(proc.stdout)
    except ValueError:
        raise RuntimeError("CNB CLI 无法返回数据，请检查 cnb status 及命令版本") from None
    if proc.returncode or not 200 <= result.get("status", 0) < 300:
        raise RuntimeError("CNB 请求失败，请检查登录、仓库权限和分支状态")
    return result.get("data")
