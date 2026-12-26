import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const mods = process.argv[2] ? pathToFileURL(join(process.argv[2], "/")) : new URL("../mods/", import.meta.url);
function load(path, name, host = {}) {
  const source = readFileSync(new URL(path, mods), "utf8")
    .replace(/^import [^;]+;/gm, "").replace(/^export (default )?/gm, "");
  return Function(...Object.keys(host), source + "\nreturn " + name)(...Object.values(host));
}

const tree = { id: "tree", folder: "/work", tabs: [{ active: true, id: "old" }] };
const { Spaces, shownName } = load("better-sidebar/views/spaces.js", "{ Spaces, shownName }", {
  shared: () => null, noteOf: () => null,
});
const sidebar = Object.assign(new Spaces(), { frame: {}, checkoutStatus: () => null });
const space = { ...tree, name: "trout", active: true };
const checkout = { linked: true, branch: "trout", repo: JSON.stringify([null, "/repo/.git"]) };
assert.equal(shownName(space, checkout), "trout");
assert.equal(sidebar.hasDetail(space, checkout), false);
checkout.branch = "fix/lock-color-order";
assert.equal(shownName(space, checkout), checkout.branch);
assert.equal(sidebar.hasDetail(space, checkout), false);
assert.equal(shownName({ ...space, named: true, name: "调色工单" }, checkout), "调色工单");
assert.equal(sidebar.hasDetail(space, { ...checkout, ahead: 1 }), true);
sidebar.checkoutStatus = () => ({ prs: [{ number: 1 }] });
assert.equal(sidebar.hasDetail(space, checkout), true);
assert.equal(sidebar.shownBranch(checkout), null);
assert.equal(shownName(space, { ...checkout, branch: "(detached)" }), "trout");
const primary = { ...checkout, linked: false, branch: "dev" };
assert.equal(shownName({ name: "repo" }, primary), "repo");
assert.equal(sidebar.shownBranch(primary), "dev");
console.log("工作区单行标题、分支改名、自定义名称和状态徽标通过");
const main = { id: "main", folder: "/repo", tabs: [{ active: true, id: "new" }] };
let active = tree, release, failed = true, stopped = false;
const state = {};
const cx = { notify() {}, spawn: fn => fn(cx) };
const host = {
  spaces: () => [{ ...active, active: true }],
  panes: () => [],
  // 切换时宿主还保留旧终端的焦点。
  focused: () => ({ space: tree.id, tab: "old", cwd: tree.folder }),
  shared: key => state[key], setShared: (key, value) => { state[key] = value; },
  checking: () => false,
  readStatus: () => new Promise(resolve => { release = resolve; }),
  Panel: () => ({ child: x => x }), Message: label => label,
  fileTree: load("better-changes/git/model.js", "fileTree"),
  h_flex: () => ({ gap() { return this; }, justify_center() { return this; }, items_center() { return this; },
    buttons: [], child(x) { this.buttons.push(x); return this; } }),
  TextButton: props => props,
};
const panel = {
  ...load("better-changes/git/repository.js", "gitMethods", host),
  ...load("better-changes/views/source.js", "sourceMethods", host),
  ...load("better-changes/views/sidebar.js", "sidebarMethods", host),
  mode: "sidebar", diffToken: 0, settings: { limits: { files: 1000 } },
  git: async () => ({ code: 0, stdout: tree.folder }), readSource() {},
};
panel.startNewContext(panel.contextKey());
panel.watchState = { request: { cancel() { stopped = true; } } };
panel.sourceState = { branch: "fix/task" };
panel.pr = { number: 1043 };
panel.storeStatus(tree.folder, null, { files: [{ path: "a", staged: true, conflict: true }], hasHead: true });

const Worktree = load("my-worktree/main.js", "Worktree", {
  ...host, View: class {}, window: () => ({ platform: "macos" }),
  run(cmd, args) {
    assert.equal(cmd, "space.close");
    assert.equal(args.id, tree.id);
    active = main;
  },
  async exec(cmd, args, options) {
    assert.equal(cmd, "git");
    assert.equal(options.cwd, main.folder);
    assert.deepEqual(args, ["worktree", "remove", "--", tree.folder]);
    assert.equal(panel.location().cwd, undefined);
    assert.equal(panel.render(), "正在删除工作区…");
    panel.refresh(cx);
    assert.equal(panel.render(), "正在删除工作区…");
    if (failed) return { code: 1, stderr: "locked" };
    release({ files: Array.from({ length: 631 }, () => ({ path: "gone" })) });
    return { code: 0 };
  },
  deleteMergedBranch: () => { assert.ok(!failed); return ""; },
});
const dialog = Object.assign(new Worktree(), {
  repo: { linked: true, top: tree.folder, main: main.folder },
  cleanup: { folder: tree.folder, space: tree.id, branch: "fix/task", head: "abc" }, keepNote: true,
  sharers: () => [], verifyRemoval: async () => {
    assert.equal(state["better-changes.removing"].space, tree.id);
    assert.equal(state["better-changes.removing"].checking, true);
    assert.equal(panel.location().cwd, tree.folder);
    assert.equal(panel.render(), "正在删除工作区…");
    active = main;
    assert.equal(panel.removingWorkspace(), null);
    active = tree;
  },
});
await assert.rejects(dialog.cleanWorkspace.call({ ...dialog, verifyRemoval: async () => { throw Error("未合并"); } }, tree), /未合并/);
assert.equal(state["better-changes.removing"], null);
assert.equal(await dialog.cleanWorkspace(tree), "locked");
assert.equal(state["better-sidebar.worktree-removed"], undefined);
assert.equal(dialog.removing, false);
assert.equal(state["better-changes.removing"], null);
assert.equal(panel.location().cwd, tree.folder);
assert.ok(stopped);
assert.equal(panel.stagedCount, 0);
assert.equal(panel.conflicts, false);
assert.equal(panel.pr, null);
assert.equal(panel.sourceState, null);

