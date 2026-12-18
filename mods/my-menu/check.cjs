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
console.log("my-menu: ok");
