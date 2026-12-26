import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const file = readFileSync(process.argv[2] ? join(process.argv[2], "my-worktree", "cleanup.js")
  : new URL("../mods/my-worktree/cleanup.js", import.meta.url));
const { mergedBranch, githubSnapshot, checkCleanup, deleteMergedBranch } = await import("data:text/javascript;base64," + file.toString("base64"));
const root = mkdtempSync(join(tmpdir(), "herdr-中文 "));
const git = cwd => args => {
  const p = spawnSync("git", args, { cwd, encoding: "utf8" });
  return { ok: p.status === 0, out: p.stdout.trim(), err: p.stderr.trim() };
};
const run = (cwd, ...args) => {
  const r = git(cwd)(args);
  assert.ok(r.ok, r.err);
  return r.out;
};
try {
  const main = join(root, "repo"), work = join(root, "任务 1");
  run(root, "init", "-b", "main", main);
  for (const [key, value] of [["user.name", "Test"], ["user.email", "test@example.invalid"], ["commit.gpgsign", "false"]])
    run(main, "config", key, value);
  writeFileSync(join(main, ".gitignore"), "node_modules/\n.umi/\n");
  run(main, "add", ".gitignore");
  run(main, "commit", "-m", "base");
  run(main, "worktree", "add", "-b", "feat/task", work);
  run(work, "commit", "--allow-empty", "-m", "one");
  const target = { folder: run(work, "rev-parse", "--show-toplevel"), branch: "feat/task", head: run(work, "rev-parse", "HEAD") };
  const pr = { headRefName: target.branch, headRefOid: target.head, state: "MERGED", isCrossRepository: false };
  const proof = (data, items) => mergedBranch(data, git(main), async () => items);
  assert.equal(await proof(target, []), false);
  assert.equal(await proof(target, [pr]), true);
  for (const state of ["OPEN", "CLOSED"]) assert.equal(await proof(target, [{ ...pr, state }]), false);
  run(root, "init", "--bare", "-b", "main", "remote.git");
  run(main, "remote", "add", "origin", join(root, "remote.git"));
  run(main, "push", "-u", "origin", "main", target.branch);
  run(main, "remote", "set-head", "origin", "main");
  const ref = { name: "main", target: { oid: run(main, "rev-parse", "HEAD") } };
  const repository = { nameWithOwner: "org/repo", defaultBranchRef: ref, pullRequests: { nodes: [pr] } };
  let calls = 0;
  const snapshot = data => githubSnapshot("org/repo", data, async args => {
    calls++;
    assert.deepEqual(args.slice(0, 2), ["api", "graphql"]);
    assert.ok(args.includes(data.number ? "number=42" : "branch=feat/task"));
    return { code: 0, stdout: JSON.stringify({ data: { repository } }) };
  });
  const fast = data => mergedBranch(data, args => {
    assert.ok(!args.includes("ls-remote"));
    return git(main)(args);
  }, () => assert.fail("duplicate query"), () => snapshot(data));
  assert.equal(await fast(target), true);
  ref.name = target.branch;
  assert.equal(await fast(target), false);
  assert.equal(calls, 2);
  ref.name = "main";
  const exact = { ...target, number: 42 };
  repository.pullRequest = { ...pr, number: 42 };
  assert.equal(await fast(exact), true);
  for (const change of [{ number: 41 }, { state: "OPEN" }, { isCrossRepository: true }, { headRefOid: "old" }]) {
    repository.pullRequest = { ...pr, number: 42, ...change };
    assert.equal(await fast(exact), false);
  }
  repository.nameWithOwner = "other/repo";
  assert.equal(await snapshot(target), null);
  assert.equal(await mergedBranch(target, git(main), () => [pr], () => snapshot(target)), true);
  assert.equal(await githubSnapshot("org/repo", target, () => ({ code: 1 })), null);
  assert.equal(await proof(target, []), false);
  assert.equal(await proof(target, [pr]), true);
  run(main, "update-ref", "refs/remotes/origin/main", target.head);
  assert.equal(await proof(target, []), false);
  run(main, "remote", "set-url", "origin", join(root, "missing.git"));
  assert.equal(await proof(target, []), false);
  run(main, "remote", "remove", "origin");
  assert.equal(await proof(target, [{ ...pr, isCrossRepository: true }]), false);
  assert.equal(await proof(target, [{ ...pr, headRefOid: "other" }]), false);
  assert.equal(await proof({ ...target, branch: "main" }, [{ ...pr, headRefName: "main" }]), false);
  await assert.rejects(checkCleanup(target, git(main)), /主工作区/);
  await checkCleanup(target, git(work));
  await assert.rejects(checkCleanup({ ...target, branch: "feat/other" }, git(work)), /已变化/);
  run(main, "worktree", "lock", "--reason", "keep", work);
  await assert.rejects(checkCleanup(target, git(work)), /已锁定/);
  run(main, "worktree", "unlock", work);
  const nested = join(work, "node_modules", "nested");
  run(main, "worktree", "add", "--detach", nested, "HEAD");
  await assert.rejects(checkCleanup(target, git(work)), /其他工作区/);
  assert.ok(existsSync(join(nested, ".git")));
  run(main, "worktree", "remove", "--", nested);
  writeFileSync(join(main, ".git", "info", "exclude"), ".env\n");
  writeFileSync(join(work, ".env"), "local");
  for (const dir of ["mes/node_modules", "mes/src/.umi"]) {
    mkdirSync(join(work, dir), { recursive: true });
    writeFileSync(join(work, dir, "generated.js"), "cache");
  }
  assert.match(run(work, "status", "--porcelain", "--ignored=matching"), /!! mes\/node_modules\//);
  await checkCleanup(target, git(work));
  writeFileSync(join(work, ".gitignore"), "node_modules/\n.umi/\ndist/\n");
  await assert.rejects(checkCleanup(target, git(work)), /\.gitignore/);
  run(work, "restore", ".gitignore");
  writeFileSync(join(work, "new.txt"), "local");
  await assert.rejects(checkCleanup(target, git(work)), /new.txt/);
  run(work, "add", "new.txt");
  await assert.rejects(checkCleanup(target, git(work)), /new.txt/);
  run(work, "commit", "-m", "next");
  await assert.rejects(checkCleanup(target, git(work)), /已变化/);
  const next = { ...target, head: run(work, "rev-parse", "HEAD") };
  assert.equal(await proof(next, [pr]), false);
  run(main, "merge", "--ff-only", target.branch);
  assert.equal(await proof(next, []), true);
  assert.match(await deleteMergedBranch(next, git(main)), /占用/);
  await checkCleanup(next, git(work));
  run(main, "worktree", "remove", "--", work);
  assert.equal(existsSync(work), false);
  assert.match(await deleteMergedBranch(target, git(main)), /保留/);
  assert.equal(await deleteMergedBranch(next, git(main)), "");
  assert.equal(git(main)(["show-ref", "--verify", "--quiet", "refs/heads/feat/task"]).ok, false);
  console.log("忽略文件随工作区删除、未提交和未跟踪保护、主分支与合并校验通过");
} finally {
  rmSync(root, { recursive: true, force: true });
}
