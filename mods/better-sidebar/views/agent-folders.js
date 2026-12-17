// Priority sections gather agents of one folder under a foldable folder row. Pure logic:
// no Herdr calls, so `deno test` can check it. The folder is the path Spaces publishes
// (`better-sidebar.space-folder-paths`); machines are not split, so a folder name used
// on this computer and on another machine reads as one shared folder.

export const FOLDS_KEY = "agents.folder-folds";
export const GROUP_KEY = "agents.group-folders";
// Off by default. On, a folder groups by its own name, so `alpha/杂活` and `beta/杂活` are one tag.
export const NAME_KEY = "agents.group-folder-names";

export const foldKey = (sectionId, path) => `${sectionId}|${path}`;

// Needs you (sec-4) starts open. Done, Working, Idle and Sleep (sec-0) start folded.
export const defaultFolded = (sectionId) => sectionId !== "sec-4";

export function isFolded(folds, sectionId, path) {
  const saved = folds?.[foldKey(sectionId, path)];
  return typeof saved === "boolean" ? saved : defaultFolded(sectionId);
}

// Saved folds, keeping only booleans; a blocked or broken store reads as none.
export function readFolds(store) {
  try {
    const raw = JSON.parse(store.getItem(FOLDS_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "boolean"));
  } catch {
    return {};
  }
}

export function writeFolds(store, folds) {
  try {
    store.setItem(FOLDS_KEY, JSON.stringify(folds));
  } catch {
    // Kept for this session only.
  }
}

// The folder a space sits in. By name, only the last segment counts, so the same
// folder name under different projects is one tag. The full path stays the default.
export function folderKey(path, byName) {
  if (!byName || typeof path !== "string") return path;
  const name = path.split("/").filter(Boolean).pop();
  return name || path;
}

// A section's members, in order, as rows: a folder with two or more members becomes one
// entry at its first (newest) member's place; the rest stay single agents.
// `byName` groups `alpha/杂活` with `beta/杂活`; off, the whole path has to match.
export function folderEntries(members, sectionId, folderPaths, since, folds, byName = false) {
  const byPath = new Map();
  const fullPaths = new Map();
  for (const a of members) {
    const full = folderPaths?.[a.space];
    if (!full) continue;
    const path = folderKey(full, byName);
    if (!byPath.has(path)) {
      byPath.set(path, []);
      fullPaths.set(path, []);
    }
    byPath.get(path).push(a);
    const paths = fullPaths.get(path);
    if (!paths.includes(full)) paths.push(full);
  }
  const entries = [];
  const placed = new Set();
  for (const a of members) {
    const full = folderPaths?.[a.space];
    const path = full ? folderKey(full, byName) : null;
    const group = path ? byPath.get(path) : null;
    if (!group || group.length < 2) {
      entries.push({ kind: "agent", agent: a, since: since(a) });
      continue;
    }
    if (placed.has(path)) continue;
    placed.add(path);
    entries.push({
      kind: "folder",
      key: foldKey(sectionId, path),
      path,
      paths: fullPaths.get(path),
      byName: Boolean(byName),
      members: group,
      since: Math.max(...group.map(since)),
      folded: isFolded(folds, sectionId, path),
    });
  }
  return entries;
}

// The agents in the order the entries show them, folded ones included.
export const entryAgents = (entries) =>
  entries.flatMap((e) => (e.kind === "folder" ? e.members : [e.agent]));

// Each folder's full path, as Spaces builds it: parents within the same machine; a
// broken parent chain falls back to the folder's own name.
function groupPath(group, byId) {
  const names = [group.name];
  const seen = new Set([group.id]);
  let parent = byId.get(group.parent);
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    names.push(parent.name);
    parent = byId.get(parent.parent);
  }
  return parent ? group.name : names.reverse().join("/");
}

// A folder's color: this computer's folder of that path, else the first other machine's.
// By name, any folder whose own name is `path` matches, and the first local one wins.
export function folderColor(groups, path, byName = false) {
  const list = Array.isArray(groups) ? groups : [];
  const byMachine = new Map();
  for (const g of list) {
    const m = g.home ?? null;
    if (!byMachine.has(m)) byMachine.set(m, new Map());
    byMachine.get(m).set(g.id, g);
  }
  const matches = (g) => {
    const full = groupPath(g, byMachine.get(g.home ?? null));
    return byName ? full.split("/").filter(Boolean).pop() === path : full === path;
  };
  let remote = null;
  for (const g of list) {
    if (!g.color || !matches(g)) continue;
    if (g.home == null) return g.color;
    remote ??= g.color;
  }
  return remote;
}

export function resolveFolderColor(color, theme) {
  if (typeof color !== "string") return theme.muted;
  const hex = color.startsWith("#") ? color : theme[color];
  return typeof hex === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)
    ? hex
    : theme.muted;
}

// A soft block for the merged folder name. Null unless the color is a real hex.
export function folderTint(hex) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(hex ?? "");
  if (!match) return null;
  let h = match[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (h.length === 8) h = h.slice(0, 6);
  return `#${h}33`;
}

export function stackedPrograms(members, max = 3) {
  const items = [];
  const seen = new Set();
  for (const { program } of members) {
    if (items.length >= max) break;
    const key = program?.key || program?.icon || "";
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(program);
  }
  if (items.length === 1) items.push(items[0]);
  return items;
}

// The folder row says the path, so its rows go without it. A tag keeps the project
// prefix: `alpha/杂活/space` under the tag `杂活` reads as `alpha/space`.
export function stripFolder(name, path, tag = null) {
  if (typeof name !== "string" || !path || !name.startsWith(`${path}/`)) return name;
  const space = name.slice(path.length + 1);
  if (!tag || path === tag) return space;
  const prefix = path.slice(0, -tag.length).replace(/\/$/, "");
  return [prefix, space].filter(Boolean).join("/");
}
