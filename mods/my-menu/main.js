// Context menus (Herdr's items). Opened as a popup with
// props { tab: "pane" | "tab" | "space" | "global", target }.
// ↑/↓ move, Enter runs, Esc closes. An item is [label, command, args];
// a command "worktree" opens the worktree dialog instead.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { home, focused as focusedNow, run, props, closeOverlay, openOverlay, theme, keys, terminals, agents, spaces, panes, exec, shared, setShared } from "herdr";

// Where a space is now: its first terminal's live folder, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

// Start beside the currently selected space, using its live working folder.
const newSpaceArgs = () => {
  const f = focusedNow();
  const s = spaces().find((x) => x.id === f?.space) ?? spaces().find((x) => x.active);
  const folder = (s && f?.space === s.id && f.cwd) || (s && place(s)) || home();
  return { machine: s?.machine ?? "", folder };
};

// A space's checkout: "main" (a repo's own), "linked" (a worktree), or null.
async function checkout(folder, on) {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: folder, on });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on });
  if (top.code !== 0 || common.code !== 0) return null;
  return common.stdout.trim() === `${top.stdout.trim()}/.git` ? "main" : "linked";
}

// A parked session has no pane. Keep its display name by full terminal address.
const NAMES = "better-sidebar.session-names";
function saveName(address, value) {
  const names = { ...shared(NAMES) };
  const name = value.trim();
  if (name) names[address] = name;
  else delete names[address];
  setShared(NAMES, names);
}

const ADOPT_KEY = "better-sidebar.adopted";
const machineOf = (addr) => (String(addr ?? "").includes("/") ? String(addr).split("/")[0] : "");

// Other live panes on this pane's machine. Core cannot reparent, so the sidebar
// records the choice and the pane is parked under that one.
function moveTargets(term) {
  if (!term || term.parent || term.state !== "live") return [];
  const mine = machineOf(term.address);
  const visible = panes();
  const source = visible.find(p => p.terminal === term.address);
  const tabs = new Map();
  for (const space of spaces())
    for (const tab of space.tabs ?? []) tabs.set(tab.id, { space, tab });
  const origin = tabs.get(source?.tab)?.space;
  const live = new Map(terminals().map(t => [t.address, t]));
  const byAddress = new Map(agents().map(a => [a.address, a]));
  const names = shared(NAMES);
  const out = [];
  for (const p of visible) {
    const other = live.get(p.terminal);
    if (!other || other.address === term.address || other.state !== "live" || machineOf(other.address) !== mine) continue;
    const agent = byAddress.get(other.address);
    if (!other.program?.agent && !agent) continue;
    const { space, tab } = tabs.get(p.tab) ?? {};
    const sameTab = source?.tab != null && source.tab === p.tab;
    const local = sameTab || Boolean(origin && origin === space);
    const name = names?.[other.address] || p.name || agent?.pane_name || tab?.name || agent?.title || other.title || other.name || other.program?.name || other.address;
    const workspace = space?.name || space?.folder || agent?.space_name || "Unknown workspace";
    const detail = [workspace, tab?.name, other.program?.name].filter(x => x && x !== name).join(" · ");
    const search = [name, detail, other.name, agent?.title, other.title, other.address, space?.folder, p.cwd].join(" ").toLowerCase();
    out.push({ parent: other.address, name, detail, search, workspace, local, sameTab });
  }
  return out.sort((a, b) => Number(b.local) - Number(a.local) || Number(b.sameTab) - Number(a.sameTab)
    || a.workspace.localeCompare(b.workspace) || a.name.localeCompare(b.name));
}

const PAGE = 6;
function destinations(child, query, all) {
  const words = query.trim().toLowerCase().split(/\s+/);
  const matches = moveTargets(terminals().find(t => t.address === child))
    .filter(row => words.every(word => row.search.includes(word)));
  const local = matches.filter(row => row.local);
  return { matches, local, rows: all ? matches : local };
}

