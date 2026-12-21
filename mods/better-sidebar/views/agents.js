// Adapted from Herdr's shipped agents mod, with grouping by main space and by
// name prefix. Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// A viewed done agent stays in Done until left.

import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
  openOverlay,
  terminals,
  panes,
  focused,
  spaces,
  run,
  theme,
  shared,
  setShared,
  setAgentOrder,
  window,
  layout,
  settings,
  checking,
} from "herdr";
import { dismissHoverCard } from "./card.js";
import { findNode, hasSpacesView } from "./find-node.js";
import { SIZE, TEXT, Icon, IconButton, GroupHeader, Menu, MenuLabel, MenuOption, MachineTag } from "./ui.js";
import { clampOffset, rowWindow, thumbGeometry } from "./row-window.js";
import { renderBatch } from "./render-batch.js";
import { agentTrees, applyAdopted, terminalMachine, foreignMachine, subAgentTooltip, subMachineTooltip } from "./agent-tree.js";
import {
  sharedMachine,
  singleWorkspaceEntry,
  groupWorkspacesAtEnd,
  workspaceEntries,
  gatherSectionEntries,
  workspaceAgents,
  readWorkspaceFolds,
  writeWorkspaceFolds,
  workspaceRowDetail,
} from "./agent-workspaces.js";
import { agentTitleContext, agentTooltip, cleanTitle, resolveAgentTitle } from "./agent-title.js";
import {
  GROUP_KEY,
  NAME_KEY,
  folderEntries,
  folderColor,
  resolveFolderColor,
  folderTint,
  stackedPrograms,
  readFolds,
  writeFolds,
  stripFolder,
} from "./agent-folders.js";
import {
  RANK,
  SECTION,
  SLEEP_SECTION,
  DEFAULT_SLEEP_AFTER_MS,
  derivedStatus,
  mostUrgent,
  agentSectionRank,
  groupRank,
  idleSinceMs,
  positiveMs,
  readSectionFolds,
  writeSectionFolds,
  initialSectionFolds,
  sectionCount,
} from "./agent-sleep.js";
import { loadSidebarSettings, sleepAfterFrom } from "./sidebar-settings.js";

export { RANK };

export function renameSession(address, cx) {
  cx.stop_propagation();
  dismissHoverCard();
  openOverlay({ mod: "my-menu", kind: "dialog", width: 400, height: 174,
    props: { tab: "session-name", target: { terminal: address } } });
}

export const ADOPT_KEY = "better-sidebar.adopted";

export const agentTreeForRender = renderBatch(() => {
  const names = shared("better-sidebar.session-names");
  const raw = terminals().map(t => names?.[t.address] ? { ...t, name: names[t.address] } : t);
  const paneOf = new Map(panes().filter(p => p.terminal).map(p => [p.terminal, p.pane]));
  const shown = new Set(paneOf.keys());
  const all = applyAdopted(raw, shared(ADOPT_KEY), shown);
  return { all, tree: agentTrees(all), names, paneOf };
});

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = (currentLayout) => (findNode(currentLayout, "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = findNode(layout(), "sidebar")?.size?.px;
  const collapsed = (width ?? Infinity) < 160;
  if (!collapsed) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !collapsed);
  run("layout.resize", {
    id: "sidebar",
    px: collapsed ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44,
  });
}

// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
export const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "parent", label: "Grouped by main space", icon: "git-branch" },
  { id: "prefix", label: "Grouped by prefix", icon: "tag" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working", 0: "sleep" };
// One folder choice: the full path, the folder's own name, or none. Not both.
const folderGroupMode = () =>
  shared(NAME_KEY) === true ? "name" : shared(GROUP_KEY) === false ? "off" : "path";
const groupsFolders = () => folderGroupMode() !== "off";
const groupsFolderNames = () => folderGroupMode() === "name";

function setFolderGroup(mode) {
  setShared(GROUP_KEY, mode !== "off");
  setShared(NAME_KEY, mode === "name");
}

// PR-12, INS-4 and PLAT-work, also after a folder such as feature/INS-4: capitals
// need nothing more, while lower case needs a number so herdr-mods is no prefix.
const PREFIX = /(?:^|\/)(?:([A-Z][A-Z0-9]*)-\S|([A-Za-z][A-Za-z0-9]*)-\d)/;
export function namePrefix(...names) {
  for (const name of names) {
    const match = PREFIX.exec(name ?? "");
    if (match) return (match[1] ?? match[2]).toUpperCase();
  }
  return null;
}

// How `sort` gathers agents: a group's key and heading. Null keeps priority's sections.
function grouping(sort, tabName, spaceName) {
  if (sort === "grouped") return (a) => ({ id: `sp-${a.space}`, label: spaceName(a) });
  if (sort === "parent") {
    const parents = shared("better-sidebar.space-parents") ?? {};
    return (a) => {
      const parent = parents[a.space];
      return parent
        ? { id: `repo-${parent.key}`, label: spaceName(a, parent.label) }
        : { id: `sp-${a.space}`, label: spaceName(a) };
    };
  }
  if (sort === "prefix")
    return (a) => {
      const prefix = namePrefix(a.space_name, tabName(a));
      return prefix
        ? { id: `prefix-${prefix}`, label: `${prefix}-` }
        : { id: "prefix-none", label: "No prefix" };
    };
  return null;
}

export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
export function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint
    ? svg(p.icon).size(size).flex_none().text_color(color)
    : image(p.icon).w(size).h(size).flex_none();
}

