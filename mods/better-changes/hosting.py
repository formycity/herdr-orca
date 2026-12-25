"""按实例匹配远端。配置仅含公开地址和账号名，令牌交给系统凭据管理器。"""
import cnb_cli
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib import parse

CONFIG = Path(__file__).resolve().parents[2] / "data" / "better-changes" / "hosting.json"
PUBLIC = {"https://cnb.cool": "CNB", "https://gitlab.com": "GitLab", "https://gitee.com": "Gitee"}


def instances():
    if not CONFIG.exists():
        return {}
    return json.loads(CONFIG.read_text(encoding="utf-8"))


def endpoint(value):
    u = parse.urlsplit(value.strip().rstrip("/"))
    if (not u.hostname or u.username is not None or u.query or u.fragment
            or not re.fullmatch(r"[\w.-]+(?::\d+)?", u.netloc)
            or not re.fullmatch(r"(/[\w.-]+)*", u.path)
            or set(u.path.split("/")) & {"..", "."} or u.port == 0):
        raise ValueError("请输入完整的服务器地址")
    if u.scheme != "https" and not (u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1")):
        raise ValueError("请使用 HTTPS 地址")
    return u.scheme + "://" + u.netloc.lower() + u.path


def detect(url):
    match = re.fullmatch(r"(?:[\w.-]+@)?([\w.-]+):([^/].*)", url)
    try:
        u = parse.urlsplit("ssh://" + match[1] + "/" + match[2] if match else url)
        port = u.port
    except ValueError:
        return {}
    if u.scheme not in ("https", "http", "ssh") or not u.hostname or u.query or u.fragment:
        return {}
    path = parse.unquote(u.path).strip("/").removesuffix(".git")
    if not re.fullmatch(r"[\w.-]+(/[\w.-]+)+", path) or set(path.split("/")) & {".", ".."}:
        return {}
    host = u.hostname
    ssh = u.scheme == "ssh"
    origin = ("https" if ssh else u.scheme) + "://" + host
    if not ssh and port:
        origin += ":" + str(port)
    if origin == "https://github.com" and path.count("/") == 1:
        return dict(provider="GitHub", server=origin, repo=path)
    providers = {**PUBLIC, **{k: v["provider"] for k, v in instances().items()}}
    matches = []
    for server, kind in providers.items():
        base = parse.urlsplit(server)
        if base.hostname != host or (not ssh and base.scheme + "://" + base.netloc != origin):
            continue
        prefix = base.path.strip("/")
        if prefix and not path.startswith(prefix + "/") and not ssh:
            continue
        repo = path if ssh else path.removeprefix(prefix + "/")
        if repo.count("/") >= 1 and (kind in ("GitLab", "CNB") or repo.count("/") == 1):
            matches.append(dict(provider=kind, server=server, repo=repo))
    if matches and not ssh:
        return max(matches, key=lambda m: len(m["server"]))
    return matches[0] if len(matches) == 1 else dict(server=origin)


def credential(server, kind, action="get", token=""):
    key = hashlib.sha256((kind + server).encode()).hexdigest()
    helper = "credential-osxkeychain" if sys.platform == "darwin" else "credential-manager"
    data = f"protocol=https\nhost={key}.herdr.invalid\nusername=herdr\n"
    if token:
        data += "password=" + token + "\n"
    proc = subprocess.run(["git", helper, action], input=data + "\n", text=True,
                          capture_output=True, cwd=CONFIG.parent, timeout=15,
                          env=dict(os.environ, GCM_INTERACTIVE="never", GCM_PROVIDER="generic"))
    if proc.returncode:
        raise RuntimeError("系统凭据管理器不可用，请检查 Git 安装")
    return next((x[9:] for x in proc.stdout.splitlines() if x.startswith("password=")), "")


def clipboard():
    command = (["pbpaste"] if sys.platform == "darwin" else
               ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"])
    token = subprocess.check_output(command, timeout=8).decode().strip()
    if not re.fullmatch(r"[!-~]{8,1024}", token):
        raise ValueError("请先复制访问令牌")
    return token


def configure(q):
    saved = instances()
    server, kind = endpoint(q["server"]), q["provider"]
    if kind == "CNB" and server != "https://cnb.cool":
        raise ValueError("腾讯 CNB 请使用 https://cnb.cool")
    if kind not in ("GitLab", "Gitea", "Gitee", "CNB") or PUBLIC.get(server, kind) != kind or parse.urlsplit(server).hostname == "github.com":
        raise ValueError("平台类型与地址不匹配")
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    if q["action"] == "disconnect":
        if saved.get(server, {}).get("provider") != kind:
            raise ValueError("请选择已连接的实例")
        credential(server, kind, "erase")
        del saved[server]
    else:
        if server in saved and saved[server]["provider"] != kind:
            raise ValueError("该地址已经绑定其他平台")
        token = clipboard() if q["action"] == "connect" else credential(server, kind)
        api = Forge(dict(server=server, provider=kind, repo=""), token)
        user = api.call("/user")
        login = user.get("username" if api.lab or api.cnb else "login")
        if not login:
            raise ValueError("无法确认账号，请检查平台与令牌")
        if q["action"] == "test":
            return {"status": "连接成功 · " + login}
        credential(server, kind, "store", token)
        saved[server] = dict(provider=kind, login=login)
    with tempfile.NamedTemporaryFile("w", dir=CONFIG.parent, delete=False) as f:
        json.dump(saved, f)
    os.replace(f.name, CONFIG)
    return {"instances": saved, "status": "已移除" if server not in saved else "已连接 · " + login}


class Forge:
    def __init__(self, state, token=None):
        self.server, self.kind, self.repo = state["server"], state["provider"], state["repo"]
        self.lab = self.kind == "GitLab"
        self.cnb = self.kind == "CNB"
        self.tea = self.kind == "Gitea"
        bound = instances().get(self.server, {}).get("provider") == self.kind
        self.cli = self.cnb and token is None and not bound
        if token is None and not self.cli:
            if not bound:
                raise ValueError("请先在「托管平台」中连接 " + self.kind)
            token = credential(self.server, self.kind)
        if not token and not self.cli:
            raise ValueError("请重新授权 " + self.kind)
        token = token or ""
        self.headers = ({"PRIVATE-TOKEN": token} if self.lab else
                        {"Authorization": ("token " if self.tea else "Bearer ") + token})
        self.api = self.server + ("/api/v4" if self.lab else "/api/v1" if self.tea else "/api/v5")
        self.project = ("/projects/" + parse.quote(self.repo, safe="") if self.lab
                        else "/repos/" + parse.quote(self.repo))
        if self.cnb:
            self.api = "https://api.cnb.cool"
            self.project = "/" + parse.quote(self.repo) + "/-"
        self.web = self.server + "/" + parse.quote(self.repo) + ("/-" if self.lab or self.cnb else "")
        self.reviews = self.project + ("/merge_requests" if self.lab else "/pulls")

    def call(self, path, method="GET", data=None):
        if self.cli:
            return cnb_cli.call(self.repo, self.project, path, method, data)
        from urllib import request, error

        class NoRedirect(request.HTTPRedirectHandler):
            def redirect_request(self, *args):
                return None

        body = json.dumps(data).encode() if data is not None else None
        req = request.Request(self.api + path, body, {**self.headers, "Content-Type": "application/json"}, method=method)
        try:
            with request.build_opener(NoRedirect).open(req, timeout=12) as response:
                return json.loads(response.read() or b"{}")
        except error.HTTPError as exc:
            reason = {401: "授权失效", 403: "权限不足", 404: "找不到仓库或接口",
                      405: "暂时无法合并", 409: "提交已变化或存在冲突", 422: "请检查分支及合并条件"}
            raise RuntimeError(f"{self.kind} HTTP {exc.code} · " + reason.get(exc.code, "请检查地址或刷新重试")) from None
        except (OSError, ValueError):
            raise RuntimeError("无法连接 " + self.kind + "，请检查服务器地址、网络和证书") from None

    def normalize(self, item):
        if self.lab:
            same = bool(item.get("source_project_id")) and item["source_project_id"] == item.get("target_project_id")
            number, branch, base, sha = item["iid"], item["source_branch"], item["target_branch"], item.get("sha")
        else:
            head, baseinfo = item["head"], item["base"]
            source, target = head.get("repo") or {}, baseinfo.get("repo") or {}
            same = bool(source.get("id")) and source["id"] == target.get("id")
            number, branch, base, sha = item["number"], head["ref"], baseinfo["ref"], head.get("sha")
        if self.cnb:
            branch = branch.removeprefix("refs/heads/")
            base = base.removeprefix("refs/heads/")
        title = item["title"]
        merged = item.get("is_merged") is True or item.get("merged") is True or item["state"] == "merged"
        conflict = (item.get("has_conflicts") is True or item.get("detailed_merge_status") == "conflict"
                    or item.get("mergeable_state") == "dirty" or item.get("mergeable") is False and self.tea)
        return dict(number=int(number), title=title, mergeable="CONFLICTING" if conflict else "UNKNOWN", body=item.get("description" if self.lab else "body") or "",
                    state="MERGED" if merged else "OPEN" if item["state"] in ("open", "opened") else "CLOSED",
                    headRefName=branch, headRefOid=sha, baseRefName=base, isCrossRepository=not same,
                    isDraft=bool(item.get("is_wip") or item.get("draft") or item.get("work_in_progress") or re.match(r"^(draft|wip):", title, re.I)))

    def paging(self, page, size):
        key = "page_size" if self.cnb else "limit" if self.tea else "per_page"
        return {"page": page, key: size}

    def lookup(self, s, include_closed=False):
        params = {"state": "all", **self.paging(1, 50)}
        if self.lab:
            params.update(source_branch=s["target"], scope="all")
        elif not self.tea and not self.cnb:
            params["head"] = self.repo.split("/")[0] + ":" + s["target"]
        merged = closed = None
        for page in range(1, 21):
            items = self.call(self.reviews + "?" + parse.urlencode(dict(params, page=page)))
            for raw in items:
                pr = self.normalize(raw)
                if pr["isCrossRepository"] or pr["headRefName"] != s["target"]:
                    continue
                if pr["state"] == "OPEN":
                    return pr
                if pr["state"] == "MERGED" and pr["headRefOid"] == s["head"]:
                    merged = pr
                if include_closed and pr["state"] == "CLOSED" and pr["headRefOid"] == s["head"]:
                    closed = pr
            if not items or (not self.tea and len(items) < 50):
                return merged or closed
        raise ValueError("请求过多，无法确认当前分支的合并状态")

    def create(self, s, q, base):
        data = (dict(source_branch=s["target"], target_branch=base, description=q["body"]) if self.lab
                else dict(head=s["target"], base=base, body=q["body"]))
        if self.cnb:
            data["head_repo"] = self.repo
        data["title"] = q["title"].strip()
        if self.kind == "Gitee":
            data.update(draft=q["draft"], prune_source_branch=False)
        elif q["draft"]:
            data["title"] = ("Draft: " if self.lab else "WIP: ") + data["title"]
        return self.normalize(self.call(self.reviews, "POST", data))

    def merge(self, s, q):
        path = self.reviews + "/" + str(int(q["number"]))
        pr = self.normalize(self.call(path))
        if (pr["isCrossRepository"] or pr["state"] != "OPEN" or pr["isDraft"] or pr["mergeable"] == "CONFLICTING"
                or pr["headRefOid"] != s["head"] or pr["headRefName"] != s["target"]
                or pr["baseRefName"] != q["base"] or q["base"] == s["target"]):
            raise ValueError("请求或分支已变化，请刷新后再合并")
        data = (dict(Do="merge", head_commit_id=s["head"], delete_branch_after_merge=False) if self.tea
                else dict(sha=s["head"]))
        if self.kind == "Gitee":
            data = dict(merge_method="merge", prune_source_branch=False)
        if self.cnb:
            data = dict(merge_style="merge", force=False)
        self.call(path + "/merge", "POST" if self.tea else "PUT", data)
        return self.normalize(self.call(path))

    def new_issue(self, title, body):
        path = self.project + "/issues"
        data = {"title": title, "description" if self.lab else "body": body}
        if self.kind == "Gitee":
            owner, data["repo"] = self.repo.split("/")
            path = "/repos/" + parse.quote(owner) + "/issues"
        self.call(path, "POST", data)

    def link(self, pr, number):
        kind = ("merge_requests" if self.lab else "pulls") if pr else "issues"
        return f"{self.web}/{kind}/{number}"

    def issue(self, item):
        return dict(number=item["iid" if self.lab else "number"], title=item["title"],
                    body=item.get("description" if self.lab else "body") or "",
                    state="OPEN" if item["state"] in ("open", "opened", "progressing") else "CLOSED")

    def board(self, pr, closed, page, size=30, merged=False):
        params = self.paging(max(1, int(page)), size)
        params["state"] = "closed" if closed else "opened" if self.lab else "open"
        if self.lab:
            if pr and merged:
                params["state"] = "merged"
            params["scope"] = "all"
        if self.tea and not pr:
            params["type"] = "issues"
        path = self.reviews if pr else self.project + "/issues"
        rows = self.call(path + "?" + parse.urlencode(params))
        return [self.normalize(r) if pr else self.issue(r) for r in rows if pr or not r.get("pull_request")]

    def issues(self):
        return self.board(False, False, 1, 50)

    def discussion(self, q):
        number, pr, action = str(q["number"]), q["pr"], q["action"]
        if not re.fullmatch(r"[a-zA-Z0-9]+", number):
            raise ValueError("无效的编号")
        path = (self.reviews if pr else self.project + "/issues") + "/" + number
        thread = (self.project + "/issues/" + number if pr and self.tea else path)
        thread += "/notes" if self.lab else "/comments"
        if action == "comment":
            if not q["body"].strip():
                raise ValueError("请填写评论")
            self.call(thread, "POST", {"body": q["body"]})
            return {"status": "已发表评论"}
        if action == "issueState" and not pr:
            closed = q["closed"]
            if self.lab:
                self.call(path, "PUT", {"state_event": "close" if closed else "reopen"})
            elif self.kind == "Gitee":
                owner, repo = self.repo.split("/")
                self.call("/repos/" + parse.quote(owner) + "/issues/" + number, "PATCH",
                          {"repo": repo, "state": "closed" if closed else "open"})
            else:
                self.call(path, "PATCH", {"state": "closed" if closed else "open"})
            return {"status": "已关闭" if closed else "已重新打开"}
        raw = self.call(path)
        item = self.normalize(raw) if pr else self.issue(raw)
        item["url"] = self.link(pr, number)
        try:
            rows = self.call(thread + "?" + parse.urlencode(self.paging(q.get("page", 1), 30)))
            comments = []
            for row in rows:
                user = row.get("author") or row.get("user") or {}
                comments.append(dict(author=user.get("username") or user.get("login") or user.get("nickname") or "",
                                     body=row.get("body") or ""))
            return {"item": item, "comments": comments}
        except RuntimeError as exc:
            return {"item": item, "comments": [], "warning": str(exc)}
