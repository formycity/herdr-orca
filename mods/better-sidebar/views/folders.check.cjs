// node mods/better-sidebar/views/folders.check.cjs: folder files are per machine, their writer
// survives Unicode, and nested folders carry a parent without unbounded or cyclic nesting.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const sourcePath = path.join(__dirname, "folders.js");
const source = fs.readFileSync(sourcePath, "utf8");

// Copied verbatim from folders.js: the host has no Buffer, so the writer does its own UTF-8.
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(text) {
  const bytes = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += BASE64[(n >> 18) & 63] + BASE64[(n >> 12) & 63] +
      (i + 1 < bytes.length ? BASE64[(n >> 6) & 63] : "=") +
      (i + 2 < bytes.length ? BASE64[n & 63] : "=");
  }
  return out;
}

// The arguments of every call to `name`, with nested parentheses and quoted strings handled.
function callArguments(text, name) {
  const calls = [];
  const opening = new RegExp(`\\b${name}\\(`, "g");
  let match;
  while ((match = opening.exec(text))) {
    let depth = 1;
    let quote = null;
    let i = opening.lastIndex;
    for (; i < text.length && depth > 0; i++) {
      const ch = text[i];
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
      } else if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
      }
    }
    calls.push(text.slice(opening.lastIndex, i - 1));
  }
  return calls;
}

// Runs the real folders.js in a sandbox with a fake herdr host: one in-memory file per machine.
function loadFolders(options = {}) {
  const sharedState = {};
  const files = new Map();
  const reads = [];
  const host = {
    appHome: () => "/home/me",
    checking: () => false,
    shared: (k) => sharedState[k],
    setShared: (k, v) => { sharedState[k] = JSON.parse(JSON.stringify(v)); },
    readTextFile: async (file, opts) => {
      if (options.read) {
        const value = await options.read({ file, opts, files, reads });
        reads.push({ value, at: reads.length });
        return value;
      }
      return files.has(file) ? files.get(file) : null;
    },
    exec: async (name, args, opts) => {
      if (name === "printenv") return { code: 0, stdout: "/home/me\n" };
      if (options.exec) return options.exec({ name, args, opts, files });
      const command = args?.[1] ?? "";
      // The writer's shell line, parsed by field instead of by one brittle whole-line regex.
      const file = command.match(/f='([^']*)'/)?.[1];
      const body = command.match(/printf %s '([A-Za-z0-9+/=]+)'/)?.[1];
      if (!file || body === undefined) return { code: 1, stdout: "" };
      files.set(file, Buffer.from(body, "base64").toString("utf8"));
      return { code: 0, stdout: "" };
    },
  };
  const body = source
    .replace(/^import [\s\S]*?;\r?\n/gm, "")
    .replace(/^export /gm, "")
    .replace(/^export \{[^}]*\};?$/gm, "")
    + "\nObject.assign(globalThis, { readGroups, childrenOf, folderDepth, newGroupWith, deleteGroup, changeGroups, partOf, diskForm, parseText, readMachine, reloadMachine, refreshMachine, setFold, attachFolderWorker, reapStaleOps, dueRetries, retryWrite, hasFailedWrites });";
  const ctx = vm.createContext({ ...host });
  vm.runInContext(body, ctx);
  ctx.__files = files;
  ctx.__reads = reads;
  ctx.__shared = sharedState;
  return ctx;
}

// Copied from the render rule (not from folders.js): walk parents on one machine with a
// visited set; a revisit clamps the folder to top level. The test proves the exports obey this.
function walkParent(groups, id) {
  const g = groups.find((x) => x.id === id);
  if (!g) return { id, parent: null, depth: 0 };
  const m = g.home ?? null;
  const byId = new Map(groups.filter((x) => (x.home ?? null) === m).map((x) => [x.id, x]));
  const seen = new Set([id]);
  let parent = g.parent ?? null;
  let depth = 0;
  while (parent) {
    if (!byId.has(parent) || seen.has(parent)) return { id, parent: null, depth: 0 };
    seen.add(parent);
    depth += 1;
    parent = byId.get(parent).parent ?? null;
  }
  return { id, parent: g.parent ?? null, depth };
}

// What the reference walk says the children of `parentId` on machine `m` are, in array order.
function walkChildren(groups, m, parentId) {
  return groups
    .filter((g) => (g.home ?? null) === m)
    .filter((g) => walkParent(groups, g.id).parent === (parentId ?? null))
    .map((g) => g.id);
}

