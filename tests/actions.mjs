import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("../mods/better-changes/git/actions.js", import.meta.url));
const actions = await import("data:text/javascript;base64," + source.toString("base64"));
const { primaryAction, actionLabel } = actions;
const state = { repo: "owner/repo", head: "abc", remote: "origin", target: "feat", base: "main", tracked: false };
const view = { sourceState: state, total: 2, review: {total: 2} };
assert.equal(primaryAction(view), "stage");
assert.equal(primaryAction({...view, stagedCount: 1}), null);
assert.equal(primaryAction({...view, conflicts: true}), null);
view.total = 0;
assert.equal(primaryAction(view), "publish");
state.tracked = true;
state.ahead = 2;
assert.equal(primaryAction(view), "push");
state.behind = 3;
assert.equal(primaryAction(view), "sync");
assert.equal(actionLabel("sync", state), "同步 ↑2 ↓3");
state.ahead = 0;
assert.equal(primaryAction(view), "pull");
state.behind = 0;
assert.equal(primaryAction(view), "lookup");
state.target = "main";
assert.equal(primaryAction(view), null);
console.log("Git 主按钮状态测试通过");

// 驱动实际的分支栏和主按钮，检查两个入口的状态一致。
const panel = readFileSync(new URL("../mods/better-changes/views/source.js", import.meta.url), "utf8");
const buttons = [], pending = [], events = [];
const element = () => new Proxy({}, { get: (obj, key, node) => (...args) => {
  if (key === "when" && args[0]) args[1](node);
  return node;
} });
const host = {
  ...actions, div: element, h_flex: element, v_flex: element, Icon: element, theme: () => ({}),
  TextButton: b => { buttons.push(b.label); return element(); }, SplitButton: b => b,
  shared: () => undefined, setShared: (key, data) => events.push(key),
  python: "python3", appHome: () => "", exec: async () => ({ code: 0, stdout: '{"changed":true}' }),
};
const methods = Function(...Object.keys(host), panel.replace(/^import .*;/gm, "").replace("export const", "const") +
  "\nreturn sourceMethods")(...Object.values(host));
const ui = { ...methods, sourceState: { ...state, provider: "GitHub", branch: "main", ahead: 1 },
  total: 0, root: "/repo", isCurrent: () => true, review: { total: 1 } };
const cx = { spawn: f => pending.push(f), notify() {} };
const s = ui.sourceState;
ui.renderBranch();
assert(!buttons.includes("创建 PR"));
assert.equal(ui.sourcePrimary().label, "推送 ↑1");
ui.total = 1;
ui.renderBranch();
assert(buttons.includes("推送 ↑1"));
assert.equal(ui.sourcePrimary().label, "暂存文件");
ui.total = 0;
ui.checkTarget(s, "context", cx);
ui.checkTarget(s, "context", cx);
assert.equal(pending.length, 1);
assert.equal(ui.sourcePrimary().enabled, false);
await pending.pop()(cx);
assert.deepEqual(events, ["better-changes.reload"]);
s.behind = 1;
ui.checkTarget(s, "context", cx);
assert.equal(ui.sourcePrimary().label, "同步 ↑1 ↓1");
assert.equal(pending.length, 0);
s.ahead = 0;
ui.checkTarget(s, "context", cx);
assert.equal(ui.sourcePrimary().label, "拉取 ↓1");
const missing = { ...s, behind: 0, tracked: false, branch: "dev", target: "dev", upstream: "refs/remotes/origin/dev" };
assert(actions.needsTargetCheck(missing));
assert(!actions.needsTargetCheck({ ...missing, linked: true, target: "task", branch: "task" }));
assert(!actions.needsTargetCheck({ ...s, ahead: 1, pause: { kind: "merge" } }));
ui.checkTarget(missing, "other", cx);
ui.clearSource();
await pending.pop()(cx);
assert.equal(events.length, 1);
console.log("默认分支、远端检查去重及切换工作区测试通过");
