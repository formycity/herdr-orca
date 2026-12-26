"""Provision one immutable Codex CLI effort profile without editing config.toml."""
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys


def ensure_profile(home, effort):
    if not re.fullmatch(r"[a-z]{1,24}", effort):
        return False
    path = home / f"herdr-orca-effort-{effort}.config.toml"
    data = f'model_reasoning_effort = "{effort}"\n'.encode()
    try:
        with path.open("xb") as file:
            file.write(data)
    except FileExistsError:
        return (not path.is_symlink() and path.is_file()
                and path.stat().st_size == len(data) and path.read_bytes() == data)
    return True


def prepare(effort):
    # Before 0.134, --profile pointed at a table inside the main config.
    binary = shutil.which("codex") or Path.home() / ".local/bin" / ("codex.exe" if os.name == "nt" else "codex")
    result = subprocess.run([binary, "--version"], stdin=subprocess.DEVNULL,
                            capture_output=True, timeout=3)
    version = re.search(rb"codex-cli (\d+)\.(\d+)", result.stdout)
    if result.returncode or not version or tuple(map(int, version.groups())) < (0, 134):
        return False
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    return home.is_absolute() and ensure_profile(home, effort)


if __name__ == "__main__":
    try:
        sys.exit(0 if prepare(sys.argv[1]) else 1)
    except (OSError, subprocess.TimeoutExpired):
        sys.exit(1)