function checkNesting() {
  const ctx = loadFolders();
  const g = (id, parent, home = null) => ({ id, name: id, color: "ansi4", home, parent });
  // The sandbox has its own Array prototype, so copy ids out before comparing.
  const ids = (groups) => Array.from(groups, (x) => x.id);

  // parent round-trips through partOf() and diskForm(), and old files (no parent) read as null.
  const round = vm.runInContext(`(() => {
    const next = { groups: [
      { id: "a", name: "A", color: "ansi4", home: null, parent: null },
      { id: "b", name: "B", color: "ansi6", home: null, parent: "a" },
      { id: "c", name: "C", color: "ansi2", home: "vps", parent: "b" },
    ], projects: {}, folds: {} };
    const pa = partOf(null, next), pb = partOf("vps", next);
    return { pa, pb, da: diskForm(null, pa), parsed: parseText(JSON.stringify(diskForm(null, pa)), null) };
  })()`, ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(round.pa.groups.map((x) => [x.id, x.parent]))),
    [["a", null], ["b", "a"]], "partOf must carry parent on this computer's folders");
  assert.deepEqual(JSON.parse(JSON.stringify(round.pb.groups.map((x) => [x.id, x.parent]))),
    [["c", "b"]], "partOf must carry parent through as-is");
  assert.deepEqual(JSON.parse(JSON.stringify(round.da.groups.map((x) => x.parent))), [null, "a"],
    "diskForm must keep parent");
  assert.deepEqual(JSON.parse(JSON.stringify(round.parsed.groups.map((x) => x.parent))), [null, "a"],
    "a written file must read back with the same parents");
  const vpsBack = vm.runInContext(
    `parseText(JSON.stringify(diskForm("vps", partOf("vps", { groups: [
      { id: "c", name: "C", color: null, home: "vps", parent: "b" },
    ], projects: {}, folds: {} }))), "vps")`, ctx);
  assert.equal(vpsBack.groups[0].parent, null,
    "a parent absent from the same machine's file must read as null, not cross machines");

  const old = vm.runInContext(
    `parseText(JSON.stringify({ version: 1, groups: [{ id: "old", name: "old", color: null, home: null }] }), null)`,
    ctx);
  assert.equal(old.groups[0].parent, null, "an old file without parent must read as null");

  // childrenOf/folderDepth exist and match the renderer's own cycle walk.
  assert.equal(typeof ctx.childrenOf, "function", "folders.js must export childrenOf");
  assert.equal(typeof ctx.folderDepth, "function", "folders.js must export folderDepth");
  const deep = { groups: [g("a"), g("b", "a"), g("c", "b"), g("d", "c"), g("e", "d")] };
  assert.deepEqual(deep.groups.map((x) => ctx.folderDepth(deep, x.id)), [0, 1, 2, 2, 2],
    "folderDepth must clamp at 2");

  // Stable order is groups-array order, not sorted by id.
  const order = { groups: [g("z", "p"), g("p"), g("a", "p")] };
  assert.deepEqual(ids(ctx.childrenOf(order, null, "p")), ["z", "a"],
    "childrenOf must keep groups-array order");

  // Cycles are clamped to top level, never walked forever; a missing parent does the same.
  const cyc = { groups: [g("x", "y"), g("y", "x"), g("lonely", "gone")] };
  assert.deepEqual(cyc.groups.map((x) => walkParent(cyc.groups, x.id).depth), [0, 0, 0],
    "the local walk must clamp a cycle and a missing parent to top level");
  assert.deepEqual(cyc.groups.map((x) => ctx.folderDepth(cyc, x.id)), [0, 0, 0],
    "folderDepth must clamp a cycle and a missing parent to top level");
  assert.deepEqual(ids(ctx.childrenOf(cyc, null, null)), ["x", "y", "lonely"],
    "cycle members and orphans are top-level children, not children of each other");
  assert.deepEqual(ids(ctx.childrenOf(cyc, null, "x")), [],
    "a cycle must not make one folder the child of another");
  const self = { groups: [g("s", "s")] };
  assert.equal(ctx.folderDepth(self, "s"), 0, "a self-parent must read as top level");
  assert.deepEqual(ids(ctx.childrenOf(self, null, "s")), []);

  // Parents are per machine: the same id on another machine is not a parent here.
  const cross = { groups: [g("m1", null, null), g("c", "m1", "vps")] };
  assert.equal(ctx.folderDepth(cross, "c"), 0, "a parent on another machine is ignored");
  assert.deepEqual(ids(ctx.childrenOf(cross, "vps", null)), ["c"]);
  assert.equal(ctx.folderDepth({ groups: [] }, "nope"), 0, "unknown id reads as depth 0");

  // Every fixture's depth and children match the independent walk, including the clamp.
  const fixtures = [deep, order, cyc, self, cross];
  for (const f of fixtures) {
    for (const x of f.groups) {
      assert.equal(ctx.folderDepth(f, x.id), Math.min(walkParent(f.groups, x.id).depth, 2),
        `folderDepth(${x.id}) must match the reference walk`);
    }
    for (const parentId of [null, ...f.groups.map((x) => x.id)]) {
      const m = f.groups.find((x) => x.id === parentId)?.home ?? null;
      assert.deepEqual(ids(ctx.childrenOf(f, m, parentId)),
        walkChildren(f.groups, m, parentId),
        `childrenOf(${parentId ?? "top"}) must match the reference walk`);
    }
  }

  // newGroupWith nests under its last argument; deleteGroup moves its children up.
  const root = ctx.newGroupWith(null, null, "root");
  const kid = ctx.newGroupWith(null, null, "kid", null, root);
  const grandkid = ctx.newGroupWith(null, null, "grandkid", null, kid);
  let s = ctx.readGroups();
  const of = (id) => s.groups.find((x) => x.id === id);
  assert.equal(of(root).parent, null, "a folder without parentId is top level");
  assert.equal(of(kid).parent, root, "newGroupWith must nest under parentId");
  assert.equal(of(grandkid).parent, kid);
  assert.deepEqual(ids(ctx.childrenOf(s, null, root)), [kid]);
  assert.equal(ctx.folderDepth(s, grandkid), 2);
  ctx.deleteGroup(kid);
  s = ctx.readGroups();
  assert.equal(ctx.readGroups().groups.some((x) => x.id === kid), false, "deleteGroup removes the folder");
  assert.equal(s.groups.find((x) => x.id === grandkid).parent, root,
    "deleteGroup must move children up to the deleted folder's parent");
  assert.deepEqual(ids(ctx.childrenOf(s, null, root)), [grandkid]);
}

