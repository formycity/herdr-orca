import { View, div, svg, image } from "gpui-kit";
import { defaultCLI, defaults, launchArgv, projectOf, splitArgs } from "./agent-launch.js";
import { readProjects } from "./project-store.js";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { theme, spaces, panes, focused, home, knownAgents, run, openOverlay, closeOverlay, props, window, keys, shared, setShared } from "herdr";

// The last agents each machine reported, shown at once while knownAgents() checks again.
const KNOWN = "new-menu.agents";

function newSpaceArgs(space) {
  const f = focused();
  const folder = (space && f?.space === space.id && f.cwd)
    || (space && panes().find((p) => space.tabs.some((tab) => tab.id === p.tab) && p.cwd)?.cwd)
    || space?.folder;
  return { machine: space?.machine ?? "", ...(folder ? { folder } : {}) };
}

function shortcut(name) {
  const k = keys().find(b => b.section === "global" && b.action === name);
  if (!k?.keys.trim()) return "";
  const mac = window()?.platform === "macos";
  const names = mac ? { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘", fn: "fn" } : { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Super", fn: "Fn" };
  const alias = { secondary: mac ? "cmd" : "ctrl", super: "cmd", win: "cmd" };
  return k.keys.trim().split(/\s+/).map(stroke => {
    const parts = stroke.split("-");
    let key = parts.pop();
    if (key === "") { key = "-"; parts.pop(); }
    const held = new Set(parts.map(m => alias[m.toLowerCase()] ?? m.toLowerCase()));
    if (/^[A-Z]$/.test(key)) held.add("shift");
    const label = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1).toLowerCase();
    return [...Object.keys(names).filter(m => held.has(m)).map(m => names[m]), label].join(mac ? "" : "+");
  }).join(" ");
}

