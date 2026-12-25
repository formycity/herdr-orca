import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const file = readFileSync(new URL("../mods/my-worktree/cleanup.js", import.meta.url));
const { mergedBranch, checkCleanup, deleteMergedBranch } = await import("data:text/javascript;base64," + file.toString("base64"));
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
  run(main, "commit", "--allow-empty", "-m", "base");
  run(main, "worktree", "add", "-b", "feat/task", work);
  run(work, "commit", "--allow-empty", "-m", "one");
  const target = { branch: "feat/task", head: run(work, "rev-parse", "HEAD") };
  const pr = { headRefName: target.branch, headRefOid: target.head, state: "MERGED", isCrossRepository: false };
  const proof = (data, items) => mergedBranch(data, git(main), async () => items);
  assert.equal(await proof(target, []), false);
  assert.equal(await proof(target, [pr]), true);
  assert.equal(await proof(target, [{ ...pr, isCrossRepository: true }]), false);
  assert.equal(await proof(target, [{ ...pr, headRefOid: "other" }]), false);
  assert.equal(await proof({ ...target, branch: "main" }, [{ ...pr, headRefName: "main" }]), false);
  await assert.rejects(checkCleanup(target, git(main)), /主工作区/);
  await checkCleanup(target, git(work));
  writeFileSync(join(work, "new.txt"), "local");
  await assert.rejects(checkCleanup(target, git(work)), /new.txt/);
  run(work, "add", "new.txt");
  run(work, "commit", "-m", "next");
  await assert.rejects(checkCleanup(target, git(work)), /已变化/);
  const next = { ...target, head: run(work, "rev-parse", "HEAD") };
  assert.equal(await proof(next, [pr]), false);
  run(main, "merge", "--ff-only", target.branch);
  assert.equal(await proof(next, []), true);
  assert.match(await deleteMergedBranch(next, git(main)), /占用/);
  run(main, "worktree", "remove", work);
  assert.match(await deleteMergedBranch(target, git(main)), /保留/);
  assert.equal(await deleteMergedBranch(next, git(main)), "");
  assert.equal(git(main)(["show-ref", "--verify", "--quiet", "refs/heads/feat/task"]).ok, false);
  console.log("工作区删除、主分支保护、合并校验和分支变化测试通过");
} finally {
  rmSync(root, { recursive: true, force: true });
}