const PIN_REQUESTS = "better-sidebar.pin-requests";
function pinRequests() {
  const requests = shared(PIN_REQUESTS);
  return Array.isArray(requests) ? requests : [];
}
function pinned(id) {
  const pending = pinRequests().find(r => r.id === id);
  const ids = shared("better-sidebar.pin-order") ?? shared("better-sidebar.pinned-spaces");
  return pending ? pending.pinned : Array.isArray(ids) && ids.includes(id);
}

function items(p, git) {
  p = p ?? {};
  const tg = p.target ?? {};
  switch (p.tab) {
    case "pane": {
      // A kept sub-agent can go back under its parent, still running.
      const all = terminals();
      const term = all.find((t) => t.address === tg.terminal);
      const parent = term?.parent && all.find((t) => t.address === term.parent);
      const allPanes = panes();
      const targetPane = allPanes.find((x) => x.pane === tg.pane);
      const termAddr = targetPane?.terminal ?? tg.terminal ?? "";
      const canDetach = Boolean(targetPane?.terminal) && allPanes.filter((x) => x.tab === targetPane.tab).length > 1;
      const canMove = moveTargets(term).length > 0;
      // Once they go to the program, Shift+right-click still opens this menu.
      const toProgram = term?.labels?.["herdr.right-click"] === "program";
      return [
        ["Split right", "pane.split", { direction: "right", pane: tg.pane }],
        ["Split down", "pane.split", { direction: "down", pane: tg.pane }],
        ...(canDetach ? [["Move to new tab", `my-tabs.detach-pane:${tg.pane}`, {}]] : []),
        ...(termAddr ? [["Rename session…", "session.rename", { terminal: termAddr }]] : []),
        ...(canMove ? [["Move under…", "move-under", { terminal: term.address }]] : []),
        ...(termAddr ? [["Copy terminal ID", "copy-terminal-id", { terminal: termAddr }]] : []),
        ["Zoom", "pane.zoom", { pane: tg.pane }],
        ...(term
          ? [
              toProgram
                ? ["Use Herdr right-click menu", "terminal.right_click", { terminal: term.address, to: "menu" }]
                : ["Send right-clicks to pane", "terminal.right_click", { terminal: term.address, to: "program" }],
            ]
          : []),
        ...(parent ? [[`Send back to ${parent.name || parent.address}`, "terminal.park", { terminal: term.address }]] : []),
        ["Close pane", `my-tabs.close-pane:${tg.pane}`, {}],
      ];
    }
    case "tab":
      {
      const list = panes().filter((x) => x.tab === tg.id && x.terminal);
      const focusedPane = list.find((x) => x.focused) ?? list.find((x) => x.pane === focusedNow()?.pane) ?? list[0];
      return [
        ...(focusedPane ? [["Copy terminal ID", "copy-terminal-id", { terminal: focusedPane.terminal }]] : []),
        ["Rename", "tab.rename", { id: tg.id }],
        ["New tab", "tab.new", { space: tg.space }],
        // my-tabs checks it: the last tab of a worktree space removes the worktree instead.
        ["Close", `my-tabs.close-tab:${tg.id}`, {}],
      ];
      }
    case "space":
      return [
        ...(tg.id ? [[pinned(tg.id) ? "Unpin workspace" : "Pin workspace", "pin-space", { id: tg.id }]] : []),
        ["Rename", "space.rename", { id: tg.id }],
        ...(git ? [["Project settings…", "project-settings", { space: tg.id }]] : []),
        ...(git ? [["New worktree", "worktree", { space: tg.id, action: "new" }], ["Open worktree", "worktree", { space: tg.id, action: "open" }]] : []),
        // hibernate mod: stop a space's programs (on this computer or another machine), or start them again.
        // better-sidebar's folders: a repo files with its worktrees, any other space by itself.
        // better-sidebar's worktree notes: one note per checkout, edited in its dialog.
        ["Note…", "note", { space: tg.id }],
        ["Move to folder…", "move-folder", { space: tg.id }],
        ...(tg.id ? [shared("hibernate.sleeping")?.[tg.id] ? ["Wake space", "hibernate", { action: "wake", space: tg.id }] : ["Sleep space", "hibernate", { action: "sleep", space: tg.id }]] : []),
        // A worktree space closes by removing its worktree (the dialog checks for unsaved work first).
        git === "linked" ? ["Close & remove worktree", "worktree", { space: tg.id, action: "remove" }] : ["Close", "space.close", { id: tg.id }],
      ];
    default:
      return [
        // At home, not in the focused (maybe worktree) folder: a second space there shares its removal.
        ["New space", "space.new", newSpaceArgs()],
        ["Keybinds", "app.help", {}],
        ["Theme: graphite", "app.theme", { name: "graphite" }],
        ["Theme: ink", "app.theme", { name: "ink" }],
        ["Theme: moss", "app.theme", { name: "moss" }],
        ["Theme: atom one dark", "app.theme", { name: "atom-one-dark" }],
      ];
  }
}

