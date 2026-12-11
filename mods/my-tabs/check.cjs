// node mods/my-tabs/check.cjs: the tab bar's sidebar button, and a rail turning into a hide.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function element() {
  const node = { items: [], handlers: {}, style: {} };
  const proxy = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "when") { if (args[0]) args[1](proxy); }
      else if (key === "child") node.items.push(args[0]);
      else if (key === "children") node.items.push(...args[0]);
      else if (key.startsWith("on_")) node.handlers[key] = args.at(-1);
      else if (key === "id") node.key = args[0];
      else node.style[key] = args[0];
      return proxy;
    };
  } });
  return proxy;
}
const find = (node, id) => !node || typeof node !== "object" ? null : node.key === id ? node : node.items.map(c => find(c, id)).find(Boolean) ?? null;

const state = {}, calls = [], pending = [];
let sidebar, paneList = [], focusState = null, spaceList = [];
const env = {
  View: class {}, div: element, h_flex: element, svg: element, image: element,
  theme: () => new Proxy({}, { get: () => "#000" }), settings: () => ({ zoom: 1 }), window: () => ({ platform: "macos" }),
  layout: () => ({ id: "root", children: [sidebar] }), shared: (k) => state[k],
  run: (name, args) => calls.push([name, JSON.parse(JSON.stringify(args))]),
  spaces: () => spaceList, panes: () => paneList, focused: () => focusState,
  openOverlay() {}, exec() {}, nextCommand: () => new Promise((r) => pending.push(r)),
  localStorage: { getItem: () => null, setItem() {} },
};
const source = fs.readFileSync(path.join(__dirname, "main.js"), "utf8")
  .replace(/^import .*;\r?\n/gm, "").replace("export default class", "globalThis.Mod = class");
const context = vm.createContext(env);
vm.runInContext(source, context);
const tabs = new context.Mod();
tabs.init({}, { spawn(fn) { fn({}); } });
const dispatch = async (cmd) => { pending.shift()(cmd); await new Promise((r) => setImmediate(r)); };

// Shown at full width: the button hides it, and says so.
sidebar = { id: "sidebar", size: { px: 268 } };
let button = find(tabs.render(), "sidebar-toggle");
assert.equal(button.style.tooltip, "Hide sidebar");
button.handlers.on_click();
assert.deepEqual(calls, [["layout.toggle", { id: "sidebar" }]]);

// Hidden: the button is still there, to show it again.
calls.length = 0;
sidebar = { id: "sidebar", hidden: true, size: { px: 268 } };
assert.equal(find(tabs.render(), "sidebar-toggle").style.tooltip, "Show sidebar");
assert.deepEqual(calls, [], "hidden is left alone");

// Herdr's brand button made a rail: hidden instead, back at the width it saved.
state["sidebar.width"] = 300;
sidebar = { id: "sidebar", size: { px: 76 } };
tabs.render();
assert.deepEqual(calls, [["layout.resize", { id: "sidebar", px: 300 }], ["layout.hide", { id: "sidebar" }]]);

// An old saved rail with no width to go back to: the layout's default.
calls.length = 0;
delete state["sidebar.width"];
tabs.render();
assert.equal(calls[0][1].px, 268);

(async () => {
  // Cycle panes strictly within the active tab, wrapping at both ends.
  paneList = [
    { pane: "p1", tab: "t1", focused: true },
    { pane: "p2", tab: "t1", focused: false },
    { pane: "p3", tab: "t1", focused: false },
    { pane: "other", tab: "t2", focused: false },
  ];
  focusState = { space: "s1", tab: "t1", pane: "p1" };
  calls.length = 0;
  await dispatch("next-pane");
  await dispatch("prev-pane");
  assert.deepEqual(calls, [
    ["pane.focus", { pane: "p2" }],
    ["pane.focus", { pane: "p3" }],
  ]);

  focusState = { space: "s1", tab: "t1", pane: "p3" };
  calls.length = 0;
  await dispatch("next-pane");
  assert.deepEqual(calls, [["pane.focus", { pane: "p1" }]]);

  // Single-pane tab: no-op.
  paneList = [{ pane: "solo", tab: "t2", focused: true }];
  focusState = { space: "s1", tab: "t2", pane: "solo" };
  calls.length = 0;
  await dispatch("next-pane");
  await dispatch("prev-pane");
  assert.deepEqual(calls, []);

  console.log("my-tabs: ok");
})();
