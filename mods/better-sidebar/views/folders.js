import { python } from "../portable.js";
// Folders (the sidebar's named sections) live on the machine they describe: each one
// keeps data/folders.json in its own Herdr home, and this window only reads them and
// shows them under that machine. Filing a project writes to that machine's file, so
// this computer and every other machine each own their list and nothing is synced.
//
// On disk a machine writes its own local form (a machine cannot know the name other
// machines call it): home: null, ["<null>", dir], "space:<local id>", "|<id>". Reading
// translates those into this window's world (home: m, [m, dir], "space:m/id", "m|id");
// writing strips only this machine's keys back. A folder may hold units from any
// machine, so a key already naming another machine is kept exactly as it is. Each
// machine's folders are kept in memory here, and the merged view is computed from all
// of them, so the order files finish reading does not matter. Herdr's shared value is
// only a mirror for other mod copies.
//
// { version: 1, groups: [{ id, name, color, home, parent }],
//   projects: { <unit key>: <group id> }, folds: { "<machine>|<id>": bool } }
// A group's parent is another group's id on the same machine, or null for top level.
import { home as localHome, appHome, exec, readTextFile, setShared, shared, checking } from "herdr";

const KEY = "better-sidebar.groups";
const MIGRATED = "better-sidebar.folders.migrated";
const FILE = "data/folders.json";
const HOME_TIMEOUT_MS = 10000;
const WRITE_TIMEOUT_MS = 15000;
const STALE_WRITE_MS = 20000;
const STALE_READ_MS = 20000;

// Each machine's own folders, projects and folds in this window's words, by machine
// (null is this computer). Only machines whose file has been read (or migrated) are here.
const data = new Map();
// Machines whose file has been read successfully once.
const loaded = new Set();
// Reads in flight, keyed by machine: { id, startedAt, promise }.
const reading = new Map();
// Active write per machine: { id, startedAt, promise }. Coalescing replaces a promise chain,
// so rapid edits write the latest snapshot once and a hung exec cannot wedge future writes.
const writing = new Map();
// In-memory changes that are not confirmed on disk yet. A failed or timed-out write stays
// here, so its old file cannot replace the list this window is showing.
const dirty = new Set();
// Bumped by a change, so a read that started before it cannot land stale data, and a write
// finishing for an older version knows to write again with the latest snapshot.
const versions = new Map();
// Edits made before a machine's file was read: applied to the file's list once it arrives,
// so the first edit never replaces folders this window has not seen.
const pending = new Map();
// HOME of each machine, once asked.
const homes = new Map();
// Writes that failed (machine offline, no HOME, or timed out): the list stays in memory
// and is tried again with a growing gap, so an unreachable machine is not hammered.
const failed = new Map();
// Monotonic token for reads, writes and polls so a late-settling stale op is ignored.
let nextOpId = 0;
// Long-lived worker owned by the sidebar copy (Spaces). Overlays (Groups dialogs/menus)
// close immediately after calling changeGroups; delegating disk I/O to the sidebar copy
// keeps closing overlays from cancelling or dropping host exec/read calls.
const workQueue = new Set();
let workerId = 0;
let activeWorker = 0;
let wakeWorker = null;
// Reads wait for a migration that is deciding what these files should hold.
let gate = Promise.resolve();

const machine = (m) => m ?? null;
const on = (m) => (m ? { on: m } : {});
const empty = () => ({ groups: [], projects: {}, folds: {} });
const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));

// Machines in the order the merged view lists them: this computer first, then by name.
function machines() {
  return [...data.keys()].sort((a, b) =>
    a === b ? 0 : a === null ? -1 : b === null ? 1 : String(a).localeCompare(String(b)));
}

// This window's merged copy, computed from each machine's own in-memory view.
export function readGroups() {
  const merged = empty();
  for (const m of machines()) {
    // One malformed entry must never break the whole list's render.
    const v = data.get(m);
    if (!isObject(v)) {
      data.set(m, empty());
      continue;
    }
    if (Array.isArray(v.groups)) merged.groups.push(...v.groups.filter((g) => isObject(g) && typeof g.id === "string"));
    if (isObject(v.projects)) Object.assign(merged.projects, v.projects);
    if (isObject(v.folds)) Object.assign(merged.folds, v.folds);
  }
  return merged;
}

// Other mod copies (my-menu) read the same folder list through shared state.
function publish(s) {
  setShared(KEY, { version: 1, groups: s.groups, projects: s.projects, folds: s.folds });
}