function checkFolderOwnership() {
  const ctx = loadFolders();
  const repo = JSON.stringify(["elo", "/Users/evlic/x/.git"]);
  const space = "space:elo/sp123";
  const text = JSON.stringify({
    version: 1,
    groups: [
      { id: "local", name: "Local", color: null, home: null, parent: null },
      { id: "empty", name: "Empty", color: null, home: null, parent: null },
    ],
    projects: { [repo]: "local", [space]: "local" },
    folds: {},
  });

  const round = vm.runInContext(
    `(() => {
      const repo = ${JSON.stringify(repo)};
      const space = ${JSON.stringify(space)};
      const first = parseText(${JSON.stringify(text)}, null);
      const part = partOf(null, first);
      const disk = diskForm(null, part);
      const second = parseText(JSON.stringify(disk), null);
      return { first, part, disk, second };
    })()`, ctx);
  const copy = (v) => JSON.parse(JSON.stringify(v));
  const projects = copy(round.first.projects);

  assert.deepEqual(Object.keys(projects).sort(), [repo, space].sort(),
    "a local folder must keep units that live on another machine");
  assert.equal(projects[repo], "local", "a foreign repo key must stay filed");
  assert.equal(projects[space], "local", "a foreign space key must stay filed");
  assert.deepEqual(Object.keys(copy(round.part.projects)).sort(), [repo, space].sort(),
    "partOf must select projects by the folder's home, not the unit's machine");
  assert.deepEqual(copy(round.disk.projects), { [repo]: "local", [space]: "local" },
    "diskForm(null, ...) must not localize or rewrite keys on another machine");
  assert.deepEqual(copy(round.second.projects), projects,
    "parseText -> diskForm -> parseText must round-trip foreign unit keys unchanged");
  assert.deepEqual(copy(round.second.groups).map((g) => g.id), ["local", "empty"],
    "a folder with no local units must survive the round-trip");

  const remote = vm.runInContext(
    `(() => {
      const repo = ${JSON.stringify(repo)};
      const space = ${JSON.stringify(space)};
      const localRepo = JSON.stringify(["vps", "/home/vps/x/.git"]);
      const localSpace = "space:vps/s9";
      const next = {
        groups: [{ id: "vps-folder", name: "VPS", color: null, home: "vps", parent: null }],
        projects: { [repo]: "vps-folder", [space]: "vps-folder", [localRepo]: "vps-folder", [localSpace]: "vps-folder" },
        folds: {},
      };
      const disk = diskForm("vps", partOf("vps", next));
      const back = parseText(JSON.stringify(disk), "vps");
      return { disk, back };
    })()`, ctx);
  assert.deepEqual(copy(remote.disk.projects), {
    [repo]: "vps-folder",
    [space]: "vps-folder",
    [JSON.stringify([null, "/home/vps/x/.git"])]: "vps-folder",
    "space:s9": "vps-folder",
  }, "vps's file must localize only its own keys and keep elo's keys intact");
  assert.deepEqual(copy(remote.back.projects), {
    [repo]: "vps-folder",
    [space]: "vps-folder",
    [JSON.stringify(["vps", "/home/vps/x/.git"])]: "vps-folder",
    "space:vps/s9": "vps-folder",
  }, "a remote file's own units must come back qualified, with foreign units unchanged");

  const empty = vm.runInContext(
    `(() => {
      const first = parseText(JSON.stringify({ version: 1, groups: [
        { id: "empty", name: "Empty", color: null, home: null, parent: null },
      ], projects: {}, folds: {} }), null);
      return parseText(JSON.stringify(diskForm(null, partOf(null, first))), null);
    })()`, ctx);
  assert.deepEqual(copy(empty.groups).map((g) => g.id), ["empty"],
    "writing a folder with no units must not drop the folder");
}

