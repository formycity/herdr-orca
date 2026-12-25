// Herdr 独立加载各个 mod。安装时将此文件复制到需要它的目录，并写入本机工具路径。
export const python = "__PYTHON__";
export const gitBash = "__BASH__";

export function portablePath(value) {
  const path = (value ?? "").replace(/\\/g, "/");
  return path.replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "");
}

export function pathKey(value) {
  const path = portablePath(value).replace(/\/$/, "");
  return /^(?:[a-z]:|\/\/)/i.test(path) ? path.toLowerCase() : path;
}

// 同一项目的 worktree 共用主仓库路径。每个动作独立继承，保留原来的 Codex 默认值。
export function gitAIChoice(settings, main, action) {
  const choice = settings?.[pathKey(main)]?.[action] ?? settings?.global?.[action];
  return choice ? { cli: choice.cli, model: choice.model || "" } : { cli: "codex", model: "" };
}

export const absolute = value => /^(?:\/|[a-z]:\/)/i.test(portablePath(value));

// Python 中的文件锁在 Windows 上由 msvcrt 提供，其他平台使用 flock。
export const lockFile = `
def lock_file(f):
    if os.name == "nt":
        import msvcrt
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
    else:
        import fcntl
        fcntl.flock(f, fcntl.LOCK_EX)
`;

// 每次从当前仓库重新解析平台。调用方不传令牌或 API 地址。
export async function hostingRequest(exec, home, cwd, data) {
  const result = await exec(python, ["-B", home + "/mods/better-changes/source_control.py", JSON.stringify(data)],
    { cwd, timeout: 60000 });
  if (result.code !== 0) throw new Error(result.stderr || "无法读取仓库");
  const response = JSON.parse(result.stdout);
  if (response.error) throw new Error(response.error);
  return response;
}
