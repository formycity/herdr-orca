// node --experimental-vm-modules mods/better-sidebar/views/pins.check.cjs
const fs = require("node:fs"),
  vm = require("node:vm"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../..");
const noop = () => {},
  cx = {
    focus_handle: () => ({ focus: noop }),
    notify: noop,
    spawn: noop,
    timer: { every: noop, after: noop },
    stop_propagation: noop,
  };
function element(kind, ...args) {
  const obj = { kind, args, kids: [], ops: [] };
  const p = new Proxy(obj, {
    get(o, k) {
      if (k in o || k === "then") return o[k];
      return (...a) => {
        if (k === "when") return a[0] ? a[1](p) : p;
        if (k === "child") o.kids.push(a[0]);
        else if (k === "children") o.kids.push(...a[0]);
        else o.ops.push([k, ...a]);
        return p;
      };
    },
  });
  return p;
}
const data = ["Alpha", "Beta", "Gamma"].map((name, i) => ({
  id: "s" + i,
  name,
  named: true,
  machine: null,
  folder: "/tmp/" + name,
  active: i === 0,
  status: "idle",
  tabs: [{ id: "t" + i, active: true, name: "1" }],
}));
let width = 280, props = {}, calls = [], state = {}, popup;
const host = {
  window: () => ({ visible: true }),
  checking: () => false,
  View: class {},
  spaces: () => structuredClone(data),
  panes: () => [],
  agents: () => [],
  terminals: () => { terminalReads++; return structuredClone(liveTerminals); },
  keys: () => [],
  machines: () => [{ name: null, layout: "ready", online: true }],
  layout: () => ({ id: "sidebar", size: { px: width } }),
  focused: () => ({ space: "s0", tab: "t0" }),
  theme: () => new Proxy({}, { get: (_, k) => String(k) }),
  settings: () => ({ zoom: 1 }),
  home: () => "/tmp",
  appHome: () => "/tmp",
  props: () => props,
  shared: (k) => structuredClone(state[k]),
  setShared: (k, v) => state[k] = structuredClone(v),
  run: (...a) => calls.push(a),
  openOverlay: (o) => (popup = o, 1),
  closeOverlay: noop,
  setAgentOrder: noop,
};
for (const k of ["div", "image", "svg", "v_flex", "h_flex"]) host[k] = (...a) => element(k, ...a);
// Run the production pin writer in isolated temporary HOME directories.
// All Herdr routing is synthetic. Never connect to any live core.
const scratch = fs.mkdtempSync("/tmp/pins2-run-");
console.log("fixtures", scratch);
const homes = [0, 1].map((i) => {
  const d = path.join(scratch, "device " + i + "'s home");
  fs.mkdirSync(d);
  return d;
});
const file = (i) => path.join(homes[i], ".config/herdr-app/data/workspace-pins.json");
const disk = (i) => JSON.parse(fs.readFileSync(file(i), "utf8")).pins;
function seed(i, pins) {
  fs.mkdirSync(path.dirname(file(i)), { recursive: true });
  fs.writeFileSync(file(i), JSON.stringify({ version: 1, pins }));
}
let conflict = false, warnings = [];
host.notify = (o) => warnings.push(o);
let local = 0,
  remote = "lab",
  connected = false,
  available = true,
  liveTerminals = [], terminalReads = 0,
  liveAgents = [],
  jobs = [],
  ticks = [],
  errors = [],
  writes = [];
const owner = (m) => {
  assert(m == null || m === remote);
  return m == null ? local : 1 - local;
};
host.machines = () => [
  { name: null, layout: "ready" },
  ...(connected ? [{ name: remote, layout: available ? "ready" : "unavailable" }] : []),
];
host.agents = () => structuredClone(liveAgents);
host.home = () => homes[local];
host.appHome = () => path.join(homes[local], ".config/herdr-app");
host.readTextFile = async (f, { on } = {}) => {
  const i = owner(on);
  if (f.endsWith("/data/project-settings.json")) {
    return JSON.stringify({
      version: 1,
      projects: { "/tmp/Beta": { icon: { kind: "emoji", emoji: i ? "🐳" : "🌲" } } },
    });
  }
  if (f !== file(i)) {
    errors.push("bad read " + f);
    throw Error(f);
  }
  if (on && !available) throw Error("offline");
  return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
};
host.exec = async (cmd, args, { on } = {}) => {
  const i = owner(on);
  if (on && !available) throw Error("offline");
  if (cmd === "printenv" && args.join(" ") === "HOME") return { code: 0, stdout: homes[i] + "\n", stderr: "" };
  if (cmd !== "python3" || args[0] !== "-c" || args[2] !== file(i) || args.join(" ").includes("/Volumes/")) {
    errors.push("unexpected exec " + cmd + " " + args.join(" ").slice(0, 120));
    throw Error("unexpected exec");
  }
  if (conflict && i === 0) {
    conflict = false;
    seed(0, { ...disk(0), s2: 17 });
  }
  const r = require("node:child_process").spawnSync("python3", args, {
    cwd: homes[i],
    env: { HOME: homes[i], PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: "1", TMPDIR: scratch },
    encoding: "utf8",
    timeout: 10000,
  });
  writes.push([i, r.status]);
  if (r.status !== 0 && r.status !== 3) errors.push([r.status, r.stderr, r.error]);
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
function schedule(fn) {
  jobs.push(Promise.resolve().then(() => fn(cx)));
}
function pinTask() {
  return /project-sync\.js:|\/pins\.js:|better-sidebar\/main\.js:/.test(new Error().stack.split("\n")[3]);
}
cx.spawn = (fn) => {
  if (pinTask()) schedule(fn);
};
cx.timer.every = (ms, fn) => {
  if (pinTask()) ticks.push(fn);
};
let now = Date.now();
class FakeDate extends Date {
  static now() {
    return now;
  }
}
async function settle(draw) {
  now += 4100;
  for (let turn = 0; turn < 5; turn++) {
    draw();
    if (turn === 1) { for (const fn of ticks) schedule(fn); }
    while (jobs.length) await Promise.all(jobs.splice(0));
    assert.deepEqual(errors, []);
  }
  draw();
}

async function boot() {
  ticks = [];
  const context = vm.createContext({
      console,
      Date: FakeDate,
      structuredClone,
      localStorage: { getItem: () => null, setItem: noop },
    }),
    cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const code = fs.readFileSync(file, "utf8");
    const mod = new vm.SourceTextModule(code, { context, identifier: file });
    cache.set(file, mod);
    return mod;
  }
  function link(id, parent) {
    if (id.startsWith(".")) return load(path.resolve(path.dirname(parent.identifier), id));
    assert(["herdr", "gpui-base", "gpui-kit", "fs/promises"].includes(id));
    const code = fs.readFileSync(parent.identifier, "utf8");
    const keys = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)].filter((m) => m[2] === id)
      .flatMap((m) => m[1].split(",").map((s) => s.trim().split(/\s/)[0]).filter(Boolean));
    return new vm.SyntheticModule([...new Set(keys)], function () {
      for (const k of keys) this.setExport(k, host[k] ?? { new: () => element(k) });
    }, { context });
  }
  async function view(name) {
    const mod = load(path.join(root, name, "main.js"));
    if (mod.status === "unlinked") {
      await mod.link(link);
      await mod.evaluate();
    }
    const v = new mod.namespace.default();
    v.init?.(props, cx);
    return v;
  }
  props = {};
  const sidebar = await view("better-sidebar");
  return { render: () => sidebar.render(cx), view, sidebar };
}
const walk = (n) => n?.kids ? [n, ...n.kids.flatMap(walk)] : [],
  op = (n, k) => n.ops.find((a) => a[0] === k)?.[1],
  id = (n) => op(n, "id"),
  ids = (n) => walk(n).map(id).filter(Boolean);
