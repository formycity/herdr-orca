import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const mods = process.argv[2] || fileURLToPath(new URL("../mods", import.meta.url));
const bridge = process.argv[2] ? mods + "/better-config" : mods + "/..";
const storage = new Map(), runs = [];
const active = { id: "linked", active: true, folder: "D:/linked" };
const agent = { name: "Antigravity", key: "antigravity", installed: true, run: ["agy"] };
const host = {
  shared: k => storage.get(k), setShared: (k, v) => storage.set(k, v),
  spaces: () => [active], props: () => ({}), closeOverlay() {}, View: class {},
  run: (...a) => runs.push(a), localStorage: { setItem() {} }, place: s => s.folder,
  window: () => ({ platform: "macos" }), hookEnv: () => [], knownAgents: async () => [agent],
};
function load(file, names) {
  const source = readFileSync(file, "utf8").replace(/^import .*;/gm, "").replaceAll("export default ", "").replaceAll("export ", "");
  return Function(...Object.keys(host), source + "\nreturn {" + names + "}")(...Object.values(host));
}
Object.assign(host, load(bridge + "/portable.js", "pathKey, portablePath, gitBash"));
const api = load(bridge + "/agent-launch.js", "launchArgv,defaults,override,projectOf,splitArgs,saveArgs");
Object.assign(host, api);
const { splitArgs, saveArgs, launchArgv, projectOf } = api;
storage.set("better-sidebar.space-parents", { linked: {key: JSON.stringify([null, "C:/Code/Main/.git"])} });
const main = projectOf(active);
assert.equal(main, "C:/Code/Main");
assert.deepEqual(splitArgs(String.raw`--add-dir "C:\中文 路径\目录" --tag='a b' "" \\server\share`),
  ["--add-dir", "C:\\中文 路径\\目录", "--tag=a b", "", "\\\\server\\share"]);
assert.deepEqual(splitArgs(String.raw`--name a\ b "say \"hi\"" '$HOME' '$(pwd)' ;`),
  ["--name", "a b", 'say "hi"', "$HOME", "$(pwd)", ";"]);
assert.throws(() => saveArgs(agent.key, main, '"x'), /引号/);
assert.throws(() => splitArgs("x\nfoo"), /一行/);
saveArgs("codex", "", "--no-alt-screen");
assert.deepEqual(launchArgv({key:"codex",run:["codex","--no-daemon"]},main),["codex","--no-daemon","--no-alt-screen"]);
saveArgs(agent.key, "", "--effort high");
saveArgs(agent.key, "c:\\code\\main", "--mode plan");
const { NewMenu } = load(mods + "/my-new-menu/main.js", "NewMenu");
const menu = Object.assign(new NewMenu(), { space: active, main });
menu.launch(agent);
assert.deepEqual(runs.pop(), ["tab.new", {name:agent.name,space:"linked",argv:["agy","--mode","plan"]}]);
menu.args = {value: () => "--version"};
menu.launch(agent);
assert.deepEqual(runs.pop()[1].argv, ["agy","--version"]);
assert.deepEqual(launchArgv(agent,main), ["agy","--mode","plan"]);
assert.deepEqual(launchArgv(agent,"C:/Other"), ["agy","--effort","high"]);
assert.deepEqual(launchArgv(agent,main,""), ["agy"]);
saveArgs(agent.key,main,"");
assert.deepEqual(launchArgv(agent,main),["agy"]);
saveArgs(agent.key,main,null);
assert.deepEqual(launchArgv(agent,main),["agy","--effort","high"]);
const { NewWorktree } = load(mods + "/new-worktree/main.js", "NewWorktree");
const worktree = async (setupScript, on = null) => {
  const w = Object.assign(new NewWorktree(), { name: { value: () => "" }, agents: [agent], agent:agent.name,
    on, project: { main }, setupScript, runSetup:true, own: () => ({setupWait:true}) });
  await w.open("/workspace", {});
  return runs.pop()[1].argv;
};
assert.deepEqual(await worktree(),["agy","--effort","high"]);
assert.deepEqual(await worktree("", "remote"),["agy"]);
assert.deepEqual(agent.run,["agy"]);
if (process.platform !== "win32") {
  agent.run = ["printf","%s\\n"];
  saveArgs(agent.key, main, `"Bob's folder" '$(pwd)' "$HOME" ";"`);
  const body = (await worktree(":")).at(-1);
  const result = spawnSync("sh", ["-c", body], {encoding:"utf8"});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "Setup finished.\nBob's folder\n$(pwd)\n$HOME\n;\n");
}
console.log("CLI 参数解析、全局与项目覆盖、临时参数、标签和工作区启动通过");

host.InputState = { new({ value }) {
  const handlers = {};
  return {
    on: (event, fn) => handlers[event] = fn,
    value: () => value,
    set_value(v) { value = v; handlers.change(null, cx); },
    fire: event => handlers[event](null, cx),
  };
} };
const cx = { notify() {}, spawn(fn) { this.done = fn(this); } };
const { LaunchSettings } = load(mods + "/better-config/launch.js", "LaunchSettings");
const panel = new LaunchSettings(main, true);
panel.detect(cx);
await cx.done;
const input = panel.fields.get("antigravity").state;
input.set_value("--effort medium");
input.fire("submit");
assert.equal(api.defaults(agent.key,main), "--effort medium");
input.set_value("--agent 'invalid");
input.fire("blur");
assert.equal(api.defaults(agent.key,main), "--effort medium");
panel.scope = "";
panel.load();
input.set_value("old input");
input.fire("blur");
assert.equal(api.defaults(agent.key,""), "--effort high");
console.log("CLI 启动参数保存、输入校验和作用域切换通过");
