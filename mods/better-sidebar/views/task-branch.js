import { python, pathKey, gitAIChoice } from "../portable.js";
import { appHome, checking, exec, notify, shared, setShared, spaces } from "herdr";

const key = "orca.pendingBranches";
export function watchBranches(cx) {
  if (checking()) return;
  let busy = false;
  const lastCheck = new Map();
  cx.timer.every(5000, cx => {
    if (busy) return;
    const jobs = shared(key) ?? {};
    if (!Object.keys(jobs).length) { lastCheck.clear(); return; }
    const active = spaces().filter(s => !s.machine && jobs[pathKey(s.folder)]);
    if (!active.length) return;
    busy = true;
    cx.spawn(async () => {
      try {
        for (const s of active) {
          const job = jobs[pathKey(s.folder)];
          const now = Date.now();
          const idle = !s.status && now - job.since * 1000 > 60000;
          if (idle && now - (lastCheck.get(s.folder) ?? 0) < 60000) continue;
          if (shared(key)?.[pathKey(s.folder)]?.identity !== job.identity) continue;
          lastCheck.set(s.folder, now);
          const choice = gitAIChoice(shared("orca.git-ai"), job.main, "branch");
          const result = await exec(python, [appHome() + "/mods/better-sidebar/task_branch.py", JSON.stringify({ ...job, choice })], {timeout: 95000});
          if (result.code === 0 && result.stdout.trim() === "wait") continue;
          const pending = { ...shared(key) };
          if (pending[pathKey(s.folder)]?.identity !== job.identity) continue;
          lastCheck.delete(s.folder);
          delete pending[pathKey(s.folder)];
          setShared(key, pending);
          if (result.code !== 0) notify({title: "自动命名分支失败", body: result.stderr.trim().split("\n").pop()});
        }
      } catch (error) {
        console.log("Branch naming deferred", String(error));
      } finally { busy = false; }
    });
  });
}