async function test() {
  let app = await boot(), tree = app.render();
  const find = (key, t = tree) => {
    const a = walk(t).filter((n) => id(n) === key);
    assert.equal(a.length, 1, key);
    return a[0];
  };
  const draw = () => tree = app.render(), click = (n) => op(n, "on_click")({}, cx);
  const rows = () => ids(find("spaces-content")).filter((i) => /^(sleep-)?space-s\d$/.test(i));
  const baseline = rows();
  assert.equal(baseline.length, 3);
  function empty() {
    assert.equal(id(tree.kids[0]), "sidebar-tabs");
    assert(!ids(tree).includes("workspace-pins"));
  }
  await settle(draw);
  empty();
  console.log("PASS empty", baseline);
  for (let i = 0; i < 10; i++) await settle(draw);
  assert.equal(writes.length, 0);
  console.log("PASS no writes for empty files");
  async function toggle(key, label) {
    popup = null;
    find(key).ops.find((a) => a[0] === "on_mouse_down" && a[1] === "right")[2]({}, cx);
    assert.equal(popup.mod, "my-menu");
    props = { ...popup.props, overlay: 1 };
    const menu = (await app.view(popup.mod)).render(cx);
    const items = walk(menu).filter((n) => op(n, "on_click") && walk(n).some((x) => x.kids.includes(label)));
    assert.equal(items.length, 1, label);
    click(items[0]);
    props = {};
    await settle(draw);
    assert.deepEqual(rows(), baseline);
    console.log("PASS", key, label, "list unchanged");
  }
  const pin = "workspace-pin-s1", bar = "workspace-pins";
  await toggle(baseline[1], "Pin workspace");
  assert.deepEqual(tree.kids.slice(0, 2).map(id), [bar, "sidebar-tabs"]);
  assert.deepEqual(find(bar).kids.map(id), [pin]);
  assert(!walk(find(bar)).some((n) => n.kids.some((k) => typeof k === "string" && k.length > 1)));
  assert.equal(op(find(pin), "size"), 40);
  assert.equal(op(find(pin).kids[0], "size"), 28);
  const orig = walk(find("space-s0")).find((n) => n.kids.includes("A"));
  assert.equal(op(orig, "size"), 18);
  console.log("PASS pin avatar 28, button 40, row avatar 18");
  const gitKey = JSON.stringify([null, data[1].folder]), repo = JSON.stringify([null, data[1].folder + "/.git"]);
  app.sidebar.spaces.git[gitKey] = { repo, branch: "main", linked: false };
  for (const icon of [{ kind: "emoji", emoji: "🐳" }, { kind: "letter" }, null]) {
    app.sidebar.spaces.projectSettings[gitKey] = { icon };
    if (!icon) app.sidebar.spaces.repoIcons[repo] = "/tmp/test.png";
    draw();
    const avatar = find(pin).kids[0];
    assert.equal(op(avatar, "size"), 28);
    if (icon) {
      assert.equal(avatar.kids[0], icon.emoji || "B");
      assert(op(avatar, "text_size") > 11);
    } else assert.equal(avatar.kind, "image");
  }
  delete app.sidebar.spaces.git[gitKey];
  delete app.sidebar.spaces.projectSettings[gitKey];
  draw();
  console.log("PASS emoji, letter and repo image pin sizes");
  click(find(pin));
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify(["space.select", { id: "s1" }]));
  console.log("PASS icon only above tabs, click selects s1");
  const busy = () => walk(find(pin)).some((n) => op(n, "spin") === 900);
  assert(!busy());
  data[1].status = "working";
  draw();
  assert(!busy(), "stale workspace status alone is not work");
  const sp = app.sidebar.spaces;
  const spinsIn = n => walk(n).filter(x => op(x, "spin") === 900).length;
  const hasBlocked = n => walk(n).some(x => op(x, "text_color") === "blocked" || x.kids.includes("Needs you") || (op(x, "bg") === "blocked" && x.kids.includes("!")));
  liveAgents = [{ address: "a", space: "s1", tab: "t1", status: "idle", app: "codex" }];
  liveTerminals = [
    { address: "a", state: "live", status: "idle" },
    { address: "b", state: "live", parent: "a", status: "idle" },
    { address: "lab/c", state: "live", parent: "b", status: "working" },
  ];
  terminalReads = 0;
  draw();
  assert.equal(terminalReads, 1);
  assert(busy());
  assert.equal(spinsIn(find("space-s1")), 1);
  const unread = n => walk(n).some(x => op(x, "bg") === "ansi4");
  liveAgents.push({ address: "other", space: "s1", tab: "another", status: "done" });
  liveAgents[0].status = "done";
  draw();
  assert(unread(find(pin)) && unread(find("space-s1")) && busy());
  liveAgents[0].status = "idle";
  draw();
  assert(unread(find(pin)), "another tab is still unread");
  liveAgents.pop();
  draw();
  assert(!unread(find(pin)) && busy());
  liveAgents.push({ address: "lab/c", space: "s0", tab: "t0", status: "working", app: "codex" });
  liveTerminals.push({ address: "d", state: "live", parent: "a", status: "error" });
  sp.agentsFolded.add("s1");
  draw();
  assert.equal(spinsIn(find("space-s0")), 0);
  assert.equal(spinsIn(find("space-s1")), 1);
  assert(hasBlocked(find("space-s1")));
  const group = sp.agents.folderSummary(["s0", "s1", "s1"], host.theme());
  assert(hasBlocked(group));
  assert(walk(group).some(x => x.kids.includes("1 working")));
  assert(walk(find(pin)).some(x => op(x, "bg") === "blocked" && x.kids.includes("!")));
  liveAgents[0].status = "done";
  draw();
  assert(!unread(find(pin)) && busy(), "blocked wins over unread while work continues");
  liveAgents[0].status = "idle";
  width = 54;
  sp.checkoutPRs = w => w.id === "s1" ? [{ number: 8, repository: "a/b", state: "OPEN" }] : [];
  tree = sp.render(cx); // Standalone spaces view still supports compact rows.
  assert(ids(find("space-s1")).some(k => k.startsWith("space-pr-s1")));
  assert(hasBlocked(find("space-s1")));
  assert.equal(spinsIn(find("space-s1")), 1);
  delete sp.checkoutPRs;
  width = 280;
  draw();
  sp.agentsFolded.clear();
  click(find("tab-agents"));
  terminalReads = 0;
  draw();
  assert.equal(terminalReads, 1);
  assert(busy());
  const agentsView = app.sidebar.agents;
  const addresses = rows => Array.from(rows, a => a.address);
  const checkWorking = view => {
    const group = view.groups.find(g => g.status === "working");
    assert.deepEqual(addresses(group.members), ["a"]);
    const header = agentsView.groupHeader(group, 0, view, host.theme());
    assert(walk(header).some(n => n.kids.includes("1")), "one working grandchild, counted once");
  };
  liveTerminals.pop(); // Remove the blocked sibling so the family enters Working.
  draw();
  assert(walk(find("sec-2")).some(n => n.kids.includes("1")), "shared sidebar snapshot counts one worker");
  checkWorking(agentsView.readView(false));
  assert.deepEqual(addresses(agentsView.readView(true).list).sort(), ["a", "lab/c"]);
  agentsView.pins = ["lab/c"];
  draw();
  const pinnedView = agentsView.readView(false);
  assert.deepEqual(addresses(pinnedView.groups.find(g => g.id === "pinned").members), ["lab/c"]);
  checkWorking(pinnedView);
  agentsView.pins = [];
  liveTerminals[2].parent = null;
  draw();
  assert.deepEqual(addresses(agentsView.readView(false).list).sort(), ["a", "lab/c"]);
  liveTerminals[2].parent = "b";
  console.log("PASS Agents counts a pane-owning grandchild once and keeps pinned, rail and independent entries");
  liveAgents[1].status = "idle";
  draw();
  assert(!busy(), "listed idle beats raw working and stale workspace status");
  liveAgents.pop();
  liveTerminals[2].state = "exited";
  draw();
  assert(!busy());
  click(find("tab-workspaces"));
  liveTerminals = [];
  liveAgents = [];
  data[1].status = "idle";
  draw();
  assert(!busy());
  console.log("PASS nested helpers counted once, mixed status, rail PR, stale status and one tree per render");
  const [gone] = data.splice(1, 1);
  draw();
  empty();
  data.splice(1, 0, gone);
  draw();
  find(pin);
  console.log("PASS missing workspace hidden and restored");
  await toggle(baseline[0], "Pin workspace");
  state = JSON.parse(JSON.stringify(state));
  app = await boot();
  await settle(draw);
  assert.deepEqual(find(bar).kids.map(id), [pin, "workspace-pin-s0"]);
  console.log("PASS fresh VM with JSON shared state");
  click(find("tab-agents"));
  draw();
  find(pin);
  find("tab-workspaces");
  assert(!ids(tree).includes("spaces-content"));
  for (width of [180, 150, 120, 76, 54]) {
    draw();
    find(pin);
    find("sidebar-grip");
    assert.equal(ids(tree).includes("sidebar-tabs"), width > 76);
    if (width <= 76) {
      assert.deepEqual(find(bar).kids.map(id), [pin, "workspace-pin-s0"]);
      assert(!ids(tree).includes("ag-list"));
      assert(!ids(tree).includes("spaces-content"));
    }
  }
  width = 280;
  draw();
  click(find("tab-workspaces"));
  draw();
  console.log("PASS Agents and narrow sidebar");
  await toggle(pin, "Unpin workspace");
  assert(!ids(tree).includes(pin));
  await toggle(baseline[0], "Unpin workspace");
  empty();
  state = JSON.parse(JSON.stringify(state));
  app = await boot();
  await settle(draw);
  empty();
  console.log("PASS last unpin, fresh VM no placeholder");
  const legacy = "better-sidebar.pinned-spaces";
  const names = () =>
    ids(tree).filter((i) => i.startsWith("workspace-pin-")).map((i) => i.slice("workspace-pin-".length));
  const expect = (...expected) => assert.deepEqual(names(), expected);
  connected = true;
  const away = (id) => ({
    ...data[1],
    id: remote + "/" + id,
    machine: remote,
    name: "Remote " + id,
    tabs: [{ id: remote + "/tab" + id, active: true, name: "1" }],
  });
  data.push(away("s0"), away("s1"), away("s2"));
  seed(0, { s0: 300, s1: 0 });
  seed(1, { s0: 200, s1: 400 });
  state = { [legacy]: ["s2", "lab/s2", "s1", "lab/s1"] };
  available = false;
  app = await boot();
  await settle(draw);
  expect("s2", "s0");
  assert.equal(disk(0).s1, 0);
  assert.equal(disk(0).s2, 1);
  assert.equal(disk(1).s2, undefined);
  available = true;
  await settle(draw);
  expect("s2", "lab/s2", "lab/s0", "s0", "lab/s1");
  assert.deepEqual(disk(1), { s0: 200, s1: 400, s2: 2 });
  console.log("PASS deferred v1 migration, tombstone, existing times, chronological merge, same short IDs");
  const shortcut = "workspace-pin-lab/s0";
  const remoteKey = JSON.stringify(["lab", "/tmp/Beta"]);
  app.sidebar.spaces.git[remoteKey] = {
    repo: JSON.stringify(["lab", "/tmp/Beta/.git"]),
    branch: "main",
    linked: false,
  };
  draw();
  assert.equal(find(shortcut).kids[0].kids[0], "🐳");
  assert.equal(app.sidebar.spaces.projectSettings[JSON.stringify([null, "/tmp/Beta"])].icon.emoji, "🌲");
  click(find("tab-agents"));
  draw();
  assert.equal(find(shortcut).kids[0].kids[0], "🐳");
  click(find("tab-workspaces"));
  draw();
  delete app.sidebar.spaces.git[remoteKey];
  console.log("PASS owner project settings for identical repo paths in both tabs");
  click(find(shortcut));
  assert.equal(calls.at(-1)[0], "space.select");
  assert.equal(calls.at(-1)[1].id, "lab/s0");
  liveAgents = [{ address: "lab/t1", space: "lab/s0", tab: "lab/tabs0", status: "working", app: "codex" }];
  draw();
  const spins = (k) => walk(find(k)).some((n) => op(n, "spin") === 900);
  assert(spins(shortcut));
  assert(!spins("workspace-pin-s0"));
  liveAgents = [];
  draw();
  assert(!spins(shortcut));
  console.log("PASS remote working agent isolated, remote selection");
  available = false;
  await settle(draw);
  expect("s2", "s0");
  seed(1, { s0: 200, s1: 0, s2: 2 });
  available = true;
  await settle(draw);
  expect("s2", "lab/s2", "lab/s0", "s0");
  seed(1, { s0: 200, s1: 120, s2: 2 });
  await settle(draw);
  expect("s2", "lab/s2", "lab/s1", "lab/s0", "s0");
  console.log("PASS stale spaces hidden offline, reconnect, remote edits polled");
  await toggle(shortcut, "Unpin workspace");
  assert.equal(disk(1).s0, 0);
  assert.equal(disk(0).s0, 300);
  const row = ids(tree).find((k) => /^(sleep-)?space-lab\/s0$/.test(k));
  await toggle(row, "Pin workspace");
  assert(disk(1).s0 > 400);
  assert(!Object.keys(disk(1)).some((k) => k.includes("/")));
  expect("s2", "lab/s2", "lab/s1", "s0", "lab/s0");
  const time = disk(1).s0;
  local = 1;
  remote = "desk";
  data.splice(3, 3, away("s0"), away("s1"), away("s2"));
  state = {};
  app = await boot();
  await settle(draw);
  expect("desk/s2", "s2", "s1", "desk/s0", "s0");
  assert.equal(disk(1).s0, time);
  const count = writes.length;
  for (let i = 0; i < 3; i++) {
    app = await boot();
    await settle(draw);
  }
  assert.equal(writes.length, count);
  console.log("PASS three hot reloads without writes");
  console.log("PASS owner storage, fresh second client, reverse aliases", writes);
  const requests = "better-sidebar.pin-requests";
  state[requests] = [{ id: "desk/s0", pinned: false, at: now }];
  conflict = true;
  await settle(draw);
  await settle(draw);
  assert(writes.some(([i, c]) => i === 0 && c === 3));
  assert.equal(disk(0).s2, 17);
  assert.equal(disk(0).s0, 0);
  assert.equal(state[requests].length, 0);
  console.log("PASS concurrent edit, stale write rejected and retried without losing external update");
  state[requests] = [{ id: "desk/s0", pinned: true, at: now - 20000 }];
  await settle(draw);
  assert.equal(disk(0).s0, 0);
  assert.equal(state[requests].length, 0);
  assert.equal(warnings.length, 0);
  console.log("PASS stale request cannot resurrect deleted pin");
  const saved = fs.readFileSync(file(0), "utf8");
  fs.writeFileSync(file(0), "{invalid");
  state[requests] = [{ id: "desk/s0", pinned: true, at: now }];
  await settle(draw);
  assert.equal(fs.readFileSync(file(0), "utf8"), "{invalid");
  assert.equal(state[requests].length, 1);
  assert.equal(warnings.length, 1);
  fs.writeFileSync(file(0), saved);
  await settle(draw);
  assert(disk(0).s0 > 400);
  assert.equal(state[requests].length, 0);
  console.log("PASS corrupt file protected, retry on repair");

  // With only remote workspaces, reconnect can restore the same menu mirror.
  // The asynchronous read must explicitly wake the sidebar in that case.
  data.splice(0, data.length, away("s0"));
  state = {};
  ticks = [];
  app = await boot();
  await settle(draw);
  const pins = app.sidebar.pins;
  assert.deepEqual([...pins.visible()], ["desk/s0"]);
  available = false;
  pins.refresh(cx);
  assert.deepEqual([...pins.visible()], []);
  let signals = 0;
  cx.notify = () => signals++;
  available = true;
  pins.refresh(cx);
  while (jobs.length) await Promise.all(jobs.splice(0));
  assert.deepEqual([...pins.visible()], ["desk/s0"]);
  assert(signals > 0);
  console.log("PASS reconnect redraw with only remote workspaces");
}
test().finally(() => fs.rmSync(scratch, { recursive: true, force: true })).catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
