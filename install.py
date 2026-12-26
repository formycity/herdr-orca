"""Herdr Orca 跨平台安装与回滚，仅使用 Python 标准库。"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
from datetime import datetime

ROOT = Path(__file__).resolve().parent
SCOPE = "layout:orca"
BUNDLES = ("my-new-menu", "better-config", "issues", "my-worktree", "better-changes", "better-sidebar", "new-project", "new-worktree", "project-settings")


def profile():
    config = Path(os.getenv("XDG_CONFIG_HOME") or Path.home() / ".config")
    return Path(os.getenv("HERDR_APP_HOME") or config / "herdr-app").expanduser()


def runtime():
    bash = "bash"
    if os.name == "nt":
        git = Path(shutil.which("git") or "git.exe").resolve()
        bash = next((str(root / "bin/bash.exe") for root in git.parents
                     if (root / "bin/bash.exe").exists()), bash)
    src = (ROOT / "portable.js").read_text(encoding="utf-8")
    return src.replace('"__PYTHON__"', json.dumps(sys.executable)).replace(
        '"__BASH__"', json.dumps(bash)).encode()


def cnb_command():
    cli = shutil.which("cnb")
    if not cli:
        return []
    path = Path(cli).resolve()
    if path.suffix.lower() in (".cmd", ".bat"):
        path = path.parent / "node_modules/@cnbcool/cnb-cli/bin/cnb.js"
    if path.suffix == ".js":
        node = shutil.which("node")
        return [str(Path(node).resolve()), str(path)] if node and path.is_file() else []
    return [str(path)]


def payload(home, mac):
    yield "mods/better-changes/cnb-runtime.json", json.dumps(cnb_command()).encode()
    for mod in ("better-changes", "issues"):
        yield f"mods/{mod}/conflict-ui.js", (ROOT / "conflict-ui.js").read_bytes()
    for mod in ("my-new-menu", "new-worktree", "better-config"):
        yield f"mods/{mod}/agent-launch.js", (ROOT / "agent-launch.js").read_bytes()
    for mod in ("my-new-menu", "better-config"):
        yield f"mods/{mod}/project-store.js", (ROOT / "mods/project-settings/project-store.js").read_bytes()
    yield "mods/better-config/project-write.js", (ROOT / "mods/project-settings/project-write.js").read_bytes()
    bridge = runtime()
    for mod in BUNDLES:
        yield f"mods/{mod}/portable.js", bridge
    for file in sorted((ROOT / "mods").rglob("*")):
        if not file.is_file() or file.is_symlink():
            continue
        if any(part.startswith(".") or part in ("__pycache__", "node_modules")
               for part in file.relative_to(ROOT).parts):
            continue
        if file.name in ("jsconfig.json", "gpui-kit.d.ts", "herdr.d.ts") or file.suffix == ".pyc":
            continue
        yield file.relative_to(ROOT).as_posix(), file.read_bytes()
    yield "layouts/orca.json", (ROOT / "layouts/orca.json").read_bytes()
    key_file = home / "keys.json"
    keys = json.loads(key_file.read_text(encoding="utf-8-sig")) if key_file.exists() else {}
    bindings = json.loads((ROOT / "keys.json").read_text(encoding="utf-8"))[SCOPE]
    if not mac:
        bindings = {"ctrl-n": "mod.open:new-worktree", "ctrl-shift-n": "mod.open:new-project"}
    if any(keys.get(SCOPE, {}).get(k) != v for k, v in bindings.items()):
        keys.setdefault(SCOPE, {}).update(bindings)
        yield "keys.json", (json.dumps(keys, ensure_ascii=False, indent=2) + "\n").encode()


def write(path, data, mode):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        out.write(data)
    try:
        tmp.chmod(mode)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def target(home, name):
    p = home / name
    if p.is_symlink() or home not in p.resolve().parents:
        raise ValueError(f"目标路径不在配置目录内或是符号链接 {p}")
    return p


def restore(home, backup, files):
    for name in reversed(files):
        p = target(home, name)
        old = backup / "original" / name
        if old.exists():
            write(p, old.read_bytes(), old.stat().st_mode & 0o777)
        else:
            p.unlink(missing_ok=True)
            parent = p.parent
            while parent != home and parent.name not in ("mods", "layouts"):
                try:
                    parent.rmdir()
                except OSError:
                    break
                parent = parent.parent


def rollback(home, backup):
    doc = json.loads((backup / "manifest.json").read_text(encoding="utf-8"))
    if Path(doc["home"]) != home:
        raise ValueError("备份对应的 Herdr 配置目录不一致")
    for name, digest in doc["files"].items():
        p = target(home, name)
        if not p.is_file() or hashlib.sha256(p.read_bytes()).hexdigest() != digest:
            raise ValueError(f"安装后文件已有改动，未执行回滚 {name}")
    restore(home, backup, doc["files"])


def install(home, dry=False, mac=sys.platform == "darwin"):
    if not (home / "layouts/main.json").is_file():
        raise ValueError(f"未找到 Herdr 默认布局，请先启动一次 Herdr 或检查配置路径 {home}")
    changes = {}
    for name, data in payload(home, mac):
        p = target(home, name)
        if not p.is_file() or p.read_bytes() != data:
            changes[name] = data
    print(f"{home}  需更新 {len(changes)} 个文件")
    if dry or not changes:
        return None
    backup = home.parent / "herdr-orca-backups" / datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    backup.mkdir(parents=True, mode=0o700)
    for name in changes:
        p = target(home, name)
        if p.exists():
            dest = backup / "original" / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, dest)
    doc = {"home": str(home), "files": {k: hashlib.sha256(v).hexdigest() for k,v in changes.items()}}
    (backup / "manifest.json").write_text(json.dumps(doc), encoding="utf-8")
    done = []
    try:
        for name, data in changes.items():
            write(target(home, name), data, 0o755 if name.endswith(".sh") else 0o600)
            done.append(name)
    except BaseException:
        restore(home, backup, done)
        raise
    print(f"备份已保存到 {backup}")
    return backup


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--home", type=Path, default=profile(), help="Herdr 配置目录")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--dry-run", action="store_true", help="仅预览变更数量")
    group.add_argument("--rollback", type=Path, help="恢复某次安装前的备份目录")
    args = parser.parse_args()
    home = args.home.expanduser().resolve()
    if args.rollback:
        rollback(home, args.rollback.resolve())
        print("已回滚")
    else:
        if not shutil.which("git"):
            parser.error("请先安装 Git 并加入 PATH")
        install(home, args.dry_run)
        if not args.dry_run:
            print("启动 Herdr 并切换到 orca 布局")