export async function machineHome(m) {
  m = machine(m);
  if (m === null) return localHome();
  if (homes.has(m)) return homes.get(m);
  let home = "";
  try {
    const r = await exec("printenv", ["HOME"], { ...on(m), timeout: HOME_TIMEOUT_MS });
    if (r.code === 0) home = r.stdout.trim();
  } catch {
    // Unreachable: ask again next time; this failure is not cached.
  }
  if (!home) throw new Error(`no home folder on ${m ?? "this computer"}`);
  homes.set(m, home);
  return home;
}

// This computer's file goes through appHome so a watched folder and a written file agree;
// a remote one lives in that machine's default Herdr home.
async function path(m) {
  if (m === null) return `${appHome().replace(/\/$/, "")}/${FILE}`;
  return `${await machineHome(m)}/.config/herdr-app/${FILE}`;
}

// Clears writes or reads whose host promise never settled (e.g. a dropped remote exec or
// closed copy), so the machine can retry and resume polling instead of wedging forever.
export function reapStaleOps(now = Date.now()) {
  for (const [m, op] of [...writing]) {
    if (now - op.startedAt < STALE_WRITE_MS) continue;
    writing.delete(m);
    noteWrite(m, false, now);
  }
  for (const [m, op] of [...reading]) {
    if (now - op.startedAt < STALE_READ_MS) continue;
    reading.delete(m);
    polling.delete(m);
  }
}

// Reads one machine's file once and replaces only what that machine owns.
// Reads m's file into memory; true when the list this window shows changed.
function readOnce(m) {
  reapStaleOps();
  const existing = reading.get(m);
  if (existing) return existing.promise;
  const id = ++nextOpId;
  const op = { id, startedAt: Date.now(), promise: null };
  reading.set(m, op);
  const read = (async () => {
    for (;;) {
      await gate;
      reapStaleOps();
      if (reading.get(m)?.id !== id) return false;
      // Never read the old file while this machine's new list is on its way to disk.
      const pendingWrite = writing.get(m);
      if (pendingWrite) {
        await pendingWrite.promise.catch(() => {});
        if (reading.get(m)?.id !== id) return false;
        continue;
      }
      // A dirty or failed write leaves the old file behind: keep the in-memory list until
      // the latest write succeeds rather than publishing that stale file.
      if (dirty.has(m) || failed.has(m)) return false;

      const version = versions.get(m) ?? 0;
      op.startedAt = Date.now();
      let text;
      try {
        text = await readTextFile(await path(m), on(m));
      } catch {
        // Unreachable or no HOME: keep what this machine last showed.
        return false;
      }
      if (reading.get(m)?.id !== id) return false;
      // A write started or memory changed while reading: wait and read the settled file.
      if (writing.has(m) || dirty.has(m) || failed.has(m) || (versions.get(m) ?? 0) !== version) {
        const wait = writing.get(m);
        if (wait) {
          await wait.promise.catch(() => {});
          if (reading.get(m)?.id !== id) return false;
        }
        continue;
      }

      let next;
      if (text === null) next = empty();
      else {
        const parsed = parseText(text, m);
        // Empty or invalid JSON keeps the last good list rather than blanking the window.
        if (!parsed) return false;
        next = parsed;
      }
      const before = JSON.stringify(data.get(m) ?? null);
      loaded.add(m);
      data.set(m, next);
      // Pending edits belong to this read even when the disk list itself did not change.
      const drained = drainPending(m);
      const changed = before !== JSON.stringify(next) || drained;
      if (changed) publish(readGroups());
      return changed;
    }
  })().finally(() => {
    if (reading.get(m)?.id === id) reading.delete(m);
  });
  op.promise = read;
  return read;
}

export async function readMachine(m, cx) {
  m = machine(m);
  if (loaded.has(m)) {
    cx?.notify?.();
    return;
  }
  await readOnce(m);
  cx?.notify?.();
}

// Reads a machine's file again and redraws only when its list actually differs: the
// remote poll can then run often without costing a window redraw every time.
// One poll per machine at a time: a read that hangs (machine asleep, link down) must not
// pile up a task every tick, since all mods share the runtime's host task limit.
const polling = new Map();
export function refreshMachine(m, cx) {
  if (checking()) return;
  m = machine(m);
  reapStaleOps();
  if (polling.has(m)) return;
  const token = ++nextOpId;
  polling.set(m, token);
  cx.spawn(async (cx) => {
    try {
      if (await readOnce(m)) cx.notify();
    } finally {
      if (polling.get(m) === token) polling.delete(m);
    }
  });
}