export default class NewMenu extends View {
  init(_props, cx) {
    const space = spaces().find(s => s.active);
    const machine = space?.machine;
    this.space = space;
    this.main = projectOf(space);
    const where = machine ?? "";
    this.agents = shared(KNOWN)?.[where] ?? [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.edit = props()?.editAgent;
    if (this.main && !this.edit) {
      // Resolve project order before enabling numeric shortcuts.
      this.loadingProject = true;
      cx.spawn(async next => {
        const store = await readProjects(null, home()).catch(() => null);
        this.projectAgent = store?.projects[this.main]?.agent;
        this.loadingProject = false;
        next.notify();
      });
    }
    if (this.edit) {
      this.args = InputState.new({ value: machine ? "" : defaults(this.edit, this.main), placeholder: "无额外参数" });
      this.args.on("change", (_, cx) => {
        try { splitArgs(this.args.value()); this.error = ""; }
        catch (e) { this.error = e.message; }
        cx.notify();
      });
      this.args.on("submit", (_, cx) => this.launch(this.selected(), cx));
      this.args.focus();
    }
    cx.spawn(async cx => {
      try {
        this.agents = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [where]: this.agents });
      }
      catch { this.failed = true; }
      cx.notify();
    });
  }
  row(id, icon, name, action, hint = "", enabled = true, dismiss = true) {
    const t = theme();
    return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
      .text_color(enabled ? t.foreground : t.dim).when(enabled, el => el.hover(s => s.bg(t.selected)))
      .on_click((_, cx) => { if (enabled) { if (dismiss) closeOverlay(props().overlay); action(cx); } })
      .child(icon).child(div().flex_1().child(name)).child(div().text_size(11).text_color(t.dim).child(hint));
  }
  selected() {
    return this.agents.find(a => a.installed && a.key === this.edit);
  }

  launch(a, cx) {
    if (this.launching || !a || this.error || spaces().find(s => s.active)?.id !== this.space?.id) return;
    this.launching = true;
    const once = this.args?.value() ?? (this.space?.machine ? "" : undefined);
    cx.spawn(async () => {
      try {
        const argv = await launchArgv(a, this.main, once);
        if (spaces().find(s => s.active)?.id !== this.space?.id) return;
        closeOverlay(props().overlay);
        run("tab.new", { name: a.name, space: this.space?.id, argv });
      } finally {
        this.launching = false;
      }
    });
  }

  editor(t) {
    const a = this.selected();
    const button = (id, label, action, primary = false) => div().id(id).px(14).py(6).rounded(7)
      .cursor_pointer().bg(primary ? t.accent : t.raised).text_color(primary ? t.accent_foreground : t.foreground)
      .on_click(action).child(label);
    return v_flex().id("launch-once").track_focus(this.handle).size_full().p(20).gap(12)
      .bg(t.popover).text_color(t.foreground).text_size(13)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); closeOverlay(props().overlay); }
      })
      .child(h_flex().items_center().gap(10)
        .child(div().font_semibold().text_size(16).child((a?.name ?? this.edit) + " · 本次启动参数"))
        .child(div().flex_1().truncate().text_color(t.dim).child(a?.run.join(" ") ?? "")))
      .child(div().px(10).border_1().rounded(7).bg(t.background).border_color(this.error ? t.ansi1 : t.accent)
        .child(Input.new(this.args).h(34).w_full().text_color(t.foreground)))
      .child(div().flex_1().text_color(t.ansi1).child(this.error || (!a && this.failed ? "无法检测 CLI" : "")))
      .child(h_flex().items_center().gap(10)
        .when(!this.space?.machine, line => line.child(button("configure", "默认参数…", () => {
          closeOverlay(props().overlay);
          openOverlay({ mod: "better-config", kind: "dialog", width: 860, height: 620, props: { launchArgs: true } });
        })))
        .child(div().flex_1())
        .child(button("cancel", "取消", () => closeOverlay(props().overlay)))
        .child(button("launch", "启动", (_, cx) => this.launch(a, cx), !!a && !this.error)));
  }

  launchChoices() {
    if (this.loadingProject) return { installed: [] };
    const installed = this.agents.filter(a => a.installed);
    const name = this.space?.machine ? null : defaultCLI(this.projectAgent);
    const index = installed.findIndex(a => a.name === name);
    if (index > 0) installed.unshift(installed.splice(index, 1)[0]);
    return { installed, preferred: index >= 0 ? installed[0] : null };
  }

  render() {
    const t = theme();
    if (this.edit) return this.editor(t);
    const space = this.space;
    const { installed, preferred } = this.launchChoices();
    const choices = this.loadingProject ? [] : [...installed, ...this.agents.filter(a => !a.installed).slice(0, 2)];
    return v_flex().min_h(0).w_full().h(Math.min(522, 198 + Math.max(1, choices.length) * 31)).bg(t.popover).p(5).text_size(12.8)
      .id("new-menu").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : null;
        if (agent) this.launch(agent, cx);
      })
      .child(this.row("terminal", svg("icons/shell.svg").size(14), "终端", () => run("tab.new", { space: space?.id }), shortcut("tab.new")))
      .child(this.row("vscode", svg("mods/open-vscode/vscode.svg").size(14), "用 VS Code 打开", () => run("mod.open", { name: "open-vscode" }), shortcut("mod.open:open-vscode"), Boolean(space)))
      .child(div().px(9).pt(8).pb(4).text_size(11).text_color(t.dim).child("启动智能体"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .children(choices.map((a, i) => h_flex().items_center().flex_none()
          .child(this.row(a.key, a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14), a.name,
            cx => this.launch(a, cx), a === preferred ? "默认  1" : a.installed ? (i < 9 ? String(i + 1) : "") : "未安装", a.installed, false).flex_1().min_w(0))
          .when(a.installed, line => line.child(div().id("args-" + a.key).w(28).h(28).rounded(7).flex().items_center().justify_center()
            .cursor_pointer().tooltip("本次启动参数").text_color(t.muted).hover(s => s.bg(t.selected).text_color(t.foreground))
            .on_click(() => {
              closeOverlay(props().overlay);
              openOverlay({ mod: "my-new-menu", kind: "dialog", width: 500, height: 188, props: { editAgent: a.key } });
            }).child(svg("mods/better-changes/icons/more.svg").size(16))))))
        .when(!choices.length, el => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? "无法读取 CLI 列表" : "正在检测已安装的 CLI…"))))
      .child(div().h(1).mx(4).my(5).bg(t.border))
      .child(this.row("project", svg("mods/workspace-chrome/folder-plus.svg").size(14), "新建项目…", () => run("mod.open", { name: "new-project" }), shortcut("mod.open:new-project")))
      .child(this.row("space", div().w(14).child("+"), "新建终端工作区", () => run("space.new", newSpaceArgs(space)), shortcut("space.new")))
      .child(this.row("worktree", svg("mods/workspace-chrome/branch.svg").size(14), "新建工作区…", () => openOverlay({ mod: "new-worktree", kind: "dialog", width: 560, height: 780, props: { space: space?.id, folder: panes().find(p => p.focused)?.cwd } }), shortcut("mod.open:new-worktree"), Boolean(space)))
      .child(this.row("worktree-open", svg("mods/workspace-chrome/branch.svg").size(14), "打开工作区…", () => openOverlay({ mod: "new-worktree", kind: "dialog", width: 560, height: 780, props: { space: space?.id, folder: panes().find(p => p.focused)?.cwd, mode: "branch" } }), "", Boolean(space)));
  }
}