// A row reads "space · detail". Use the tab number when otherwise identical
// space labels would have no detail to tell their tabs apart.
function agentDetails(list, titles, titleContext, spaceName) {
  const details = new Map();
  const missing = new Map();
  for (const a of list) {
    const title = titles.get(a.address);
    details.set(a.address, title);
    if (!title) {
      const name = spaceName(a);
      missing.set(name, (missing.get(name) ?? 0) + 1);
    }
  }
  for (const a of list) {
    if (!details.get(a.address) && missing.get(spaceName(a)) > 1) {
      const { tabName = a.tab_name, tabNumber } = titleContext(a);
      details.set(a.address, tabNumber ?? (/^\d+$/.test(tabName) ? tabName : null));
    }
  }
  return details;
}

// Same group next to each other, so the list reads, and next-agent keys move, in order.
function gatherGroups(list, groupOf, sortId) {
  const gathered = new Map();
  for (const a of list) {
    const { id } = groupOf(a);
    gathered.set(id, [...(gathered.get(id) ?? []), a]);
  }
  const ids = [...gathered.keys()];
  if (sortId === "prefix")
    ids.sort((x, y) => (x === "prefix-none") - (y === "prefix-none") || x.localeCompare(y));
  return ids.flatMap((id) => gathered.get(id));
}

// An agent's status mark; compact: a ! for blocked where a header already says "Needs you".
export function statusSlot(t, status, compact = false) {
  return h_flex().flex_none().items_center().justify_center()
    .when(compact || status !== "blocked", (el) => el.w(14))
    .child(statusMark(t, status, compact));
}

export function statusMark(t, status, compact = false) {
  const a = { status };
  const color = t[a.status] ?? t.dim;
  if (a.status === "working")
    return Icon("spinner").size(12).mx(1).flex_none().text_color(t.working).spin(900);
  if (a.status === "blocked" && compact)
    return div()
      .size(14)
      .flex_none()
      .rounded(4)
      .bg(t.blocked + "26")
      .text_size(TEXT.avatar)
      .font_bold()
      .text_color(t.blocked)
      .flex()
      .items_center()
      .justify_center()
      .child("!");
  if (a.status === "blocked")
    return div()
      .flex_none()
      .px(6)
      .h(18)
      .rounded(5)
      .bg(t.blocked + "26")
      .text_size(TEXT.avatar)
      .font_semibold()
      .text_color(t.blocked)
      .flex()
      .items_center()
      .child("Needs you");
  // Sleep: a dim moon, in the same slot as the idle ring (7px + 3px margins).
  if (a.status === "sleep") return Icon("moon", 11).text_color(t.dim).mx(1);
  // Idle: a ring; done: a dot.
  if (a.status === "idle")
    return div()
      .size(7)
      .mx(3)
      .flex_none()
      .rounded(4)
      .border(1.5)
      .border_color(t.idle ?? t.dim);
  return div()
    .size(7)
    .mx(3)
    .flex_none()
    .rounded(4)
    .bg(a.status === "done" ? color : t.dim + "00");
}

export class Agents {
  init(_props, cx) {
    this.sortOpen = false;
    this.sortFocus = cx.focus_handle();
    // Sleep starts folded. Opening it is remembered; other sections still reset each session.
    this.sectionFolds = readSectionFolds(localStorage);
    this.folded = initialSectionFolds(this.sectionFolds);
    this.offset = 0;
    this.viewport = 0;
    this.sleepAfterMs = DEFAULT_SLEEP_AFTER_MS;
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    this.folderFolds = readFolds(localStorage);
    // Workspace groups inside a section: folded keys, open by default.
    this.workspaceFolds = readWorkspaceFolds(localStorage);
    if (!checking()) {
      this.loadSleepAfter(cx);
      // Also the moment an Idle row crosses the sleep threshold.
      cx.timer.every(30000, (cx) => cx.notify());
    }
  }