// Reads one machine's file again, for a list edited on that machine while this runs.
export function reloadMachine(m, cx) {
  if (checking()) return;
  m = machine(m);
  cx.spawn(async (cx) => {
    await readOnce(m);
    cx.notify();
  });
}

// Reads the folder files of every machine this window shows (once each).
export function readMachines(ms, cx) {
  if (checking()) return;
  for (const m of new Set(ms.map(machine))) {
    if (loaded.has(m) || reading.has(m)) continue;
    cx.spawn(async (cx) => {
      await readMachine(m, cx);
      cx.notify();
    });
  }
}

// Translates one machine's local-form file into this window's words. Returns null when
// the text is not a usable folder file, so the caller keeps the last good list.
function parseText(text, m) {
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(v)) return null;

  const raw = (Array.isArray(v.groups) ? v.groups : [])
    .filter((g) => isObject(g) && typeof g.id === "string");
  // Parent ids only mean something within one machine. A parent naming a folder that is not
  // in this file reads as null, so the group shows at top level instead of vanishing.
  const idsByHome = new Map();
  const homeOf = (g) => (m === null ? (g.home ?? null) : m);
  for (const g of raw) {
    const home = homeOf(g);
    if (!idsByHome.has(home)) idsByHome.set(home, new Set());
    idsByHome.get(home).add(g.id);
  }
  const groups = raw.map((g) => {
    // Local-form files have home: null, which means m. This computer's file may still be
    // the old shared shape and name a machine, so keep that name rather than claim it.
    const home = homeOf(g);
    const parent = typeof g.parent === "string" && idsByHome.get(home).has(g.parent) ? g.parent : null;
    return { ...g, home, parent };
  });

  const projects = {};
  for (const [k, id] of Object.entries(isObject(v.projects) ? v.projects : {})) {
    const key = qualifyKey(k, m);
    if (key && typeof id === "string") projects[key] = id;
  }

  const folds = {};
  for (const [k, folded] of Object.entries(isObject(v.folds) ? v.folds : {})) {
    // "|gid" is the local form every file writes; "m|gid" is an older file naming itself.
    const owner = foldOwner(k);
    if (owner !== null && owner !== m) continue;
    const id = k.slice(k.lastIndexOf("|") + 1);
    if (id) folds[foldKey(id, m)] = Boolean(folded);
  }

  return { groups, projects, folds };
}

// A repo key's first entry, or a `space:<machine>/<id>`, names the machine a unit is on.
function machineOfSpaceId(id) {
  const cut = Math.min(...["/", ":"].map((c) => (id.includes(c) ? id.indexOf(c) : Infinity)));
  return cut === Infinity ? null : id.slice(0, cut);
}

function unitMachineOf(key) {
  if (typeof key !== "string") return null;
  if (key.startsWith("space:")) return machineOfSpaceId(key.slice(6));
  try {
    const tuple = JSON.parse(key);
    return Array.isArray(tuple) ? (tuple[0] ?? null) : null;
  } catch {
    return null;
  }
}

// A key from machine m's file, in this window's words. A key that already names a
// machine is left untouched: a local folder may hold a unit from anywhere.
function qualifyKey(key, m) {
  if (key.startsWith("space:")) {
    const rest = key.slice(6);
    const owner = machineOfSpaceId(rest);
    if (owner !== null) return key;
    return m === null ? key : `space:${m}/${rest}`;
  }
  let tuple;
  try {
    tuple = JSON.parse(key);
  } catch {
    return null;
  }
  if (!Array.isArray(tuple) || typeof tuple[1] !== "string") return null;
  const owner = tuple[0] ?? null;
  if (owner !== null) return key;
  return m === null ? key : JSON.stringify([m, tuple[1]]);
}

// A window key back in machine m's local form. Keys on other machines stay as they are.
function localKey(key, m) {
  if (key.startsWith("space:")) {
    const rest = key.slice(6);
    const owner = machineOfSpaceId(rest);
    if (owner !== m || owner === null) return key;
    return `space:${rest.slice(owner.length + 1)}`;
  }
  let tuple;
  try {
    tuple = JSON.parse(key);
  } catch {
    return key;
  }
  if (!Array.isArray(tuple) || (tuple[0] ?? null) !== m) return key;
  return JSON.stringify([null, tuple[1]]);
}

