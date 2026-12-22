import { machines } from "herdr";
import { machineHome } from "./folders.js";
import { readProjects } from "./project-store.js";
import { writeProject } from "./project-write.js";

// Only names and icons are needed here. Never publish scripts into shared state.
export function watchProjects(cx) {
  const settings = {}, pending = new Map(), attempted = new Set();
  const poll = cx => {
    for (const { name: on, layout, temporary } of machines()) {
      if (temporary || layout !== "ready") continue;
      const stamp = Date.now();
      if (stamp - (pending.get(on) ?? 0) < 20000) continue;
      pending.set(on, stamp);
      cx.spawn(async cx => {
        try {
          const { projects, disk } = await readProjects(on, await machineHome(on));
          if (pending.get(on) !== stamp) return;
          const next = {};
          for (const [root, { name, icon }] of Object.entries(projects))
            next[JSON.stringify([on, root])] = { name, icon };
          let changed = false;
          for (const key of Object.keys(settings)) {
            if (JSON.parse(key)[0] === on && !next[key]) { delete settings[key]; changed = true; }
          }
          for (const [key, value] of Object.entries(next)) {
            if (JSON.stringify(settings[key]) !== JSON.stringify(value)) { settings[key] = value; changed = true; }
          }
          if (changed) cx.notify();
          // Only this computer can migrate its own old local entries.
          if (on == null) for (const [root, value] of Object.entries(projects)) {
            if (disk[root] || attempted.has(root)) continue;
            attempted.add(root);
            await writeProject(null, root, null, value).catch(e => console.log("Project migration deferred", String(e)));
          }
        } catch { /* Keep the last good display while offline. */ }
        finally { if (pending.get(on) === stamp) pending.delete(on); }
      });
    }
  };
  poll(cx);
  cx.timer.every(3000, poll);
  return settings;
}