const closes = (it) => it[0].startsWith("Close");

function menuIcon(it) {
  const command = it[1];
  if (command === "pin-space") return `mods/better-sidebar/icons/${pinned(it[2].id) ? "pin-off" : "pin"}.svg`;
  if (command === "copy-terminal-id") return "mods/better-sidebar/icons/copy.svg";
  if (command === "hibernate") return `mods/hibernate/${it[2].action === "wake" ? "sun" : "moon"}.svg`;
  if (command === "move-under") return "mods/workspace-chrome/terminal.svg";
  if (command.startsWith("my-tabs.detach-pane")) return "mods/my-pane/pop-out.svg";
  const name = closes(it) ? "x" : command.endsWith(".rename") ? "square-pen" : command.endsWith(".new") ? "plus" : command === "worktree" ? "git-branch" : command === "move-folder" ? "folder" : command === "note" ? "file-text" : command === "app.help" ? "terminal" : command === "app.theme" || command === "project-settings" ? "settings" : command === "pane.split" ? "panel-right" : command === "pane.zoom" ? "square" : "terminal";
  return `mods/workspace-chrome/${name}.svg`;
}

// The key bound to a command, for the hint on the right.
function shortcut(name, args) {
  // `pane.split:right` binds pane.split with { direction: "right" }.
  const value = args && Object.values(args)[0];
  const k = keys().find((b) => b.section === "global" && (b.action === name || b.action === `${name}:${value}`));
  return k ? k.keys : "";
}

export default class Menu extends View {
  init(_props, cx) {
    this.at = 0;
    this.git = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const p = props();
    if (p?.tab === "session-name") {
      this.address = p.target.terminal;
      const value = shared(NAMES)?.[this.address] ?? "";
      this.field = InputState.new({ value, placeholder: "Session name" });
      this.field.on("submit", () => this.rename());
      this.field.focus();
      return;
    }
    if (p?.tab === "move-under") {
      this.child = p.target.terminal;
      this.all = !destinations(this.child, "", false).local.length;
      this.search = InputState.new({ value: "", placeholder: "Search sessions, workspaces or tabs" });
      this.search.on("change", (_e, cx) => { this.at = 0; this.selected = null; cx.notify(); });
      this.search.on("submit", () => this.adopt(this.selected));
      this.search.focus();
      return;
    }
    const space = p?.tab === "space" && spaces().find((s) => s.id === p.target?.id);
    const folder = space && place(space);
    if (folder)
      cx.spawn(async (cx) => {
        this.git = await checkout(folder, space.machine).catch(() => null);
        cx.notify();
      });
  }