// The machine whose fold state a key holds ("" |gid is this computer).
function foldOwner(key) {
  const cut = key.lastIndexOf("|");
  return cut < 0 ? undefined : (key.slice(0, cut) || null);
}

// What machine m keeps, in this window's words, split out of the merged view. The home
// stays m here; only the file on disk uses the local form (see `diskForm`).
function partOf(m, next) {
  const groups = next.groups
    .filter((g) => (g.home ?? null) === m)
    .map((g) => ({
      id: g.id, name: g.name ?? "", color: g.color ?? null, home: m, parent: g.parent ?? null,
    }));

  const homeOfId = new Map(next.groups.map((g) => [g.id, g.home ?? null]));
  const projects = {};
  for (const [k, id] of Object.entries(next.projects)) {
    if (homeOfId.get(id) === m) projects[k] = id;
  }

  // Folding is per machine: keep the folds this machine made, even for a folder it only shows.
  const folds = {};
  for (const [k, folded] of Object.entries(next.folds)) {
    if (foldOwner(k) !== m) continue;
    folds[k] = Boolean(folded);
  }

  return { groups, projects, folds };
}

// The same part in machine m's local form, exactly as it goes on disk.
function diskForm(m, part) {
  return {
    version: 1,
    groups: part.groups.map((g) => ({
      id: g.id, name: g.name ?? "", color: g.color ?? null, home: null, parent: g.parent ?? null,
    })),
    projects: Object.fromEntries(Object.entries(part.projects).map(([k, id]) => [localKey(k, m), id])),
    folds: Object.fromEntries(Object.entries(part.folds).map(([k]) => [`|${k.slice(k.lastIndexOf("|") + 1)}`, part.folds[k]])),
  };
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

// Base64 keeps any name, note or path out of the shell line; the file itself goes through
// a temp file in the parent folder, so a half-written one never shows and the watched
// data/ folder only sees the final rename.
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

const quote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// Writes machine m's file from a snapshot. Never publishes: the caller already has the
// change in memory and has published it. Returns whether the file was written.
async function writeMachine(m, next) {
  // Never wait for a read here: a read waits for its machine's write (see readOnce), so
  // waiting back would wedge both forever. A read that began before this write notices the
  // version bump and re-reads once the write has landed.
  try {
    const file = await path(m);
    const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".";
    const body = JSON.stringify(diskForm(m, next), null, 2) + "\n";
    // The temp file sits beside data/, outside the watched folder. Its name carries this
    // process's id, so a half-written file is never reused.
    if (m === null) {
      const write = "import os,sys,tempfile; p=sys.argv[1]; d=os.path.dirname(p); os.makedirs(d,exist_ok=True); f=tempfile.NamedTemporaryFile(dir=d,delete=False); f.write(sys.argv[2].encode('utf8')); f.close(); os.replace(f.name,p)";
      return (await exec(python, ["-c", write, file, body], {timeout: WRITE_TIMEOUT_MS})).code === 0;
    }
    const script = `f=${quote(file)}; d=${quote(dir)}; t="$d/../.folders.json.tmp."$$; mkdir -p "$d" ` +
      `&& printf %s ${quote(base64(body))} | base64 -d > "$t" && mv "$t" "$f"`;
    const r = await exec("sh", ["-c", script], { ...on(m), timeout: WRITE_TIMEOUT_MS });
    return r.code === 0;
  } catch {
    // Offline or no HOME: the window keeps the change; a later edit writes it again.
    return false;
  }
}

// Writes machine m's latest in-memory snapshot, coalescing any edits that arrive while the
// write is in flight so `dirty` is cleared only once the current version is on disk.
function flushMachine(m, gated = true) {
  reapStaleOps();
  const existing = writing.get(m);
  if (existing) return existing.promise;
  if (!dirty.has(m)) return Promise.resolve(true);

  const id = ++nextOpId;
  const op = { id, startedAt: Date.now(), promise: null };
  writing.set(m, op);
  const run = (async () => {
    if (gated) await gate;
    for (;;) {
      if (writing.get(m)?.id !== id) return false;
      if (!dirty.has(m)) return true;
      const next = data.get(m);
      if (!next) {
        dirty.delete(m);
        failed.delete(m);
        return true;
      }
      const snapVersion = versions.get(m) ?? 0;
      const snapshot = clone(next);
      op.startedAt = Date.now();
      const ok = await writeMachine(m, snapshot);
      if (writing.get(m)?.id !== id) return false;
      if (!ok) {
        noteWrite(m, false);
        return false;
      }
      failed.delete(m);
      if ((versions.get(m) ?? 0) === snapVersion) {
        dirty.delete(m);
        return true;
      }
      // A newer edit landed while this write was in flight: loop once more with latest data.
    }
  })().finally(() => {
    if (writing.get(m)?.id === id) writing.delete(m);
  });
  op.promise = run;
  return run;
}

// Marks m dirty and flushes its latest state. `gated` waits for a running migration first;
// the migration's own writes skip that gate so they cannot wait on themselves.
function queueWrite(m, _next, gated = true) {
  dirty.add(m);
  return flushMachine(m, gated);
}

// A failed write backs off: 2s, 4s, 8s, ... up to a minute.
function noteWrite(m, ok, now = Date.now()) {
  if (ok) {
    failed.delete(m);
    return;
  }
  dirty.add(m);
  const f = failed.get(m) ?? { attempts: 0, nextAt: 0 };
  f.attempts += 1;
  f.nextAt = now + Math.min(60000, 2000 * 2 ** Math.min(f.attempts - 1, 5));
  failed.set(m, f);
}

function runMachineWork(m) {
  if (loaded.has(m)) return flushMachine(m).then(() => false);
  return readOnce(m).catch(() => false);
}

function requestWork(m) {
  workQueue.add(m);
  if (activeWorker) {
    const wake = wakeWorker;
    wakeWorker = null;
    wake?.();
    return;
  }
  workQueue.delete(m);
  runMachineWork(m);
}

// Attaches the long-lived sidebar copy as the owner of disk reads/writes triggered by edits,
// so short-lived overlays (dialogs and menus) never start remote execs on a closing copy.
export function attachFolderWorker(cx) {
  if (checking()) return;
  const id = ++workerId;
  activeWorker = id;
  const prevWake = wakeWorker;
  wakeWorker = null;
  prevWake?.();
  cx.spawn(async (cx) => {
    try {
      for (;;) {
        if (activeWorker !== id) return;
        if (workQueue.size) {
          const batch = [...workQueue];
          workQueue.clear();
          for (const m of batch) {
            cx.spawn(async (cx) => {
              if (await runMachineWork(m)) cx.notify();
            });
          }
        }
        if (!workQueue.size) await new Promise((resolve) => { wakeWorker = resolve; });
      }
    } finally {
      if (activeWorker === id) activeWorker = 0;
    }
  });
}

// Machines whose last write failed (and backoff is due), or that are dirty with no active write.
export function dueRetries(now = Date.now()) {
  reapStaleOps(now);
  const out = new Set();
  for (const [m, f] of failed) {
    if (f.nextAt <= now && !writing.has(m)) out.add(m);
  }
  for (const m of dirty) {
    if (!writing.has(m) && !failed.has(m) && !workQueue.has(m)) out.add(m);
  }
  return [...out];
}

// Tries a machine's latest list again; the caller (the list's own timer) decides when.
export function retryWrite(m, cx) {
  m = machine(m);
  reapStaleOps();
  const next = data.get(m);
  if (!next || writing.has(m)) return;
  dirty.add(m);
  if (cx?.spawn) {
    cx.spawn(async () => {
      await flushMachine(m, false);
    });
  } else if (activeWorker) {
    requestWork(m);
  } else {
    flushMachine(m, false);
  }
}

// Whether some machine's list still differs from its file.
export const hasFailedWrites = () => failed.size > 0;

// Applies a change to the in-memory machine views first, publishes it once, then writes
// the touched machines via the long-lived sidebar worker (or directly in standalone checks).
export function changeGroups(fn, ms) {
  const next = clone(readGroups());
  const before = JSON.stringify(next);
  fn(next);
  if (JSON.stringify(next) === before) return;

  const touched = new Set(ms.map(machine));
  for (const m of touched) {
    data.set(m, partOf(m, next));
    // Every edit bumps the version, loaded or not: a read that started before this edit
    // must not publish the list it read.
    versions.set(m, (versions.get(m) ?? 0) + 1);
    // Until the file has been read, replay the edit onto the file's own list once it arrives
    // (see drainPending). Writing now would replace folders this window has never seen.
    if (loaded.has(m)) dirty.add(m);
    else pending.set(m, [...(pending.get(m) ?? []), fn]);
  }
  publish(readGroups());
  for (const m of touched) requestWork(m);
}

// Applies edits made while machine m's file was still unknown, now that it is read.
function drainPending(m) {
  const fns = pending.get(m);
  if (!fns?.length) return false;
  pending.delete(m);
  const merged = clone(readGroups());
  for (const fn of fns) fn(merged);
  const next = partOf(m, merged);
  data.set(m, next);
  versions.set(m, (versions.get(m) ?? 0) + 1);
  queueWrite(m, next);
  return true;
}

// Folders belonging to one machine.
export const groupsOn = (s, m) =>
  (Array.isArray(s?.groups) ? s.groups : []).filter((g) => isObject(g) && (g.home ?? null) === machine(m));

// Where a group actually hangs: its parent and depth among `byId` on its own machine. A parent
// that is missing there, or a walk that revisits a group, puts it back at top level.
function place(g, byId) {
  const seen = new Set([g.id]);
  let parent = g.parent ?? null;
  let depth = 0;
  while (parent) {
    const p = byId.get(parent);
    if (!p || seen.has(parent)) return { parent: null, depth: 0 };
    seen.add(parent);
    depth += 1;
    parent = p.parent ?? null;
  }
  return { parent: g.parent ?? null, depth };
}

const byIdOn = (s, m) => new Map(groupsOn(s, m).map((g) => [g.id, g]));

// Direct child folders of parentId on machine m, in groups-array order. Folders the renderer
// draws at top level (no parent, a missing parent, or one caught in a cycle) are not children.
export function childrenOf(s, m, parentId) {
  const parent = parentId ?? null;
  const byId = byIdOn(s, m);
  return groupsOn(s, m).filter((g) => place(g, byId).parent === parent);
}

// 0 at top level, 1 and 2 for nested folders; deeper nesting clamps to 2. A cycle reads as 0.
export function folderDepth(s, id) {
  const g = s.groups.find((x) => x.id === id);
  return g ? Math.min(place(g, byIdOn(s, g.home ?? null)).depth, 2) : 0;
}

export { unitMachineOf };

// A folder belongs to the machine it was made on, so filing writes that machine's file.
// `m` is the machine the unit is on (null is this computer).
export const fileUnder = (key, group, m) =>
  changeGroups((s) => {
    if (group) s.projects[key] = group;
    else delete s.projects[key];
  }, [m]);

const foldKey = (id, m) => `${m ?? ""}|${id}`;

export const isFolded = (s, id, m) => s.folds[foldKey(id, m)] ?? s.groups.find((g) => g.id === id)?.folded ?? false;

export const setFold = (id, m, folded) =>
  changeGroups((s) => {
    s.folds[foldKey(id, m)] = folded;
  }, [m]);

export const toggleFold = (id, m, s) => setFold(id, m, !isFolded(s ?? readGroups(), id, m));

export function foldOthers(id, m, shown) {
  changeGroups((s) => {
    for (const g of shown) s.folds[foldKey(g, m)] = g !== id;
  }, [m]);
}

// A new folder on machine `home`, holding `key` (on `unitMachine`) when given; returns its id.
// `parentId` nests it under another folder on that same machine.
export function newGroupWith(key, home, name = "New folder", unitMachine = home, parentId = null) {
  const id = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  changeGroups((s) => {
    // Applied again after a late read, so only add a folder that is not there yet.
    if (s.groups.some((g) => g.id === id)) return;
    const used = new Set(s.groups.map((g) => g.color));
    const color = GROUP_COLORS.find((c) => !used.has(c)) ?? null;
    const parent = typeof parentId === "string" ? parentId : null;
    s.groups.push({ id, name, color, home: home ?? null, parent });
    if (key) s.projects[key] = id;
    s.folds[foldKey(id, home)] = false;
  }, [home, unitMachine]);
  return id;
}

export function deleteGroup(id) {
  const s = readGroups();
  const group = s.groups.find((g) => g.id === id);
  if (!group) return;
  const owner = group.home ?? null;
  const keys = Object.keys(s.projects).filter((k) => s.projects[k] === id);
  const foldMachines = Object.keys(s.folds)
    .filter((k) => k.endsWith(`|${id}`))
    .map(foldOwner);
  changeGroups((st) => {
    // Its children take its place under its own parent, never disappear with it.
    for (const g of st.groups) {
      if (g.parent === id && (g.home ?? null) === owner) g.parent = group.parent ?? null;
    }
    st.groups = st.groups.filter((g) => !(g.id === id && (g.home ?? null) === owner));
    for (const k of keys) delete st.projects[k];
    for (const f of Object.keys(st.folds)) if (f.endsWith(`|${id}`)) delete st.folds[f];
  }, [owner, ...keys.map(unitMachineOf), ...foldMachines]);
}

// The folder colors: theme color names, so they follow light and dark themes.
export const GROUP_COLORS = ["ansi4", "ansi6", "ansi2", "ansi3", "ansi1", "ansi5"];

// The theme color as a soft tint, or null for no background.
export function groupTint(t, color) {
  const hex = color && t[color];
  return typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex) ? `${hex}24` : null;
}

