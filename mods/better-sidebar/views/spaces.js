import { pathKey } from "../portable.js";
import { pinPosition, RAIL_WIDTH } from "./sidebar-width.js";

// The spaces list: the branch and PR status under each name, nested worktrees.
// Repository facts follow each space's first terminal.
import { div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  spaces,
  machines,
  panes,
  run,
  openOverlay,
  closeOverlay,
  hc,
  theme,
  settings,
  shared,
  setShared,
  watchFolder,
  window,
  layout,
  nextCommand,
  setAgentOrder,
  home,
  exec,
  focused,
  appHome,
  checking,
} from "herdr";
import { PRStatusObserver, prPlaceKey, prAppearance } from "../git/pr-status.js";
import { spaceFolder, checkoutKey, indexCheckouts, readCheckout } from "../git/checkouts.js";
import { watchProjects } from "./project-sync.js";
import { findRepoIcon, pickedIcon } from "../git/project-icons.js";
import { duration } from "../settings.js";
import { DEFAULT_SETTINGS, loadSidebarSettings, sleepAfterFrom } from "./sidebar-settings.js";
import { findNode } from "./find-node.js";
import { TEXT, Icon, IconButton, Badge } from "./ui.js";
import { HOVER_KEY, LIVE_KEY, PORTS_KEY } from "./card.js";
import { noteOf, openNote } from "./notes.js";
import { statusMark } from "./agents.js";
import { SpaceAgents, spaceActivity, tally } from "./space-agents.js";
import { ORDER_KEY } from "./space-nav.js";
import { groupTint, readGroups, groupsOn, isFolded, setFold, toggleFold, fileUnder, newGroupWith, openNameDialog, openProjectPicker, openGroupMenu, decorateFolderHeader } from "./groups.js";
import { attachFolderWorker, readMachines, refreshMachine, reloadMachine, migrateShared, unitMachineOf, dueRetries, retryWrite, reapStaleOps } from "./folders.js";
import * as folderData from "./folders.js";
import * as groupUi from "./groups.js";
import { createIntent, claimSpaces, fileClaimedSpaces, pruneIntents } from "./file-new-space.js";
import { followKeys } from "./follow-key.js";
import { sameRenderPanes } from "./render-panes.js";
import { clampScroll, dragOffset, readScroll, revealOffset, thumbGeometry, wheelScriptDelta } from "./spaces-scroll.js";

const CARD_DELAY_MS = 450;
const CARD_CLOSE_MS = 250;
const FOLDER_STEP = 16;
const HEADER_PL = 6;
const CHEVRON_W = 12;
const CHEVRON_GAP = 4;
const ICON_SLOT = 18;
const LABEL_GAP = 7;
const ROW_PL = 6;
const ROW_PR = 8;
const TREE_STEP = ICON_SLOT + LABEL_GAP;
const BRANCH_ICON = 13;
const TREE_TEXT_STEP = TREE_STEP + BRANCH_ICON + LABEL_GAP;
const HEADER_TEXT_PL = HEADER_PL + CHEVRON_W + CHEVRON_GAP + TREE_STEP;

// A repo's working folder, from the [machine, git common dir] key.
const repoRoot = (g) => JSON.parse(g.repo)[1].replace(/\/\.git\/?$/, "");
// A project's own settings (project-settings mod): display name and icon, keyed by machine and main checkout.
const projectOf = (w, g, settings) => (g?.repo ? (settings ?? {})[JSON.stringify([w.machine ?? null, repoRoot(g)])] ?? null : null);
// A generated worktree starts on its namesake branch. Follow Git when that branch is renamed.
function shownName(w, g, settings) {
  if (w.named || !g) return w.name;
  if (g.linked) return g.branch && g.branch !== "(detached)" ? g.branch : w.name;
  return projectOf(w, g, settings)?.name || w.name;
}
// The title line's height: the detail line and the agents hang under it, so the title
// must sit at the top instead of being centred in a tall box (which reads as empty space).
const TITLE_H = 28;
const TREE_TITLE_H = 26;

// The tree helpers are being added next door. Until they land, this local copy keeps the
// sidebar loading and follows the same parent/cycle rules; once present, theirs wins.
const childGroupsOf = (s, m, parentId) => {
  if (typeof folderData.childrenOf === "function") {
    try {
      const found = folderData.childrenOf(s, m, parentId);
      if (Array.isArray(found)) return found;
    } catch {
      /* Fall back below while the sibling helper is unavailable. */
    }
  }
  const grounded = (Array.isArray(s?.groups) ? s.groups : []).filter((g) => g && (g.home ?? null) === (m ?? null));
  const byId = new Map(grounded.map((g) => [g.id, g]));
  // A parent that is missing or part of a cycle puts the folder back at top level.
  const place = (g) => {
    const seen = new Set([g.id]);
    let parent = g.parent ?? null;
    while (parent) {
      const p = byId.get(parent);
      if (!p || seen.has(parent)) return null;
      seen.add(parent);
      parent = p.parent ?? null;
    }
    return g.parent ?? null;
  };
  return grounded.filter((g) => place(g) === (parentId ?? null));
};

// Depth is a display concern: ask folders.js, but keep the walk's own depth if the sibling
// helper is unavailable. Either way, three levels are all the sidebar draws.
const folderDepthOf = (s, id, fallback) => {
  if (typeof folderData.folderDepth === "function") {
    try {
      const depth = folderData.folderDepth(s, id);
      if (Number.isFinite(depth)) return Math.max(0, Math.min(2, depth));
    } catch {
      /* Fall back to the tree walk below. */
    }
  }
  return Math.max(0, Math.min(2, fallback));
};

const newFolderButtonOf = (props) => {
  if (typeof groupUi.newFolderButton === "function") return groupUi.newFolderButton(props);
  return {
    id: props.id,
    icon: "folder-plus",
    label: props.parent ? "New subfolder" : "New folder",
    onClick: () => openNameDialog(null, props.machine ?? null, props.parent ?? null),
  };
};

// Watches and terminal events handle most changes. Poll visible repositories
// occasionally to catch edits and commits made outside Herdr.
const GIT_FALLBACK_MS = 15000;
// Preferences live in views/sidebar-settings.js, shared with the Agents view.

// What a stored color name looks like on an avatar (the same in every mod
// that draws space avatars): one strong color per hue, light and dark alike.
const AVATAR_COLORS = {
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a",
};

// A space speaks up only when something in it needs you.
function glyph(status) {
  return status === "blocked" || status === "done" ? "●" : "·";
}

function tone(t, status) {
  return t[status] ?? t.unknown;
}

export class Spaces {
  // ── Lifecycle and refresh scheduling ──────────────────────────────────────