const settle = async () => {
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

async function checkUnreadReadKeepsFile() {
  const file = "/home/me/data/folders.json";
  let release;
  let started;
  const hold = new Promise((resolve) => (release = resolve));
  const reading = new Promise((resolve) => (started = resolve));
  let reads = 0;
  const ctx = loadFolders({
    read: async ({ files }) => {
      const text = files.get(file) ?? null;
      if (reads++ === 0) {
        started();
        await hold;
      }
      return text;
    },
  });
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "old", name: "old", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));

  const reload = ctx.reloadMachine(null, { spawn: (fn) => fn({ notify() {} }) });
  await reading;
  ctx.newGroupWith(null, null, "kept", null);
  release();
  await reload;
  await settle();

  const groups = JSON.parse(ctx.__files.get(file)).groups.map((g) => g.name);
  assert.deepEqual(groups, ["old", "kept"],
    "an edit during the first read must keep folders already in the file");
}

async function checkUnreadEditKeepsFile() {
  const file = "/home/me/data/folders.json";
  const ctx = loadFolders();
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "old", name: "old", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));

  ctx.newGroupWith(null, null, "kept", null);
  await settle();

  assert.ok(ctx.__files.has(file), "an unread edit must still be written");
  const groups = JSON.parse(ctx.__files.get(file)).groups.map((g) => g.name);
  assert.deepEqual(groups, ["old", "kept"],
    "an edit before the first read must keep folders already in the file");
}

async function checkUnreadEditsWriteInOrder() {
  const file = "/home/me/data/folders.json";
  const ctx = loadFolders();
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "old", name: "old", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));

  const first = ctx.newGroupWith(null, null, "first", null);
  ctx.newGroupWith(null, null, "second", null, first);
  await settle();

  const disk = JSON.parse(ctx.__files.get(file));
  assert.deepEqual(disk.groups.map((g) => g.name), ["old", "first", "second"],
    "quick unread edits must all land, in order, beside the file's folders");
  assert.equal(disk.groups[2].parent, first, "a later unread edit must keep its parent");
}

async function checkUnreadMissingFile() {
  const file = "/home/me/data/folders.json";
  const ctx = loadFolders();
  ctx.newGroupWith(null, null, "first", null);
  await settle();

  assert.ok(ctx.__files.has(file), "an edit on an unread machine with no file must create it");
  assert.deepEqual(JSON.parse(ctx.__files.get(file)).groups.map((g) => g.name), ["first"]);
}

async function checkUnreadFailedReadKeepsEdit() {
  const ctx = loadFolders({
    read: async () => { throw new Error("offline"); },
  });
  ctx.newGroupWith(null, null, "kept", null);
  await settle();

  assert.equal(ctx.readGroups().groups.find((g) => g.name === "kept")?.name, "kept",
    "a failed first read must keep the edit in memory without writing an unread file");
  assert.equal(ctx.__files.size, 0, "an unread file must not be overwritten after a failed read");
}

async function checkRemoteUnreadEditKeepsFile() {
  const file = "/home/me/.config/herdr-app/data/folders.json";
  const ctx = loadFolders({
    async exec({ name, args, files }) {
      if (name === "printenv") return { code: 0, stdout: "/home/me\n" };
      const command = args?.[1] ?? "";
      const target = command.match(/f='([^']*)'/)?.[1];
      const body = command.match(/printf %s '([A-Za-z0-9+/=]+)'/)?.[1];
      if (!target || body === undefined) return { code: 1, stdout: "" };
      files.set(target, Buffer.from(body, "base64").toString("utf8"));
      return { code: 0, stdout: "" };
    },
  });
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "old", name: "old", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));

  ctx.newGroupWith(null, "vps", "kept", "vps");
  await settle();

  assert.deepEqual(JSON.parse(ctx.__files.get(file)).groups.map((g) => g.name), ["old", "kept"],
    "an unread remote edit must keep that machine's folders");
}