  choose(i, cx) {
    const it = items(props(), this.git)[i];
    if (!it) return;
    closeOverlay(props()?.overlay);
    // Remove uses my-worktree's restyled confirm.
    if (it[1] === "project-settings") openOverlay({ mod: "project-settings", kind: "dialog", width: 660, height: 700, props: it[2] });
    else if (it[1] === "worktree" && it[2].action === "remove") openOverlay({ mod: "my-worktree", kind: "dialog", width: 460, height: 350, props: it[2] });
    // New and open use the Create worktree dialog (new-worktree); open starts on its Branch tab.
    else if (it[1] === "worktree") openOverlay({ mod: "new-worktree", kind: "dialog", width: 560, height: 780, props: { space: it[2].space, ...(it[2].action === "open" ? { mode: "branch" } : {}) } });
    else if (it[1] === "copy-terminal-id") {
      const address = String(it[2].terminal ?? "");
      // Match the sidebar's local clipboard write and keep the address out of shell syntax.
      exec("sh", ["-c", 'printf %s "$1" | pbcopy', "copy", address]).catch(() => null);
    }
    else if (it[1] === "pin-space") {
      const { id } = it[2];
      // A popup can close before a remote write completes. The sidebar drains
      // this persistent queue, retaining only the latest intent per workspace.
      const queue = pinRequests();
      const at = Math.max(Date.now(), ...queue.map(r => r.at + 1));
      setShared(PIN_REQUESTS, [...queue.filter(r => r.id !== id), { id, at, pinned: !pinned(id) }]);
    }
    else if (it[1] === "move-folder") {
      const s = spaces().find((x) => x.id === it[2].space);
      const key = shared("better-sidebar.space-parents")?.[it[2].space]?.key ?? `space:${it[2].space}`;
      // The popup lists only folders on this space's machine (groupsOn), so count those.
      const machine = s?.machine ?? null;
      const count = (shared("better-sidebar.groups")?.groups ?? []).filter((g) => (g.home ?? null) === machine).length;
      openOverlay({ mod: "better-sidebar", kind: "popup", width: 260, height: Math.min(460, 112 + (count + 1) * 31),
        props: { view: "groups", mode: "move", key, name: s?.name, machine } });
    }
    else if (it[1] === "note") openOverlay({ mod: "better-sidebar", kind: "dialog", width: 460, height: 290, props: { view: "note", space: it[2].space } });
    else if (it[1] === "hibernate") setShared("hibernate.request", { nonce: Date.now(), ...it[2] });
    else if (it[1] === "session.rename")
      openOverlay({ mod: "my-menu", kind: "dialog", width: 400, height: 174, props: { tab: "session-name", target: it[2] } });
    else if (it[1] === "move-under") {
      openOverlay({ mod: "my-menu", kind: "dialog", width: 480, height: 476, props: { tab: "move-under", target: it[2] } });
    }
    else if (it[1] !== "noop") run(it[1], it[2]);
  }

  rename() {
    saveName(this.address, this.field.value());
    closeOverlay(props().overlay);
  }

