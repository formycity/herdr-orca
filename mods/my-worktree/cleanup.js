// Match a merged review by branch AND exact tip. A push alone is not proof of merge.
export async function mergedBranch(target, git, reviews, github) {
  const { branch, head } = target;
  if (!branch || !head || /^(main|master)$/i.test(branch)) return false;
  const [defaults, init, local, remotes] = await Promise.all([
    git(["for-each-ref", "--format=%(refname) %(symref)", "refs/remotes/**/HEAD"]),
    git(["config", "--get", "--default", "", "init.defaultBranch"]),
    git(["symbolic-ref", "-q", "HEAD"]),
    git(["remote"]),
  ]);
  if (!defaults.ok || !init.ok || init.out.toLowerCase() === branch.toLowerCase()) return false;

  for (const line of defaults.out.split(/\r?\n/)) {
    const [name, ref] = line.split(" ");
    if (!ref) continue;
    if (ref.toLowerCase() === name.slice(0, -4).toLowerCase() + branch.toLowerCase()) return false;

  }
  if (local.ok && local.out === "refs/heads/" + branch) return false;
  // Cached remote HEAD can be stale after a reset. Only trust a live
  // default-branch tip, never the feature branch's own tracking ref.
  if (!remotes.ok) return false;
  const names = remotes.out.split(/\r?\n/).filter(Boolean);
  let base, remote, snapshot;
  if (names.length) {
    remote = names.includes("origin") ? "origin" : names.length === 1 ? names[0] : null;
    if (!remote) return false;
    snapshot = github && await github(remote);
    if (snapshot) {
      if (snapshot.branch.toLowerCase() === branch.toLowerCase()) return false;
      base = snapshot.head;
    } else {
      const result = await git(["-c", "credential.interactive=false", "ls-remote", "--symref", "--", remote, "HEAD"]);
      const match = result.ok && /^ref: refs\/heads\/(.+)\tHEAD\r?\n([a-f0-9]{40,64})\tHEAD$/i.exec(result.out);
      if (!match || match[1].toLowerCase() === branch.toLowerCase()) return false;
      base = match[2];
    }
  } else if (local.ok && ["main", "master", init.out].includes(local.out.slice(11))) {
    base = local.out;
  }
  if (base && (await git(["merge-base", "--is-ancestor", head, base])).ok) return true;
  const prs = snapshot?.prs ?? await reviews(remote);
  return prs.some(pr => pr?.state === "MERGED" && pr.isCrossRepository === false &&
    pr.headRefName === branch && pr.headRefOid === head);
}

// Read the current default tip and the PR together. Never reuse the dialog's
// result when the user confirms. Missing API data falls back to Git.
export async function githubSnapshot(slug, target, gh) {
  if (!slug || (target.repo && slug.toLowerCase() !== target.repo.toLowerCase())) return null;
  const [owner, name] = slug.split("/");
  const fields = "number state headRefOid headRefName isCrossRepository";
  const selection = target.number
    ? `pullRequest(number: $number) { ${fields} }`
    : `pullRequests(states: MERGED, headRefName: $branch, first: 30, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { ${fields} } }`;
  const query = `query($owner: String!, $name: String!, ${target.number ? "$number: Int!" : "$branch: String!"}) {
    repository(owner: $owner, name: $name) {
      nameWithOwner defaultBranchRef { name target { oid } }
      ${selection}
    }
  }`;
  try {
    const r = await gh(["api", "graphql", "--hostname", "github.com", "-f", "query=" + query,
      "-f", "owner=" + owner, "-f", "name=" + name,
      ...(target.number ? ["-F", "number=" + Number(target.number)] : ["-f", "branch=" + target.branch])]);
    if (r.code !== 0) return null;
    const { data, errors } = JSON.parse(r.stdout);
    const repo = data?.repository, ref = repo?.defaultBranchRef;
    if (errors?.length || repo?.nameWithOwner?.toLowerCase() !== slug.toLowerCase() ||
        !ref?.name || !/^[a-f0-9]{40}$/i.test(ref.target?.oid)) return null;
    const prs = target.number ? [repo.pullRequest].filter(pr => pr?.number === Number(target.number)) : repo.pullRequests?.nodes;
    return Array.isArray(prs) ? { branch: ref.name, head: ref.target.oid, prs } : null;
  } catch { return null; }
}

export async function checkCleanup(target, git, pathKey = path => path) {
  const read = async (...args) => {
    const result = await git(args);
    if (!result.ok) throw new Error(result.err || "无法确认工作区状态");
    return result.out;
  };
  const [dir, common, top, head] = (await read("rev-parse", "--path-format=absolute",
    "--git-dir", "--git-common-dir", "--show-toplevel", "HEAD")).split(/\r?\n/);
  if (!common || dir === common) throw new Error("不能删除主工作区");
  const root = pathKey(target.folder);
  if (!top || pathKey(top) !== root || head !== target.head)
    throw new Error("工作区或提交已变化，请重新打开删除窗口");
  const status = await read("--no-optional-locks", "-c", "core.fsmonitor=false", "status",
    "--porcelain", "--untracked-files=normal", "--ignore-submodules=none");
  if (status) throw new Error("请先处理本地文件：" + status.split(/\r?\n/).slice(0, 3).join("、"));
  // Ignored directories can contain another registered checkout.
  const list = await read("worktree", "list", "--porcelain", "-z");
  let current;
  for (const entry of list.split("\0\0")) {
    const [line, ...fields] = entry.split("\0");
    if (!line.startsWith("worktree ")) continue;
    const path = pathKey(line.slice(9));
    if (path.startsWith(root + "/")) throw new Error("该目录中还有其他工作区，已停止删除");
    if (path === root) current = fields;
  }
  if (!current?.includes("branch refs/heads/" + target.branch) || !current.includes("HEAD " + target.head)
      || current.some(field => /^prunable(?: |$)/.test(field)))
    throw new Error("分支或提交已变化，请重新打开删除窗口");
  if (current.some(field => /^locked(?: |$)/.test(field))) throw new Error("工作区已锁定，已停止删除");
}

export async function deleteMergedBranch(target, git) {
  const ref = "refs/heads/" + target.branch;
  const inUse = async () => {
    const list = await git(["worktree", "list", "--porcelain", "-z"]);
    return !list.ok || list.out.split("\0").includes("branch " + ref);
  };
  if (await inUse()) return "工作区已删除，分支仍被占用，已保留";
  const deleted = await git(["update-ref", "--no-deref", "-d", ref, target.head]);
  if (!deleted.ok) return "工作区已删除，本地分支已保留。" + deleted.err;
  if (await inUse()) {
    await git(["update-ref", "--no-deref", ref, target.head, ""]);
    return "分支被其他工作区使用，请检查分支状态";
  }
  if (!(await git(["show-ref", "--verify", "--quiet", ref])).ok)
    await git(["config", "--local", "--remove-section", "branch." + target.branch]);
  return "";
}