async function checkWriteDoesNotWaitForRead() {
  const file = "/home/me/data/folders.json";
  let release;
  let started;
  const hold = new Promise((resolve) => (release = resolve));
  const reading = new Promise((resolve) => (started = resolve));
  let reads = 0;
  const ctx = loadFolders({
    read: async ({ files }) => {
      const text = files.get(file) ?? null;
      if (reads++ === 1) {
        started();
        await hold;
      }
      return text;
    },
  });
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "calo", name: "calo", color: null, home: null, parent: null }],
    projects: {},
    folds: { "|calo": false },
  }));

  await ctx.readMachine(null);
  const reload = ctx.reloadMachine(null, { spawn: (fn) => fn({ notify() {} }) });
  await reading;
  ctx.setFold("calo", null, true);
  await settle();
  assert.equal(JSON.parse(ctx.__files.get(file)).folds["|calo"], true,
    "a write must not wait for a read that is waiting for the write");

  release();
  await reload;
  await settle();
  assert.equal(ctx.readGroups().folds["|calo"], true,
    "the read after the write must publish the written fold");
}

// A read that starts while a write is queued or in flight must not publish the old file.
// The host mirrors a real machine: one file map, writes land in it, reads come from it.
async function checkReadWriteOrdering() {
  const ctx = loadFolders();
  const file = "/home/me/data/folders.json";
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "calo", name: "calo", color: null, home: null, parent: null }],
    projects: {},
    folds: { "|calo": false },
  }));

  await ctx.readMachine(null);
  assert.equal(ctx.readGroups().folds["|calo"], false, "starts unfolded");

  ctx.setFold("calo", null, true);
  await ctx.reloadMachine(null, { spawn: (fn) => Promise.resolve().then(() => fn({ notify() {} })) });
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));

  assert.equal(JSON.parse(ctx.__files.get(file)).folds["|calo"], true,
    "the fold must land on disk");
  assert.equal(ctx.readGroups().folds["|calo"], true,
    "a read racing the write must not publish the pre-write fold state");
  // The ordering guarantee is "the list on disk wins once the write lands", not a read
  // count: a read that started before the edit may legitimately skip publishing at all.
  // Compared as JSON text: the in-memory copy comes from another vm context, so object
  // identity/原型 differ even when the data is the same.
  assert.equal(
    JSON.stringify(JSON.parse(ctx.__files.get(file)).folds),
    JSON.stringify(ctx.readGroups().folds),
    "memory and disk must agree after a read races a write");
}

// An older read finishing after a newer write must not overwrite the new state.
async function checkWriteWaitsForRead() {
  const ctx = loadFolders();
  const file = "/home/me/data/folders.json";
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "calo", name: "calo", color: null, home: null, parent: null }],
    projects: {},
    folds: { "|calo": false },
  }));

  await ctx.readMachine(null);
  ctx.setFold("calo", null, true);
  await new Promise((r) => setImmediate(r));
  await ctx.reloadMachine(null, { spawn: (fn) => Promise.resolve().then(() => fn({ notify() {} })) });
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));

  assert.equal(ctx.readGroups().folds["|calo"], true,
    "an older read must not overwrite the fold after the write");
  assert.equal(JSON.parse(ctx.__files.get(file)).folds["|calo"], true,
    "the write must still land");
}

async function checkFailedWriteStaysAuthoritative() {
  const text = JSON.stringify({
    version: 1,
    groups: [{ id: "calo", name: "calo", color: null, home: null, parent: null }],
    projects: {},
    folds: { "|calo": false },
  });
  let reads = 0;
  const ctx = loadFolders({
    read: async () => {
      reads += 1;
      return text;
    },
    exec: async ({ name }) => name === "printenv"
      ? { code: 0, stdout: "/home/me\n" }
      : { code: 1, stdout: "" },
  });

  await ctx.readMachine(null);
  ctx.setFold("calo", null, true);
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  await ctx.reloadMachine(null, { spawn: (fn) => Promise.resolve().then(() => fn({ notify() {} })) });
  assert.equal(ctx.readGroups().folds["|calo"], true,
    "a failed write must keep the in-memory fold instead of publishing the old file");
  assert.equal(reads, 1,
    "a failed write must not be re-read as the authoritative list");
}

