import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, spaces, panes, terminals, run, openOverlay, theme, window, shared, setShared, layout, settings, exec, checking, focused, nextCommand, notify } from "herdr";

// A listed agent owns its tab. Helpers without panes inherit the nearest listed parent.
function tabActivity() {
  const result = new Map(), owners = new Map(), children = new Map();
  function add(tab, status) {
    if (!result.has(tab)) result.set(tab, new Set());
    result.get(tab).add(status === "error" ? "blocked" : status);
  }
  for (const agent of agents()) {
    owners.set(agent.address, agent.tab);
    add(agent.tab, agent.status);
  }
  for (const term of terminals()) {
    if (term.state !== "live" || !term.parent) continue;
    if (!children.has(term.parent)) children.set(term.parent, []);
    children.get(term.parent).push(term);
  }
  for (const [address, tab] of owners) {
    for (const child of children.get(address) ?? []) {
      if (owners.has(child.address)) continue;
      owners.set(child.address, tab);
      // A helper reports completion to its parent, never directly to the user.
      if (child.status !== "done") add(tab, child.status);
    }
  }
  return result;
}

function tabIcon(program, states, t) {
  const box = h_flex().relative().flex_none().size(16).items_center().justify_center();
  if (program?.icon) box.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14));
  else box.child(svg("mods/workspace-chrome/monitor.svg").size(14).text_color(t.muted));
  if (states.has("blocked")) box.child(h_flex().absolute().right(-4).top(-4).size(10)
    .items_center().justify_center().rounded_full().bg(t.blocked).text_color(t.chrome).text_size(9).font_bold().child("!"));
  else if (states.has("done")) box.child(div().absolute().right(-3).top(-3).size(7)
    .rounded_full().border(1).border_color(t.chrome).bg(t.ansi4 || t.done));
  if (states.has("working")) box.child(svg("mods/workspace-chrome/spinner.svg").absolute()
    .right(-4).bottom(-4).size(10).text_color(t.working).spin(900));
  return box;
}

function newSpaceArgs() {
  const f = focused();
  const s = spaces().find((x) => x.id === f?.space) ?? spaces().find((x) => x.active);
  const folder = (s && f?.space === s.id && f.cwd)
    || (s && panes().find((p) => s.tabs.some((tab) => tab.id === p.tab) && p.cwd)?.cwd)
    || s?.folder;
  return { machine: s?.machine ?? "", ...(folder ? { folder } : {}) };
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Whether a space is a linked git worktree (as the menu mod tells), from its first terminal's folder.
async function isWorktree(s) {
  const tabs = new Set(s.tabs.map((c) => c.id));
  const cwd = panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on: s.machine });
  const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, on: s.machine });
  return top.code === 0 && common.code === 0 && common.stdout.trim() !== `${top.stdout.trim()}/.git`;
}

// Closing the last tab of a worktree space removes the worktree instead (the dialog checks first).
// ask: keys (cmd-w) confirm first; the last tab already asks through tab.close or the worktree dialog.
function closeTab(id, cx, ask = false) {
  const tab = id || focused()?.tab, s = spaces().find((x) => x.tabs.some((c) => c.id === tab));
  if (s && s.tabs.length > 1 && ask) {
    const name = s.tabs.find((c) => c.id === tab)?.name;
    return openOverlay({ mod: "confirm", kind: "dialog", width: 400, height: 170, props: {
      title: `Close tab “${name}”?`,
      detail: "Its terminals end, including any agents running in it.",
      command: { name: "tab.close", args: { id: tab } },
    } });
  }
  if (!s || s.tabs.length > 1) return run("tab.close", { id: tab });
  cx.spawn(async () => {
    const linked = await isWorktree(s).catch(() => false);
    if (linked) openOverlay({ mod: "my-worktree", kind: "dialog", width: 460, height: 350, props: { space: s.id, action: "remove" } });
    else run("tab.close", { id: tab });
  });
}

// The last pane of a tab closes the tab, so it goes through closeTab's worktree check.
function closePane(id, cx, ask = false) {
  const pane = id || focused()?.pane, p = panes().find((x) => x.pane === pane);
  if (!p || panes().filter((x) => x.tab === p.tab).length > 1) return run("pane.close", pane ? { pane } : {});
  closeTab(p.tab, cx, ask);
}

