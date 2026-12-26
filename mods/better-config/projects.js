import { shared, spaces } from "herdr";
import { projectOf } from "./agent-launch.js";
import { absolute, pathKey, portablePath } from "./portable.js";

// The sidebar publishes one parent per workspace, plus saved, closed projects.
export function projectChoices(selected) {
  const parents = shared("better-sidebar.space-parents") ?? {};
  const projects = new Map();
  const add = (folder, label, active = false) => {
    if (!folder || !absolute(folder)) return;
    const path = portablePath(folder).replace(/([^:])\/$/, "$1");
    const key = pathKey(path);
    const item = projects.get(key);
    if (item) {
      if (label) item.name = label;
      if (active) item.active = true;
    } else {
      projects.set(key, { path, name: label || path.split("/").pop() || path, active });
    }
  };
  for (const space of spaces()) {
    if (!space.machine) add(projectOf(space, parents), parents[space.id]?.label, space.active);
  }
  for (const path of shared("orca.projects") ?? []) add(path);
  // Keep a directly opened or just closed project selected while editing.
  add(selected);
  const list = [...projects.values()];
  const names = new Set(), duplicates = new Set();
  for (const { name } of list) {
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  const choices = { "": "全局" };
  for (const { path, name, active } of list) {
    const key = selected && pathKey(path) === pathKey(selected) ? selected : path;
    choices[key] = name + (active ? "（当前）" : "") + (duplicates.has(name) ? " · " + path : "");
  }
  return choices;
}