// When the sidebar attaches its long-lived worker, edits (e.g. from a closing overlay)
// delegate exec/read I/O into the worker's cx.spawn instead of running on the caller.
async function checkWorkerOwnsWrites() {
  const file = "/home/me/.config/herdr-app/data/folders.json";
  let execCalls = 0;
  const queued = [];
  const ctx = loadFolders({
    async exec({ name, args, files }) {
      if (name === "printenv") return { code: 0, stdout: "/home/me\n" };
      execCalls += 1;
      const command = args?.[1] ?? "";
      const target = command.match(/f='([^']*)'/)?.[1];
      const body = command.match(/printf %s '([A-Za-z0-9+/=]+)'/)?.[1];
      if (!target || body === undefined) return { code: 1, stdout: "" };
      files.set(target, Buffer.from(body, "base64").toString("utf8"));
      return { code: 0, stdout: "" };
    },
  });
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "g1", name: "happeny", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));
  await ctx.readMachine("elo");

  let workerRuns = 0;
  let startedOuter = false;
  const workerCx = {
    spawn(fn) {
      if (!startedOuter) {
        startedOuter = true;
        Promise.resolve().then(() => fn(workerCx));
        return;
      }
      queued.push(() => {
        workerRuns += 1;
        return fn(workerCx);
      });
    },
    notify() {},
  };
  ctx.attachFolderWorker(workerCx);
  await settle();

  const id = ctx.newGroupWith(null, "elo", "New folder", "elo");
  ctx.changeGroups((s) => {
    const g = s.groups.find((x) => x.id === id);
    if (g) g.name = "ybbapp";
  }, ["elo"]);
  await settle();

  // Before the sidebar worker runs its spawned child task, zero remote execs may have run.
  assert.equal(execCalls, 0, "overlay edits must not run remote execs outside the sidebar worker");
  assert.equal(queued.length, 1, "sidebar worker must enqueue one coalesced job for the touched machine");

  while (queued.length) await queued.shift()();
  await settle();

  assert.equal(workerRuns, 1, "sidebar worker must execute the queued write");
  assert.equal(execCalls, 1, "coalesced create+rename must land in one remote write");
  const disk = JSON.parse(ctx.__files.get(file));
  assert.equal(disk.groups.find((g) => g.id === id)?.name, "ybbapp",
    "rename right after create must land on the remote file");
}

// Rapid edits while a write is in flight coalesce into one follow-up write, and dirty is
// never cleared while newer edits are still unwritten.
async function checkCoalescedEditsWhileWriting() {
  const file = "/home/me/.config/herdr-app/data/folders.json";
  let releaseFirst;
  let firstStarted;
  const holdFirst = new Promise((resolve) => (releaseFirst = resolve));
  const waitFirst = new Promise((resolve) => (firstStarted = resolve));
  let writeCount = 0;
  let readCount = 0;
  const ctx = loadFolders({
    async read({ files }) {
      readCount += 1;
      return files.get(file) ?? null;
    },
    async exec({ name, args, opts, files }) {
      if (name === "printenv") {
        assert.ok(typeof opts?.timeout === "number" && opts.timeout > 0, "machineHome exec must pass timeout");
        return { code: 0, stdout: "/home/me\n" };
      }
      assert.ok(typeof opts?.timeout === "number" && opts.timeout > 0, "writeMachine exec must pass timeout");
      writeCount += 1;
      const command = args?.[1] ?? "";
      const target = command.match(/f='([^']*)'/)?.[1];
      const body = command.match(/printf %s '([A-Za-z0-9+/=]+)'/)?.[1];
      if (writeCount === 1) {
        firstStarted();
        await holdFirst;
      }
      files.set(target, Buffer.from(body, "base64").toString("utf8"));
      return { code: 0, stdout: "" };
    },
  });
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "h", name: "happeny", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));
  await ctx.readMachine("elo");

  const id = ctx.newGroupWith(null, "elo", "New folder", "elo");
  await waitFirst;
  // Two more edits arrive while write #1 ("New folder") is still in flight.
  ctx.changeGroups((s) => {
    const g = s.groups.find((x) => x.id === id);
    if (g) g.name = "ybbapp";
  }, ["elo"]);
  ctx.changeGroups((s) => {
    const g = s.groups.find((x) => x.id === id);
    if (g) g.parent = "h";
  }, ["elo"]);

  // Release write #1; a concurrent read must not see stale "New folder" overwrite memory.
  const readsBefore = readCount;
  releaseFirst();
  await settle();

  assert.equal(writeCount, 2, "edits during an in-flight write must coalesce into one follow-up write");
  const disk = JSON.parse(ctx.__files.get(file));
  assert.equal(disk.groups.find((g) => g.id === id)?.name, "ybbapp");
  assert.equal(disk.groups.find((g) => g.id === id)?.parent, "h");
  assert.equal(ctx.readGroups().groups.find((g) => g.id === id)?.name, "ybbapp");
  assert.equal(readCount, readsBefore, "no extra reads needed while writes settle");
}