// Move a terminal pane out of a multi-pane tab into its own tab in the same space.
// Lives in my-tabs (always mounted) because terminal.park destroys the source pane's my-pane view.
function detachPane(id, cx, detaching) {
  const pane = id || focused()?.pane;
  const all = panes();
  const p = all.find((x) => x.pane === pane);
  if (!p || !p.terminal) return;
  if (all.filter((x) => x.tab === p.tab).length < 2) return;
  const terminal = p.terminal;
  if (detaching.has(terminal)) return;
  const sourceTab = p.tab;
  const spaceId = spaces().find((s) => s.tabs.some((t) => t.id === sourceTab))?.id ?? null;
  const customName = p.name || null;
  const bareTerminal = terminal.includes("/") ? terminal.slice(terminal.indexOf("/") + 1) : terminal;
  detaching.add(terminal);
  cx.spawn(async (cx) => {
    try {
      // Wait for the terminal to appear in the app's live terminal table (matters right after split).
      let live = false;
      for (let left = 3000; left > 0; left -= 50) {
        if (terminals().some((t) => t.address === terminal && t.state === "live")) { live = true; break; }
        await cx.sleep(50);
      }
      if (!live) {
        notify({ title: "Couldn’t move pane to tab", body: `Terminal ${terminal} is not running.`, level: "warning" });
        return;
      }
      run("terminal.park", { terminal });
      // Wait for park to both remove the pane and finish clearing herdr.tab on core.
      let parked = false;
      for (let left = 8000; left > 0; left -= 50) {
        const goneFromPanes = !panes().some((x) => x.terminal === terminal);
        const term = terminals().find((t) => t.address === terminal);
        if (goneFromPanes && term?.state === "live" && !term.labels?.["herdr.tab"]) { parked = true; break; }
        await cx.sleep(50);
      }
      if (!parked) {
        notify({ title: "Couldn’t move pane to tab", body: "Timed out waiting for pane to detach.", level: "warning" });
        return;
      }
      const targetSpace = spaceId ? spaces().find((s) => s.id === spaceId) : null;
      if (targetSpace && !targetSpace.active) {
        run("space.select", { id: targetSpace.id });
        for (let left = 1000; left > 0; left -= 20) {
          if (spaces().find((s) => s.id === targetSpace.id)?.active) break;
          await cx.sleep(20);
        }
      }
      run("terminal.keep", { terminal, place: "tab" });
      for (let left = 5000; left > 0; left -= 50) {
        const landed = panes().find((x) => x.terminal === terminal);
        if (landed && landed.tab !== sourceTab) {
          const tab = spaces().flatMap((s) => s.tabs).find((t) => t.id === landed.tab);
          if (customName) run("tab.rename", { id: landed.tab, name: customName });
          else if (tab && (tab.name === terminal || tab.name === bareTerminal)) run("tab.rename", { id: landed.tab, name: "" });
          break;
        }
        await cx.sleep(50);
      }
    } finally {
      detaching.delete(terminal);
    }
  });
}

// Cycle focus across panes within the active tab (wrapping at the ends).
function stepPane(delta) {
  const f = focused();
  const tab = f?.tab ?? spaces().find((s) => s.active)?.tabs.find((t) => t.active)?.id;
  if (!tab) return;
  const list = panes().filter((p) => p.tab === tab);
  if (list.length < 2) return;
  const i = list.findIndex((p) => p.pane === f?.pane || (!f?.pane && p.focused));
  const next = i < 0
    ? list[delta < 0 ? list.length - 1 : 0]
    : list[(i + delta + list.length) % list.length];
  if (next) run("pane.focus", { pane: next.pane });
}

const LOCAL_HOST_KEY = "my-tabs.local-host";

function cachedLocalHost() {
  const value = shared(LOCAL_HOST_KEY);
  return typeof value === "string" ? value.trim() : "";
}

async function execHost(args) {
  let res;
  try {
    res = await exec("hostname", args);
  } catch {
    return "";
  }
  if (!res || res.code !== 0) return "";
  return String(res.stdout ?? "").trim();
}

// Short name of this computer. `hostname -s` first; otherwise the first label of `hostname`.
async function resolveLocalHost() {
  const short = await execHost(["-s"]);
  if (short) return short;
  const head = (await execHost([])).split(".")[0].trim();
  return head || "Local";
}

function rememberLocalHost(name) {
  if (checking()) return;
  if (shared(LOCAL_HOST_KEY) !== name) setShared(LOCAL_HOST_KEY, name);
}