// One-time move of the old shared list into per-machine files. Reads wait on `gate`, so
// readMachines (called right after this) cannot read a file the migration is about to fill.
// A machine that already has a file is read, never overwritten; an offline machine keeps
// its old list in memory and the migration is retried next launch.
export function migrateShared(stateNow, cx) {
  if (checking() || shared(MIGRATED)) return;
  let release;
  gate = new Promise((resolve) => (release = resolve));
  cx.spawn(async (cx) => {
    try {
      await migrateOld(stateNow);
    } catch {
      // Leave the marker unset so the next launch tries again.
    } finally {
      release();
    }
    cx.notify();
  });
}

async function migrateOld(stateNow) {
  const fromShared = shared(KEY);
  const old = isObject(fromShared) && Array.isArray(fromShared.groups) ? fromShared : stateNow;
  if (!isObject(old) || !Array.isArray(old.groups)) {
    publish(readGroups());
    setShared(MIGRATED, 1);
    return;
  }

  const groups = old.groups
    .filter((g) => isObject(g) && typeof g.id === "string")
    .map((g) => ({ ...g, home: g.home ?? null }))
    // A parent from the old shared list may name a folder on another machine; drop those.
    .map((g) => ({
      ...g,
      parent: typeof g.parent === "string" &&
        old.groups.some((o) => o?.id === g.parent && (o.home ?? null) === g.home)
        ? g.parent : null,
    }));
  const projects = isObject(old.projects) ? old.projects : {};
  const folds = isObject(old.folds) ? old.folds : {};

  const targets = new Set([null]);
  for (const g of groups) targets.add(g.home ?? null);
  for (const k of Object.keys(projects)) targets.add(unitMachineOf(k) ?? null);
  for (const k of Object.keys(folds)) targets.add(foldOwner(k) ?? null);

  let complete = true;
  for (const m of targets) {
    const part = legacyPart(m, groups, projects, folds);
    if (!part.groups.length && !Object.keys(part.projects).length && !Object.keys(part.folds).length) continue;

    let text;
    try {
      text = await readTextFile(await path(m), on(m));
    } catch {
      // Offline: show its old list meanwhile, but never write a file we could not inspect.
      data.set(m, part);
      complete = false;
      continue;
    }

    if (text !== null) {
      // The file wins: it may already be this machine's own list, or one we must not replace.
      const parsed = parseText(text, m);
      if (parsed) {
        data.set(m, parsed);
        loaded.add(m);
      } else {
        data.set(m, part);
        complete = false;
      }
      continue;
    }

    data.set(m, part);
    if (await queueWrite(m, part, false)) loaded.add(m);
    else complete = false;
  }

  // An edit made while the migration ran waits in `pending`; apply it to the list now on disk.
  for (const m of targets) drainPending(m);
  publish(readGroups());
  if (complete) setShared(MIGRATED, 1);
}

// What one machine takes from the old shared list: its own folders, units on it, and its folds.
function legacyPart(m, groups, projects, folds) {
  const own = groups.filter((g) => (g.home ?? null) === m);
  const ids = {};
  for (const [k, id] of Object.entries(projects)) {
    if (typeof id === "string" && unitMachineOf(k) === m) ids[k] = id;
  }
  const ownFolds = {};
  for (const [k, folded] of Object.entries(folds)) {
    if (foldOwner(k) === m) ownFolds[k] = Boolean(folded);
  }
  return { groups: own, projects: ids, folds: ownFolds };
}
