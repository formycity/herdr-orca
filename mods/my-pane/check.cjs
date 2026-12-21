// node mods/my-pane/check.cjs: local and remote pane headers shorten paths against their own machine's home.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function element() {
  const node = { items: [], handlers: {}, style: {} };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args) => {
        if (key === "when") {
          if (args[0]) args[1](proxy);
        } else if (key === "child") {
          node.items.push(args[0]);
        } else if (key === "children") {
          node.items.push(...args[0]);
        } else if (key.startsWith("on_")) {
          node.handlers[key] = args.at(-1);
        } else if (key === "id") {
          node.key = args[0];
        } else {
          node.style[key] = args[0];
        }
        return proxy;
      };
    },
  });
  return proxy;
}

function texts(node) {
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object") return [];
  return node.items.flatMap(texts);
}

let currentProps = null;
let paneList = [];
let spaceList = [];
let machineList = [];
let isChecking = false;
let localHome = "/Volumes/Home/ybbapp";
const sharedState = {};
const execCalls = [];
let execHandler = async () => ({ code: 1, stdout: "", stderr: "" });

const env = {
  View: class {},
  div: element,
  h_flex: element,
  svg: element,
  image: element,
  theme: () => new Proxy({}, { get: () => "#000" }),
  panes: () => paneList,
  terminals: () => [],
  spaces: () => spaceList,
  machines: () => machineList,
  props: () => currentProps,
  run() {},
  home: () => localHome,
  checking: () => isChecking,
  shared: (k) => sharedState[k],
  setShared: (k, v) => {
    sharedState[k] = JSON.parse(JSON.stringify(v));
  },
  exec: async (cmd, args, opts) => {
    execCalls.push({ cmd, args, opts });
    return execHandler(cmd, args, opts);
  },
  Date,
};

const source = fs
  .readFileSync(path.join(__dirname, "main.js"), "utf8")
  .replace(/^import .*;\r?\n/gm, "")
  .replace("export default class", "globalThis.Mod = class");
const context = vm.createContext(env);
vm.runInContext(source, context);

let notifies = 0;
const mockCx = {
  spawn(fn) {
    fn(mockCx);
  },
  notify() {
    notifies++;
  },
};

async function flush() {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
}

