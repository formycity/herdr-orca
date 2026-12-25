import { lockFile, python } from "../portable.js";
// Each machine owns its bare space ids. Only the local menu mirror and pending
// requests use this client's machine aliases.
import { appHome, checking, exec, machines, notify, readTextFile, setShared, shared, spaces } from "herdr";
import { machineHome } from "./folders.js";

const LEGACY = "better-sidebar.pinned-spaces";
const ORDER = "better-sidebar.pin-order";
const REQUESTS = "better-sidebar.pin-requests";
const array = key => { const value = shared(key); return Array.isArray(value) ? value : []; };
const ready = () => new Set(machines().filter(m => m.layout === "ready").map(m => m.name));
const localId = (id, machine) => machine === null ? id : id.slice(machine.length + 1);
const timestamp = n => Number.isSafeInteger(n) && n >= 0;

function parse(raw) {
  if (raw === null) return { version: 1, pins: {}, changed: {} };
  const data = JSON.parse(raw);
  const valid = map => map && typeof map === "object" && !Array.isArray(map) &&
    Object.entries(map).every(([id, at]) => id && !id.includes("/") && timestamp(at));
  if (data?.version !== 1 || !valid(data.pins) || !valid(data.changed ?? {}))
    throw new Error("Invalid workspace-pins.json");
  return data;
}

// writeTextFile has no remote target. Use the same advisory lock on both
// paths. Compare under lock and retry a stale read on the next native refresh.
// All paths and file contents travel as argv, never interpolated into code.
const WRITE = `
import os, sys, tempfile
${lockFile}
path, expected, updated = sys.argv[1:]
folder = os.path.dirname(path)
os.makedirs(folder, mode=0o700, exist_ok=True)
with open(path + ".lock", "a") as lock:
    lock_file(lock)
    try:
        with open(path, "rb") as f:
            current = f.read()
    except FileNotFoundError:
        current = None
    if current != (expected.encode("utf8") if expected else None):
        sys.exit(3)
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as f:
        tmp = f.name
        try:
            f.write(updated.encode("utf8"))
            f.flush()
            os.fsync(f.fileno())
            f.close()
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
`;

export class WorkspacePins {
  init(cx) {
    this.files = new Map();
    this.jobs = new Map();
    this.failed = new Set();
    if (checking()) return;
    cx.timer.every(3000, cx => this.refresh(cx, true));
  }

  visible() {
    const online = ready();
    const pending = new Map(array(REQUESTS).map(r => [r.id, r]));
    const rows = [];
    for (const { id, machine } of spaces()) {
      if (!online.has(machine)) continue;
      const key = localId(id, machine);
      const file = this.files.get(machine);
      const request = pending.get(id);
      const at = request ? (request.pinned ? request.at : 0) : file?.pins[key];
      if (timestamp(at) && at) rows.push({ id, key, at });
    }
    rows.sort((a, b) => a.at - b.at || a.key.localeCompare(b.key) || a.id.localeCompare(b.id));
    return rows.map(row => row.id);
  }

  refresh(cx, poll = false) {
    if (checking() || this.closed) return;
    const online = ready();
    const requests = array(REQUESTS);
    const live = spaces();
    const signature = JSON.stringify([[...online], live.map(w => w.id), requests]);
    if (!poll && signature === this.signature) return;
    this.signature = signature;
    for (const machine of this.jobs.keys()) if (!online.has(machine)) this.jobs.delete(machine);
    for (const machine of this.files.keys()) if (!online.has(machine)) this.files.delete(machine);
    for (const machine of online) {
      const own = live.filter(w => w.machine === machine && (machine === null || w.id.startsWith(machine + "/")));
      if (!own.length) continue;
      const previous = this.jobs.get(machine);
      if (previous && Date.now() - previous.start < 20000) continue;
      const job = { start: Date.now() };
      this.jobs.set(machine, job);
      const current = () => !this.closed && this.jobs.get(machine) === job && ready().has(machine);
      cx.spawn(async cx => {
        try {
          const root = machine === null ? appHome() : (await machineHome(machine)) + "/.config/herdr-app";
          const path = root + "/data/workspace-pins.json";
          const raw = await readTextFile(path, { on: machine });
          if (!current()) return;
          const data = parse(raw);
          const keys = new Map(own.map(w => [w.id, localId(w.id, machine)]));
          const batch = array(REQUESTS).filter(r => keys.has(r.id));
          let dirty = false;
          // Missing ids alone can be imported. A zero tombstone wins over
          // every old client's array, even after a reload or reconnection.
          array(LEGACY).forEach((id, i) => {
            const key = keys.get(id);
            if (key && !Object.hasOwn(data.pins, key)) {
              data.pins[key] = i + 1;
              dirty = true;
            }
          });
          for (const r of batch) {
            const key = keys.get(r.id);
            data.changed ??= {};
            if (!timestamp(r.at) || r.at <= (data.changed[key] ?? data.pins[key] ?? 0)) continue;
            data.changed[key] = r.at;
            data.pins[key] = r.pinned ? r.at : 0;
            dirty = true;
          }
          if (dirty) {
            const result = await exec(machine ? "python3" : python, ["-c", WRITE, path, raw ?? "", JSON.stringify(data)], { on: machine, timeout: 10000 });
            if (!current() || result.code === 3) return;
            if (result.code !== 0) throw new Error(result.stderr || "Pin write failed");
          }
          // A reconnect may restore exactly the pre-disconnect order. Compare
          // against what the sidebar can show now, not the persisted mirror.
          const before = JSON.stringify(this.visible());
          this.files.set(machine, data);
          this.failed.delete(machine);
          if (batch.length) {
            const rest = array(REQUESTS).filter(r => !batch.some(b => b.id === r.id && b.at === r.at));
            setShared(REQUESTS, rest);
          }
          const order = this.visible();
          if (JSON.stringify(shared(ORDER)) !== JSON.stringify(order)) setShared(ORDER, order);
          if (before !== JSON.stringify(order)) cx.notify();
        } catch (error) {
          if (current() && !this.failed.has(machine)) {
            this.failed.add(machine);
            notify({ title: "Workspace pins · " + (machine ?? "This computer"), body: "Sync failed. Will retry. " + String(error), level: "warning" });
          }
        } finally {
          if (this.jobs.get(machine) === job) this.jobs.delete(machine);
        }
      });
    }
  }

  close() { this.closed = true; this.jobs.clear(); }
}