// A hung write (exec promise never settles) must be reaped so retries and later edits land,
// and a late settlement of the zombie promise must not clobber newer state.
async function checkHungWriteRecovers() {
  const file = "/home/me/.config/herdr-app/data/folders.json";
  let resolveZombie;
  let attempts = 0;
  const ctx = loadFolders({
    async exec({ name, args, files }) {
      if (name === "printenv") return { code: 0, stdout: "/home/me\n" };
      attempts += 1;
      if (attempts === 1) {
        return new Promise((resolve) => (resolveZombie = resolve));
      }
      const command = args?.[1] ?? "";
      const target = command.match(/f='([^']*)'/)?.[1];
      const body = command.match(/printf %s '([A-Za-z0-9+/=]+)'/)?.[1];
      files.set(target, Buffer.from(body, "base64").toString("utf8"));
      return { code: 0, stdout: "" };
    },
  });
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "g1", name: "New folder", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));
  await ctx.readMachine("elo");

  // First edit hangs in exec.
  ctx.changeGroups((s) => { s.groups[0].name = "ybbapp"; }, ["elo"]);
  await settle();
  assert.equal(attempts, 1);

  // Another edit arrives while hung; disk is still stale.
  ctx.changeGroups((s) => { s.groups[0].color = "ansi2"; }, ["elo"]);
  assert.equal(JSON.parse(ctx.__files.get(file)).groups[0].name, "New folder");

  // Reap after stale threshold -> schedules retry; once backoff elapses, dueRetries returns "elo".
  const future = Date.now() + 25000;
  ctx.reapStaleOps(future);
  assert.equal(ctx.hasFailedWrites(), true, "reaped write must be recorded as failed for retry");
  assert.deepEqual(Array.from(ctx.dueRetries(future + 5000)), ["elo"]);

  ctx.retryWrite("elo");
  await settle();
  const disk = JSON.parse(ctx.__files.get(file));
  assert.equal(disk.groups[0].name, "ybbapp", "retry after hung write must write latest name");
  assert.equal(disk.groups[0].color, "ansi2", "retry must include edits made while hung");
  assert.equal(ctx.hasFailedWrites(), false, "successful retry clears failed state");

  // Late zombie settlement must be ignored and must not break subsequent writes.
  resolveZombie({ code: 1, stdout: "" });
  await settle();
  assert.equal(ctx.hasFailedWrites(), false, "zombie failure must not re-mark machine failed");
}

