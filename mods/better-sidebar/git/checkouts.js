import { portablePath, pathKey } from "../portable.js";
// Reading a space's checkout from Git, with no view state.
import { exec } from "herdr";

const basename = (path) => path.replace(/\/+$/, "").split("/").pop();

// The first terminal defines a space's checkout, not whichever pane is focused.
// Pass a panes() snapshot: each API call copies the full pane list.
export function spaceFolder(space, paneList) {
  const tabIDs = new Set((space.tabs ?? []).map((tab) => tab.id));
  return paneList.find((pane) => tabIDs.has(pane.tab) && pane.cwd)?.cwd || space.folder;
}

export const checkoutKey = (space, paneList) =>
  JSON.stringify([space.machine ?? null, spaceFolder(space, paneList)]);

export function indexCheckouts(spaceList, paneList) {
  const spaceByTab = new Map();
  for (const space of spaceList) {
    for (const tab of space.tabs ?? []) spaceByTab.set(tab.id, space);
  }
  const first = new Map();
  const firstWithoutFolder = new Map();
  for (const pane of paneList) {
    const space = spaceByTab.get(pane.tab);
    if (!space) continue;
    if (pane.cwd && !first.has(space.id)) first.set(space.id, pane);
    if (!pane.cwd && pane.cwd === space.folder && !firstWithoutFolder.has(space.id)) {
      firstWithoutFolder.set(space.id, pane);
    }
  }
  const bySpace = new Map();
  for (const space of spaceList) {
    const pane = first.get(space.id);
    const folder = pane?.cwd || space.folder;
    const branch = (pane ?? firstWithoutFolder.get(space.id))?.branch;
    const machine = space.machine ?? null;
    bySpace.set(space.id, { folder, branch, machine, key: JSON.stringify([machine, folder]) });
  }
  return { bySpace, spaceByTab };
}

// Branch, ahead/behind and repository, or null if this isn't a repository.
// Throws when Git couldn't be asked, so the caller keeps what it knew.
export async function readCheckout(cwd, on) {
  // Reading status must not touch the index or fsmonitor: our own writes would
  // wake the Git-folder watch and create a refresh loop.
  const status = await exec(
    "git",
    ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch", "--untracked-files=no", "--ignore-submodules=all"],
    { cwd, on },
  );
  if (status.code !== 0) {
    if (/not a git repository/i.test(status.stderr)) return null;
    throw new Error("Cannot read status");
  }

  // The repo's own .git folder names it; a worktree's top differs from it.
  const meta = await exec("git", ["rev-parse", "--show-toplevel", "--path-format=absolute", "--git-common-dir"], { cwd, on });
  const [top, common] = meta.stdout.trim().split(/\r?\n/);
  if (meta.code !== 0 || !common) throw new Error("Cannot read repository metadata");

  const repo = portablePath(common);
  const info = {
    name: repo.endsWith("/.git")
      ? basename(repo.slice(0, -5))
      : basename(repo).replace(/\.git$/, ""),
    branch: null,
    ahead: 0,
    behind: 0,
    repo: JSON.stringify([on, repo]),
    linked: pathKey(repo) !== pathKey(`${top}/.git`),
  };
  info.root = portablePath(top);
  if (!info.linked && !on) {
    const list = await exec("git", ["worktree", "list", "--porcelain", "-z"], {cwd});
    if (list.code === 0) info.linkedTrees = list.stdout.split("\0\0").slice(1).map(block => {
      const fields = block.split("\0");
      const path = fields.find(s => s.startsWith("worktree "))?.slice(9);
      const branch = fields.find(s => s.startsWith("branch refs/heads/"))?.slice(18);
      return path && !fields.some(s => s.startsWith("prunable")) ? {path, branch} : null;
    }).filter(Boolean);
  }
  for (const line of status.stdout.split("\n")) {
    if (line.startsWith("# branch.oid ")) info.head = line.slice(13).trim();
    else if (line.startsWith("# branch.head ")) info.branch = line.slice(14);
    else if (line.startsWith("# branch.ab ")) {
      const [ahead, behind] = line.slice(12).split(" ");
      info.ahead = Math.abs(parseInt(ahead, 10)) || 0;
      info.behind = Math.abs(parseInt(behind, 10)) || 0;
    }
  }
  return info;
}
