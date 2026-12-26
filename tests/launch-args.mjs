import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const mods = process.argv[2] || fileURLToPath(new URL("../mods", import.meta.url));
const bridge = process.argv[2] ? mods + "/better-config" : mods + "/..";
const storage = new Map(), runs = [];
const active = { id: "linked", active: true, folder: "D:/linked" };
const agent = { name: "Antigravity", key: "antigravity", installed: true, run: ["agy"] };
const cx = { notify() {}, spawn(fn) { this.done = fn(this); } };
const profiles = [];
let helperCode = 0;
const disk = {};
const host = {
  appHome: () => "/herdr",
  home: () => "C:/Home",
  readProjects: async () => ({ disk: { ...disk }, projects: { ...disk } }),
  writeProject: async (on, root, expected, value) => {
    assert.equal(on, null);
    if (disk[root] !== expected) throw Error("changed");
    disk[root] = value;
  },
  branches: async () => ({ local: ["main"], base: "main" }), teamScript: async () => null,
  exec: async (_, args) => { profiles.push(args.at(-1)); return { code: helperCode }; },
  shared: k => storage.get(k), setShared: (k, v) => storage.set(k, v),
  spaces: () => [active], props: () => ({}), closeOverlay() {}, View: class {},
  run: (...a) => runs.push(a), localStorage: { setItem() {}, getItem: () => "Codex" }, place: s => s.folder,
  window: () => ({ platform: "macos" }), hookEnv: () => [], knownAgents: async () => [agent],
};
function load(file, names) {
  const source = readFileSync(file, "utf8").replace(/^import .*;/gm, "").replaceAll("export default ", "").replaceAll("export ", "");
  return Function(...Object.keys(host), source + "\nreturn {" + names + "}")(...Object.values(host));
}
Object.assign(host, load(bridge + "/portable.js", "pathKey, portablePath, gitBash, python"));
const api = load(bridge + "/agent-launch.js", "launchArgv,defaults,override,projectOf,splitArgs,saveArgs,normalizeArgs,defaultCLI,saveDefaultCLI");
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
assert.deepEqual(await launchArgv({key:"codex",run:["codex","--no-daemon"]},main),["codex","--no-daemon","--no-alt-screen"]);
saveArgs(agent.key, "", "--effort high");
saveArgs(agent.key, "c:\\code\\main", "--mode plan");
const { NewMenu } = load(mods + "/my-new-menu/main.js", "NewMenu");
const menu = Object.assign(new NewMenu(), { space: active, main });
menu.launch(agent, cx);
await cx.done;
assert.deepEqual(runs.pop(), ["tab.new", {name:agent.name,space:"linked",argv:["agy","--mode","plan"]}]);
menu.args = {value: () => "--version"};
menu.launch(agent, cx);
await cx.done;
assert.deepEqual(runs.pop()[1].argv, ["agy","--version"]);
assert.deepEqual(await launchArgv(agent,main), ["agy","--mode","plan"]);
assert.deepEqual(await launchArgv(agent,"C:/Other"), ["agy","--effort","high"]);
assert.deepEqual(await launchArgv(agent,main,""), ["agy"]);
saveArgs(agent.key,main,"");
assert.deepEqual(await launchArgv(agent,main),["agy"]);
saveArgs(agent.key,main,null);
assert.deepEqual(await launchArgv(agent,main),["agy","--effort","high"]);
const { NewWorktree } = load(mods + "/new-worktree/main.js", "NewWorktree");
const worktree = async (setupScript, on = null, selected = agent) => {
  const w = Object.assign(new NewWorktree(), { name: { value: () => "" }, agents: [selected], agent:selected.name,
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
const { LaunchSettings } = load(mods + "/better-config/launch.js", "LaunchSettings");
disk[main] = { base: "dev", setup: "echo ok" };
const panel = new LaunchSettings(main);
panel.detect(cx);
await cx.done;
const agents = [{ name: "Codex", installed: true }, agent];
const choose = async (root, on = null) => {
  const w = Object.assign(new NewWorktree(), { agents, on, setPick() {} });
  await w.choose({main: root}, cx);
  assert.equal(w.error, "");
  return w;
};
assert.equal((await choose(main)).agent, "Codex");
assert.equal(api.defaultCLI(), null);
panel.scope = "";
panel.pickDefault(agent.name, cx);
assert.equal((await choose(main)).agent, agent.name);
assert.equal((await choose(main, "remote")).agent, "Codex");
const manual = await choose(main);
manual.agent = "";
await manual.choose({main}, cx);
assert.equal(manual.agent, "");
await manual.choose({main: "C:/Other"}, cx);
assert.equal(manual.agent, agent.name);
menu.agents = agents;
assert.equal(menu.launchChoices().installed[0], agent);
assert.equal(agents[0].name, "Codex");
panel.scope = main;
panel.pickDefault("Codex", cx);
await cx.done;
assert.equal((await choose(main)).agent, "Codex");
assert.equal((await choose("C:/Other")).agent, agent.name);
menu.projectAgent = disk[main].agent;
assert.equal(menu.launchChoices().preferred.name, "Codex");
panel.pickDefault("", cx);
await cx.done;
assert.equal((await choose(main)).agent, "");
panel.pickDefault(null, cx);
await cx.done;
assert.deepEqual(disk[main], { base: "dev", setup: "echo ok" });
assert.equal((await choose(main)).agent, agent.name);
disk[main] = { base: "release" };
panel.pickDefault("Codex", cx);
await cx.done;
assert.equal(panel.saveError, main);
assert.deepEqual(disk[main], { base: "release" });
api.saveDefaultCLI("uninstalled");
assert.equal((await choose(main)).agent, "");
api.saveDefaultCLI("");
assert.equal((await choose(main)).agent, "");
api.saveDefaultCLI(null);
assert.equal((await choose(main)).agent, "Codex");
console.log("默认 CLI、项目继承、手动切换、终端回退和菜单排序通过");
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

const { launchCLI, launchOptions } = load(mods + "/better-config/launch-options.js", "launchCLI,launchOptions");
assert.equal(launchCLI({run: ["C:\\Tools\\CODEX.CMD"]}), "codex");
assert.equal(launchCLI({run: ["/bin/agy"]}), "agy");
assert.equal(launchCLI({run: ["custom"]}), null);
const catalog = { models: ["one", "two"], efforts: { one: ["low", "high", "max"], two: ["low"] } };
const option = (cli, text, key) => launchOptions(cli, text, catalog).find(o => o.key === key);
const extra = '--add-dir "C:\\My Folder" -c x=1';
const prior = extra + ' --config=model_reasoning_effort="max" -m one --model=one -s read-only -- --model literal';
assert.equal(option("codex", prior, "effort").value, "max");
assert.deepEqual(Object.keys(option("codex", prior, "effort").choices), ["", "low", "high", "max"]);
assert.equal(option("codex", prior, "model").change("two"), extra + " -s read-only --model two -- --model literal");
assert.equal(option("codex", prior, "permission").value, "--sandbox read-only");
assert.equal(option("codex", "--yolo", "permission").change("--sandbox workspace-write"), "--sandbox workspace-write");
assert.equal(option("codex", "--model=one", "effort").change("high"), "--model=one --profile herdr-orca-effort-high");
assert.equal(option("agy", "--mode plan --effort medium", "permission").change(""), "--effort medium");
assert.equal(option("agy", "--dangerously-skip-permissions", "permission").change("--mode plan"), "--mode plan");
assert.equal(option("claude", "--permission-mode bypassPermissions", "permission").change(""), "");
assert.equal(option("pi", "--model provider/m:high --approve", "effort").change("low"), "--approve --model provider/m --thinking low");
assert.equal(option("pi", "--model provider/m:high", "model").change("two"), "--model two --thinking high");
assert.equal(option("pi", '--session-dir "a b" -a', "permission").change(""), '--session-dir "a b"');
assert.deepEqual(launchOptions("omp", "", catalog).map(o => o.key), ["model"]);
console.log("启动模型、动态推理强度、权限及原始参数同步通过");

const codex = {key: "codex", name: "Codex", run: ["codex", "--no-daemon"]};
const mixed = "--model one --model_reasoning_effort=high -c model_reasoning_effort=xhigh";
storage.set("orca.agent-args", {global: {codex: mixed}});
assert.equal(api.defaults("codex", main), "--model one --profile herdr-orca-effort-xhigh");
assert.deepEqual(await launchArgv(codex, main), ["codex", "--no-daemon", "--model", "one", "--profile", "herdr-orca-effort-xhigh"]);
assert.equal(option("codex", mixed, "effort").change("low"), "--model one --profile herdr-orca-effort-low");
assert.equal(option("codex", mixed, "effort").change(""), "--model one");
assert.deepEqual(await launchArgv(codex, main, "--model_reasoning_effort high"), ["codex", "--no-daemon", "--profile", "herdr-orca-effort-high"]);
saveArgs("codex", main, extra + " --config=model_reasoning_effort=low --model_reasoning_effort=high");
assert.equal(api.override("codex", main), extra + " --profile herdr-orca-effort-high");
assert.equal(api.normalizeArgs("pi", mixed), mixed);
assert.equal(api.normalizeArgs("codex", "-- --model_reasoning_effort=high"), "-- --model_reasoning_effort=high");
console.log("Codex 推理强度参数兼容、冲突去重和覆盖通过");
assert.deepEqual(profiles, ["xhigh", "high"]);
const custom = "--profile work -c model_reasoning_effort=high";
assert.equal(option("codex", "--profile work", "effort").change("high"), custom);
assert.equal(option("codex", custom, "effort").change(""), "--profile work");
assert.deepEqual(await launchArgv(codex, main, custom), [...codex.run, ...splitArgs(custom)]);
assert.deepEqual(await launchArgv(codex, main, "-- --profile herdr-orca-effort-high"),
  [...codex.run, "--", "--profile", "herdr-orca-effort-high"]);
assert.deepEqual(profiles, ["xhigh", "high"]);
assert.equal(api.normalizeArgs("codex", "-c model_reasoning_effort=low --profile herdr-orca-effort-max"),
  "--profile herdr-orca-effort-max");
assert.equal(option("codex", "--profile herdr-orca-effort-high", "effort").value, "high");
menu.args = { value: () => "-c model_reasoning_effort=medium" };
menu.launch(codex, cx);
menu.launch(codex, cx);
await cx.done;
assert.deepEqual(runs.pop()[1].argv, [...codex.run, "--profile", "herdr-orca-effort-medium"]);
assert.equal(profiles.filter(x => x === "medium").length, 1);
assert.deepEqual(await worktree("", null, codex), [...codex.run, "--add-dir", "C:\\My Folder", "-c", "x=1", "--profile", "herdr-orca-effort-high"]);
assert.deepEqual(await worktree("", "remote", codex), codex.run);
assert.deepEqual(await launchArgv({...codex, run: ["codex", "-p", "work"]}, main, "-c model_reasoning_effort=high"),
  ["codex", "-p", "work", "-c", "model_reasoning_effort=high"]);
helperCode = 1;
assert.deepEqual(await launchArgv(codex, main, "--profile herdr-orca-effort-high"),
  [...codex.run, "-c", "model_reasoning_effort=high"]);
console.log("Codex 独立配置、手动 profile、单次启动和旧版本兼容通过");