  init(_props, cx) {
    this.projectSettings = checking() ? {} : watchProjects(cx);
    this.prObserver = new PRStatusObserver();
    this.settings = DEFAULT_SETTINGS;
    this.applySettings(cx);
    // Repository caches are keyed by [machine, folder], so equal paths on
    // different machines cannot share Git or PR state. null means not a repo.
    this.git = Object.create(null);
    this.checked = {}; // Checkout key -> last Git read time.
    this.unsure = new Set(); // Transient failures, eligible for retry.
    this.pending = new Set(); // Deduplicated queue for the single Git reader.

    this.busy = {}; // pane -> an agent working or a program in front of its shell
    this.ready = {}; // machine -> its layout was readable at the last look
    this.at = {}; // Space ID -> checkout key at the previous refresh.
    this.liveCheckouts = new Map(); // Each open lifetime has its own token.
    this.watching = new Map(); // One cancellable request per local Git common dir.
    // Spaces made while this runs wait (at most a moment) for their git, so a
    // worktree appears under its repo instead of jumping there.
    this.shown = new Set(spaces().map((s) => s.id));
    this.born = {};
    this.pressed = null;
    this.pressAt = null;
    this.over = null;
    this.target = null;
    this.refused = false;
    this.dragging = false;
    this.hoverFolder = null;
    this.machines = [];
    this.iconAt = {}; // repo key -> last icon lookup
    this.remoteHome = {}; // machine -> its home folder, for new spaces
    this.repoIcons = {};
    try {
      this.repoIcons = JSON.parse(localStorage.getItem("repo.icons") ?? "{}");
    } catch {
      /* Ignore invalid saved UI state. */
    }
    this.rowBounds = {};
    this.reposFolded = new Set();
    try {
      this.reposFolded = new Set(JSON.parse(localStorage.getItem("repos.folded") ?? "[]"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    this.worktreeCount = {};
    this.worktreeIds = {}; // repo key -> its worktree spaces' ids
    // "New space in <folder>" notes, each waiting for the one space space.new will add.
    this.fileIntents = [];
    // Each space's last settled folder key, so a cd keeps it in its folder (see followFolders).
    this.followed = new Map();
    this.agents = new SpaceAgents();
    // The list scrolls itself so it can follow the active space: Herdr can't move
    // a native scroll area from code. Heights come from sized().
    this.offset = 0;
    this.viewHWin = 0;
    this.contentHWin = 0;
    this.sizes = {};
    this.owners = [];
    // Spaces whose agents are folded away (a repo's row folds through reposFolded).
    this.agentsFolded = new Set();
    try {
      this.agentsFolded = new Set(JSON.parse(localStorage.getItem("spaces.agents-folded") ?? "[]"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    this.folded = new Set();
    try {
      this.folded = new Set(JSON.parse(localStorage.getItem("machines.folded") ?? "[]"));
    } catch {
      /* Ignore invalid saved UI state. */
    }
    // "better-sidebar.new-group" in keys.json asks for a new folder's name;
    // "better-sidebar.new-space-here" starts in the focused space's folder.
    // `herdr-app check` renders once: skip loops, polls and `hc` so the check stays quiet.
    if (!checking()) {
      cx.spawn(async () => {
        for (;;) {
          const command = await nextCommand();
          if (command === "new-group") openNameDialog(null, this.focusedMachine());
          else if (command === "new-space-here") this.newSpaceHere();
        }
      });
      // project-settings removing a project asks the list here to drop it from its file too.
      cx.spawn(async (cx) => {
        let seen = null;
        for (;;) {
          await new Promise((resolve) => cx.timer.after(500, resolve));
          const req = shared("better-sidebar.forget-project");
          if (!req || req.nonce === seen) continue;
          seen = req.nonce;
          // The folder's machine owns the entry; fall back to the unit's machine.
          fileUnder(req.key, null, "home" in req ? req.home : unitMachineOf(req.key));
          cx.notify();
        }
      });
    }
    this.revealed = spaces().find((w) => w.active)?.id ?? null;
    this.refreshMachines(cx);
    // Folder lists are files on each machine: read each once, and watch each machine's
    // data folder so a list edited there (or in another Herdr window) shows up here.
    attachFolderWorker(cx);
    migrateShared(readGroups(), cx);
    readMachines(this.allMachines(), cx);
    this.watchFolders(cx);
    this.wasVisible = window()?.visible ?? null;
    if (!checking()) {
      cx.timer.every(15000, (cx) => this.refreshMachines(cx));
      // `git status` walks the whole tree, on another machine a process there:
      // only when its answer could have changed (see `due`).
      cx.timer.every(250, (cx) => this.checkNew(cx));
    }
  }

  // Read the installed mod.json once; Herdr restarts the mod when it changes.
  applySettings(cx) {
    if (checking()) return;
    cx.spawn(async (cx) => {
      const { settings } = await loadSidebarSettings();
      this.settings = settings;
      if (!settings.live_ports) this.closePorts();
      this.agents?.setSleepAfter(sleepAfterFrom(settings));
      cx.notify();
    });
  }

  // Only this computer's data folder can be watched from here. Remote lists change only
  // when someone edits them, so ask those machines again at a slow pace, and only while
  // the window is visible: a hidden window has nothing to redraw.
  watchFolders(cx) {
    if (checking()) return;
    this.watched = new Set(this.allMachines());
    cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(`${appHome()}/data`);
        if (changed.some((p) => p.slice(p.lastIndexOf("/") + 1) === "folders.json")) reloadMachine(null, cx);
      }
    });
    // Remote homes cannot be watched from here: re-read them every 8s, redrawing only
    // when a list really changed. An edit made there shows up within a few seconds.
    cx.timer.every(8000, (cx) => {
      if (!window()?.visible) return;
      for (const m of this.allMachines()) if (m) refreshMachine(m, cx);
    });
  }

  // A machine can show up with no open space (its list still has folders), so read its
  // file once when it first appears instead of polling every machine every few seconds.
  trackFolderMachines(cx, all = this.allMachines()) {
    for (const m of this.watched) if (!all.includes(m)) this.watched.delete(m);
    for (const m of all) {
      if (this.watched.has(m)) continue;
      this.watched.add(m);
      if (m) refreshMachine(m, cx);
    }
  }

  // Edits made on a machine while this window was hidden are picked up when it returns.
  reloadWhenVisible(cx, all) {
    const visible = Boolean(window()?.visible);
    if (visible && this.wasVisible === false) {
      for (const m of all) if (m) refreshMachine(m, cx);
    }
    this.wasVisible = visible;
  }

  // A write that failed (machine asleep, no HOME) or hung is tried again with a growing gap,
  // so it does not wait for the next edit. Reap stale ops even while hidden.
  retryFailedWrites(cx) {
    reapStaleOps();
    if (!window()?.visible) return;
    for (const m of dueRetries()) retryWrite(m, cx);
  }

  checkNew(cx) {
    const now = Date.now();
    const win = window();
    if (win?.visible === false && this.wasVisible === false) {
      this.retryFailedWrites(cx);
      return;
    }
    if (win?.active === false && this.wasVisible === win.visible && now - this.lastPoll < 1000) return;
    this.lastPoll = now;
    const sp = spaces();
    const active = sp.find((w) => w.active)?.id ?? null;
    if (active !== this.revealed) {
      this.revealed = active;
      if (active) this.reveal(active, cx);
    }
    this.updateColors(sp);
    for (const s of sp) if (!this.shown.has(s.id)) this.born[s.id] ??= now;
    const ps = panes();
    const paneChanged = !sameRenderPanes(this.renderPanes, ps);
    if (paneChanged) this.renderPanes = ps;
    const machineList = machines();
    const allMachines = this.allMachines(sp, machineList);
    this.trackFolderMachines(cx, allMachines);
    const checkouts = indexCheckouts(sp, ps);
    this.fileNewSpaces(sp, checkouts.bySpace, cx);
    this.followFolders(sp, checkouts.bySpace, cx);
    const returned = this.wasVisible === false && window()?.visible;
    this.reloadWhenVisible(cx, allMachines);
    this.retryFailedWrites(cx);
    if (window()?.visible === false) return;
    const selected = checkouts.bySpace.get(active)?.key;
    if (returned || this.activeKey !== selected) {
      this.activeKey = selected;
      if (checkouts.bySpace.get(active)?.folder) this.checked[selected] = 0;
    }
    this.publishParents(sp, checkouts.bySpace);
    const groups = readGroups();
    this.publishFolderPaths(sp, checkouts.bySpace, groups);
    this.publishOrder(groups);
    if (this.settings.pull_request_status) {
      const places = sp.map((space) => {
        const { folder, branch, key } = checkouts.bySpace.get(space.id);
        return { folder, machine: space.machine, branch: branch ?? this.git[key]?.branch,
          root: this.git[key]?.root, head: this.git[key]?.head, active: space.id === active && win?.active !== false };
      });
      this.prObserver.refresh(places, cx);
    }
    const due = this.due(now, ps, checkouts, machineList, cx);
    if (returned && selected) due.add(selected);
    for (const [key, until] of this.gitChanges ?? []) {
      if (now < until) continue;
      this.gitChanges.delete(key);
      if (this.git[key]) due.add(key);
    }
    if (due.size) this.refreshGit(due, cx);
    const summary = shared("better-changes.checkout");
    if (summary && summary.at !== this.summaryAt) {
      this.summaryAt = summary.at;
      const info = this.git[selected];
      if (info && pathKey(info.root) === pathKey(summary.root) &&
          !checkouts.bySpace.get(active)?.machine && info.branch === summary.branch && info.head === summary.head &&
          (info.ahead !== summary.ahead || info.behind !== summary.behind)) {
        info.ahead = summary.ahead;
        info.behind = summary.behind;
        cx.notify();
      }
    }
    this.askIcons(now, cx);
    if (paneChanged || sp.some((s) => !this.shown.has(s.id))) cx.notify();
  }

  // A filed space whose folder changes (a cd into another repo, or out of Git) gets a new
  // unit key; carry its folder over so it stays where it was filed (views/follow-key.js).
  followFolders(sp, checkouts, cx) {
    const entries = sp.map((w) => {
      const { key: ck } = checkouts.get(w.id);
      return {
        id: w.id,
        machine: w.machine ?? null,
        key: this.git[ck]?.repo ?? `space:${w.id}`,
        settled: ck in this.git && !this.unsure.has(ck),
      };
    });
    const moves = followKeys(this.followed, entries, () => readGroups().projects);
    for (const { key, folder, machine } of moves) fileUnder(key, folder, machine);
    if (moves.length) cx.notify();
  }

  // A space made from a folder's "+" is filed after it appears. The click could not know
  // its id, so `newSpaceIn` left a note; here that note claims the new space on its machine
  // and keeps it in the folder as Git settles its unit key (see views/file-new-space.js).
  fileNewSpaces(sp, checkouts, cx) {
    if (!this.fileIntents.length) return;
    const now = Date.now();
    pruneIntents(this.fileIntents, now);
    if (!this.fileIntents.length) return;
    claimSpaces(this.fileIntents, sp);
    const byId = new Map(sp.map((w) => [w.id, w]));
    const ctx = {
      groups: () => readGroups(),
      space: (id) => byId.get(id) ?? null,
      keyOf: (w) => this.git[checkouts.get(w.id).key]?.repo ?? `space:${w.id}`,
      // Git has answered for this space's checkout once this.git holds its key (a repo, or
      // null for "not a repository") and that answer was not a transient failure (unsure).
      // Until then a `space:<id>` key is only a placeholder, kept so it is filed by repo.
      settled: (w) => {
        const { key } = checkouts.get(w.id);
        return key in this.git && !this.unsure.has(key);
      },
      folderOf: (key, s) => s.projects[key] ?? null,
      file: (key, folderId, m) => fileUnder(key, folderId, m),
      unfolder: (key, m) => fileUnder(key, null, m),
      folded: (id, m) => isFolded(readGroups(), id, m),
      expand: (id, m) => setFold(id, m, false),
    };
    if (fileClaimedSpaces(this.fileIntents, ctx, now)) cx.notify();
  }

  // Places whose git could have changed: new ones (a new space, a cd), where a
  // command or an agent's turn just ended (a checkout, a commit, edits), those on
  // a machine that is back, and repos in view whose fallback is due.
  due(now, paneList, { bySpace, spaceByTab }, machineList, cx) {
    const places = Object.create(null);
    const used = new Map();
    for (const [id, { folder, key, machine }] of bySpace) {
      places[id] = key;
      if (folder) used.set(key, machine);
    }
    const due = new Set([...used.keys()].filter((key) => !(key in this.git)));
    // A space can close in another window without sending our local removal event.
    const closedRepos = new Set();
    for (const key of this.liveCheckouts.keys()) {
      if (!used.has(key) && this.git[key]?.linked) closedRepos.add(this.git[key].repo);
    }
    this.retainCheckouts(used);
    const removed = shared("better-sidebar.worktree-removed");
    if (closedRepos.size || removed?.at !== this.removalAt) {
      this.removalAt = removed?.at;
      for (const [key, machine] of used) {
        const info = this.git[key];
        if (!info || info.linked) continue;
        if (closedRepos.has(info.repo) || (removed && removed.machine === (machine ?? null)
            && pathKey(removed.main) === pathKey(info.root))) due.add(key);
      }
    }

    this.addChangedBranches(due, now, bySpace);
    this.addRevisited(due, places, used);
    this.addFinishedWork(due, spaceByTab, paneList, places, used);
    this.addReconnected(due, used, machineList, cx);
    this.addFallbacks(due, now, used);
    return due;
  }

  // Prune even when nothing is due. Closing the last space needs no Git read.
  retainCheckouts(used) {
    const released = new Set();
    for (const key of this.liveCheckouts.keys()) {
      if (used.has(key)) continue;
      this.liveCheckouts.delete(key);
      if (this.git[key]) released.add(this.git[key].repo);
      delete this.git[key];
      delete this.checked[key];
      this.unsure.delete(key);
      this.pending.delete(key);
      this.gitChanges?.delete(key);
    }
    for (const key of used.keys()) {
      if (!this.liveCheckouts.has(key)) this.liveCheckouts.set(key, {});
    }
    if (released.size) {
      for (const info of Object.values(this.git)) released.delete(info?.repo);
      for (const repo of released) this.releaseRepo(repo);
    }
  }

  releaseRepo(repo) {
    const state = this.watching.get(repo);
    this.watching.delete(repo);
    state?.request?.cancel();
    delete this.iconAt[repo];
    if (repo in this.repoIcons) {
      delete this.repoIcons[repo];
      localStorage.setItem("repo.icons", JSON.stringify(this.repoIcons));
    }
  }

  close() {
    this.retainCheckouts(new Map());
  }

  // Branch names arrive live from Herdr. Refresh richer Git metadata promptly
  // after a checkout, without waiting for the slower fallback poll.
  addChangedBranches(due, now, checkouts) {
    for (const { key, branch } of checkouts.values()) {
      const stale = branch && !this.unsure.has(key) && this.git[key]?.branch !== branch;
      if (stale && now - (this.checked[key] ?? 0) > 1000) due.add(key);
    }
  }

  // Returning to a previously visited folder still requires a fresh read.
  addRevisited(due, places, used) {
    for (const [id, key] of Object.entries(places)) {
      if (this.at[id] && this.at[id] !== key && used.has(key)) due.add(key);
    }
    this.at = places;
  }

  // A completed command may have changed sibling worktrees' ahead/behind too.
  addFinishedWork(due, spaceByTab, paneList, places, used) {
    const busy = {};
    for (const pane of paneList) {
      const space = spaceByTab.get(pane.tab);
      if (!pane.terminal || !space) continue;
      busy[pane.pane] = pane.status === "working" || !(pane.program?.shell || pane.program?.agent);
      if (this.busy[pane.pane] && !busy[pane.pane]) {
        const key = places[space.id];
        this.sameRepo(key, used.keys()).forEach((k) => due.add(k));
      }
    }
    this.busy = busy;
  }

  addReconnected(due, used, machineList, cx) {
    for (const machine of machineList) {
      const ready = machine.layout === "ready";
      if (ready && this.ready[machine.name] === false) {
        // It may have edited its folder list while disconnected: read that once now.
        if (machine.name) reloadMachine(machine.name, cx);
        for (const [key, host] of used) if (host === machine.name) due.add(key);
      }
      this.ready[machine.name] = ready;
    }
  }

  addFallbacks(due, now, used) {
    if (!window().active) return;
    const every = duration(this.settings.git.retry_after, GIT_FALLBACK_MS);
    for (const [key, machine] of used) {
      const watched = this.git[key] || this.unsure.has(key);
      const shown = !this.folded.has(machine);
      const interval = this.unsure.has(key) ? every : Math.max(every, key === this.activeKey ? 60000 : 300000);
      if (watched && shown && now - (this.checked[key] ?? 0) > interval) due.add(key);
    }
  }

  // `key` and the other places in its repo (a commit there moves their ahead/behind).
  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    return [key, ...(repo ? [...keys].filter((k) => this.git[k]?.repo === repo) : [])];
  }

  // One at a time: a hung `hc` or remote exec must not pile up a task every 15s.
  refreshMachines(cx) {
    if (checking() || this.refreshingMachines) return;
    this.refreshingMachines = true;
    cx.spawn(async (cx) => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0)
          this.machines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
        for (const m of this.machines) {
          if (m.state !== "connected" || this.remoteHome[m.name]) continue;
          const h = await exec("printenv", ["HOME"], { on: m.name }).catch(() => null);
          if (h?.code === 0 && h.stdout.trim()) this.remoteHome[m.name] = h.stdout.trim();
        }
      } catch {
        // Keep the last machine list if core is temporarily unavailable.
      } finally {
        this.refreshingMachines = false;
      }
      cx.notify();
    });
  }

  // One look at a time, each place once however often it was asked for meanwhile.
  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      while (this.pending.size) {
        const keys = [...this.pending];
        this.pending.clear();
        for (const key of keys) {
          if (!this.liveCheckouts.has(key)) continue;
          if (window()?.visible === false) { this.checked[key] = 0; continue; }
          await this.check(key, cx);
        }
      }
      this.refreshing = false;
      cx.notify();
    });
  }

  // ── Read-only Git metadata and local watches ──────────────────────────────

  // One place's git. A failure to ask (the machine is away) keeps what it showed.
  async check(key, cx) {
    const token = this.liveCheckouts.get(key);
    this.gitChanges?.delete(key);
    const [on, cwd] = JSON.parse(key);
    const started = this.checked[key] = Date.now();
    this.unsure.delete(key);
    try {
      const info = await readCheckout(cwd, on);
      if (this.liveCheckouts.get(key) !== token) return;
      if (info?.linkedTrees) info.treesReadAt = started;
      const previous = this.git[key]?.repo;
      this.git[key] = info;
      if (previous && previous !== info?.repo && !Object.values(this.git).some(g => g?.repo === previous))
        this.releaseRepo(previous);
      if (info && !on) this.watch(info.repo, cx);
    } catch {
      if (this.liveCheckouts.get(key) !== token) return;
      this.git[key] ??= null;
      this.unsure.add(key);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const state = {};
    const dir = JSON.parse(repo)[1];
    this.watching.set(repo, state);
    cx.spawn(async (cx) => {
      try {
        while (this.watching.get(repo) === state) {
          state.request = watchFolder(dir);
          await state.request;
          // cancel() also resolves the promise. A reopened repo owns a new state.
          if (this.watching.get(repo) !== state) return;
          this.gitChanges ??= new Map();
          for (const key of Object.keys(this.git)) {
            if (this.git[key]?.repo !== repo || this.gitChanges.has(key)) continue;
            const gap = window()?.active && key === this.activeKey ? 3000 : 60000;
            this.gitChanges.set(key, Math.max(Date.now() + 125, (this.checked[key] ?? 0) + gap));
          }
        }
      } catch {
        if (this.watching.get(repo) === state) this.watching.delete(repo);
      }
    });
  }

  // Each repo's icon: looked up once, again every 10 min, or a minute after a failure.
  askIcons(now, cx) {
    for (const g of Object.values(this.git)) {
      if (!g?.repo) continue;
      const at = this.iconAt[g.repo];
      if (at?.busy || now - (at?.t ?? 0) < (at?.failed ? 60000 : 600000)) continue;
      const lookup = { busy: true };
      this.iconAt[g.repo] = lookup;
      const [on] = JSON.parse(g.repo);
      cx.spawn(async (cx) => {
        const found = await findRepoIcon(repoRoot(g), on).then((v) => ({ v }), () => null);
        if (this.iconAt[g.repo] !== lookup) return;
        this.iconAt[g.repo] = { t: Date.now(), failed: !found };
        if (!found || (this.repoIcons[g.repo] ?? null) === found.v) return;
        if (found.v) this.repoIcons[g.repo] = found.v;
        else delete this.repoIcons[g.repo];
        localStorage.setItem("repo.icons", JSON.stringify(this.repoIcons));
        cx.notify();
      });
    }
  }

  // ── Space navigation and worktree/machine grouping ────────────────────────

  // Tells the agents block, a separate copy, which main space each space belongs
  // to: the repository's open main checkout, else the repository's folder name.
  publishParents(sp, checkouts) {
    const known = sp.map((w) => ({ w, g: this.git[checkouts.get(w.id).key] })).filter((r) => r.g);
    const mains = new Map();
    for (const row of known) if (!row.g.linked && !mains.has(row.g.repo)) mains.set(row.g.repo, row);
    const settings = this.projectSettings;
    const parents = {};
    for (const { w, g } of known) {
      const main = mains.get(g.repo);
      const folder = JSON.parse(g.repo)[1]
        .replace(/\/\.git\/?$/, "")
        .split("/")
        .pop();
      parents[w.id] = { key: g.repo, cwd: checkouts.get(w.id).folder, branch: g.branch, head: g.head, root: g.root, label: (main && shownName(main.w, main.g, settings)) || folder };
    }
    const text = JSON.stringify(parents);
    if (text === this.parentsText) return;
    this.parentsText = text;
    setShared("better-sidebar.space-parents", parents);
  }

  publishFolderPaths(spaceList, checkouts, { groups, projects }) {
    const byMachine = new Map();
    for (const group of groups) {
      const machine = group.home ?? null;
      if (!byMachine.has(machine)) byMachine.set(machine, new Map());
      byMachine.get(machine).set(group.id, group);
    }
    const paths = Object.create(null);
    for (const space of spaceList) {
      const machineGroups = byMachine.get(space.machine ?? null);
      if (!machineGroups) continue;
      const unit = this.git[checkouts.get(space.id).key]?.repo ?? `space:${space.id}`;
      const group = machineGroups.get(projects[unit]);
      if (!group) continue;
      const names = [group.name];
      const seen = new Set([group.id]);
      let parent = machineGroups.get(group.parent);
      while (parent && !seen.has(parent.id)) {
        seen.add(parent.id);
        names.push(parent.name);
        parent = machineGroups.get(parent.parent);
      }
      paths[space.id] = parent ? group.name : names.reverse().join("/");
    }
    const signature = JSON.stringify(paths);
    if (signature === this.folderPathsText) return;
    this.folderPathsText = signature;
    setShared("better-sidebar.space-folder-paths", paths);
  }

  // Space ids top to bottom as drawn: machines, your groups, repos with their
  // worktrees. Folded rows keep their spaces in place.
  navOrder(s = readGroups()) {
    const { projects } = s;
    const units = [];
    for (const r of this.drawn ?? []) {
      const ids = this.rowIds(r);
      if (r.tree && units.length) units[units.length - 1].ids.push(...ids);
      else units.push({ m: r.w.machine ?? null, key: this.keyOf(r), ids });
    }
    const signature = JSON.stringify([units, projects, s.groups]);
    if (signature === this.navSignature) return this.cachedNavOrder;
    const inGroup = (u, id) => projects[u.key] === id;
    const byGroup = (us, m) => {
      const shown = this.folderOrder(m, s);
      return [...shown.flatMap(({ group }) => us.filter((u) => inGroup(u, group.id))),
        ...us.filter((u) => !shown.some(({ group }) => inGroup(u, group.id)))];
    };
    const remote = [...new Set(units.map((u) => u.m).filter(Boolean))].sort();
    const order = [...new Set([null, ...remote].flatMap((m) => byGroup(units.filter((u) => u.m === m), m)).flatMap((u) => u.ids))];
    this.navSignature = signature;
    this.cachedNavOrder = order;
    return order;
  }

  // When the active space changes (keys, agent.next, a click), bring its row on screen.
  scrollToActive(spaceList, viewH, zoom) {
    const active = spaceList.find((w) => w.active)?.id;
    if (!active || active === this.scrolledTo || !viewH || !this.contentHWin) return;
    const offset = revealOffset(active, this.owners, this.sizes, this.offset, viewH, zoom);
    if (offset == null) return;
    this.scrolledTo = active;
    this.offset = offset;
  }

  clampScroll(contentH, viewH) {
    this.offset = clampScroll(this.offset, contentH, viewH);
  }

  scrollTo(offset, zoom, cx) {
    const before = this.offset;
    const { contentH, viewH } = readScroll(this, zoom);
    this.offset = offset;
    this.clampScroll(contentH, viewH);
    if (this.offset !== before) cx.notify();
  }

  // The scrollbar thumb, drawn by hand since the list scrolls itself; drag it to scroll.
  thumb({ top, size, scale }, t) {
    return div().id("spaces-thumb").absolute().right(6).top(top).w(6).h(size).rounded(3).bg(t.dim + "66")
      .on_mouse_down("left", (event, cx) => {
        cx.stop_propagation();
        if (!scale) return;
        this.scrollDrag = { y: event.position.y, from: this.offset, scale };
        cx.notify();
      });
  }

  endScrollDrag(cx) {
    if (!this.scrollDrag) return;
    this.scrollDrag = null;
    cx.notify();
  }

  // Shares navOrder for better-sidebar.next-space / prev-space (views/space-nav.js).
  publishOrder(groups) {
    const order = this.navOrder(groups);
    if (order === this.lastPublishedOrder) return;
    this.lastPublishedOrder = order;
    const text = JSON.stringify(order);
    if (!order.length || text === this.orderText) return;
    this.orderText = text;
    setShared(ORDER_KEY, order);
  }

  menu(w) {
    // A popup is as tall as its items; height is only the most.
    openOverlay({
      mod: "my-menu",
      kind: "popup",
      width: 200,
      height: 340,
      props: { tab: "space", target: { id: w.id } },
    });
  }

  // Hide the deleted checkout immediately, including from an older read still in flight.
  // A fresh Git listing can legitimately contain a new checkout at the same path.
  closedTrees(info, machine, open) {
    const removed = this.frame.removed;
    const skip = removed && removed.machine === (machine ?? null) && removed.at >= info.treesReadAt
      && pathKey(removed.main) === pathKey(info.root) ? pathKey(removed.folder) : null;
    return (info.linkedTrees ?? []).filter(tree => {
      const path = pathKey(tree.path);
      return path !== skip && !open.has(path);
    });
  }

  // Spaces in order, each worktree space moved under its main checkout's.
  ordered() {
    const { spaceList: sp, checkouts } = this.frame;
    const ready = (w) =>
      this.shown.has(w.id) ||
      checkouts.get(w.id).key in this.git ||
      Date.now() - (this.born[w.id] ??= Date.now()) > 1500;
    for (const w of sp) if (!this.shown.has(w.id) && ready(w)) this.shown.add(w.id);
    const list = sp
      .map((w, i) => ({ w, i, g: this.git[checkouts.get(w.id).key] ?? null }))
      .filter((r) => this.shown.has(r.w.id));
    // Each space's folder unit (a repo, or the space itself).
    this.unitKey = {};
    for (const r of list) {
      const k = this.keyOf(r);
      this.unitKey[r.w.id] = k;
    }
    const mains = new Set(list.filter((r) => r.g && !r.g.linked).map((r) => r.g.repo));
    const nested = (r) => r.g?.linked && mains.has(r.g.repo);
    const worktrees = new Map();
    for (const row of list) {
      if (!nested(row)) continue;
      if (!worktrees.has(row.g.repo)) worktrees.set(row.g.repo, []);
      worktrees.get(row.g.repo).push(row);
    }
    const out = [];
    const placed = new Set(); // repos whose worktrees are listed (under the first of its spaces)
    this.worktreeCount = {};
    this.worktreeIds = {};
    for (const r of list) {
      if (nested(r)) continue;
      out.push({ ...r, tree: null });
      if (!r.g || r.g.linked || placed.has(r.g.repo)) continue;
      placed.add(r.g.repo);
      const kids = worktrees.get(r.g.repo) ?? [];
      const open = new Set(kids.map(k => pathKey(k.g.root)));
      const closed = this.closedTrees(r.g, r.w.machine, open);
      this.worktreeCount[r.g.repo] = kids.length + closed.length;
      this.worktreeIds[r.g.repo] = kids.map((k) => k.w.id);
      // A folded repo keeps its worktrees out of the list (its row's chevron).
      if (this.reposFolded.has(r.g.repo)) continue;
      out[out.length - 1].closedTrees = closed;
      kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─" }));
    }
    this.drawn = out;
    return out;
  }

  // The rows, under a header per machine once one isn't this computer.
  // A drawn row's spaces: itself, and a folded repo's worktrees.
  rowIds(r) {
    if (!r?.w?.id) return [];
    return [r.w.id, ...(r.g && !r.tree && this.reposFolded.has(r.g.repo) ? (this.worktreeIds[r.g.repo] ?? []) : [])];
  }

  // Wraps an element to record its height under `key`.
  sized(el, key) {
    return v_flex().id(`sized-${key}`).flex_none().on_size_change((s) => {
      this.sizes[key] = s.height;
    }).child(el);
  }

  // A top-level list child and the spaces it holds; `sub` places rows inside a group block.
  own(el, ids, sub = null) {
    const key = `own-${this.owners.length}`;
    this.owners.push({ key, ids, sub });
    return this.sized(el, key);
  }

  grouped(t, collapsed) {
    const rows = this.ordered();
    this.owners = [];
    const remote = [
      ...new Set([
        ...rows.map((r) => r.w.machine).filter(Boolean),
        ...this.machines.map((m) => m.name),
      ]),
    ].sort();
    this.hasMachine = remote.length > 0;
    const draw = (r) => this.own(collapsed ? this.compact(r, t) : this.row(r, t), this.rowIds(r));
    const drawAll = (rs, m) => (collapsed ? rs.map(draw) : this.groupedRows(rs, t, m));
    if (!remote.length) {
      return this.machineLoading(null) && !rows.length
        ? [this.own(this.loadingRow(null, t, collapsed), [])]
        : drawAll(rows, null);
    }
    return [null, ...remote].flatMap((m) => {
      const mine = rows.filter((r) => (r.w.machine ?? null) === m);
      const folded = this.folded.has(m);
      const ids = mine.flatMap((r) => this.rowIds(r));
      const head = this.own(this.machineHeader(m, t, collapsed, ids), folded ? ids : []);
      // A drop refused here is a note over the list, not a row in it: the list's heights
      // stay those of the non-dragging layout, so nothing below shifts while you drag.
      if (folded) return [head];
      if (mine.length) return [head, ...drawAll(mine, m)];
      const placeholder = this.machineLoading(m)
        ? this.loadingRow(m, t, collapsed)
        : this.newSpaceRow(m, t, collapsed);
      return [head, this.own(placeholder, [])];
    });
  }

  // ── Your project groups (views/groups.js) ─────────────────────────────────

  // Units that can live on machine m, for the "Add projects" picker and folder menu:
  // a unit is filed on the machine it lives on, so none from another machine can be picked.
  knownProjects(m = null) {
    const ps = panes();
    const seen = new Map();
    for (const w of spaces().filter((x) => (x.machine ?? null) === (m ?? null))) {
      const g = this.git[checkoutKey(w, ps)];
      if (!g?.repo) {
        if (this.shown.has(w.id)) seen.set(`space:${w.id}`, { key: `space:${w.id}`, name: w.name });
        continue;
      }
      // Only this machine's units are listed, so its name is not needed to tell them apart.
      if (!seen.has(g.repo) || !g.linked) seen.set(g.repo, { key: g.repo, name: g.name });
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  // Going to a space (a key, a click, agent.next) opens what hides it: its machine, folder and repo.
  reveal(id, cx) {
    const w = spaces().find((x) => x.id === id);
    if (!w) return;
    const m = w.machine ?? null;
    let changed = false;
    if (this.folded.delete(m)) {
      localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
      changed = true;
    }
    const key = this.unitKey?.[id];
    const s = readGroups();
    const group = key && s.projects[key];
    if (group && s.groups.some((g) => g.id === group) && isFolded(s, group, m)) setFold(group, m, false);
    const g = this.git[checkoutKey(w, panes())];
    if (g?.linked && this.reposFolded.delete(g.repo)) {
      localStorage.setItem("repos.folded", JSON.stringify([...this.reposFolded]));
      changed = true;
    }
    if (changed) cx.notify();
  }

  // A space's folder unit: its repo (worktrees go with their repo), or the space itself.
  keyOf(r) {
    return r?.g?.repo ?? `space:${r?.w?.id}`;
  }

  focusedMachine() {
    return spaces().find((s) => s.id === focused()?.space)?.machine ?? null;
  }

  // The machine a drag started on; undefined while nothing is dragged.
  dragMachine() {
    return this.pressed == null ? undefined : (spaces()[this.pressed]?.machine ?? null);
  }

  // Every machine this window shows, this computer first.
  allMachines(spaceList = spaces(), machineList = machines()) {
    // machines() knows every machine, including ones with no open space; spaces() catches a
    // remote whose layout isn't readable yet. This computer is always the first entry.
    const remote = [...new Set([...machineList.map((m) => m.name), ...spaceList.map((s) => s.machine ?? null)])]
      .filter(Boolean)
      .sort();
    return [null, ...remote];
  }

  // Folders under machine m: exactly that machine's own list.
  shownGroups(m) {
    return groupsOn(this.frame?.groups ?? readGroups(), m);
  }

  // Folders under machine m as a tree, depth-first and at most three levels deep. A folder
  // with a missing parent is drawn at top level, and a cycle never repeats a folder.
  folderOrder(m, s = readGroups()) {
    const out = [];
    const seen = new Set();
    const roots = childGroupsOf(s, m, null);
    const pending = [];
    for (let i = roots.length - 1; i >= 0; i -= 1) pending.push({ group: roots[i], depth: 0 });
    while (pending.length) {
      const { group, depth } = pending.pop();
      if (seen.has(group.id)) continue;
      seen.add(group.id);
      out.push({ group, depth: Math.min(depth, 2) });
      const children = childGroupsOf(s, m, group.id);
      for (let i = children.length - 1; i >= 0; i -= 1) pending.push({ group: children[i], depth: depth + 1 });
    }
    const missed = [];
    for (const group of groupsOn(s, m)) {
      if (seen.has(group.id)) continue;
      seen.add(group.id);
      // A missing parent or a cycle: keep the folder at top level rather than losing it.
      missed.push({ group, depth: 0 });
    }
    out.unshift(...missed);
    return out;
  }

  // A folder's spaces plus every space in its subfolders: what a folded header covers.
  folderIds(folderOrId, m, s, seenOutside = new Set()) {
    const ids = [];
    const seen = new Set(seenOutside);
    // Callers pass either a folder or its id; accept both.
    const pending = [typeof folderOrId === "string" ? folderOrId : folderOrId?.id];
    while (pending.length) {
      const id = pending.pop();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      for (const r of this.drawn ?? []) if (s.projects[this.keyOf(r)] === id) ids.push(...this.rowIds(r));
      pending.push(...childGroupsOf(s, m, id).map((g) => g.id));
    }
    return ids;
  }

  removingRow(label, t, indent, height) {
    return h_flex().h(height).flex_none().pl(indent).pr(ROW_PR).gap(6).items_center()
      .text_size(TEXT.body).text_color(t.foreground)
      .child(Icon("branch", 13).text_color(t.dim))
      .child(div().flex_1().min_w(0).truncate().child(label))
      .child(h_flex().flex_none().gap(4).items_center().text_size(TEXT.small).text_color(t.working)
        .child(Icon("spinner", 12).spin(900)).child("正在删除…"));
  }

  workspaceBlock({ batch, chips }, t, inFolder = false) {
    if (!chips) {
      const r = batch[0], row = this.row(r, t, inFolder);
      if (!r.closedTrees?.length) return row;
      // Windows closes the space before Git can remove the checkout.
      const removing = this.frame.removing;
      const indent = this.rowLeft(inFolder) + TREE_STEP;
      return v_flex().flex_none().child(row).children(r.closedTrees.map(({path, branch}) => {
        const label = branch ?? path.split("/").pop();
        if (removing?.folder && removing.machine === (r.w.machine ?? null) && pathKey(removing.folder) === pathKey(path))
          return this.removingRow(label, t, indent, 32);
        return h_flex().id("checkout-" + path).h(32).pl(indent).gap(6)
          .items_center().cursor_pointer().rounded(6).hover(s => s.bg(t.hover)).tooltip(path)
          .on_click(() => run("space.new", {folder: path}))
          .child(Icon("branch", 13).text_color(t.dim))
          .child(div().min_w(0).truncate().text_color(t.muted).child(label));
      }));
    }
    const pl = this.rowLeft(inFolder) + (batch[0].tree ? TREE_STEP : 0);
    return h_flex().w_full().flex_none().flex_wrap().gap(5).py(4).pr(6).pl(pl)
      .children(batch.map(({ w, i, g, tree }) => {
        const chip = h_flex().id(`sleep-space-${w.id}`).h(28).pl(5).pr(8).gap(6).max_w(144).min_w(0)
          .items_center().rounded(7).bg(t.raised).text_color(t.foreground).text_size(12.5)
          .cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .when(this.pressed !== null && this.over === i, el => el.bg(t.selected))
          .when(!this.dragging, el => el.tooltip([shownName(w, g, this.frame.settings), w.folder].filter(Boolean).join(" · ")))
          .on_mouse_down("right", () => this.menu(w))
          .child(this.workspaceIcon(w, g, tree, t))
          .child(div().min_w(0).truncate().child(shownName(w, g, this.frame.settings)));
        return this.withDragging(chip, w, i);
      }));
  }

  rowLeft(inFolder = false) {
    return !inFolder && this.hasMachine ? FOLDER_STEP + ROW_PL : ROW_PL;
  }

  // A machine's rows under its folders, in folder order; Unfiled follows. While one of its
  // spaces is dragged, a zone at the end makes a new folder with it.
  groupedRows(rows, t, m) {
    const s = this.frame.groups;
    const blocks = list => list.map(r => ({ key: "grow-" + r.w.id, ids: this.rowIds(r), batch: [r], chips: false }));
    const shown = new Set(groupsOn(s, m).map((group) => group.id));
    const units = [];
    for (const r of rows) {
      if (r.tree && units.length) units[units.length - 1].rows.push(r);
      else units.push({ key: this.keyOf(r), rows: [r] });
    }
    const out = [];
    const ancestorsFolded = (group) => {
      const seen = new Set([group.id]);
      let parent = group.parent ?? null;
      while (parent) {
        const above = s.groups.find((g) => g.id === parent && (g.home ?? null) === m);
        if (!above || seen.has(above.id)) return false;
        if (isFolded(s, above.id, m)) return true;
        seen.add(above.id);
        parent = above.parent ?? null;
      }
      return false;
    };
    for (const { group, depth: walked } of this.folderOrder(m, s)) {
      if (ancestorsFolded(group)) continue;
      const depth = folderDepthOf(s, group.id, walked);
      const folded = isFolded(s, group.id, m);
      const tag = `${group.id}@${m ?? "local"}`;
      const tint = groupTint(t, group.color);
      const ids = this.folderIds(group.id, m, s);
      const children = childGroupsOf(s, m, group.id);
      const mine = units.filter((u) => s.projects[u.key] === group.id).flatMap((u) => u.rows);
      const rows = folded ? [] : blocks(mine);
      // Dragging (reorder among siblings, drop into a folder) is applied here, on the header
      // this list just built. It used to be patched onto Spaces.prototype from groups.js,
      // which only worked by import order.
      const header = decorateFolderHeader(this.groupHeader(group, m, ids, folded, t), group, m, t);
      const inner = [this.sized(header, `ghead-${tag}`)];
      const following = [];
      const baseIndent = this.hasMachine ? FOLDER_STEP : 0;
      if (!folded) {
        if (mine.length) {
          inner.push(v_flex().flex_none().pl(FOLDER_STEP)
            .children(rows.map(block => this.sized(this.workspaceBlock(block, t, true), block.key))));
        } else if (!children.length) {
          inner.push(this.emptyGroupRow(group, m, t));
        }
        for (const child of children) {
          const childTag = `${child.id}@${m ?? "local"}`;
          if (ancestorsFolded(child) || isFolded(s, child.id, m)) continue;
          following.push({
            key: `ghead-${childTag}`,
            ids: this.folderIds(child.id, m, s, new Set([group.id])),
          });
          following.push(...blocks(units.filter((u) => s.projects[u.key] === child.id).flatMap((u) => u.rows)));
        }
      }
      const sub = folded ? null : { head: `ghead-${tag}`, rows: [...rows, ...following] };
      out.push(this.own(v_flex().id(`group-block-${tag}`).flex_none().mt(4).rounded(9)
        .ml(baseIndent + FOLDER_STEP * depth)
        .when(Boolean(tint), (el) => el.bg(tint).pb(folded ? 0 : 4))
        .children(inner), ids, sub));
    }
    // Loose spaces sit beside the folders. Where a dragged unit can land is drawn over the
    // list (see dragZones), so the list itself is the same height whether or not you drag.
    const rest = units.filter((u) => !shown.has(s.projects[u.key])).flatMap((u) => u.rows);
    out.push(...blocks(rest).map(block => this.own(this.workspaceBlock(block, t), block.ids)));
    return out;
  }

  groupHeader(group, m, ids, folded, t) {
    const tag = `${group.id}@${m ?? "local"}`;
    const target = this.isTarget({ group: group.id, m });
    const summary = folded && this.frame.inline ? this.agents.folderSummary(ids, t) : null;
    const hovered = this.hoverFolder === tag;
    const newSpace = () => this.newSpaceIn(group.id);
    const newFolder = newFolderButtonOf({ id: `group-new-in-${tag}`, machine: m, parent: group.id });
    return h_flex()
      .id(`group-${tag}`)
      .h(28)
      .flex_none()
      .pl(HEADER_PL)
      .pr(4)
      .gap(CHEVRON_GAP)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .when(target, (el) => el.bg(t.accent + "33").border_1().border_color(t.accent))
      .when(!target, (el) => el.hover((s) => s.bg(t.hover)))
      .on_hover((on, cx) => {
        const next = on ? tag : null;
        if (this.hoverFolder === next) return;
        this.hoverFolder = next;
        cx.notify();
      })
      // A click (single or double) only folds. Renaming lives in the ⋯ menu, so a stray
      // second click can never open a rename box over the folder you were reading.
      .on_click(() => toggleFold(group.id, m))
      .on_mouse_down("right", () => this.groupMenu(group, m))
      .on_mouse_move((_e, cx) => this.dragOver({ group: group.id, m }, m, cx, folded))
      .on_mouse_up("left", (_e, cx) => this.dropOn({ group: group.id, m }, cx))
      .child(Icon(`chevron-${folded ? "right" : "down"}`, CHEVRON_W).text_color(t.dim))
      .child(
        h_flex().min_w(0).gap(LABEL_GAP).items_center()
          .child(h_flex().w(ICON_SLOT).flex_none().items_center().justify_center()
            .child(Icon("folder", 15).text_color((group.color && t[group.color]) || t.muted)))
          .child(div().min_w(0).truncate().font_semibold().text_color(t.foreground)
            .when(!this.dragging, (el) => el.tooltip(group.name)).child(group.name)),
      )
      .child(div().flex_1())
      .when(Boolean(summary), (el) => el.child(summary))
      .when(hovered, (el) => el.child(IconButton({ id: `group-space-new-${tag}`, icon: "plus",
        label: `New space in ${group.name}`, iconSize: 12, muted: true, onClick: newSpace }).size(20)))
      .when(hovered, (el) => el.child(IconButton({ id: newFolder.id, icon: newFolder.icon,
        label: newFolder.label, iconSize: 12, muted: true, onClick: newFolder.onClick }).size(20)))
      .child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(String(ids.length)))
      .child(IconButton({ id: `group-menu-${tag}`, icon: "ellipsis", label: "Folder options", iconSize: 13, muted: true,
        onClick: () => this.groupMenu(group, m) }));
  }

  groupMenu(group, m) {
    openGroupMenu(group.id, this.knownProjects(m), m, this.folderOrder(m).map((x) => x.group.id));
  }

  emptyGroupRow(group, m, t) {
    const target = this.isTarget({ group: group.id, m });
    return div()
      .id(`group-empty-${group.id}@${m ?? "local"}`)
      .h(26)
      .flex_none()
      .mx(4)
      .pl(HEADER_TEXT_PL - 4)
      .flex()
      .items_center()
      .rounded(6)
      .text_size(TEXT.small)
      .text_color(target ? t.foreground : t.dim)
      .when(target, (el) => el.border_1().border_color(t.accent))
      .cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .on_click(() => openProjectPicker(group.id, this.knownProjects(m)))
      .on_mouse_move((_e, cx) => this.dragOver({ group: group.id, m }, m, cx))
      .on_mouse_up("left", (_e, cx) => this.dropOn({ group: group.id, m }, cx))
      .child(this.dragging ? "Drop it here" : "Empty · drag a space here");
  }

  // While a space is dragged: where it can land, docked below the scrollable list so it
  // never overlaps bottom folder rows or loses mouse hits to rows underneath.
  dragZones(t) {
    const m = this.dragMachine() ?? null;
    const allowed = !this.refused;
    const pill = (id, icon, label, target) => {
      const on = allowed && this.isTarget(target);
      return h_flex()
        .id(id)
        .h(26)
        .flex_1()
        .min_w(0)
        .gap(6)
        .px(9)
        .items_center()
        .rounded(7)
        .border_1()
        .border_dashed()
        .border_color(on ? t.accent : t.input)
        .bg(on ? t.accent + "1f" : t.chrome)
        .text_size(TEXT.small)
        .text_color(on ? t.foreground : t.muted)
        .when(allowed, (el) =>
          el
            .on_mouse_move((_e, cx) => this.dragOver(target, m, cx))
            .on_mouse_up("left", (_e, cx) => this.dropOn(target, cx)),
        )
        .child(Icon(icon, 12))
        .child(div().flex_1().min_w(0).truncate().child(label));
    };
    const inFolders = this.shownGroups(m).length > 0;
    return h_flex()
      .id("drag-zones")
      .flex_none()
      .px(8)
      .py(6)
      .gap(6)
      .bg(t.chrome)
      .border_t_1()
      .border_color(t.border)
      .when(!allowed, (el) =>
        el.child(
          div()
            .id("drag-refused")
            .h(26)
            .flex_1()
            .px(9)
            .flex()
            .items_center()
            .rounded(7)
            .border_1()
            .border_color(t.ansi1 + "66")
            .bg(t.ansi1 + "14")
            .text_size(TEXT.small)
            .text_color(t.ansi1)
            .child("Can't file it under another machine"),
        ),
      )
      .when(allowed && inFolders, (el) =>
        el.child(pill("drag-unfile", "pin-off", "Take out of folder", { unfiled: true, m })),
      )
      .when(allowed, (el) => el.child(pill("drag-new-folder", "folder-plus", "New folder", { fresh: true, m })));
  }

  isTarget(target) {
    return Boolean(this.dragging) && JSON.stringify(this.target) === JSON.stringify(target);
  }

  // A drag over a folder header, Unfiled or the new-folder zone. Another machine's
  // section refuses it; a folded folder opens after a moment.
  dragOver(target, m, cx, folded = false) {
    if (this.pressed == null) return;
    const ok = this.dragMachine() === m;
    const next = ok ? target : null;
    if (this.dragging && JSON.stringify(next) === JSON.stringify(this.target) && this.refused === !ok && this.over === null) return;
    this.target = next;
    this.refused = !ok;
    this.over = null;
    if (!this.dragging) {
      this.dragging = true;
      this.hoverToken = null;
      this.closeCard();
    }
    if (ok && folded && target.group) {
      const want = JSON.stringify(target);
      cx.timer.after(650, (cx) => {
        if (JSON.stringify(this.target) !== want || !isFolded(readGroups(), target.group, m)) return;
        setFold(target.group, m, false);
        cx.notify();
      });
    }
    cx.notify();
  }

  dropOn(target, cx) {
    if (this.pressed == null || !this.isTarget(target)) return;
    const key = this.unitKey?.[spaces()[this.pressed]?.id];
    // Filing writes the folder's own machine. Taking a unit out writes the machine of the
    // folder it was in (its old file is the one that held the entry), falling back to the
    // section it was dropped in when it wasn't in a folder.
    const s = readGroups();
    const owner = s.groups.find((g) => g.id === s.projects[key]);
    const m = target.group ? (s.groups.find((g) => g.id === target.group)?.home ?? null) : (target.m ?? null);
    if (key && target.group) fileUnder(key, target.group, m);
    else if (key && target.unfiled) fileUnder(key, null, owner?.home ?? m);
    else if (key && target.fresh) openNameDialog(newGroupWith(key, target.m ?? null, "New folder", m), target.m ?? null);
    this.endDrag();
    cx.notify();
  }

  endDrag() {
    this.pressed = null;
    this.pressAt = null;
    this.over = null;
    this.target = null;
    this.refused = false;
    this.dragging = false;
  }

  // Start beside the selected space when it belongs to this machine. For another
  // machine with no selected space, keep that machine's home as the default.
  newSpace(m) {
    const f = focused();
    const selected = spaces().find((s) => s.id === f?.space && (s.machine ?? null) === (m ?? null))
      ?? spaces().find((s) => s.active && (s.machine ?? null) === (m ?? null));
    const folder = selected
      ? ((f?.space === selected.id && f.cwd) || spaceFolder(selected, panes()))
      : (m ? this.remoteHome[m] : home());
    run("space.new", { machine: m ?? "", ...(folder ? { folder } : {}) });
  }

  // A folder's first space, as the live folder a new space there starts in.
  folderStart(group) {
    const s = readGroups();
    const keys = new Set(Object.keys(s.projects).filter((key) => s.projects[key] === group.id));
    // A project's main checkout is the first row for its unit, never a worktree.
    const first = (this.drawn ?? []).find((r) => keys.has(this.keyOf(r)) && !r.tree);
    if (!first) return null;
    const live = focused()?.space === first.w.id ? focused()?.cwd : null;
    return live || spaceFolder(first.w, panes()) || first.w.folder || null;
  }

  // A new space on a folder's machine, starting in the folder's first project (else
  // that machine's home). The folder header's "+" and the shortcut both come here.
  newSpaceIn(folderId) {
    const s = readGroups();
    const group = s.groups.find((g) => g.id === folderId);
    if (!group) return this.newSpace(this.focusedMachine());
    const m = group.home ?? null;
    // space.new returns no id, so remember what this machine already had and claim the
    // next space to appear for this folder (see checkNew / fileNewSpaces).
    this.fileIntents.push(createIntent(folderId, m, spaces()));
    const folder = this.folderStart(group);
    if (folder) return run("space.new", { machine: m ?? "", folder });
    const fallback = m ? this.remoteHome[m] : home();
    run("space.new", { machine: m ?? "", ...(fallback ? { folder: fallback } : {}) });
  }

  // The shortcut starts in the focused space's folder; without one, it behaves like New space.
  newSpaceHere() {
    const f = focused();
    const w = spaces().find((x) => x.id === f?.space) ?? spaces().find((x) => x.active);
    if (!w) return this.newSpace(this.focusedMachine());
    const s = readGroups();
    const key = this.unitKey?.[w.id] ?? (this.git[checkoutKey(w, panes())]?.repo ?? `space:${w.id}`);
    const folder = s.projects[key];
    if (folder && s.groups.some((g) => g.id === folder)) this.newSpaceIn(folder);
    else this.newSpace(w.machine ?? null);
  }

  machineLoading(m) {
    const layout = (this.frame?.machineList ?? machines()).find((k) => k.name === m)?.layout;
    return (
      layout === "loading" ||
      (!layout && this.machines.some((k) => k.name === m && k.state === "connected")) ||
      (this.frame?.spaceList ?? spaces()).some((s) => (s.machine ?? null) === m && !this.shown.has(s.id))
    );
  }

  loadingRow(m, t, collapsed) {
    return div()
      .id(`machine-loading-${m ?? "local"}`)
      .h(26)
      .flex_none()
      .pl(collapsed ? 8 : this.rowLeft(false))
      .pr(8)
      .text_size(TEXT.small)
      .text_color(t.dim)
      .child(collapsed ? "…" : "Loading…");
  }

  newSpaceRow(m, t, collapsed) {
    return h_flex()
      .id(`machine-new-${m ?? "local"}`)
      .h(26)
      .flex_none()
      .pl(collapsed ? 8 : this.rowLeft(false))
      .pr(8)
      .gap(LABEL_GAP)
      .items_center()
      .rounded(7)
      .text_size(TEXT.small)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(() => this.newSpace(m))
      .child(Icon("plus", 12))
      .when(!collapsed, (el) => el.child("New space there"));
  }

  // Each machine is its own section: a bold bar, ruled off from the machine above.
  machineHeader(m, t, collapsed, ids = []) {
    const machine = this.machines.find((k) => k.name === m);
    const connected = !m || machine?.state === "connected";
    const head = h_flex()
      .id(`machine-${m ?? "local"}`)
      .h(26)
      .flex_none()
      .px(collapsed ? 2 : 8)
      .gap(7)
      .items_center()
      .text_size(TEXT.caption)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_move((_e, cx) => this.dragOver({ machine: true, m }, m, cx))
      .on_click((_e, cx) => {
        if (!this.folded.delete(m)) this.folded.add(m);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .child(Icon(m ? "server" : "monitor", 13));
    if (collapsed) return head;
    const folded = this.folded.has(m);
    const summary = folded && this.frame.inline ? this.agents.folderSummary(ids, t) : null;
    // Laid out like a folder header (chevron first), a step bolder; the dot is green while connected.
    const bar = h_flex()
      .id(`machine-${m ?? "local"}`)
      .h(26)
      .flex_none()
      .pl(HEADER_PL)
      .pr(2)
      .gap(CHEVRON_GAP)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_mouse_move((_e, cx) => this.dragOver({ machine: true, m }, m, cx))
      .on_click((_e, cx) => {
        if (!this.folded.delete(m)) this.folded.add(m);
        localStorage.setItem("machines.folded", JSON.stringify([...this.folded]));
        cx.notify();
      })
      .child(Icon(`chevron-${folded ? "right" : "down"}`, CHEVRON_W).text_color(t.dim))
      .child(
        h_flex().flex_1().min_w(0).gap(LABEL_GAP).items_center()
          .child(h_flex().w(ICON_SLOT).flex_none().items_center().justify_center()
            .child(Icon(m ? "server" : "monitor", 15).text_color(t.muted)))
          .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(m ?? "This computer")),
      )
      .when(Boolean(summary), (el) => el.child(summary))
      .when(!connected, (el) =>
        el.child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child((machine?.state ?? "asleep").replace(/_/g, " "))),
      )
      .when(folded, (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(String(ids.length))))
      .child(div().size(6).mx(2).rounded(3).flex_none().bg(connected ? t.ansi2 : t.dim)
        .tooltip(connected ? "Connected" : (machine?.state ?? "asleep").replace(/_/g, " ")))
      .when(connected, (el) => {
        const button = newFolderButtonOf({ id: `machine-folder-new-${m ?? "local"}`, machine: m, parent: null });
        return el.child(IconButton({ id: button.id, icon: button.icon, label: button.label,
          iconSize: 13, muted: true, onClick: button.onClick }).size(22));
      })
      .when(connected, (el) => el.child(IconButton({ id: `machine-add-${m ?? "local"}`, icon: "plus", label: `New space on ${m ?? "this computer"}`,
        iconSize: 13, muted: true, onClick: () => this.newSpace(m) }).size(22)));
    // One rule between machines; none above the first.
    return v_flex()
      .id(`machine-section-${m ?? "local"}`)
      .flex_none()
      .when(m !== null, (el) => el.child(div().h(1).mx(4).mt(10).mb(6).bg(t.border)))
      .child(bar);
  }

  // ── Branch and PR descriptions ───────────────────────────────────────────

  // Only the main checkout needs a branch subtitle. Keep detached HEAD visible.
  shownBranch(g) {
    if (!g) return null;
    if (g.branch === "(detached)") return "detached";
    return g.linked ? null : (g.branch ?? "detached");
  }

  // The branch and PR must describe the same checkout: the space's first
  // terminal, matching Herdr's space naming and worktree grouping semantics.
  checkoutStatus(w) {
    const { folder, branch: liveBranch } = this.frame?.checkouts.get(w.id) ?? indexCheckouts([w], panes()).bySpace.get(w.id);
    const key = prPlaceKey(w.machine, folder);
    const branch = liveBranch ?? this.git[key]?.branch;
    const status = this.prObserver.entries.get(key);
    if (!status || status.branch !== branch) return null;
    const head = this.git[key]?.head;
    if (!head || !status.prs?.length) return status;
    // Closed reviews belong to a specific tip, even if the branch name lives on.
    const prs = status.prs.filter(pr => pr.state === "OPEN" || !pr.headRefOid || pr.headRefOid === head);
    return prs.length === status.prs.length ? status : { ...status, prs };
  }

  checkoutPRs(w) {
    return this.checkoutStatus(w)?.prs ?? [];
  }

  // Keep ordinary clicks available to the enclosing space row. Modified link
  // presses must stop both mouse events: the row selects on mouse-up, not click.
  isPRLinkClick(event) {
    return window().platform === "macos"
      ? Boolean(event.modifiers?.platform)
      : Boolean(event.modifiers?.control || event.modifiers?.platform);
  }

  // The issues mod's viewer for an issue or PR; Cmd/Ctrl-click opens GitHub instead.
  // Presses stop here: the row selects (and drags) on mouse-up.
  linkBadge(id, w, { provider, identity, repo, number, pr, url, title, label, color, icon, compact }) {
    const shortcut = window().platform === "macos" ? "Cmd" : "Ctrl";
    return h_flex()
      .id(id)
      .gap(3)
      .flex_none()
      .items_center()
      .cursor_pointer()
      .text_color(color)
      .tooltip(`${repo}#${number} · ${label}\n${title}\n点击查看 · ${shortcut} + 点击在浏览器打开`)
      .on_mouse_down("left", (_e, cx) => {
        cx.stop_propagation();
        this.pressed = null;
        this.over = null;
      })
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .on_click((event, cx) => {
        cx.stop_propagation();
        if (this.isPRLinkClick(event)) return cx.open_url(url);
        openOverlay({ mod: "issues", kind: "dialog", width: 0.86, height: 0.9, props: { issue: {
          provider, identity, repo, number, on: null, pr, folder: spaceFolder(w, panes()), machine: w.machine ?? null } } });
      })
      .child(Icon(icon).size(13).flex_none())
      .when(!compact, (el) => el.child(div().text_size(TEXT.caption).child((provider === "GitLab" ? "!" : "#") + number)));
  }

  issueBadge(w, t) {
    const issue = this.checkoutStatus(w)?.issue;
    if (!issue) return null;
    const open = issue.state === "OPEN";
    return this.linkBadge(`space-issue-${w.id}-${issue.repository}-${issue.number}`, w, {
      repo: issue.repository, number: issue.number, pr: false, url: issue.url, title: issue.title,
      label: open ? "Open issue" : "Closed issue", color: open ? t.ansi2 : t.ansi5, icon: open ? "issue" : "issue-closed",
    });
  }

  prBadge(w, t, compact = false) {
    const prs = this.checkoutPRs(w);
    if (!prs.length) return null;
    const badge = h_flex().gap(5).flex_none().items_center();
    // Keep the sidebar width bounded when a branch targets several base repos.
    for (const pr of prs.slice(0, 1)) {
      const status = prAppearance(pr, t);
      badge.child(this.linkBadge(`space-pr-${w.id}-${pr.repository}-${pr.number}`, w, {
        provider: pr.provider, identity: pr.identity, repo: pr.repository, number: pr.number, pr: true, title: pr.title, label: status.label,
        url: pr.url || `https://github.com/${pr.repository}/pull/${pr.number}`, color: status.color, icon: status.icon, compact,
      }));
    }
    if (!compact && prs.length > 1)
      badge.child(
        div()
          .text_size(TEXT.caption)
          .text_color(t.dim)
          .tooltip(
            prs
              .slice(1)
              .map((pr) => `${pr.repository}#${pr.number} · ${pr.title}`)
              .join("\n"),
          )
          .child(`+${prs.length - 1}`),
      );
    return badge;
  }

  // Whether a row needs the line under its name.
  hasDetail(w, g) {
    const status = this.checkoutStatus(w);
    const moved = w.active && (g?.ahead > 0 || g?.behind > 0);
    // A live port sits on the title line, so ports alone don't need a detail line.
    return Boolean(this.shownBranch(g) || moved || status?.prs.length || status?.issue || status?.error || this.foldedSummary(w, g) || this.sleeping(w) || noteOf(w));
  }

  // Set by the hibernate mod while a space is asleep: { at, count }.
  sleeping(w) {
    return (this.frame?.sleeping ?? shared("hibernate.sleeping"))?.[w.id] ?? null;
  }

  // Ports listening in this space's checkout, published by the live-ports mod. The plug lists them on click.
  ports(w) {
    return (this.frame?.ports ?? shared("live-ports"))?.bySpace?.[w.id] ?? [];
  }

  // Under the name: the branch on the left; ahead/behind and the PR on the right.
  detailLine(w, g, t, tree) {
    const status = this.checkoutStatus(w);
    const branch = this.shownBranch(g);
    const ports = this.ports(w);
    return h_flex()
      .id(`space-detail-${w.id}`)
      .h(20)
      .pl(tree ? TREE_TEXT_STEP : TREE_STEP)
      .gap(6)
      .items_center()
      .text_size(TEXT.label)
      .text_color(t.dim)
      .when(Boolean(branch), (el) =>
        el.child(div().min_w(0).truncate().tooltip(branch).child(branch)),
      )
      // The repo's main folder, as opposed to a linked worktree.
      .when(Boolean(g) && !g.linked, (el) => el.child(Badge("主工作区")))
      .child(div().flex_1())
      .when(w.active && g?.ahead > 0, (el) => el.child(Badge(`\u2191${g.ahead}`)))
      .when(w.active && g?.behind > 0, (el) => el.child(Badge(`\u2193${g.behind}`)))
      // Its note (views/notes.js): the text on hover, a click edits it.
      .when(Boolean(noteOf(w)), (el) =>
        el.child(
          div()
            .id(`space-note-${w.id}`)
            .flex_none()
            .text_color(t.muted)
            .cursor_pointer()
            .hover((s) => s.text_color(t.foreground))
            .tooltip(noteOf(w))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
            .on_click(() => openNote(w))
            .child(Icon("note", 13)),
        ),
      )
      .when(this.showPorts() && ports.length > 0, (el) => el.child(this.portButton(w, t)))
      .when(Boolean(status?.issue), (el) => el.child(this.issueBadge(w, t)))
      .when(Boolean(status?.prs.length), (el) => el.child(this.prBadge(w, t)))
      .when(Boolean(status?.error), (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(TEXT.caption)
            .tooltip(`PR refresh failed: ${status.error}`)
            .child(status.prs.length ? "· stale" : "PR unavailable"),
        ),
      )
      .when(Boolean(this.foldedSummary(w, g)), (el) => el.child(this.foldedSummary(w, g)))
      .when(Boolean(this.sleeping(w)), (el) =>
        el.child(
          h_flex()
            .id(`space-asleep-${w.id}`)
            .flex_none()
            .gap(3)
            .items_center()
            .text_size(TEXT.caption)
            .text_color(t.muted)
            .tooltip(`Asleep · ${this.sleeping(w).count} terminal${this.sleeping(w).count === 1 ? "" : "s"} stopped · Wake from the space menu`)
            .child(Icon("moon", 12))
            .child("Asleep"),
        ),
      );
  }

  // ── Agents inside spaces (views/space-agents.js) ─────────────────────────

  isMain(g) {
    return Boolean(g?.repo) && !g.linked;
  }

  // A repo's row folds its worktrees and agents together; other rows fold their agents.
  agentsHidden(w, g) {
    return this.isMain(g) && this.worktreeCount[g.repo] ? this.reposFolded.has(g.repo) : this.agentsFolded.has(w.id);
  }

  // The spaces a folded row stands for: itself, and a repo's worktrees.
  coveredSpaces(w, g) {
    return [w.id, ...(this.isMain(g) ? (this.worktreeIds[g.repo] ?? []) : [])];
  }

  foldedSummary(w, g) {
    if (!this.frame.inline || !this.agentsHidden(w, g)) return null;
    return this.agents.summary(this.coveredSpaces(w, g), theme());
  }

  hasAgents(w, g) {
    return (this.frame?.inline ?? inlineAgents()) && this.coveredSpaces(w, g).some((id) => this.agents.has(id));
  }

  toggleAgents(w, g, cx) {
    if (this.isMain(g) && this.worktreeCount[g.repo]) {
      if (!this.reposFolded.delete(g.repo)) this.reposFolded.add(g.repo);
      localStorage.setItem("repos.folded", JSON.stringify([...this.reposFolded]));
    } else {
      if (!this.agentsFolded.delete(w.id)) this.agentsFolded.add(w.id);
      localStorage.setItem("spaces.agents-folded", JSON.stringify([...this.agentsFolded]));
    }
    cx.notify();
  }

  // ── Expanded/compact rows and sidebar rendering ──────────────────────────

  row({ w, i, g, tree }, t, inFolder = false) {
    const titleH = tree ? TREE_TITLE_H : TITLE_H;
    const left = this.rowLeft(inFolder);
    const detail = this.hasDetail(w, g);
    if (this.frame.removing?.space === w.id)
      return this.removingRow(shownName(w, g, this.frame.settings), t, left + (tree ? TREE_STEP : 0), titleH + (detail ? 20 : 0)).id(`space-${w.id}`);
    const row = v_flex()
      .relative()
      .id(`space-${w.id}`)
      .pl(left)
      .pr(ROW_PR)
      .flex_none()
      .rounded(8)
      .when(w.active, (el) => el.bg(t.selected))
      .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
      .when(this.pressed === i && this.over !== i, (el) => el.opacity(0.5))
      .on_mouse_down("right", () => this.menu(w))
      .child(this.rowTitle(w, g, tree, t).h(titleH).flex_none())
      .when(detail, (el) => el.child(this.detailLine(w, g, t, Boolean(tree))));
    if (this.pressed !== null && this.over === i && this.pressed !== i)
      row.child(this.dropLine(i, t));
    // The wrapper drives the hover card; the row itself handles dragging.
    const wrap = v_flex()
      .id(`space-wrap-${w.id}`)
      .flex_none()
      .on_mouse_move((e, cx) => {
        if (e.bounds) this.rowBounds[w.id] = e.bounds;
        // Hovered by a scroll, then the pointer moved: the card can come now.
        if (this.hovering === w.id && !this.hoverToken && !this.card) this.scheduleCard(w, cx);
      })
      .on_hover((hovered, cx) => this.hoverRow(w, g, hovered, cx))
      .child(this.withDragging(row, w, i));
    if (!this.frame.inline || this.agentsHidden(w, g) || !this.agents.has(w.id)) return wrap;
    // Agents line up with the space's name: past the avatar, or past a worktree's branch icon.
    return v_flex().id(`space-block-${w.id}`).flex_none().pb(2)
      .child(wrap)
      .children(this.agents.rows(w.id, t, left + (tree ? TREE_TEXT_STEP : TREE_STEP)));
  }

  // ── Hover card: the row's PR, issue and ports (views/card.js) ────────────

  // Rows slide under a still pointer while the list scrolls: those hovers open no card and
  // touch no shared state, so scrolling doesn't redraw the whole window per row passed.
  hoverRow(w, g, hovered, cx) {
    const was = this.hovering;
    if (hovered) this.hovering = w.id;
    else if (this.hovering === w.id) this.hovering = null;
    // Only rows with hover buttons look different when hovered.
    if (was !== this.hovering && (this.isMain(g) || this.hasAgents(w, g))) cx.notify();
    const h = shared(HOVER_KEY) ?? {};
    if (hovered) {
      if (this.card && h.row !== w.id) setShared(HOVER_KEY, { ...h, row: w.id });
      if (this.pointerMoving()) this.scheduleCard(w, cx);
      return;
    }
    this.hoverToken = null;
    if (!this.card) return;
    const leftAt = Date.now();
    if (h.row === w.id) setShared(HOVER_KEY, { ...h, row: null });
    cx.timer.after(CARD_CLOSE_MS, () => {
      const now = shared(HOVER_KEY) ?? {};
      // Keep it only if the pointer entered the card as it left the row.
      // A card flag left over from opening must not pin the window open.
      const onCard = Boolean(now.card) && (now.cardAt ?? 0) >= leftAt - 80;
      if (this.card && !onCard && now.row !== this.card.space) this.closeCard();
    });
  }

  pointerMoving() {
    return Date.now() - (this.pointerAt ?? 0) < 150;
  }

  // The card for the row the pointer rests on, once it has rested CARD_DELAY_MS.
  scheduleCard(w, cx) {
    const token = (this.hoverToken = {});
    cx.timer.after(CARD_DELAY_MS, (cx) => {
      if (this.hoverToken !== token || this.pressed !== null || this.hovering !== w.id) return;
      this.openCard(w);
      this.refreshHovered(w, cx);
    });
  }

  // A row the pointer rests on gets its PR, checks and issue fresh from GitHub (at most every
  // 20s per checkout); the open card follows through shared LIVE_KEY.
  refreshHovered(w, cx) {
    if (!this.settings.pull_request_status) return;
    const folder = spaceFolder(w, panes());
    const started = this.prObserver.refreshNow({ folder, machine: w.machine ?? null }, cx, (entry, ok) => {
      entry = entry && this.checkoutStatus(w);
      setShared(LIVE_KEY, { space: w.id, prs: (entry?.prs ?? []).map(({ body, ...pr }) => pr), issue: entry?.issue ?? null,
        updated: entry?.updated ?? null, loading: false, failed: !ok });
      // Found something a card can show for a row that had nothing: open it while still hovered.
      if (this.hovering === w.id && !this.card) this.openCard(w);
    });
    if (started) setShared(LIVE_KEY, { space: w.id, loading: true, at: Date.now() });
  }

  openCard(w) {
    const status = this.checkoutStatus(w);
    const prs = status?.prs ?? [], issue = status?.issue ?? null;
    const b = this.rowBounds[w.id];
    // Ports open from the plug, not from resting on the row.
    if ((!prs.length && !issue && !noteOf(w)) || !b) return;
    if (this.card?.space === w.id) return;
    this.closeCard();
    // A window, not a popup: it doesn't take the keyboard from the terminal.
    const id = openOverlay({
      mod: "better-sidebar",
      kind: "window",
      width: 340,
      at: { x: b.x + b.width + 8, y: b.y },
      props: {
        view: "card",
        space: w.id,
        folder: spaceFolder(w, panes()),
        machine: w.machine ?? null,
        prs: prs.map(({ body, ...pr }) => pr),
        issue,
        updated: status?.updated ?? null,
      },
    });
    this.card = { id, space: w.id };
    const h = shared(HOVER_KEY) ?? {};
    if (h.row !== w.id || h.overlay !== id) setShared(HOVER_KEY, { ...h, row: w.id, overlay: id });
  }

  // Off unless Mod settings turns Live ports on.
  showPorts() {
    return this.settings?.live_ports === true;
  }

  // Click the plug to list ports. Hover does not open it; a second click closes it.
  portButton(w, t) {
    const open = shared(PORTS_KEY)?.space === w.id;
    return div()
      .id(`space-ports-${w.id}`)
      .flex_none()
      .cursor_pointer()
      .text_color(open ? t.accent : t.muted)
      .hover((s) => s.text_color(open ? t.accent : t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.togglePorts(w, cx);
      })
      .child(Icon("plug", 13));
  }

  togglePorts(w, cx) {
    if (!this.showPorts()) return;
    const open = shared(PORTS_KEY);
    if (open?.space === w.id) {
      this.closePorts();
      cx.notify();
      return;
    }
    this.hoverToken = null;
    this.closePorts();
    this.closeCard();
    const ports = this.ports(w);
    if (!ports.length) return;
    const b = this.rowBounds[w.id];
    const id = openOverlay({
      mod: "better-sidebar",
      kind: "popup",
      width: 340,
      height: Math.min(360, 36 + ports.length * 28),
      ...(b ? { at: { x: b.x + b.width + 8, y: b.y } } : {}),
      props: { view: "card", portsOnly: true, space: w.id },
    });
    setShared(PORTS_KEY, { space: w.id, overlay: id });
    cx.notify();
  }

  closePorts() {
    const open = shared(PORTS_KEY);
    if (!open?.overlay) return;
    closeOverlay(open.overlay);
    setShared(PORTS_KEY, null);
  }

  closeCard() {
    const id = this.card?.id;
    this.card = null;
    if (!id) return;
    closeOverlay(id);
    const h = shared(HOVER_KEY) ?? {};
    if (h.overlay === id) setShared(HOVER_KEY, { row: null, card: false, overlay: null });
  }

  // Where the dragged space would land.
  dropLine(i, t) {
    return div()
      .absolute()
      .left(0)
      .right(0)
      .h(2)
      .bg(t.accent)
      .when(this.pressed < i, (line) => line.bottom(0))
      .when(this.pressed > i, (line) => line.top(0));
  }

  // Press to select or start a drag; spaces only move within their machine.
  withDragging(row, w, i) {
    return row
      .on_mouse_down("left", (e) => {
        this.pressed = i;
        this.pressAt = e?.position ?? null;
        this.over = i;
      })
      .on_mouse_move((_e, cx) => {
        if (this.pressed == null) return;
        const source = spaces()[this.pressed];
        const ok = source && (source.machine ?? null) === (w.machine ?? null);
        const over = ok ? i : null;
        if (this.over === over && this.refused === !ok && !this.target) return;
        this.over = over;
        this.refused = !ok;
        this.target = null;
        if (i !== this.pressed && !this.dragging) {
          this.dragging = true;
          this.hoverToken = null;
          this.closeCard();
        }
        cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        const from = this.pressed;
        const over = this.over;
        if (from != null && over === i && from !== i) {
          const source = spaces()[from];
          run("space.move", { id: source.id, index: i + 1 });
          // Dropped beside a row, it joins that row's folder (or Unfiled).
          const key = this.unitKey?.[source.id];
          const there = this.unitKey?.[w.id];
          if (key && there && key !== there) {
            const { groups, projects } = readGroups();
            const target = groups.find((g) => g.id === projects[there]);
            const group = target ? target.id : null;
            if ((projects[key] ?? null) !== group) {
              // Filing into a row's folder writes that folder's machine; taking it out of a
              // folder writes the machine of the folder it was in, not the space's.
              const owner = groups.find((g) => g.id === projects[key]);
              const m = target ? (target.home ?? null) : (owner?.home ?? (source.machine ?? null));
              fileUnder(key, group, m);
            }
          }
        } else if (from === i && !this.dragging) run("space.select", { id: w.id });
        this.endDrag();
        cx.notify();
      });
  }

  rowTitle(w, g, tree, t) {
    const title = shownName(w, g, this.frame?.settings);
    const hint = g?.linked && w.named && g.branch && g.branch !== title ? title + " · " + g.branch : title;
    const ports = this.ports(w);
    // A port is the title's only cue when there is no detail line; with one, it stays below.
    const portOnTitle = this.showPorts() && ports.length > 0 && !this.hasDetail(w, g);
    return h_flex()
      .gap(LABEL_GAP)
      .items_center()
      .when(Boolean(tree), (el) => el.pl(TREE_STEP))
      .child(this.workspaceIcon(w, g, tree, t))
      .child(
        div().flex_1().min_w(0).truncate().when(!this.dragging, (el) => el.tooltip(hint)).text_color(t.foreground).child(title),
      )
      .when(!tree && Boolean(g) && !g.linked, (el) => el.child(this.repoButtons(w, g, t)))
      .when((Boolean(tree) || !this.isMain(g)) && this.hasAgents(w, g) && (this.hovering === w.id || this.agentsHidden(w, g)), (el) =>
        el.child(this.foldAgentsButton(w, g, t)),
      )
      .when(portOnTitle, (el) => el.child(this.portButton(w, t)));
  }

  foldAgentsButton(w, g, t) {
    const hidden = this.agentsHidden(w, g);
    return div()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
      .child(IconButton({ id: `space-fold-agents-${w.id}`, icon: hidden ? "chevron-right" : "chevron-down",
        label: hidden ? "Show agents" : "Hide agents", iconSize: 13, muted: true, onClick: (cx) => this.toggleAgents(w, g, cx) }).size(22));
  }

  // A repo's row: fold its worktrees, its menu, and a new worktree, shown on hover.
  // A folded repo keeps its chevron visible so its hidden worktrees are findable.
  repoButtons(w, g, t) {
    const kids = this.worktreeCount[g.repo] ?? 0;
    const folded = this.agentsHidden(w, g);
    const agents = this.hasAgents(w, g);
    const hovered = this.hovering === w.id;
    const button = (id, icon, label, onClick) =>
      div()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_mouse_up("left", (_e, cx) => cx.stop_propagation())
        .child(IconButton({ id: `${id}-${w.id}`, icon, label, iconSize: 13, muted: true, onClick }).size(22));
    return h_flex()
      .flex_none()
      .gap(1)
      .items_center()
      .when(kids > 0 || agents, (el) =>
        el.child(
          button("repo-fold", folded ? "chevron-right" : "chevron-down", this.foldLabel(kids, agents, folded), (cx) => this.toggleAgents(w, g, cx)),
        ),
      )
      .when(hovered, el => el.child(button("repo-menu", "ellipsis", "工作区选项", () => this.menu(w))))
      .child(button("new-worktree", "plus", "新建工作区", () =>
        openOverlay({ mod: "new-worktree", kind: "dialog", width: 560, height: 780,
          props: { space: w.id, folder: g.root ?? spaceFolder(w, panes()) } })));
  }

  foldLabel(kids, agents, folded) {
    const what = [kids && `${kids} worktree${kids === 1 ? "" : "s"}`, agents && "agents"].filter(Boolean).join(" and ");
    return folded ? `Show ${what}` : `Hide ${kids && agents ? "worktrees and agents" : kids ? "worktrees" : "agents"}`;
  }

  workspaceIcon(w, g, tree, t) {
    const icon = tree ? Icon("branch", 13).text_color(t.dim) : this.avatar(w, t, g);
    const activity = this.agentsHidden(w, g)
      ? tally(this.agents.view, this.coveredSpaces(w, g))
      : spaceActivity(this.agents.view, w.id);
    return this.badges(h_flex().relative().flex_none().size(18).items_center().justify_center().child(icon), activity, t, true);
  }

  badges(box, { top, working }, t, small = false) {
    const edge = small ? -4 : -1;
    if (top === "blocked") box.child(h_flex().absolute().right(edge).top(edge)
      .size(small ? 10 : 13).rounded_full().items_center().justify_center().bg(t.blocked)
      .text_color(t.chrome).text_size(small ? 9 : 11).font_bold().child("!"));
    else if (top === "done") box.child(div().absolute().right(edge).top(edge)
      .size(small ? 7 : 9).rounded_full().border(1).border_color(t.chrome).bg(t.ansi4 || t.done));
    if (working) box.child(h_flex().absolute().right(edge).bottom(edge).rounded_full().bg(t.chrome)
      .child(Icon("spinner").size(small ? 10 : 13).text_color(t.working).spin(900)));
    return box;
  }

  pinnedBar(t, liveAgents, ids, width = Infinity) {
    if (!Array.isArray(ids) || !ids.length) return null;
    // Keep unavailable machines in storage so reconnecting restores their shortcuts.
    const live = new Map(spaces().map(w => [w.id, w]));
    const pinned = [...new Set(ids)].map(id => live.get(id)).filter(Boolean);
    if (!pinned.length) return null;
    const checkouts = indexCheckouts(pinned, this.renderPanes ?? panes()).bySpace;
    // Use projectOf's machine-aware lookup even when the Agents tab is
    // showing and no workspace list frame exists.
    const style = { settings: this.projectSettings, colors: shared("space.colors") ?? {} };
    const rail = width <= RAIL_WIDTH;
    const moving = !rail && width < 180;
    const bar = rail
      ? v_flex().flex_1().min_h(0).items_center().gap(4).py(5)
      : h_flex().flex_none().max_h(142).flex_wrap().gap(4).px(6).py(5);
    const buttons = pinned.map((w, i) => {
        const g = this.git[checkouts.get(w.id).key];
        const box = h_flex().id(`workspace-pin-${w.id}`).relative().flex_none().size(Math.min(40, width - 6)).rounded(9)
          .when(moving, el => {
            const { x, y } = pinPosition(i, width);
            return el.absolute().left(x).top(y);
          })
          .items_center().justify_center().bg(w.active ? t.selected : t.raised)
          .cursor_pointer().hover(s => s.bg(t.hover))
          .tooltip([shownName(w, g, style.settings), w.machine, w.folder].filter(Boolean).join(" · "))
          .on_click(() => run("space.select", { id: w.id }))
          .on_mouse_down("right", () => this.menu(w))
          .child(this.avatar(w, t, g, style, 28));
        return this.badges(box, spaceActivity(liveAgents, w.id), t);
      });
    if (moving) {
      const h = pinPosition(pinned.length - 1, width).y + 45;
      return v_flex().id("workspace-pins").w_full().min_h(0).overflow_y_scroll()
        .child(div().relative().flex_none().w_full().h(h).children(buttons));
    }
    return bar.id("workspace-pins").w_full().overflow_y_scroll().children(buttons);

  }

  avatar(w, t, g, style = this.frame, size = 18) {
    // A project's chosen emoji or letter tile wins over the automatic image.
    const own = projectOf(w, g, style.settings)?.icon;
    if (own?.kind === "emoji" && own.emoji)
      return h_flex().size(size).flex_none().rounded(5).bg((AVATAR_COLORS[own.color] ?? t.raised) + "33").items_center().justify_center()
        .text_size(size === 18 ? 11 : 18).child(own.emoji);
    if (own?.kind === "letter")
      return h_flex().size(size).flex_none().rounded(5).bg(AVATAR_COLORS[own.color] ?? t.accent).items_center().justify_center()
        .text_size(size === 18 ? TEXT.avatar : 17).font_bold().text_color("#ffffff").child([...shownName(w, g, style.settings)][0]?.toUpperCase() ?? "?");
    const icon = g?.repo && (pickedIcon(w.machine, repoRoot(g)) ?? this.repoIcons[g.repo]);
    if (icon) return image(icon).size(size).flex_none().rounded(5);
    const color = style.colors[w.id] ?? "ansi6";
    const fill = color.startsWith("#") ? color : (AVATAR_COLORS[color] ?? t[color]);
    return h_flex()
      .size(size)
      .flex_none()
      .rounded(5)
      .bg(fill)
      .items_center()
      .justify_center()
      .text_size(size === 18 ? TEXT.avatar : 17)
      .font_bold()
      .text_color("#ffffff")
      .child([...w.name][0]?.toUpperCase() ?? "?");
  }

  compact(row, t) {
    const { w, i } = row;
    if (this.frame.removing?.space === w.id)
      return h_flex().h(26).items_center().justify_center().tooltip(shownName(w, row.g, this.frame.settings) + " 正在删除…")
        .child(Icon("spinner", 14).text_color(t.working).spin(900));
    const { working, blocked, top } = tally(this.agents.view, this.rowIds(row));
    const badge = this.prBadge(w, t, true);
    return h_flex()
      .id(`space-${w.id}`)
      .h(26)
      .flex_none()
      .justify_center()
      .gap(badge && working ? 2 : 4)
      .when(w.active, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("right", () => this.menu(w))
      .on_click(() => run("space.select", { id: w.id }))
      .child(
        div()
          .text_color(w.active ? t.foreground : t.muted)
          .child(String(i + 1)),
      )
      .when(Boolean(badge), (el) => el.child(badge))
      .when(working > 0, el => el.child(statusMark(t, "working")))
      .when(blocked > 0 || (!badge && !working), el => el.child(div().text_color(tone(t, top)).child(glyph(top))));
  }

  // Share avatar colors with Herdr's own space menus. Do this during data
  // synchronization, never render: setShared itself schedules a redraw.
  updateColors(sp) {
    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const ids = new Set(sp.map((p) => p.id));
    for (const id of this.shown) if (!ids.has(id)) this.shown.delete(id);
    for (const id of Object.keys(this.born)) if (!ids.has(id)) delete this.born[id];
    const kept = Object.fromEntries(
      Object.entries(shared("space.colors") ?? {}).filter(([id]) => ids.has(id)),
    );
    let changed = Object.keys(kept).length !== Object.keys(shared("space.colors") ?? {}).length;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      const uses = (c) => Object.values(kept).filter((v) => v === c).length;
      kept[p.id] = palette.reduce((best, c) => (uses(c) < uses(best) ? c : best));
      changed = true;
    }
    if (changed) setShared("space.colors", kept);
  }

  render(_cx, live) {
    const spaceList = spaces();
    const paneList = this.renderPanes ?? (this.renderPanes = panes());
    const groups = readGroups();
    const removing = shared("better-changes.removing");
    this.frame = {
      removing: removing?.until > Date.now() ? removing : null,
      removed: shared("better-sidebar.worktree-removed"),
      spaceList, groups, machineList: machines(), checkouts: indexCheckouts(spaceList, paneList).bySpace,
      settings: this.projectSettings, sleeping: shared("hibernate.sleeping") ?? {}, ports: shared("live-ports") ?? {},
      inline: true, colors: shared("space.colors") ?? {},
    };
    try {
      return this.renderFrame(spaceList, groups, live);
    } finally {
      this.frame = null;
    }
  }

  renderFrame(spaceList, groups, live) {
    const hover = shared(HOVER_KEY) ?? {};
    if (this.card && hover.overlay !== this.card.id) this.card = null;
    const t = theme();
    const zoom = settings().zoom || 1;
    const layoutWidth = this.widthWin == null ? findNode(layout(), "sidebar")?.size?.px : undefined;
    const { collapsed: narrow, contentH, viewH } = readScroll(this, zoom, layoutWidth);
    // The combined sidebar fades the full list away. Only a standalone list needs a rail.
    const collapsed = !live && narrow;
    this.agents.refresh(spaceList, live);
    const rows = this.grouped(t, collapsed);
    const saved = shared("orca.projects") ?? [];
    if (!collapsed) for (const folder of saved) {
      if (spaceList.some(w => !w.machine && (pathKey(w.folder) === pathKey(folder) || pathKey(this.frame.checkouts.get(w.id)?.folder) === pathKey(folder)))) continue;
      rows.push(h_flex().id("saved-" + folder).h(34).px(8).gap(6).items_center()
        .child(Icon("folder", 14).text_color(t.dim))
        .child(div().flex_1().truncate().cursor_pointer().tooltip(folder)
          .on_click(() => run("space.new", { folder })).child(folder.split("/").pop()))
        .child(IconButton({ id: "forget-" + folder, icon: "x", label: "Remove from sidebar",
          onClick: () => setShared("orca.projects", saved.filter(p => p !== folder)) })));
    }
    this.scrollToActive(spaceList, viewH, zoom);
    this.clampScroll(contentH, viewH);
    const scrollbar = thumbGeometry(this.offset, contentH, viewH);
    // agent.next / agent.prev follow this list's space order, Agents panel or not.
    setAgentOrder(this.agents.order(this.navOrder(groups)));
    return v_flex()
      .id("better-sidebar-root")
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .text_size(TEXT.body)
      .on_size_change((size, cx) => {
        this.widthWin = size.width;
        if (!live && collapsed !== (size.width / (settings().zoom || 1) < 160)) cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        if (this.pressed == null && !this.dragging) return;
        this.endDrag();
        cx.notify();
      })
      .when(this.pressed != null, (el) => el.on_window_mouse_move((event, cx) => {
        if (event.pressed_button !== "left") {
          this.endDrag();
          cx.notify();
          return;
        }
        if (!this.dragging && this.pressAt && event.position) {
          const moved = Math.abs(event.position.x - this.pressAt.x) + Math.abs(event.position.y - this.pressAt.y);
          if (moved >= 4) {
            this.dragging = true;
            this.hoverToken = null;
            this.closeCard();
            cx.notify();
          }
        }
      }))
      .child(
        h_flex()
          .h(31)
          .pl(16)
          .pr(10)
          .items_center()
          .justify_between()
          .text_size(TEXT.label)
          .text_color(t.dim)
          .when(!collapsed, (el) => el.child("项目"))
          .child(
            h_flex()
              .gap(2)
              .items_center()
              .child(
                IconButton({
                  id: "space-new",
                  icon: "plus",
                  label: "添加项目",
                  iconSize: 14,
                  muted: true,
                  onClick: () => run("mod.open", { name: "new-project" }),
                }),
              ),
          ),
      )
      .child(
        v_flex()
          .flex_1()
          .min_h(0)
          .id("spaces-list")
          .relative()
          .overflow_hidden()
          .on_size_change((size, cx) => {
            if (size.height === this.viewHWin) return;
            this.viewHWin = size.height;
            cx.notify();
          })
          .on_scroll_wheel((event, cx) => {
            const zoom = settings().zoom || 1;
            this.scrollTo(this.offset - wheelScriptDelta(event.delta.y, zoom), zoom, cx);
          })
          .on_mouse_move(() => {
            this.pointerAt = Date.now();
          })
          .when(Boolean(this.scrollDrag), (el) => el
            .on_window_mouse_move((event, cx) => {
              const drag = this.scrollDrag;
              if (!drag || event.pressed_button !== "left") return this.endScrollDrag(cx);
              const zoom = settings().zoom || 1;
              this.scrollTo(dragOffset(drag, event.position.y, drag.scale, zoom), zoom, cx);
            })
            .on_window_mouse_up("left", (_event, cx) => this.endScrollDrag(cx)))
          .child(
            v_flex()
              .id("spaces-content")
              .absolute()
              .left(0)
              .right(0)
              .top(-this.offset)
              .px(8)
              .pb(14)
              .on_size_change((size, cx) => {
                if (size.height === this.contentHWin) return;
                this.contentHWin = size.height;
                cx.notify();
              })
              .children(rows),
          )
          .when(Boolean(scrollbar), (el) => el.child(this.thumb(scrollbar, t))),
      )
      .when(this.dragging && !collapsed, (el) => el.child(this.dragZones(t)));
  }
}
