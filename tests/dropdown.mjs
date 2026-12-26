import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const mods = process.argv[2] || fileURLToPath(new URL("../mods", import.meta.url));
const source = readFileSync(mods + "/better-config/main.js", "utf8");
const nodes = new Map();
function element() {
  const handlers = {};
  const el = new Proxy({}, { get: (_, key) => (...args) => {
    if (key === "when") return args[0] ? args[1](el) : el;
    if (key === "id") nodes.set(args[0], handlers);
    handlers[key] = args[0] ?? true;
    return el;
  } });
  return el;
}
const host = { settings: () => ({ zoom: 1.2 }), v_flex: element, h_flex: element, div: element, svg: element, View: class {},
  Popup: { new: element }, Select: { new: element }, Scrollbar: { vertical: element } };
const Config = Function(...Object.keys(host), source.slice(source.indexOf("const I ="))
  .replace("export default class", "return class"))(...Object.values(host));
const cx = { notify() {}, stop_propagation() {} };
const focus = { focus() {} };
for (const [id, count] of [["ai-model-message", 9], ["ai-model-branch", 16], ["project-scope", 14], ["launch-default", 12], ["launch-model", 23], ["ai-model-description", 200]]) {
  const config = new Config();
  let visible, selected = "";
  Object.assign(config, { triggers: new Map([[id, focus]]), menuFocus: focus,
    menuScroll: { content_size: () => ({height: (count + 1) * 31}), offset: () => ({y: 0}), scroll_to_item(index) { visible = index; } }, menuIndex: 0 });
  const choices = { "": "默认" };
  for (let n = 1; n <= count; n++) choices["model-" + n] = String(n);
  const draw = () => config.dropdown({}, id, id, choices, selected, v => { selected = v; }, 300);
  const open = () => { draw(); nodes.get(id + "-trigger").on_click({}, cx); draw(); };
  const key = key => { nodes.get(id + "-menu").on_key_down({ key }, cx); draw(); };
  open();
  const list = nodes.get(id + "-options");
  assert.equal(list.overflow_y_scroll, true);
  assert.equal(list.track_scroll, config.menuScroll);
  assert.equal(list.children.length, count + 1);
  const wheel = delta => nodes.get(id + "-menu").on_scroll_wheel({ delta: { y: delta } }, cx);
  wheel(-20);
  wheel(-20);
  assert.equal(visible, 8);
  wheel(-10000);
  assert.equal(visible, count);
  wheel(10000);
  assert.equal(visible, 0);
  key("end");
  assert.equal(visible, count);
  key("enter");
  assert.equal(selected, "model-" + count);
  open();
  assert.equal(visible, count);
  key("down");
  assert.equal(visible, 0);
  key("pagedown");
  assert.equal(visible, 8);
  key("home");
  key("up");
  assert.equal(visible, count);
  key("escape");
  assert.equal(config.openMenu, null);
}
console.log("Git 与 CLI 长列表滚动定位、翻页和末项选择通过");