failed = false;
panel.startNewContext(panel.contextKey());
const pending = panel.readRepository(tree.folder, null, panel.context, cx);
await Promise.resolve();
assert.equal(await dialog.cleanWorkspace(tree), "");
assert.equal(state["better-sidebar.worktree-removed"].folder, tree.folder);
await pending;
assert.equal(panel.location().cwd, main.folder);
assert.equal(panel.files.length, 0);
assert.equal(panel.total, 0);
assert.equal(state["better-changes.removing"], null);

// Windows 要先释放终端句柄，同一路径大小写不同也只关闭共享工作区。
const winTree = { id: "win", folder: "D:/开发 目录/Tree" };
const winSpaces = [winTree, { id: "other", folder: "d:\\开发 目录\\tree\\src" }];
const calls = [];
const Win = load("my-worktree/main.js", "Worktree", {
  ...host, View: class {}, window: () => ({ platform: "windows" }),
  spaces: () => winSpaces, pathKey: p => p.replaceAll("\\", "/").toLowerCase(),
  run: (name, args) => { assert.equal(args.id, winTree.id); calls.push(name); },
  async exec(cmd, args, options) {
    calls.push("remove");
    assert.equal(cmd, "git");
    assert.equal(options.cwd, win.repo.main);
    assert.deepEqual(args, ["worktree", "remove", "--", winTree.folder]);
    return { code: 0 };
  },
  deleteMergedBranch: () => { calls.push("branch"); return ""; },
});
const win = Object.assign(new Win(), {
  repo: { linked: true, top: winTree.folder, main: "D:/开发 目录/repo" },
  cleanup: { folder: winTree.folder, space: winTree.id }, keepNote: true, approved: true,
  space: () => winTree, verifyRemoval: async () => { calls.push("verify"); },
});
assert.equal(await win.remove(), "");
assert.deepEqual(calls.splice(0), ["space.close"]);
winSpaces.pop();
assert.equal(await win.remove(), "");
assert.deepEqual(calls, ["verify", "space.close", "remove", "branch"]);

const files = Array.from({ length: 631 }, (_, i) => ({ path: String(i) }));
for (const view of ["flat", "tree"]) {
  panel.view = view;
  panel.filePages = {};
  panel.fileRow = file => file.path;
  const shown = [];
  for (;;) {
    const rows = [];
    panel.addRows({ child: row => rows.push(row) }, "unstaged", files);
    const bar = rows.shift();
    assert.ok(rows.length <= 80);
    shown.push(...rows);
    const next = bar.buttons.find(b => b.label === "下一页");
    if (!next) break;
    next.onClick(cx);
  }
  assert.deepEqual(shown, files.map(f => f.path));
}
console.log("删除失败恢复、旧终端焦点、过期查询隔离和大列表分页通过");

{
  const calls = [];
  const Tabs = load("my-tabs/main.js", "Tabs", {
    View: class {}, run: (action, args) => calls.push([action, args]), localStorage: { setItem() {} },
  });
  const tabs = Object.assign(new Tabs(), { panels: {} });
  function sync(id, active) {
    tabs.syncPanel({ id }, { hidden: !active }, { active }, ["files", "changes"]);
    return calls.splice(0);
  }
  const open = child => [["layout.select", { stack: "panel-body", child }], ["layout.show", { id: "panel" }]];
  assert.deepEqual(sync("a", null), open("changes"));
  sync("a", "changes");
  sync("a", null);
  assert.deepEqual(sync("b", null), open("changes"));
  sync("b", "changes");
  sync("b", "files");
  assert.deepEqual(sync("a", "files"), [["layout.hide", { id: "panel" }]]);
  sync("a", null);
  assert.deepEqual(sync("b", null), open("files"));
}
