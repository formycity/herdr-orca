// Match a merged review by branch AND exact tip. A push alone is not proof of merge.
export async function mergedBranch(target, git, reviews) {
  const { branch, head } = target;
  if (!branch || !head || /^(main|master)$/i.test(branch)) return false;
  const defaults = await git(["for-each-ref", "--format=%(refname) %(symref)", "refs/remotes/**/HEAD"]);
  const init = await git(["config", "--get", "--default", "", "init.defaultBranch"]);
  if (!defaults.ok || !init.ok || init.out.toLowerCase() === branch.toLowerCase()) return false;
  const refs = [];
  for (const line of defaults.out.split(/\r?\n/)) {
    const [name, ref] = line.split(" ");
    if (!ref) continue;
    if (ref.toLowerCase() === name.slice(0, -4).toLowerCase() + branch.toLowerCase()) return false;
    refs.push(ref);
  }
  const local = await git(["symbolic-ref", "-q", "HEAD"]);
  if (local.ok && local.out === "refs/heads/" + branch) return false;
  if (local.ok && !refs.length && ["main", "master", init.out].includes(local.out.slice(11))) refs.push(local.out);
  for (const ref of refs) {
    if ((await git(["merge-base", "--is-ancestor", head, ref])).ok) return true;
  }
  const prs = await reviews();
  return prs.some(pr => pr.state === "MERGED" && pr.isCrossRepository === false &&
    pr.headRefName === branch && pr.headRefOid === head);
}

export async function checkCleanup(target, git) {
  const read = async (...args) => {
    const result = await git(args);
    if (!result.ok) throw new Error(result.err || "无法确认工作区状态");
    return result.out;
  };
  const [dir, common] = (await read("rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir")).split(/\r?\n/);
  if (!common || dir === common) throw new Error("不能删除主工作区");
  if (await read("branch", "--show-current") !== target.branch || await read("rev-parse", "HEAD") !== target.head)
    throw new Error("分支或提交已变化，请重新打开删除窗口");
  const status = await read("--no-optional-locks", "status", "--porcelain", "--ignored=matching", "--untracked-files=normal", "--ignore-submodules=none");
  if (status) throw new Error("请先处理本地文件：" + status.split(/\r?\n/).slice(0, 3).join("、"));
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
