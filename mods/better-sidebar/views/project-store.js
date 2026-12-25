import { absolute } from "../portable.js";
// Independent mod bundles. Keep this reader in sync in all three mods.
import { appHome, readTextFile, shared } from "herdr";

const record = x => !!x && typeof x === "object" && !Array.isArray(x);
function valid(s) {
  return record(s) && ["name", "location", "base", "agent", "setup", "setupWhen", "issue_branch", "issue_prompt", "pr_prompt"]
    .every(k => s[k] === undefined || typeof s[k] === "string") &&
    (s.icon === undefined || (record(s.icon) && ["emoji", "color", "kind"].every(k => s.icon[k] === undefined || typeof s.icon[k] === "string")));
}

export function legacy(on) {
  const entries = {};
  for (const [key, value] of Object.entries(shared("projects.settings") ?? {})) {
    try {
      const pair = JSON.parse(key);
      if (Array.isArray(pair) && pair.length === 2 && pair[0] === on && typeof pair[1] === "string" && absolute(pair[1]) && valid(value))
        entries[pair[1]] = value;
    } catch { /* Ignore an invalid old key. */ }
  }
  return entries;
}

export async function readProjects(on, dir) {
  if (!absolute(dir)) throw Error("Cannot determine the project machine's home folder.");
  const raw = await readTextFile((on ? dir + "/.config/herdr-app" : appHome()) + "/data/project-settings.json", { on });
  const doc = raw === null ? { version: 1, projects: {} } : JSON.parse(raw);
  if (doc?.version !== 1 || !record(doc.projects) || !Object.entries(doc.projects).every(([root, s]) => absolute(root) && valid(s)))
    throw Error("Invalid project-settings.json. Check the file on the project machine.");
  const disk = doc.projects;
  return { disk, projects: on == null ? { ...legacy(null), ...disk } : disk };
}
