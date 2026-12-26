import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// 只替换 Herdr 的宿主接口，使用侧栏实际的调度、缓存和监听代码。
const source = readFileSync(new URL("../mods/better-sidebar/views/spaces.js", import.meta.url), "utf8");
const repo = JSON.stringify([null, "/repo/.git"]);
const opened = new Set();
const tick = () => new Promise(resolve => setImmediate(resolve));
let read = async () => ({ repo, branch: "main" });
let removed;
const host = {
  shared: key => key === "better-sidebar.worktree-removed" ? removed : null,
  pathKey: path => path,
  prPlaceKey: (machine, folder) => JSON.stringify([machine ?? null, folder]),
  window: () => ({ active: false, visible: true }),
  readCheckout: (...args) => read(...args),
  watchFolder(path) {
    assert.equal(path, "/repo/.git");
    let finish;
    const promise = new Promise(resolve => { finish = resolve; });
    promise.cancel = () => { opened.delete(promise); finish([]); };
    promise.change = () => { opened.delete(promise); finish(["HEAD"]); };
    opened.add(promise);
    return promise;
  },
};
const Spaces = Function(...Object.keys(host), "return " + source.slice(source.indexOf("class Spaces {")))(...Object.values(host));
const view = Object.assign(new Spaces(), {
  git: {}, checked: {}, unsure: new Set(), pending: new Set(), watching: new Map(),
  liveCheckouts: new Map(), iconAt: {}, repoIcons: {}, at: {}, busy: {}, ready: {},
});
const cx = { spawn: fn => fn(cx), notify() {} };
const keyOf = folder => JSON.stringify([null, folder]);
function show(...folders) {
  const bySpace = new Map(folders.map(folder => [folder, { folder, key: keyOf(folder), machine: null }]));
  const due = view.due(Date.now(), [], { bySpace, spaceByTab: new Map() }, [], cx);
  if (due.size) view.refreshGit(due, cx);
}

show("/repo", "/worktree");
await tick();
assert.equal(opened.size, 1);
const [original] = opened;
show("/worktree");
assert(opened.has(original));
original.change();
await tick();
assert.deepEqual([...view.gitChanges.keys()], [keyOf("/worktree")]);
show();
assert.equal(view.gitChanges.size, 0);
assert.equal(opened.size, 0);
assert.deepEqual(view.git, {});
assert.deepEqual(view.checked, {});

// 取消和重开同一仓库可以发生在同一轮事件中。
show("/repo");
await tick();
show();
show("/repo");
await tick();
assert.equal(opened.size, 1);
assert.equal(view.watching.size, 1);
show();

// 旧读取结束时，不能恢复缓存、启动监听或读取已经关闭的排队项目。
let finish;
read = () => new Promise(resolve => { finish = resolve; });
show("/slow", "/queued");
show();
read = async () => null;
show("/slow");
finish({ repo });
await tick();
assert.deepEqual(view.git, { [keyOf("/slow")]: null });
assert.deepEqual(Object.keys(view.checked), [keyOf("/slow")]);
assert.equal(opened.size, 0);
read = async () => ({ repo });
show("/repo");
await tick();
assert.equal(opened.size, 1);
view.close();
await tick();
assert.equal(opened.size, 0);
assert.equal(view.liveCheckouts.size, 0);
const trees = [{ path: "/tree" }, { path: "/other" }];
read = async () => ({ repo, root: "/repo", linkedTrees: trees });
show("/repo");
await tick();
const cached = view.git[keyOf("/repo")];
removed = { main: "/repo", machine: null, folder: "/tree", at: cached.treesReadAt };
view.frame = { removed };
assert.deepEqual(view.closedTrees(cached, null, new Set()), trees.slice(1));
assert.deepEqual(view.closedTrees(cached, "remote", new Set()), trees);
assert.deepEqual(view.closedTrees({ ...cached, treesReadAt: removed.at + 1 }, null, new Set()), trees);
read = async () => ({ repo, root: "/repo", linkedTrees: trees.slice(1) });
show("/repo");
await tick();
assert.deepEqual(view.git[keyOf("/repo")].linkedTrees, trees.slice(1));
show();
const key = keyOf("/repo");
view.frame = { checkouts: new Map([["main", { folder: "/repo" }]]) };
view.git[key] = { branch: "dev", head: "current" };
const prs = ["CLOSED", "MERGED", "OPEN"].map(state => ({ state, headRefOid: "old" }));
prs.push({ state: "MERGED", headRefOid: "current" });
view.prObserver = { entries: new Map([[key, { branch: "dev", prs }]]) };
assert.deepEqual(view.checkoutPRs({ id: "main" }), prs.slice(2));
view.git[key].branch = "other";
assert.deepEqual(view.checkoutPRs({ id: "main" }), []);
console.log("共享监听、最后关闭、快速重开、过期查询和卸载清理通过");