  loadSleepAfter(cx) {
    cx.spawn(async (cx) => {
      const { settings } = await loadSidebarSettings();
      const next = sleepAfterFrom(settings);
      if (next === this.sleepAfterMs) return;
      this.sleepAfterMs = next;
      cx.notify();
    });
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now, tabChangedAt) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      const seen = this.changed[a.address];
      if (seen?.s === s) continue;
      // First sight: the tab knows when it last changed, better than "now" on an old core
      // that omits `since`. A later change is this moment.
      const at = seen ? now : (positiveMs(tabChangedAt?.get(a.tab)) ?? now);
      this.changed[a.address] = { s, at };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed))
      if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  setPins(pins) {
    this.pins = pins;
    localStorage.setItem("pins", JSON.stringify(pins));
  }

  // Drops pins of agents that ended. Only for machines the list has heard from:
  // right after a start, or while a machine connects, its agents aren't listed yet.
  prunePins(all) {
    const machine = (addr) => (addr.includes("/") ? addr.split("/")[0] : "");
    const heard = new Set(all.map((k) => machine(k.address)));
    const live = new Set(all.filter((k) => k.state === "live").map((k) => k.address));
    const kept = this.pins.filter((p) => !heard.has(machine(p)) || live.has(p));
    if (kept.length !== this.pins.length) this.setPins(kept);
  }

  since(a) {
    return idleSinceMs(a.since, this.changed[a.address]?.at, this.tabChangedAt?.get(a.tab)) ?? 0;
  }

  // Looking at a done agent makes it idle; it stays with Done until you leave
  // it rather than drop away under you. Any other change moves it at once.
  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    // Arriving, or any change but done turning idle, sets what it was.
    if (!same || cur.status !== "idle")
      this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  heldInDone(a) {
    return a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
  }

  childStatuses(a) {
    return (this.tree?.(a.address) ?? []).map((s) => kidStatus(s.t, this.listed));
  }

  // Idle long enough is sleep, unless it is focused, held in Done, or parenting
  // a working/blocked child. The section rank still lifts for that child.
  displayStatus(a) {
    return derivedStatus({
      status: a.status,
      focused: a.focused,
      heldInDone: this.heldInDone(a),
      childStatuses: this.childStatuses(a),
      since: a.since,
      changedAt: this.changed[a.address]?.at,
      tabChangedAt: this.tabChangedAt?.get(a.tab),
      now: this.now,
      sleepAfterMs: this.sleepAfterMs ?? DEFAULT_SLEEP_AFTER_MS,
    });
  }

  rank(a) {
    return agentSectionRank({
      status: a.status,
      focused: a.focused,
      heldInDone: this.heldInDone(a),
      childStatuses: this.childStatuses(a),
      since: a.since,
      changedAt: this.changed[a.address]?.at,
      tabChangedAt: this.tabChangedAt?.get(a.tab),
      now: this.now,
      sleepAfterMs: this.sleepAfterMs ?? DEFAULT_SLEEP_AFTER_MS,
    });
  }

  folderGroupOption(mode, label) {
    return MenuOption({
      id: mode === "path" ? "sort-group-folders" : "sort-group-folder-names",
      label,
      inset: true,
      selected: folderGroupMode() === mode,
      onClick: (cx) => {
        setShared("agents.sort", "priority");
        setFolderGroup(folderGroupMode() === mode ? "off" : mode);
        cx.notify();
      },
    });
  }

  sortOptions() {
    const on = sortOf().id;
    const rows = [];
    for (const s of SORTS) {
      rows.push(
        MenuOption({
          id: `sort-${s.id}`,
          icon: s.icon,
          label: s.label,
          selected: s.id === on,
          onClick: (cx) => {
            setShared("agents.sort", s.id);
            // Priority opens its folder choices. Any other sort is the whole choice.
            this.sortOpen = s.id === "priority" && on !== "priority";
            cx.notify();
          },
        }),
      );
      if (s.id === "priority" && on === "priority") {
        rows.push(this.folderGroupOption("path", "Group by path"));
        rows.push(this.folderGroupOption("name", "Group by folder name"));
      }
    }
    return rows;
  }

  renderSortMenu(sort) {
    return Menu({
      id: "ag-sort-menu",
      open: this.sortOpen,
      focus: this.sortFocus,
      onOpenChange: (open, cx) => {
        this.sortOpen = open;
        cx.notify();
      },
      trigger: IconButton({
        id: "ag-sort",
        icon: sort.icon,
        label: `Sort agents: ${sort.label}`,
        iconSize: 14,
        muted: true,
      }),
      children: [MenuLabel("Sort agents"), ...this.sortOptions()],
    });
  }

  // A sub-agent kept as a pane is focused there; one without a pane is peeked.
  peek(addr) {
    const pane = this.paneOf?.get(addr);
    if (pane) run("pane.focus", { pane });
    else run("terminal.peek", { terminal: addr });
  }

  subRow(t, s, shown, compact, nested = false, workspaceMachine = null, extra = 0) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    const foreign = foreignMachine(k.address, workspaceMachine);
    return h_flex()
      .id(`sub-${k.address}`)
      .pl((nested ? 55 : 39) + extra)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("right", (_e, cx) => renameSession(k.address, cx))
      .on_click(() => this.peek(k.address))
      .children(
        s.lines.map((l) =>
          div()
            .self_start()
            .mt(-4)
            .w(9)
            .h(17)
            .mr(4)
            .flex_none()
            .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
            .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)),
        ),
      )
      .when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_color(on || st === "blocked" ? t.foreground : t.muted)
          .child(k.name || k.template || k.program?.name || k.address),
      )
      .tooltip(subAgentTooltip(k, foreign))
      .when(Boolean(foreign), (el) => el.child(div().flex_none().ml(5).child(MachineTag(foreign, subMachineTooltip(foreign)))))
      .when(Boolean(k.name || k.template || k.program?.name), (el) => el.child(
        div().flex_none().ml(5).text_size(11).text_color(t.dim).child(k.address.split("/").pop())))
      .child(statusSlot(t, st, compact).ml(5));
  }

  status(t, a, compact = false) {
    return statusMark(t, a.status, compact);
  }

  render() {
    const t = theme();
    const currentLayout = layout();
    const view = this.readView(narrow(currentLayout));
    // A spaces list in the layout owns agent order (views/spaces.js).
    if (!hasSpacesView(currentLayout)) setAgentOrder(view.list.map((a) => a.address));
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(TEXT.body)
      // The port card is another window; leaving a space row into this list
      // often gets no hover-out, so the card would stay up. Entering here closes it.
      .on_hover((on) => { if (on) dismissHoverCard(); })
      .when(!view.collapsed, (el) => el.child(this.heading(view.sort, t)))
      .when(view.list.length === 0 && !view.collapsed, (el) => el.child(this.emptyMessage(t)))
      .child(this.renderList(view, t))
      .when(view.collapsed, (el) => el.child(this.expandRow(t)));
  }

  renderList(view, t) {
    const rows = this.listRows(view, t);
    const visible = rowWindow(rows, this.viewport, this.offset);
    this.offset = visible.offset;
    this.listHeight = visible.height;
    const scrollbar = thumbGeometry(this.offset, this.listHeight, this.viewport);
    return div()
      .id("ag-list")
      .flex_1()
      .min_h(0)
      .relative()
      .overflow_hidden()
      .on_size_change(({ height }, cx) => {
        const viewport = height / (settings().zoom || 1);
        if (viewport === this.viewport) return;
        this.viewport = viewport;
        cx.notify();
      })
      .on_scroll_wheel((event, cx) => this.scrollTo(this.offset - event.delta.y / (settings().zoom || 1), cx))
      .when(Boolean(this.scrollDrag), (el) => el
        .on_window_mouse_move((event, cx) => {
          if (!this.scrollDrag || event.pressed_button !== "left") return this.endScrollDrag(cx);
          const { y, scale, from } = this.scrollDrag;
          this.scrollTo(from + (event.position.y - y) * scale, cx);
        })
        .on_window_mouse_up("left", (_event, cx) => this.endScrollDrag(cx)))
      .child(v_flex().absolute().left(0).right(0).top(visible.top - this.offset)
        .px(view.collapsed ? 0 : 8)
        .children(rows.slice(visible.start, visible.end).map((row) => row.draw())))
      .when(Boolean(scrollbar), (el) => el.child(this.scrollbar(scrollbar, t)));
  }

  scrollTo(offset, cx) {
    const next = clampOffset(offset, this.listHeight, this.viewport);
    if (next === this.offset) return;
    this.offset = next;
    this.hovered = null;
    cx.notify();
  }

  endScrollDrag(cx) {
    if (!this.scrollDrag) return;
    this.scrollDrag = null;
    cx.notify();
  }

  scrollbar({ size, top, scale }, t) {
    return div().id("ag-scrollbar").absolute().right(2).top(0).bottom(0).w(8)
      .on_mouse_down("left", (event, cx) => {
        if (event.local_position == null) return;
        const zoom = settings().zoom || 1;
        const y = event.local_position.y / zoom;
        if (y < top || y >= top + size) {
          this.scrollTo(this.offset + (y < top ? -this.viewport : this.viewport), cx);
          return;
        }
        this.scrollDrag = { y: event.position.y, from: this.offset, scale: scale / zoom };
        cx.notify();
      })
      .child(div().absolute().right(0).top(top).w(6).h(size).rounded(3).bg(t.dim + "66"));
  }

  // ── What to show ──────────────────────────────────────────────────────────

  // Everything one render needs: the agents in order, in their groups.
  readView(collapsed) {
    const sort = sortOf();
    const { all, tree, names } = agentTreeForRender("agents");
    const now = Date.now();
    this.now = now;
    const listedAgents = agents();
    this.listed = new Map(listedAgents.map((a) => [a.address, a.status]));
    this.paneOf = new Map(listedAgents.map((a) => [a.address, a.pane]));
    const tabChangedAt = new Map();
    for (const sp of spaces()) for (const tab of sp.tabs ?? []) tabChangedAt.set(tab.id, tab.changed_at);
    this.tabChangedAt = tabChangedAt;
    this.track(listedAgents, now, tabChangedAt);
    this.hold(listedAgents);
    this.prunePins(all);
    // A sub-agent with a pane shows nested under its listed parent, not twice. The rail has no nesting.
    const byAddress = new Map(all.map((terminal) => [terminal.address, terminal]));
    const isTopLevel = (a) => !this.listed.has(byAddress.get(a.address)?.parent);
    const topLevel = listedAgents.filter(isTopLevel);
    const unordered = collapsed
      ? listedAgents
      : listedAgents.filter((a) => this.pins.includes(a.address) || isTopLevel(a));

    const byPriority = sort.id === "priority";
    this.tree = tree;
    const urgency = this.urgencies(unordered, tree);
    const ordered = byPriority ? this.byUrgency(unordered, urgency) : unordered;
    const pinned = this.pins.map((p) => ordered.find((a) => a.address === p)).filter(Boolean);
    const unpinned = ordered.filter((a) => !this.pins.includes(a.address));

    const folderPaths = shared("better-sidebar.space-folder-paths") ?? {};
    const titleContext = agentTitleContext(spaces(), byAddress, topLevel, folderPaths);
    const spaceName = (agent, name = agent.space_name || "") => {
      const path = folderPaths[agent.space];
      return path && name ? `${path}/${name}` : name;
    };
    const spaceMachines = new Map(spaces().map((sp) => [sp.id, sp.machine ?? null]));
    const workspaceMachineOf = (agent) => spaceMachines.get(agent.space) ?? null;
    const prefixTitle = (a) => {
      const { tabName = a.tab_name, argv } = titleContext(a);
      if (tabName && tabName !== a.program?.name) return tabName;
      return cleanTitle(a.title, { program: a.program, spaceName: a.space_name, argv }) ?? tabName;
    };
    const groupOf = grouping(sort.id, prefixTitle, spaceName);
    const rest = groupOf ? gatherGroups(unpinned, groupOf, sort.id) : unpinned;
    const groups = this.makeGroups(pinned, rest, groupOf, byPriority, urgency);
    const labelFor = (a, folder = null, tag = null) => {
      const namesSpace = sort.id !== "grouped" || this.pins.includes(a.address);
      if (!namesSpace) return "";
      return stripFolder(spaceName(a, a.space_name || ""), folder, tag) || "";
    };
    if (byPriority && !collapsed && groupsFolders()) {
      for (const group of groups) {
        if (group.id === "pinned") {
          group.workspaceEntries = workspaceEntries(group.members, (a) => labelFor(a));
          continue;
        }
        const foldedEntries = folderEntries(
          group.members,
          group.id,
          folderPaths,
          (a) => this.since(a),
          this.folderFolds,
          groupsFolderNames(),
        );
        for (const entry of foldedEntries) {
          if (entry.kind !== "folder") continue;
          const tag = entry.byName ? entry.path : null;
          const folderOf = (a) => (entry.byName ? (folderPaths[a.space] ?? entry.path) : entry.path);
          entry.workspaceEntries = groupWorkspacesAtEnd(workspaceEntries(entry.members, (a) => labelFor(a, folderOf(a), tag)));
          entry.members = workspaceAgents(entry.workspaceEntries);
        }
        group.entries = gatherSectionEntries(foldedEntries, (a) => labelFor(a));
      }
    } else if (!collapsed) {
      for (const group of groups) {
        group.workspaceEntries = workspaceEntries(group.members, (a) => labelFor(a));
      }
    }
    // Folder and workspace rows pull their members together: the list, and next-agent keys, follow what is drawn.
    const list = groups.flatMap((g) =>
      g.entries
        ? workspaceAgents(g.entries)
        : g.workspaceEntries
          ? workspaceAgents(g.workspaceEntries)
          : g.members,
    );
    const titles = new Map(list.map((a) => [a.address, names?.[a.address] || resolveAgentTitle(a, titleContext(a))]));
    return {
      sort,
      tree,
      now,
      byPriority,
      collapsed,
      shown: focused()?.agent,
      list,
      titleContext,
      spaceName,
      workspaceMachineOf,
      details: agentDetails(list, titles, titleContext, spaceName),
      groups,
      folderPaths,
      folderGroups: shared("better-sidebar.groups")?.groups,
    };
  }

  // An agent's urgency is its own (sleep included) or a working/blocked child's.
  urgencies(list, tree) {
    this.tree = tree;
    return new Map(list.map((a) => [a.address, this.rank(a)]));
  }

  byUrgency(list, urgency) {
    const rankOf = (a) => urgency.get(a.address);
    return [...list].sort(
      (x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq,
    );
  }

  // Groups in list order: spaces (grouped) or priority sections. Agents of a
  // space are next to each other in agents(), so neighbours make a group.
  makeGroups(pinned, rest, groupOf, byPriority, urgency) {
    const groups = pinned.length
      ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }]
      : [];
    for (const a of rest) {
      const rank = groupRank(urgency, a.address);
      const group = groupOf ? groupOf(a) : { id: `sec-${rank}`, label: SECTION[rank] };
      if (groups.at(-1)?.id === group.id) groups.at(-1).members.push(a);
      else
        groups.push({ ...group, status: byPriority ? SECTION_STATUS[rank] : null, members: [a] });
    }
    return groups;
  }

  toggleFolderFold(entry, cx) {
    this.folderFolds = { ...this.folderFolds, [entry.key]: !entry.folded };
    writeFolds(localStorage, this.folderFolds);
    cx.notify();
  }

  toggleFold(id, cx) {
    if (!this.folded.delete(id)) this.folded.add(id);
    if (id === SLEEP_SECTION) {
      this.sectionFolds = { ...this.sectionFolds, [SLEEP_SECTION]: this.folded.has(id) };
      writeSectionFolds(localStorage, this.sectionFolds);
    }
    cx.notify();
  }

  // ── Drawing ───────────────────────────────────────────────────────────────

  heading(sort, t) {
    return h_flex()
      .px(16)
      .h(41)
      .pt(14)
      .pb(5)
      .flex_none()
      .items_center()
      .justify_between()
      .child(div().text_size(TEXT.label).font_medium().text_color(t.dim).child("Agents"))
      .child(this.renderSortMenu(sort));
  }

  emptyMessage(t) {
    return div()
      .px(16)
      .py(8)
      .text_size(TEXT.small)
      .text_color(t.dim)
      .child(
        "No active agents. Running agents appear here when they report status; agents inside tmux may not.",
      );
  }

  // Under the compact rail, the way back to the full sidebar.
  expandRow(t) {
    return h_flex()
      .h(28)
      .items_center()
      .justify_center()
      .child(
        div()
          .id("collapse")
          .text_size(TEXT.body)
          .text_color(t.dim)
          .hover((s) => s.text_color(t.foreground))
          .on_click(toggleSidebar)
          .child("»"),
      );
  }

  toggleWorkspaceFold(key, cx) {
    if (!this.workspaceFolds.delete(key)) this.workspaceFolds.add(key);
    writeWorkspaceFolds(localStorage, this.workspaceFolds);
    cx.notify();
  }

  listRows(view, t) {
    if (view.collapsed) return view.list.map((agent, index) => ({ height: 26, draw: () => this.railRow(agent, index, t) }));
    const rows = [];
    for (const [index, group] of view.groups.entries()) {
      rows.push({ height: SIZE.group + (index > 0 ? 6 : 0), draw: () => this.groupHeader(group, index, view, t) });
      if (this.folded.has(group.id)) continue;
      const pushRow = (height, topGap, draw) => {
        rows.push({
          height: height + topGap,
          draw: topGap ? () => div().flex_none().pt(topGap).child(draw()) : draw,
        });
      };
      const agentRows = (agent, folder, tag = null, detailOnly = false, extra = 0, hideMachine = false, topGap = 0) => {
        const subs = view.tree(agent.address);
        pushRow(30, topGap, () => this.agentRow(agent, subs, view, t, folder, tag, detailOnly, extra, hideMachine));
        if (this.folded.has(agent.address)) return;
        for (const sub of subs)
          rows.push({ height: 26, draw: () => this.subRow(t, sub, view.shown, view.byPriority, Boolean(folder), view.workspaceMachineOf(agent), extra) });
      };
      // Same workspace, same prefix: gather those rows under one workspace line,
      // so each row keeps only the part that tells it apart.
      const drawEntries = (entries, folderOf, tag, keyPrefix) => {
        let previousExpanded = false;
        for (const [i, entry] of entries.entries()) {
          const topGap = i > 0 && (entry.kind !== "agent" || previousExpanded) ? 4 : 0;
          if (entry.kind === "agent") {
            previousExpanded = false;
            agentRows(entry.agent, folderOf(entry.agent), tag, false, 0, false, topGap);
            continue;
          }
          if (entry.kind === "folder") {
            previousExpanded = !entry.folded;
            const sole = singleWorkspaceEntry(entry.workspaceEntries);
            const shared = sole && sharedMachine(sole.members, (a) => terminalMachine(a.address));
            pushRow(30, topGap, () => this.folderRow(entry, group, view, t, sole, shared));
            if (entry.folded) continue;
            const folderTag = entry.byName ? entry.path : null;
            const innerFolderOf = (a) => (entry.byName ? (view.folderPaths?.[a.space] ?? entry.path) : entry.path);
            if (sole) {
              for (const agent of sole.members) agentRows(agent, innerFolderOf(agent), folderTag, true, 0, Boolean(shared));
            } else {
              drawEntries(entry.workspaceEntries, innerFolderOf, folderTag, entry.key);
            }
            continue;
          }
          const key = `${keyPrefix}|${entry.label}`;
          const folded = this.workspaceFolds.has(key);
          previousExpanded = !folded;
          const shared = sharedMachine(entry.members, (a) => terminalMachine(a.address));
          pushRow(30, topGap, () => this.workspaceRow(entry, key, view, t, folderOf(entry.members[0]), folded, shared));
          if (folded) continue;
          for (const agent of entry.members) agentRows(agent, folderOf(agent), tag, true, 16, Boolean(shared));
        }
      };
      drawEntries(group.entries ?? group.workspaceEntries, () => null, null, group.id);
    }
    return rows;
  }

  // A workspace line inside a section: the shared prefix once, with its count
  // and most urgent state; its rows below drop the prefix.
  workspaceRow(entry, key, view, t, folder, folded, shared) {
    const top = mostUrgent(entry.members.flatMap((a) => [this.displayStatus(a), ...this.childStatuses(a)]));
    const newest = folded ? Math.max(...entry.members.map((a) => this.since(a))) : 0;
    const holdsFocus = folded && entry.members.some(
      (a) => a.focused || (view.shown && view.tree(a.address).some((s) => s.t.address === view.shown)),
    );
    const color = holdsFocus ? t.foreground : top === "sleep" ? t.dim : top === "idle" ? t.muted : t.foreground;
    const fullLabel = view.spaceName(entry.members[0]) || entry.label;
    const blocked = entry.members.reduce(
      (n, a) => n + (this.displayStatus(a) === "blocked" || this.childStatuses(a).includes("blocked") ? 1 : 0),
      0,
    );
    const tip = [
      fullLabel,
      `${entry.members.length} agent${entry.members.length === 1 ? "" : "s"}`,
      folded && blocked > 0 ? `${blocked} need${blocked === 1 ? "s" : ""} you` : null,
    ].filter(Boolean).join(" · ");
    return h_flex()
      .id(`agw-${key}`)
      .h(30)
      .flex_none()
      .pl(folder ? 24 : 8)
      .pr(8)
      .gap(9)
      .items_center()
      .rounded(8)
      .cursor_pointer()
      .when(holdsFocus, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .tooltip(tip)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggleWorkspaceFold(key, cx);
      })
      .child(this.folderIcons(entry.members, holdsFocus ? t.selected : t.chrome, t))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(5)
          .items_center()
          .child(div().min_w(0).truncate().text_size(TEXT.body).text_color(color).child(entry.label))
          .child(
            h_flex().flex_none().gap(2).items_center().text_size(TEXT.caption).text_color(t.dim)
              .child(String(entry.members.length))
              .child(Icon(folded ? "chevron-right" : "chevron-down", 10).text_color(t.dim)),
          ),
      )
      .when(folded || Boolean(shared), (el) => el.child(
        h_flex().flex_none().items_center().gap(5)
          .when(Boolean(shared), (meta) => meta.child(MachineTag(shared)))
          .when(folded && newest > 0, (meta) => meta.child(
            div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(duration(view.now - newest)),
          ))
          .when(folded, (meta) => meta.child(statusSlot(t, top, true))),
      ));
  }

  // Folded, a group's header also says its most urgent state.
  groupHeader(group, index, view, t) {
    const folded = this.folded.has(group.id);
    const top = mostUrgent(group.members.map((a) => this.displayStatus(a)));
    const showTop = folded && !view.byPriority && top && top !== "idle" && top !== "sleep";
    return GroupHeader({
      id: group.id,
      label: group.label,
      count: sectionCount(group.members, group.status, (a) => this.displayStatus(a), (a) => this.childStatuses(a)),
      labelColor: t[group.status],
      folded,
      divided: index > 0,
      action: showTop ? this.status(t, { status: top }, true) : null,
      onClick: (cx) => this.toggleFold(group.id, cx),
    });
  }

  railRow(a, i, t) {
    return h_flex()
      .id(`ag-${a.address}`)
      .h(26)
      .px(8)
      .flex_none()
      .items_center()
      .gap(4)
      .hover((s) => s.bg(t.hover))
      .on_mouse_down("right", (_e, cx) => renameSession(a.address, cx))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .whitespace_nowrap()
          .text_right()
          .text_color(t.muted)
          .child(String(i + 1)),
      )
      .child(
        h_flex()
          .w(14)
          .flex_none()
          .items_center()
          .justify_center()
          .child(this.status(t, { status: this.displayStatus(a) }, true)),
      );
  }

  // Draw the newest program last so it sits on top of the stack.
  folderIcons(members, chipBg, t) {
    const items = stackedPrograms(members);
    const stack = div().relative().h(18).w(18 + (items.length - 1) * 7).flex_none();
    for (let i = items.length - 1; i >= 0; i--) {
      stack.child(
        h_flex()
          .absolute()
          .left(i * 7)
          .top(0)
          .size(18)
          .rounded(5)
          .bg(chipBg)
          .border_1()
          .border_color(chipBg)
          .items_center()
          .justify_center()
          .child(icon(items[i], 14, t.foreground) ?? Icon("bot", 13).text_color(t.muted)),
      );
    }
    return stack;
  }

  folderRow(entry, group, view, t, soleWorkspace, shared) {
    const color = resolveFolderColor(folderColor(view.folderGroups, entry.path, entry.byName), t);
    const tint = color === t.muted ? null : folderTint(color);
    const holdsFocus = entry.folded && entry.members.some(
      (a) => a.focused || (view.shown && view.tree(a.address).some((s) => s.t.address === view.shown)),
    );
    const status = group.status ?? "idle";
    const nameColor = holdsFocus ? t.foreground : status === "sleep" ? t.dim : status === "idle" ? t.muted : t.foreground;
    return h_flex()
      .id(`agf-${entry.key}`)
      .h(30)
      .flex_none()
      .px(8)
      .gap(9)
      .items_center()
      .rounded(8)
      .text_size(TEXT.body)
      .cursor_pointer()
      .when(holdsFocus, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .tooltip(entry.byName && entry.paths?.length ? entry.paths.join("\n") : entry.path)
      .on_click((_e, cx) => this.toggleFolderFold(entry, cx))
      .child(this.folderIcons(entry.members, holdsFocus ? t.selected : t.chrome, t))
      .child(
        h_flex()
          .min_w(0)
          .gap(5)
          .items_center()
          .child(
            div()
              .min_w(0)
              .px(tint ? 6 : 0)
              .py(tint ? 1 : 0)
              .rounded(4)
              .when(Boolean(tint), (el) => el.bg(tint))
              .truncate()
              .text_color(tint ? color : nameColor)
              .child(entry.path),
          )
          .when(Boolean(soleWorkspace), (el) => el.child(
            div().min_w(0).truncate().text_size(TEXT.small).text_color(t.muted).child(`/ ${soleWorkspace.label}`),
          ))
          .child(
            h_flex().flex_none().gap(2).items_center().text_size(TEXT.caption).text_color(t.dim)
              .child(String(entry.members.length))
              .child(Icon(entry.folded ? "chevron-right" : "chevron-down", 10).text_color(t.dim)),
          ),
      )
      .child(div().flex_1())
      .child(
        h_flex().flex_none().items_center().gap(5)
          .when(Boolean(shared), (el) => el.child(MachineTag(shared)))
          .when(Boolean(entry.since), (el) => el.child(
            div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(duration(view.now - entry.since)),
          ))
          .child(statusSlot(t, status, true)),
      );
  }

  agentRow(a, subs, view, t, folder = null, tag = null, detailOnly = false, extra = 0, hideMachine = false) {
    const pic = icon(a.program, 16, t.foreground);
    const hovered = this.hovered === a.address;
    const when = this.since(a);
    const status = this.displayStatus(a);
    const compact = view.byPriority && !this.pins.includes(a.address);
    // An agent on another machine (`vps/t7`) says which.
    const machine = terminalMachine(a.address);
    const tooltip = [
      [a.address, a.tab_name].filter(Boolean).join(" · "),
      agentTooltip(a, view.titleContext(a)),
    ].filter(Boolean).join("\n");
    return h_flex()
      .id(`ag-${a.address}`)
      .pl(folder ? 24 + extra : 8 + extra)
      .pr(8)
      .h(30)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(8)
      .when(a.focused, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .tooltip(tooltip)
      .on_hover((on, cx) => {
        if (on) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_mouse_down("right", (_e, cx) => renameSession(a.address, cx))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .when(Boolean(pic), (el) => el.child(this.agentIcon(a, pic, subs)))
      .child(this.agentName(a, view, t, folder, status, tag, detailOnly))
      .child(
        h_flex().flex_none().items_center().gap(5)
          .when(!hideMachine && Boolean(machine), (el) => el.child(MachineTag(machine)))
          .when(subs.length > 0, (el) => el.child(this.foldButton(a, subs, t)))
          .when(hovered, (el) => el.child(this.pinButton(a, t)))
          .when(!hovered && Boolean(when), (el) => el.child(
            div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(duration(view.now - when)),
          ))
          .child(statusSlot(t, status, compact)),
      );
  }

  // With sub-agents, clicking the icon folds them.
  agentIcon(a, pic, subs) {
    return div()
      .id(`agent-fold-${a.address}`)
      .when(subs.length > 0, (el) =>
        el.on_click((_e, cx) => {
          cx.stop_propagation();
          this.toggleFold(a.address, cx);
        }),
      )
      .child(pic);
  }

  // Under a space header the space goes without saying; an automatic tab number
  // says nothing. Without one above (priority, pinned) the row names its space.
  agentName(a, view, t, folder = null, shown = a.status, tag = null, detailOnly = false) {
    const more = view.details.get(a.address);
    const fallback = a.program?.name || (view.titleContext(a).tabName ?? a.tab_name) || "";
    const namesSpace = view.sort.id !== "grouped" || this.pins.includes(a.address);
    const color = a.focused ? t.foreground : shown === "sleep" ? t.dim : shown === "idle" ? t.muted : t.foreground;
    // Under a workspace line the prefix is already above: the row shows its
    // distinguishing detail, else its tab name or program.
    if (detailOnly) {
      const extra = workspaceRowDetail({
        detail: more,
        tabName: view.titleContext(a).tabName ?? a.tab_name,
        programName: a.program?.name,
        address: a.address,
      });
      return h_flex()
        .flex_1()
        .min_w(0)
        .items_center()
        .child(div().min_w(0).flex_1().truncate().text_size(TEXT.small).text_color(color).child(extra));
    }
    const name = namesSpace
      ? stripFolder(view.spaceName(a, a.space_name || more || fallback), folder, tag)
      : (more ?? fallback);
    return h_flex()
      .flex_1()
      .min_w(0)
      .gap(5)
      .items_center()
      .child(
        div()
          .min_w(0)
          .max_w(namesSpace && more ? 120 : 200)
          .truncate()
          .text_color(color)
          .child(name),
      )
      .when(namesSpace && Boolean(more), (el) =>
        el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`)),
      );
  }

  // The fold chevron; folded, the count too, colored by the most urgent one.
  foldButton(a, subs, t) {
    const top = mostUrgent(subs.map((s) => kidStatus(s.t, this.listed)));
    const open = !this.folded.has(a.address);
    return div()
      .id(`fold-${a.address}`)
      .h(18)
      .px(3)
      .gap(3)
      .flex()
      .items_center()
      .rounded(4)
      .text_size(TEXT.caption)
      .text_color(open ? t.dim : (t[top] ?? t.dim))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggleFold(a.address, cx);
      })
      .child(Icon(`chevron-${open ? "down" : "right"}`, 11))
      .when(!open, (el) => el.child(String(subs.length)));
  }

  pinButton(a, t) {
    const pinned = this.pins.includes(a.address);
    return div()
      .id(`pin-${a.address}`)
      .flex_none()
      .p(2)
      .rounded(4)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(pinned ? "Unpin" : "Pin to the top")
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.setPins(pinned ? this.pins.filter((p) => p !== a.address) : [...this.pins, a.address]);
        // The row moves away from under the pointer, and no hover-out comes.
        this.hovered = null;
        cx.notify();
      })
      .child(Icon(pinned ? "pin-off" : "pin", 13));
  }
}