// A hung remote poll (readTextFile never settles) must be reaped so polling resumes and
// picks up remote edits instead of staying wedged in `polling` forever.
async function checkHungReadRecovers() {
  const file = "/home/me/.config/herdr-app/data/folders.json";
  let resolveZombie;
  let readCalls = 0;
  const ctx = loadFolders({
    async read({ files }) {
      readCalls += 1;
      if (readCalls === 2) {
        return new Promise((resolve) => (resolveZombie = resolve));
      }
      return files.get(file) ?? null;
    },
  });
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "g1", name: "old", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));
  await ctx.readMachine("elo");

  const cx = { spawn: (fn) => Promise.resolve().then(() => fn(cx)), notify() {} };
  ctx.refreshMachine("elo", cx);
  await settle();
  assert.equal(readCalls, 2);

  // Remote file updates while read #2 is hung.
  ctx.__files.set(file, JSON.stringify({
    version: 1,
    groups: [{ id: "g1", name: "fresh", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));
  ctx.reapStaleOps(Date.now() + 25000);
  ctx.refreshMachine("elo", cx);
  await settle();
  assert.equal(ctx.readGroups().groups[0].name, "fresh",
    "polling must resume after reaping a hung read");

  // Late zombie read with stale text must be ignored.
  resolveZombie(JSON.stringify({
    version: 1,
    groups: [{ id: "g1", name: "stale", color: null, home: null, parent: null }],
    projects: {},
    folds: {},
  }));
  await settle();
  assert.equal(ctx.readGroups().groups[0].name, "fresh",
    "a late zombie read must not overwrite newer state");
}

async function check() {
  checkNesting();
  checkFolderOwnership();
  await checkUnreadReadKeepsFile();
  await checkUnreadEditKeepsFile();
  await checkUnreadEditsWriteInOrder();
  await checkUnreadMissingFile();
  await checkUnreadFailedReadKeepsEdit();
  await checkRemoteUnreadEditKeepsFile();
  await checkWriteDoesNotWaitForRead();
  await checkReadWriteOrdering();
  await checkWriteWaitsForRead();
  await checkFailedWriteStaysAuthoritative();
  await checkWorkerOwnsWrites();
  await checkCoalescedEditsWhileWriting();
  await checkHungWriteRecovers();
  await checkHungReadRecovers();
  const bodies = [
    ["pure ASCII", "Orca folders: notes, branches and tabs"],
    ["CJK", "文件夹 / 项目 / 工作树"],
    ["emoji with surrogate pairs", "fix 🐳 then 🚀 👩‍💻"],
    ["JSON with a CJK folder name", JSON.stringify({
      version: 1,
      groups: [{ id: "gabc", name: "客户项目", color: "ansi4", home: null }],
    }, null, 2) + "\n"],
  ];
  for (const [label, text] of bodies) {
    assert.equal(base64(text), Buffer.from(text, "utf8").toString("base64"),
      `${label} base64 differs from Buffer`);
  }

  assert.match(source, /const FILE = "data\/folders\.json";/,
    "folders.js must keep its file at data/folders.json");
  assert.match(source, /herdr-app\/\$\{FILE\}|\.config\/herdr-app\/" \+ FILE|data\/folders\.json/,
    "folders.js file path must be <home>/.config/herdr-app/data/folders.json");
  assert.match(source, /appHome\(\)/,
    "folders.js must resolve this computer's folder through appHome()");

  assert.ok(!source.includes("writeTextFile"),
    "folders.js must not use writeTextFile; remote writes go through exec(\"sh\", [...])");
  const execCalls = callArguments(source, "exec");
  assert.ok(execCalls.some((args) => args.trim().startsWith('"sh", [')),
    "folders.js must write files through exec(\"sh\", [...])");
  assert.ok(execCalls.some((args) => /on\(m\)|\{ on: /.test(args)),
    "folders.js must pass the machine to exec so a remote file is written remotely");
  assert.ok(/base64 -d/.test(source) && /\.tmp\./.test(source),
    "folders.js must write through a base64 decode into a unique temp file");
  assert.ok(/\.\.\/\.folders\.json\.tmp\./.test(source),
    "folders.js must stage its temp file outside the watched data folder");

  const readCalls = callArguments(source, "readTextFile");
  assert.ok(readCalls.length > 0, "folders.js must read machine files with readTextFile");
  for (const args of readCalls) {
    assert.match(args, /\{ on:|on\(m\)/,
      "folders.js must call readTextFile with { on: ... } so a remote file is read remotely");
  }

  const forbidden = [
    [/\bsetTimeout\s*\(/, "setTimeout"],
    [/\bsetInterval\s*\(/, "setInterval"],
    [/\bBuffer\b/, "Buffer"],
    [/\brequire\s*\(\s*["'](?:node:)?fs["']\s*\)/, 'require("fs")'],
  ];
  for (const [pattern, name] of forbidden) {
    assert.ok(!pattern.test(source), `folders.js must not use ${name}`);
  }

  const exports = [
    "readGroups", "groupsOn", "unitMachineOf", "fileUnder", "newGroupWith", "deleteGroup",
    "setFold", "toggleFold", "foldOthers", "changeGroups", "machineHome", "readMachine",
    "reloadMachine", "readMachines", "migrateShared", "GROUP_COLORS", "groupTint",
    "childrenOf", "folderDepth",
  ];
  for (const name of exports) {
    const pattern = new RegExp(
      `^export\\s+(?:async\\s+)?(?:function|const|let|var)\\s+${name}\\b|^export\\s*\\{[^}]*\\b${name}\\b`, "m");
    assert.match(source, pattern,
      `folders.js must export ${name}`);
  }
}

// A stuck promise must fail loudly instead of letting Node exit 0 with no output.
const guard = setTimeout(() => {
  console.error("folders: FAIL — timed out (a check never settled)");
  process.exit(1);
}, 20000);
// Deliberately NOT unref'd: with it unreferenced, a deadlock let Node exit 0 with no output,
// which is exactly how a broken read/write order looked "fixed".

check().then(() => {
  clearTimeout(guard);
  // Name the checks that ran, so a silently skipped body cannot look like success.
  console.log("folders: ok — base64, path, remote writes, reads, exports, nesting, ownership, unread files, read/write order");
}).catch((err) => {
  clearTimeout(guard);
  console.error(`folders: FAIL — ${err.message}`);
  process.exit(1);
});