  nameDialog(t) {
    const cancel = () => closeOverlay(props().overlay);
    return v_flex().id("session-name").track_focus(this.handle).size_full().p(16).gap(10)
      .bg(t.popover).text_color(t.foreground).text_size(12)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); cancel(); }
      })
      .child(h_flex().gap(10).items_center()
        .child(div().font_medium().text_size(15).child("Rename session"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(this.address)))
      .child(div().flex().h(34).px(10).items_center().rounded(7).bg(t.background).border_1().border_color(t.input)
        .child(Input.new(this.field).w_full().h_full().text_size(13).text_color(t.foreground)))
      .child(div().text_color(t.muted).child("Leave blank to restore the automatic name."))
      .child(h_flex().gap(8).items_center().child(div().flex_1())
        .child(div().id("cancel-name").px(12).py(6).rounded(6).hover(s => s.bg(t.hover)).on_click(cancel).child("Cancel"))
        .child(div().id("save-name").px(14).py(6).rounded(6).bg(t.selected).hover(s => s.bg(t.hover)).on_click(() => this.rename()).child("Save")));
  }

  adopt(parent) {
    // Recheck the displayed address in case a pane closed while browsing.
    if (!parent || !destinations(this.child, this.search.value(), this.all).rows.some(r => r.parent === parent)) return;
    const paneName = panes().find(p => p.terminal === this.child)?.name;
    if (paneName && !shared(NAMES)?.[this.child]) saveName(this.child, paneName);
    closeOverlay(props().overlay);
    setShared(ADOPT_KEY, { ...(shared(ADOPT_KEY) ?? {}), [this.child]: parent });
    run("terminal.park", { terminal: this.child });
  }

  picker(t) {
    const { matches, local, rows } = destinations(this.child, this.search.value(), this.all);
    this.at = Math.max(0, Math.min(this.at, rows.length - 1));
    this.selected = rows[this.at]?.parent;
    const start = Math.floor(this.at / PAGE) * PAGE;
    const button = (id, label, active, click) => div().id(id).rounded(6).px(9).py(5)
      .text_color(active ? t.foreground : t.muted).when(active, el => el.bg(t.selected))
      .hover(s => s.bg(t.hover)).on_click((_e, cx) => { click(); this.search.focus(); cx.notify(); }).child(label);
    const scope = all => { this.all = all; this.at = 0; };
    return v_flex().id("move-picker").track_focus(this.handle).w_full().h_full().p(14).gap(8)
      .bg(t.popover).text_size(12).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (rows.length && (e.key === "up" || e.key === "down"))
          this.at = (this.at + (e.key === "up" ? -1 : 1) + rows.length) % rows.length;
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().items_center().gap(8)
        .child(div().font_medium().text_size(15).child("Move under…"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(shared(NAMES)?.[this.child] || panes().find(p => p.terminal === this.child)?.name || this.child)))
      .child(h_flex().h(34).flex_none().items_center().gap(8).px(10).rounded(8).bg(t.background).border_1().border_color(t.input)
        .child(svg("mods/workspace-chrome/search.svg").size(14).text_color(t.dim))
        .child(Input.new(this.search).flex_1().h(32).text_size(13).text_color(t.foreground)))
      .child(h_flex().gap(5)
        .child(button("local", "This workspace  " + local.length, !this.all, () => scope(false)))
        .child(button("all", "All workspaces  " + matches.length, this.all, () => scope(true))))
      .child(v_flex().flex_1().min_h(0)
        .when(!rows.length, el => el.child(div().p(16).text_color(t.muted)
          .child(matches.length ? "No matches here. Try All workspaces." : "No matching sessions on this machine.")))
        .children(rows.slice(start, start + PAGE).map((row, i) =>
          h_flex().id("dest-" + row.parent).h(48).flex_none().rounded(7).px(10).gap(10).items_center()
            .when(start + i === this.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover))
            .tooltip([row.name, row.detail, row.parent].join(" · ")).on_click(() => this.adopt(row.parent))
            .child(svg("mods/workspace-chrome/terminal.svg").size(15).text_color(t.muted))
            .child(v_flex().flex_1().min_w(0).gap(2)
              .child(div().truncate().font_medium().text_size(13).child(row.name))
              .child(div().truncate().text_size(11).text_color(t.muted).child(row.detail || row.workspace)))
            .child(div().max_w(105).truncate().text_size(11).text_color(t.dim).child(row.sameTab ? "Same tab · " + row.parent : row.parent)))))
      .child(h_flex().items_center().gap(4).text_color(t.muted)
        .child(div().flex_1().child("↑ ↓  Select    ↵  Move    Esc  Cancel"))
        .when(start > 0, el => el.child(button("prev", "‹", false, () => { this.at = start - PAGE; })))
        .when(rows.length > PAGE, el => el.child(div().child((1 + start / PAGE) + " / " + Math.ceil(rows.length / PAGE))))
        .when(start + PAGE < rows.length, el => el.child(button("next", "›", false, () => { this.at = start + PAGE; }))));
  }

  render(cx) {
    const t = theme();
    if (this.field) return this.nameDialog(t);
    if (this.search) return this.picker(t);
    const list = items(props(), this.git);
    return v_flex()
      .id("menu")
      .track_focus(this.handle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at, cx);
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.notify();
      })
      .children(
        list.map((it, i) =>
          v_flex()
            .when(i > 0 && (closes(it) || it[1] === "app.help" || (it[1] === "app.theme" && list[i - 1][1] !== "app.theme")), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
            .child(h_flex()
            .id(`mi-${i}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .justify_between()
            .text_color(t.foreground)
            .when(i === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => this.choose(i, cx))
            .child(svg(menuIcon(it)).size(14).flex_none().text_color(t.muted))
            .child(div().flex_1().child(it[0]))
            .child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))),
        ),
      );
  }
}
