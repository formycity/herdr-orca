// node mods/my-menu/check.cjs: Copy terminal ID targets the clicked pane or tab.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
let paneList = [];
let terminalList = [];
let focus = null;
const env = {
  View: class {},
  panes: () => paneList,
  terminals: () => terminalList,
  focusedNow: () => focus,
  spaces: () => [],
  agents: () => [],
  shared: () => null,
  exec: () => Promise.resolve({ code: 0 }),
};
let source = fs.readFileSync(require("node:path").join(__dirname, "main.js"), "utf8")
  .replace(/^import .*;\r?\n/gm, "")
  .replace("export default class", "class");
source += "\nglobalThis.getItems = items;";
const context = vm.createContext(env);
vm.runInContext(source, context);
const names = (list) => Array.from(list, (item) => item[0]);
const copy = (list) => Array.from(list).find((item) => item[1] === "copy-terminal-id")?.[2]?.terminal;

paneList = [
  { pane: "p1", tab: "t1", terminal: "t19v", focused: false },
  { pane: "p2", tab: "t1", terminal: "elm/t19v", focused: true },
  { pane: "p3", tab: "t1", terminal: null, focused: false },
];
terminalList = [];
assert.equal(copy(context.getItems({ tab: "tab", target: { id: "t1" } })), "elm/t19v", "tab menu chooses focused remote pane with prefix intact");
assert.equal(copy(context.getItems({ tab: "pane", target: { pane: "p1", terminal: "t19v" } })), "t19v", "pane menu keeps local ID bare");
focus = { pane: "p1" };
paneList[1].focused = false;
assert.equal(copy(context.getItems({ tab: "tab", target: { id: "t1" } })), "t19v", "tab menu falls back to globally focused pane");
focus = null;
paneList[0].focused = false;
assert.equal(copy(context.getItems({ tab: "tab", target: { id: "t1" } })), "t19v", "tab menu falls back to first terminal pane");
paneList = [{ pane: "pm", tab: "t1", terminal: null }];
assert.equal(copy(context.getItems({ tab: "tab", target: { id: "t1" } })), undefined, "tab without terminals has no copy item");
assert.ok(!names(context.getItems({ tab: "pane", target: { pane: "pm" } })).includes("Copy terminal ID"), "mod pane has no copy item");


// The clicked pane belongs to B, even though A has focus.
context.spaces = () => [
  { name: "Alpha", tabs: [{ id: "a" }] },
  { name: "Beta", tabs: [{ id: "b" }, { id: "c", name: "Review" }] },
];
focus = { tab: "a" };
paneList = ["away", "source", "near", "same", "remote/id", "dead", "shell"].map((terminal, i) =>
  ({ terminal, tab: ["a", "b", "c", "b"][i] || "b", name: terminal }));
terminalList = paneList.map(({ terminal: address }) => ({
  address, state: address === "dead" ? "closed" : "live", program: { agent: address !== "shell" },
}));
const targets = (q, all) => Array.from(context.destinations("source", q, all).rows, r => r.parent);
assert.deepEqual(targets("", false), ["same", "near"]);
assert.deepEqual(targets("", true), ["same", "near", "away"]);
assert.deepEqual(targets("REVIEW beta", false), ["near"]);
assert.deepEqual(targets("alpha", false), []);
assert.deepEqual(targets("alpha", true), ["away"]);
const menu = vm.runInContext("new Menu()", context);
const actions = [];
const saved = {};
Object.assign(context, {
  props: () => ({ overlay: "picker" }), closeOverlay: () => {},
  shared: key => saved[key],
  setShared: (key, map) => {
    saved[key] = map;
    if (key === "better-sidebar.adopted") actions.push(map.source);
  }, run: cmd => actions.push(cmd),
});
Object.assign(menu, { child: "source", all: true, search: { value: () => "" } });
paneList.shift();
menu.adopt("away");
assert.deepEqual(actions, []);
menu.adopt("near");
assert.deepEqual(actions, ["near", "terminal.park"]);
const namesKey = "better-sidebar.session-names";
assert.equal(saved[namesKey].source, "source", "preserve pane name when parking");
paneList = paneList.filter(p => p.terminal !== "source");
menu.address = "source";
menu.field = { value: () => "  子任务  " };
menu.rename();
assert.equal(saved[namesKey].source, "子任务");
assert.equal(saved["better-sidebar.adopted"].source, "near");
context.saveName("near", "主任务");
assert.deepEqual(targets("主任务", true), ["near"]);
context.saveName("source", "  ");
assert.equal(saved[namesKey].source, undefined);
assert.equal(saved[namesKey].near, "主任务");
assert.equal(saved["better-sidebar.adopted"].source, "near");
console.log("my-menu: ok");