(async () => {
  const pane = new context.Mod();
  pane.init();

  // 1. Local pane shortens against local home() without calling exec.
  spaceList = [{ id: "sp-local", machine: null, tabs: [{ id: "tb-local" }] }];
  paneList = [
    {
      pane: "p-local",
      tab: "tb-local",
      terminal: "t1",
      cwd: "/Volumes/Home/ybbapp/atcode/orca-view",
      program: { name: "zsh", shell: true },
    },
  ];
  currentProps = { pane: "p-local", terminal: "t1" };
  assert.deepEqual(texts(pane.render(mockCx)), ["zsh", "~/atcode/orca-view"]);
  assert.equal(execCalls.length, 0);

  // Prefix collisions stay absolute.
  paneList[0].cwd = "/Volumes/Home/ybbapp2/project";
  assert.deepEqual(texts(pane.render(mockCx)), ["zsh", "/Volumes/Home/ybbapp2/project"]);

  // Exact home becomes "~".
  paneList[0].cwd = "/Volumes/Home/ybbapp";
  assert.deepEqual(texts(pane.render(mockCx)), ["zsh", "~"]);

  // 2. Remote pane discovers remote HOME, caches it in shared state, and shortens to ~/...
  spaceList = [{ id: "elo/sp1", machine: "elo", tabs: [{ id: "elo/tb1" }] }];
  machineList = [{ name: "elo", layout: "ready" }];
  paneList = [
    {
      pane: "elo/p1",
      tab: "elo/tb1",
      terminal: "elo/t1",
      cwd: "/Users/evlic/atcode/src/mypeless",
      program: { name: "Antigravity", agent: true },
    },
  ];
  currentProps = { pane: "elo/p1", terminal: "elo/t1" };
  execHandler = async (_cmd, _args, opts) => {
    assert.equal(opts.on, "elo");
    return { code: 0, stdout: "/Users/evlic\n/Users/evlic\n", stderr: "" };
  };
  // Before remote home resolves, shows cwd and triggers one remote lookup.
  assert.deepEqual(texts(pane.render(mockCx)), ["Antigravity", "/Users/evlic/atcode/src/mypeless"]);
  await flush();
  assert.equal(execCalls.length, 1);
  assert.equal(sharedState["my-pane.remote-homes"].elo, "/Users/evlic");
  assert.ok(notifies >= 1);
  // After resolution, shows ~/... and makes no further exec calls.
  assert.deepEqual(texts(pane.render(mockCx)), ["Antigravity", "~/atcode/src/mypeless"]);
  assert.equal(execCalls.length, 1);

  // 3. Remote path outside HOME stays absolute and does not re-query after session refresh.
  paneList[0].cwd = "/tmp/build";
  assert.deepEqual(texts(pane.render(mockCx)), ["Antigravity", "/tmp/build"]);
  await flush();
  assert.equal(execCalls.length, 1);

  // 4. Symlinked remote HOME matches either logical $HOME or physical pwd -P.
  spaceList = [{ id: "box/sp1", machine: "box", tabs: [{ id: "box/tb1" }] }];
  machineList = [{ name: "box", layout: "ready" }];
  paneList = [
    {
      pane: "box/p1",
      tab: "box/tb1",
      terminal: "box/t1",
      cwd: "/var/home/dev/repo",
      program: { name: "zsh", shell: true },
    },
  ];
  currentProps = { pane: "box/p1", terminal: "box/t1" };
  execHandler = async () => ({ code: 0, stdout: "/home/dev\n/var/home/dev\n", stderr: "" });
  pane.render(mockCx);
  await flush();
  assert.deepEqual(sharedState["my-pane.remote-homes"].box, ["/home/dev", "/var/home/dev"]);
  assert.deepEqual(texts(pane.render(mockCx)), ["zsh", "~/repo"]);

  // 5. Windows remote falls back to PowerShell and handles backslash + case-insensitive drive.
  spaceList = [{ id: "win/sp1", machine: "win", tabs: [{ id: "win/tb1" }] }];
  machineList = [{ name: "win", layout: "ready" }];
  paneList = [
    {
      pane: "win/p1",
      tab: "win/tb1",
      terminal: "win/t1",
      cwd: "c:\\Users\\Alice\\src\\app",
      program: { name: "pwsh", shell: true },
    },
  ];
  currentProps = { pane: "win/p1", terminal: "win/t1" };
  execHandler = async (cmd) => {
    if (cmd === "sh") return { code: 127, stdout: "", stderr: "not found" };
    return { code: 0, stdout: "C:\\Users\\Alice", stderr: "" };
  };
  pane.render(mockCx);
  await flush();
  assert.deepEqual(texts(pane.render(mockCx)), ["pwsh", "~\\src\\app"]);

  // 6. Unavailable machine or herdr-app check does not spawn exec.
  const before = execCalls.length;
  spaceList = [{ id: "off/sp1", machine: "off", tabs: [{ id: "off/tb1" }] }];
  machineList = [{ name: "off", layout: "unavailable" }];
  paneList = [{ pane: "off/p1", tab: "off/tb1", terminal: "off/t1", cwd: "/home/u/x", program: { name: "zsh", shell: true } }];
  currentProps = { pane: "off/p1", terminal: "off/t1" };
  assert.deepEqual(texts(pane.render(mockCx)), ["zsh", "/home/u/x"]);
  await flush();
  assert.equal(execCalls.length, before);

  machineList = [{ name: "off", layout: "ready" }];
  isChecking = true;
  pane.render(mockCx);
  await flush();
  assert.equal(execCalls.length, before);

  console.log("my-pane: ok");
})();
