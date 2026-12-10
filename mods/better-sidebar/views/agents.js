// Adapted from Herdr's shipped agents mod, with grouping by main space and by
// name prefix. Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// A viewed done agent stays in Done until left.

import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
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
} from "herdr";
import { findNode, hasSpacesView } from "./find-node.js";
import { SIZE, TEXT, Icon, IconButton, GroupHeader, Menu, MenuLabel, MenuOption } from "./ui.js";
import { clampOffset, rowWindow, thumbGeometry } from "./row-window.js";
import { renderBatch } from "./render-batch.js";
import { agentTrees } from "./agent-tree.js";
import {
  GROUP_KEY,
  folderEntries,
  entryAgents,
  folderColor,
  resolveFolderColor,
  stackedPrograms,
  readFolds,
  writeFolds,
  stripFolder,
} from "./agent-folders.js";

export const agentTreeForRender = renderBatch(() => {
  const all = terminals();
  return { all, tree: agentTrees(all) };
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

// Title text comes from the terminal/repo and is not always a string (a number-shaped
// window title, a program key); only strings can be cleaned.
const clean = (s) => (typeof s === "string" ? s : "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

export function lead(tab, all = panes()) {
  // A tab can be gone (or not known yet) while a space's agents still list it.
  if (!tab) return undefined;
  const mine = (Array.isArray(all) ? all : []).filter((p) => p.tab === tab.id && p.terminal);
  return mine.find((p) => p.program?.agent) ?? mine.find((p) => p.focused) ?? mine[0];
}

export function title(tab, l) {
  if (!tab) return "";
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling =
    live &&
    live !== prog &&
    !/^[~/]|^[A-Za-z]:\\/.test(live) &&
    !live.includes("@") &&
    live.toLowerCase() !== l?.program?.key;
  return tab.name === prog && telling ? live : tab.name;
}
export const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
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
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };
// Priority sections gather a folder's agents unless the sort menu turned it off.
const groupsFolders = () => shared(GROUP_KEY) !== false;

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

// What a row calls an agent: its tab's title, or failing that its own.
// One panes() snapshot for every row: each call copies the whole pane list, and calling it
// per row made a busy window's render run past its time limit ("interrupted").
export function agentLabel(spaceList = spaces(), paneList = panes()) {
  const tabs = new Map(spaceList.flatMap((s) => s.tabs ?? []).map((t) => [t.id, t]));
  const byTab = new Map();
  for (const p of paneList ?? []) {
    if (!p.terminal) continue;
    if (!byTab.has(p.tab)) byTab.set(p.tab, []);
    byTab.get(p.tab).push(p);
  }
  const labels = new Map();
  return (a) => {
    const tab = tabs.get(a.tab);
    if (!tab) return a.title || a.program?.name || "";
    if (!labels.has(tab.id)) labels.set(tab.id, title(tab, lead(tab, byTab.get(tab.id) ?? [])));
    return labels.get(tab.id);
  };
}

// A row reads "space · detail": the detail is a tab someone named or the agent's
// own title, never an automatic tab number unless two rows would read the same.
function agentDetails(list, label, spaceName) {
  const isNumber = (text) => /^\d+$/.test(text);
  const details = new Map(list.map((a) => [a.address, isNumber(label(a)) ? null : label(a)]));
  const seen = {};
  for (const a of list) {
    const key = `${spaceName(a)}\u0000${details.get(a.address) ?? ""}`;
    seen[key] = (seen[key] ?? 0) + 1;
  }
  for (const a of list) {
    if (details.get(a.address) == null && seen[`${spaceName(a)}\u0000`] > 1)
      details.set(a.address, label(a));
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
    this.folded = new Set();
    this.offset = 0;
    this.viewport = 0;
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    this.folderFolds = readFolds(localStorage);
    cx.timer.every(30000, (cx) => cx.notify());
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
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
    return this.changed[a.address]?.at ?? 0;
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

  rank(a) {
    const sawDone =
      a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    return sawDone ? RANK.done : (RANK[a.status] ?? 0);
  }

  sortOptions() {
    const on = sortOf().id;
    return SORTS.map((s) =>
      MenuOption({
        id: `sort-${s.id}`,
        icon: s.icon,
        label: s.label,
        selected: s.id === on,
        onClick: (cx) => {
          setShared("agents.sort", s.id);
          this.sortOpen = false;
          cx.notify();
        },
      }),
    );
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
      children: [
        MenuLabel("Sort agents"),
        ...this.sortOptions(),
        MenuLabel("Priority"),
        MenuOption({
          id: "sort-group-folders",
          icon: "folder",
          label: "Group folders",
          selected: groupsFolders(),
          onClick: (cx) => {
            setShared(GROUP_KEY, !groupsFolders());
            cx.notify();
          },
        }),
      ],
    });
  }

  // A sub-agent kept as a pane is focused there; one without a pane is peeked.
  peek(addr) {
    const pane = this.paneOf?.get(addr);
    if (pane) run("pane.focus", { pane });
    else run("terminal.peek", { terminal: addr });
  }

  subRow(t, s, shown, compact, nested = false) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(nested ? 55 : 39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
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
          .truncate()
          .text_color(on ? t.foreground : t.muted)
          .child(k.name || k.template || k.program?.name || k.address),
      )
      .child(this.status(t, { status: st }, compact));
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
    const { all, tree } = agentTreeForRender("agents");
    const now = Date.now();
    const listedAgents = agents();
    this.listed = new Map(listedAgents.map((a) => [a.address, a.status]));
    this.paneOf = new Map(listedAgents.map((a) => [a.address, a.pane]));
    this.track(listedAgents, now);
    this.hold(listedAgents);
    this.prunePins(all);
    // A sub-agent with a pane shows nested under its listed parent, not twice. The rail has no nesting.
    const parentOf = new Map(all.map((k) => [k.address, k.parent]));
    const unordered = collapsed
      ? listedAgents
      : listedAgents.filter((a) => this.pins.includes(a.address) || !this.listed.has(parentOf.get(a.address)));

    const byPriority = sort.id === "priority";
    const urgency = this.urgencies(unordered, tree);
    const ordered = byPriority ? this.byUrgency(unordered, urgency) : unordered;
    const pinned = this.pins.map((p) => ordered.find((a) => a.address === p)).filter(Boolean);
    const unpinned = ordered.filter((a) => !this.pins.includes(a.address));

    const label = agentLabel();
    const folderPaths = shared("better-sidebar.space-folder-paths") ?? {};
    const spaceName = (agent, name = agent.space_name || "") => {
      const path = folderPaths[agent.space];
      return path && name ? `${path}/${name}` : name;
    };
    const groupOf = grouping(sort.id, label, spaceName);
    const rest = groupOf ? gatherGroups(unpinned, groupOf, sort.id) : unpinned;
    const groups = this.makeGroups(pinned, rest, groupOf, byPriority, urgency);
    if (byPriority && !collapsed && groupsFolders())
      for (const group of groups)
        if (group.id !== "pinned")
          group.entries = folderEntries(group.members, group.id, folderPaths, (a) => this.since(a), this.folderFolds);
    // Folder rows pull their members together: the list, and next-agent keys, follow what is drawn.
    const list = groups.flatMap((g) => (g.entries ? entryAgents(g.entries) : g.members));
    return {
      sort,
      tree,
      now,
      byPriority,
      collapsed,
      shown: focused()?.agent,
      list,
      label,
      spaceName,
      details: agentDetails(list, label, spaceName),
      groups,
      folderGroups: shared("better-sidebar.groups")?.groups,
    };
  }

  // An agent's urgency is its own or its most urgent sub-agent's.
  urgencies(list, tree) {
    const kids = (a) =>
      tree(a.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0);
    return new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...kids(a))]));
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
      const rank = urgency.get(a.address) || RANK.idle;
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
      .px(12)
      .text_size(TEXT.small)
      .text_color(t.dim)
      .child(
        "No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.",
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

  listRows(view, t) {
    if (view.collapsed) return view.list.map((agent, index) => ({ height: 26, draw: () => this.railRow(agent, index, t) }));
    const rows = [];
    for (const [index, group] of view.groups.entries()) {
      rows.push({ height: SIZE.group + (index > 0 ? 4 : 0), draw: () => this.groupHeader(group, index, view, t) });
      if (this.folded.has(group.id)) continue;
      const agentRows = (agent, folder) => {
        const subs = view.tree(agent.address);
        rows.push({ height: 30, draw: () => this.agentRow(agent, subs, view, t, folder) });
        if (this.folded.has(agent.address)) return;
        for (const sub of subs)
          rows.push({ height: 26, draw: () => this.subRow(t, sub, view.shown, view.byPriority, Boolean(folder)) });
      };
      if (!group.entries) {
        for (const agent of group.members) agentRows(agent, null);
        continue;
      }
      for (const entry of group.entries) {
        if (entry.kind === "agent") {
          agentRows(entry.agent, null);
          continue;
        }
        rows.push({ height: 30, draw: () => this.folderRow(entry, group, view, t) });
        if (entry.folded) continue;
        for (const agent of entry.members) agentRows(agent, entry.path);
      }
    }
    return rows;
  }

  // Folded, a group's header also says its most urgent state.
  groupHeader(group, index, view, t) {
    const folded = this.folded.has(group.id);
    const top = group.members.reduce(
      (most, a) => ((RANK[a.status] ?? 0) > (RANK[most] ?? 0) ? a.status : most),
      null,
    );
    const showTop = folded && !view.byPriority && top && top !== "idle";
    return GroupHeader({
      id: group.id,
      label: group.label,
      count: group.members.length,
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
          .child(this.status(t, a, true)),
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

  folderRow(entry, group, view, t) {
    const dotColor = resolveFolderColor(folderColor(view.folderGroups, entry.path), t);
    const holdsFocus = entry.folded && entry.members.some(
      (a) => a.focused || (view.shown && view.tree(a.address).some((s) => s.t.address === view.shown)),
    );
    const status = group.status ?? "idle";
    const isIdle = status === "idle";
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
      .tooltip(entry.path)
      .on_click((_e, cx) => this.toggleFolderFold(entry, cx))
      .child(this.folderIcons(entry.members, holdsFocus ? t.selected : t.chrome, t))
      .child(
        h_flex()
          .min_w(0)
          .gap(5)
          .items_center()
          .when(dotColor !== t.muted, (el) =>
            el.child(div().size(6).rounded_full().flex_none().bg(dotColor)),
          )
          .child(div().min_w(0).truncate().text_color(isIdle && !holdsFocus ? t.muted : t.foreground).child(entry.path))
          .child(
            h_flex()
              .flex_none()
              .h(16)
              .px(5)
              .gap(2)
              .items_center()
              .rounded(8)
              .bg(t.hover)
              .text_size(TEXT.badge)
              .text_color(t.muted)
              .child(String(entry.members.length))
              .child(Icon(entry.folded ? "chevron-right" : "chevron-down", 10).text_color(t.dim)),
          ),
      )
      .child(div().flex_1())
      .when(Boolean(entry.since), (el) =>
        el.child(
          div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(duration(view.now - entry.since)),
        ),
      )
      .child(this.status(t, { status }, true));
  }

  agentRow(a, subs, view, t, folder = null) {
    const pic = icon(a.program, 16, t.foreground);
    const hovered = this.hovered === a.address;
    const when = this.since(a);
    // An agent on another machine (`vps/t7`) says which.
    const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
    return h_flex()
      .id(`ag-${a.address}`)
      .pl(folder ? 24 : 8)
      .pr(8)
      .h(30)
      .flex_none()
      .rounded(8)
      .items_center()
      .gap(9)
      .when(a.focused, (el) => el.bg(t.selected))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .when(Boolean(pic), (el) => el.child(this.agentIcon(a, pic, subs)))
      .child(this.agentName(a, view, t, folder))
      .when(Boolean(machine), (el) =>
        el.child(div().text_size(TEXT.badge).text_color(t.dim).child(machine)),
      )
      .when(subs.length > 0, (el) => el.child(this.foldButton(a, subs, t)))
      .when(hovered, (el) => el.child(this.pinButton(a, t)))
      .when(!hovered && Boolean(when), (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(TEXT.caption)
            .text_color(t.dim)
            .child(duration(view.now - when)),
        ),
      )
      .child(this.status(t, a, view.byPriority && !this.pins.includes(a.address)));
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
  agentName(a, view, t, folder = null) {
    const more = view.details.get(a.address);
    const label = view.label(a);
    const namesSpace = view.sort.id !== "grouped" || this.pins.includes(a.address);
    const name = namesSpace
      ? stripFolder(view.spaceName(a, a.space_name || label), folder)
      : (more ?? (/^\d+$/.test(label) ? a.program?.name || label : label));
    const idle = a.status === "idle" && !a.focused;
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
          .text_color(idle ? t.muted : t.foreground)
          .child(name),
      )
      .when(namesSpace && Boolean(more), (el) =>
        el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`)),
      );
  }

  // The fold chevron; folded, the count too, colored by the most urgent one.
  foldButton(a, subs, t) {
    const statuses = subs.map((s) => kidStatus(s.t, this.listed));
    const top = statuses.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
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