// Capsule naming the machine the open workspace lives on. Remote uses the space's machine
// (no remote command). Local uses the cached short hostname, filled in by init().
function hostBadge(t, space, localHost) {
  if (!space) return null;
  const remote = Boolean(space.machine);
  const name = remote ? String(space.machine) : localHost;
  if (!name) return null;
  const icon = remote ? "mods/workspace-chrome/server.svg" : "mods/workspace-chrome/monitor.svg";
  const fg = remote ? t.accent : t.muted;
  return h_flex().id("workspace-host").h(24).px(8).mr(4).gap(5).flex_none().items_center().rounded(6)
    .border(1).border_color(remote ? t.accent : t.border)
    .bg(remote ? t.accent + "33" : t.raised)
    .text_color(fg).text_size(11.5).font_medium()
    .tooltip(remote ? `Remote: ${name}` : `Local: ${name}`)
    .child(svg(icon).size(12).flex_none().text_color(remote ? t.accent : t.dim))
    .child(div().max_w(130).truncate().child(name));
}

export default class Tabs extends View {
  init(_props, cx) {
    this.pressed = null;
    this.detaching = new Set();
    this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    // Cache first, so a hot reload doesn't flash empty before hostname returns.
    // herdr-app check runs init for real; exec and setShared warn there, so skip both.
    this.localHost = cachedLocalHost();
    if (!checking()) {
      cx.spawn(async (cx) => {
        const name = await resolveLocalHost();
        this.localHost = name;
        rememberLocalHost(name);
        cx.notify();
      });
    }
    // "close-tab[:id]" / "close-pane[:id]" from cmd-w, cmd-shift-w (layout:orca-* keys) and my-menu's tab Close.
    // Only the keys send no id, so only they ask first; menu and button clicks close at once.
    // The loop never settles; herdr-app check reloads and would warn about the stranded task.
    if (!checking()) cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "new-space") run("space.new", newSpaceArgs());
        else if (c === "next-pane") stepPane(1);
        else if (c === "prev-pane") stepPane(-1);
        else if (c === "close-tab" || c.startsWith("close-tab:")) closeTab(c.slice("close-tab:".length), cx, c === "close-tab");
        else if (c === "close-pane" || c.startsWith("close-pane:")) closePane(c.slice("close-pane:".length), cx, c === "close-pane");
        else if (c === "detach-pane" || c.startsWith("detach-pane:")) detachPane(c.slice("detach-pane:".length), cx, this.detaching);
      }
    });
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const activity = tabActivity();
    const visiblePanes = panes();
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const program = visiblePanes.find(p => p.tab === c.id && p.program?.agent)?.program ?? visiblePanes.find(p => p.tab === c.id)?.program;
      const states = activity.get(c.id) ?? new Set([c.status]);
      const name = /^tb\d+$/.test(c.name) ? program?.name ?? "终端" : c.name;
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "my-menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .child(tabIcon(program, states, t))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); closeTab(c.id, cx); }).child(svg("mods/pane/close.svg").size(12))));
    };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const rail = !sidebar?.hidden && w?.platform === "macos" && sidebar?.size?.px < 160;
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const popupButton = (mod, label, icon) =>
      button(`nav-${mod}`, svg(`mods/sidebar-nav/${icon}.svg`).size(15), () => run("mod.open", { name: mod }))
        .role("button").accessibility_label(label).tooltip(label).cursor_pointer().text_color(t.muted);
    const enabled = (shared("workspace.panels") ?? ["files", "changes"]).filter(id => body?.children?.some(c => c.id === id));
    this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    const mark = hostBadge(t, space, this.localHost);
    // On macOS the traffic lights replace the brand button in the narrow rail.
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .when(Boolean(sidebar?.hidden || rail), el => el.child(button("sidebar-toggle", svg("mods/workspace-chrome/sidebar.svg").size(15), () => {
        if (!rail) return run("layout.toggle", { id: "sidebar" });
        const saved = shared("sidebar.width");
        setShared("sidebar.collapsed", false);
        run("layout.resize", { id: "sidebar", px: saved >= 200 ? saved : 268 });
      }).tooltip(rail ? "展开侧栏" : "显示侧栏")))
      .when(Boolean(mark), el => el.child(mark))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar()
        .children(shown.map(item))
        .child(button("tab-new", "+", () => openOverlay({ mod: "my-new-menu", kind: "popup", width: 250, height: 543 }))
          .ml(4).bg(t.raised).text_color(t.foreground).text_size(17).font_semibold()
          .role("button").accessibility_label("新建标签页").tooltip("新建标签页").cursor_pointer()))
      .child(popupButton("automations", "自动化", "automations"))
      .child(popupButton("better-config", "插件设置", "settings"))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "文件", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "变更", "mods/changes/changes.svg")))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/my-tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/my-tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/my-tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
