import { portablePath } from "./portable.js";
// Settings belong to the main checkout on its own machine.
import { legacy, readProjects } from "./project-store.js";
import { writeProject } from "./project-write.js";
// Opened as a dialog with props { space } (my-menu's "Project settings…").
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { checking, theme, props, openOverlay, closeOverlay, spaces, panes, agents, exec, home, shared, setShared, knownAgents, pickFolder, run, notify, readTextFile } from "herdr";
import { teamScript, HOOK_VARS } from "./hooks.js";

const GROUPS = "better-sidebar.groups";
const COLORS = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const ICONS = [["auto", "自动"], ["emoji", "Emoji"], ["letter", "字母"]];
// new-worktree's built-in prompts (keep in step with its DEFAULTS).
const PROMPTS = {
  issue_prompt: 'Work on GitHub issue #{number} in {repo}: "{title}". Read it first with: gh issue view {number} -R {repo} --comments',
  pr_prompt: 'Pick up GitHub pull request #{number} in {repo}: "{title}". Read it first with: gh pr view {number} -R {repo} --comments',
};
// Where a space is now: its first terminal's live folder, else where it was made.
function place(s) {
  const tabs = new Set((s.tabs ?? []).map((c) => c.id));
  return panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || s.folder;
}

export default class ProjectSettings extends View {
  init(_props, cx) {
    this.space = spaces().find((s) => s.id === props()?.space);
    this.machine = this.space?.machine ?? null;
    this.project = undefined; // { main, name, gh } | null when not in git
    this.agents = [];
    const field = (placeholder) => { const s = InputState.new({ placeholder }); s.on("change", (_e, cx) => cx.notify()); return s; };
    this.f = {
      name: field("默认使用目录名"), emoji: field("🚀"), base: field("仓库默认分支"),
      location: field("~/.herdr/worktrees/<project>"), issue_branch: field("dev/feat/{number}"),
    };
    // The setup script: several lines, run as one shell script.
    this.f.setup = TextareaState.new({ placeholder: "pnpm i\nln -s $HERDR_ROOT_PATH/.env $HERDR_WORKTREE_PATH/.env" });
    this.f.setup.set_auto_grow(4, 12);
    this.f.setup.on("change", (_e, cx) => cx.notify());
    // What new-worktree pastes into Claude for an issue or PR; the placeholder is its built-in wording.
    for (const [k, text] of Object.entries(PROMPTS)) {
      this.f[k] = TextareaState.new({ placeholder: text });
      this.f[k].set_auto_grow(3, 10);
      this.f[k].on("change", (_e, cx) => cx.notify());
    }
    this.when = "run"; this.wait = false; this.yamlSetup = null;
    this.icon = "auto"; this.color = "ansi6"; this.agent = null; this.saved = false;
    this.members = null; // the spaces of this project, found after it's read
    this.confirming = false;
    if (checking()) return;
    cx.spawn(async (cx) => {
      const folder = this.space && place(this.space);
      const top = folder && (await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: folder, on: this.machine }).catch(() => null));
      if (top?.code !== 0) { this.project = null; return cx.notify(); }
      const common = portablePath(top.stdout.trim()), main = common.replace(/\/\.git\/?$/, "");
      const url = (await exec("git", ["remote", "get-url", "origin"], { cwd: main, on: this.machine }).catch(() => null))?.stdout?.trim() ?? "";
      const gh = /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url)?.[1] ?? null;
      try {
        this.home = this.machine ? (await exec("printenv", ["HOME"], { on: this.machine, timeout: 5000 })).stdout.trim() : portablePath(home());
        const { disk, projects } = await readProjects(this.machine, this.home);
        this.original = disk[main];
        this.old = this.machine && !this.original && legacy(this.machine)[main];
        this.fill(projects[main] ?? {});
      } catch (e) {
        this.loadError = String(e.message ?? e);
        return cx.notify();
      }
      this.project = { main, common, name: main.split("/").pop(), gh };
      cx.notify();
      // The team's script from the repo: herdr.yaml, else orca.yaml.
      this.team = await teamScript((path) => readTextFile(path, { on: this.machine }), main);
      this.yamlSetup = this.team?.script ?? null;
      cx.notify();
      // Every space on this machine whose checkout belongs to the project: its main one and its worktrees.
      const members = [];
      for (const sp of spaces().filter((x) => (x.machine ?? null) === this.machine)) {
        const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: place(sp), on: this.machine }).catch(() => null);
        if (r?.code === 0 && r.stdout.trim() === common) members.push(sp);
      }
      this.members = members;
      cx.notify();
    });
    cx.spawn(async (cx) => {
      this.agents = (await knownAgents({ on: this.machine }).catch(() => [])).filter((a) => a.installed);
      cx.notify();
    });
  }

  tilde(path) {
    return path === this.home || path.startsWith(this.home + "/") ? "~" + path.slice(this.home.length) : path;
  }

  fill(s) {
    for (const k of Object.keys(this.f)) this.f[k].set_value(k === "emoji" ? s.icon?.emoji ?? "" : k === "location" ? this.tilde(s[k] ?? "") : s[k] ?? "");
    this.icon = s.icon?.kind ?? "auto"; this.color = s.icon?.color ?? "ansi6"; this.agent = s.agent ?? null;
    this.when = this.machine && s.setupWhen !== "skip" ? "ask" : s.setupWhen ?? "run"; this.wait = Boolean(s.setupWait);
  }

  close() { closeOverlay(props()?.overlay); }

  // Blank fields are left out: the mods then do what they did before.
  save(cx, remove = false) {
    if (this.saving) return;
    const v = (k) => this.f[k].value().trim();
    const next = {
      ...(v("name") ? { name: v("name") } : {}),
      ...(this.icon !== "auto" ? { icon: { kind: this.icon, emoji: v("emoji"), color: this.color } } : {}),
      ...(v("base") ? { base: v("base") } : {}),
      ...(v("location") ? { location: portablePath(v("location")).replace(/^~(?=\/|$)/, () => this.home).replace(/\/+$/, "") } : {}),
      ...(v("issue_branch") ? { issue_branch: v("issue_branch") } : {}),
      ...(v("setup") ? { setup: v("setup") } : {}),
      ...(v("issue_prompt") ? { issue_prompt: v("issue_prompt") } : {}),
      ...(v("pr_prompt") ? { pr_prompt: v("pr_prompt") } : {}),
      ...(this.when !== "run" ? { setupWhen: this.when } : {}),
      ...(this.wait ? { setupWait: true } : {}),
      ...(this.agent != null ? { agent: this.agent } : {}),
    };
    // Editing identity remotely must not change the owner's existing run policy.
    // Any new or changed remote script requires consent on the owner too.
    if (this.machine && this.original && !next.setup && !this.original.setup &&
        this.original.setupWhen == null && this.when === "ask" && !this.policyEdited)
      delete next.setupWhen;
    this.saving = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        await writeProject(this.machine, this.project.main, this.original, remove ? {} : next);
      } catch (e) {
        this.saving = false;
        notify({ title: "Project settings not saved", body: String(e.message ?? e), level: "warning" });
        return cx.notify();
      }
      if (remove) this.remove();
      else this.close();
    });
  }

  remove() {
    if (!this.machine) setShared("orca.projects", (shared("orca.projects") ?? []).filter(path => path !== this.project.main));
    const groupKey = JSON.stringify([this.machine, this.project.common]);
    for (const sp of this.members ?? []) run("space.close", { id: sp.id, confirmed: true });
    const g = shared(GROUPS);
    if (g?.projects?.[groupKey]) {
      // Leave the merged list alone: the spaces list owns each machine's file, and deleting
      // the entry here first would make its write a no-op. Just ask it to drop the entry from
      // the folder's own machine's file (falling back to the project's machine).
      const folder = g.groups?.find((x) => x.id === g.projects[groupKey]);
      setShared("better-sidebar.forget-project", { key: groupKey, ...(folder ? { home: folder.home ?? null } : {}), nonce: Date.now() });
    }
    notify({ title: `Removed ${this.f.name.value().trim() || this.project.name}`, body: "已保留文件和工作树", timeout: 4000 });
    this.close();
  }

  // ---- drawing ----

  section(t, title) { return div().pt(18).pb(6).text_size(11.5).font_semibold().text_color(t.dim).child(title); }

  row(t, label, hint, control) {
    return h_flex().py(10).gap(16).items_center().border_b(1).border_color(t.border)
      .child(v_flex().w(190).flex_none().gap(2).child(div().text_size(13).text_color(t.foreground).child(label))
        .when(Boolean(hint), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(hint))))
      .child(div().flex_1().min_w(0).child(control));
  }

  input(t, id, state, width) {
    return div().id(id).h(32).px(10).when(Boolean(width), (el) => el.w(width)).flex().items_center().rounded(7).border_1()
      .border_color(t.input).bg(t.background).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(state).w_full().h_full().text_size(13).text_color(t.foreground));
  }

  pills(t, id, options, value, pick) {
    return h_flex().gap(4).flex_wrap().children(options.map(([v, label]) => div().id(`${id}-${v}`).h(28).px(10).flex().items_center()
      .rounded(7).text_size(12.5).cursor_pointer().border_1().border_color(v === value ? t.accent : t.border)
      .bg(v === value ? t.selected : t.background).text_color(v === value ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { pick(v); cx.notify(); }).child(label)));
  }

  button(t, id, text, onClick, solid = false) {
    return h_flex().id(id).h(34).px(14).flex_none().items_center().rounded(8).text_size(13).font_medium().border_1().cursor_pointer()
      .bg(solid ? t.foreground : t.raised).border_color(solid ? t.foreground : t.border).text_color(solid ? t.background : t.foreground)
      .hover((s) => s.opacity(0.88)).on_click((_e, cx) => onClick(cx)).child(text);
  }

  // How the sidebar will draw it with these choices.
  preview(t) {
    const name = this.f.name.value().trim() || this.project.name, emoji = this.f.emoji.value().trim();
    const tile = (child, bg) => div().size(28).flex_none().rounded(7).flex().items_center().justify_center().bg(bg).child(child);
    const icon = this.icon === "emoji" && emoji ? tile(div().text_size(16).child(emoji), COLORS[this.color] + "33")
      : this.icon === "letter" ? tile(div().text_size(13).font_bold().text_color("#ffffff").child([...name][0]?.toUpperCase() ?? "?"), COLORS[this.color])
      : tile(div().text_size(11).text_color(t.dim).child("auto"), t.raised);
    return h_flex().gap(10).items_center().child(icon).child(v_flex().child(div().text_size(14).font_semibold().child(name))
      .child(div().text_size(11.5).text_color(t.dim).child(this.project.gh ?? this.tilde(this.project.main))));
  }

  // Worktree Hooks, after Orca's: the setup script, when it runs, and whether the agent waits.
  hooks(t) {
    const card = () => v_flex().mt(8).p(14).gap(10).rounded(10).border_1().border_color(t.border).bg(t.background);
    const toggle = (on, flip) => div().id("ps-wait").w(36).h(20).flex_none().rounded(10).p(2).cursor_pointer().flex()
      .bg(on ? t.accent : t.hover).when(on, (el) => el.justify_end()).on_click((_e, cx) => { flip(); cx.notify(); })
      .child(div().w(16).h(16).rounded(8).bg(on ? t.accent_foreground : t.muted));
    const hasScript = Boolean(this.f.setup.value().trim() || this.yamlSetup);
    return v_flex()
      .child(this.section(t, "初始化"))
      .child(div().text_size(12).text_color(t.dim).child("团队脚本来自 herdr.yaml 或 orca.yaml"))
      .child(card()
        .child(v_flex().gap(3).child(div().text_size(14).font_semibold().child("初始化脚本"))
          .child(div().text_size(12.5).text_color(t.muted).child("创建工作区后执行")))
        .child(div().text_size(11.5).text_color(t.dim).child("可用环境变量"))
        .child(h_flex().gap(6).flex_wrap().children(HOOK_VARS.map(([name, about]) => div().id(`ps-var-${name}`).px(8).py(3).rounded(6)
          .border_1().border_color(t.border).bg(t.raised).text_size(11.5).font_family("JetBrains Mono").text_color(t.muted).tooltip(about).child(`$${name}`))))
        .when(Boolean(this.yamlSetup), (el) => el.child(v_flex().gap(4)
          .child(div().text_size(11.5).text_color(t.dim).child(`From ${this.team?.file ?? "herdr.yaml"} (shared with your team), runs first:`))
          .child(div().p(10).rounded(8).bg(t.raised).text_size(12).font_family("JetBrains Mono").text_color(t.muted).child(this.yamlSetup))))
        .child(div().id("ps-setup").p(10).rounded(8).border_1().border_color(t.input).bg(t.popover).cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Textarea.new(this.f.setup).w_full().text_size(12.5).font_family("JetBrains Mono").text_color(t.foreground)))
        .child(div().text_size(11.5).text_color(t.dim).child("支持 ORCA_* 环境变量")))
      .child(card().opacity(hasScript ? 1 : 0.55)
        .child(h_flex().gap(12).items_center()
          .child(v_flex().flex_1().gap(3).child(div().text_size(14).font_semibold().child("运行时机"))
            .child(div().text_size(12.5).text_color(t.muted).child("创建工作区时")))
          .child(this.pills(t, "ps-when", [["ask", "每次询问"], ...(this.machine ? [] : [["run", "默认运行"]]), ["skip", "默认跳过"]], this.when, (v) => { this.when = v; this.policyEdited = true; })))
        .child(div().h(1).bg(t.border))
        .child(h_flex().gap(12).items_center()
          .child(v_flex().flex_1().gap(3).child(div().text_size(13.5).child("等待初始化完成后启动智能体"))
            .child(div().text_size(12).text_color(t.dim).child(this.wait ? "在同一终端依次执行" : "智能体立即启动，初始化脚本在下方运行")))
          .child(toggle(this.wait, () => { this.wait = !this.wait; }))));
  }

  // The Claude prompts: full-width boxes, like the setup script, so a long prompt is readable.
  prompts(t) {
    const box = (k, title, about) => v_flex().gap(6)
      .child(v_flex().gap(3).child(div().text_size(14).font_semibold().child(title))
        .child(div().text_size(12.5).text_color(t.muted).child(about)))
      .child(div().id(`ps-${k}`).p(10).rounded(8).border_1().border_color(t.input).bg(t.popover).cursor_text()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(Textarea.new(this.f[k]).w_full().text_size(12.5).text_color(t.foreground)));
    return v_flex().mt(8).p(14).gap(12).rounded(10).border_1().border_color(t.border).bg(t.background)
      .child(box("issue_prompt", "议题提示词", "从议题创建工作区时粘贴到 Claude"))
      .child(box("pr_prompt", "PR 提示词", "从 PR 创建工作区时粘贴到 Claude"))
      .child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_size(11.5).text_color(t.dim).child("可用变量"))
        .children(["{number}", "{title}", "{repo}", "{branch}"].map((p) => div().px(8).py(3).rounded(6).border_1().border_color(t.border)
          .bg(t.raised).text_size(11.5).font_family("JetBrains Mono").text_color(t.muted).child(p))))
      .child(div().text_size(11.5).text_color(t.dim).child("留空使用默认提示词"));
  }

  removal(t) {
    const members = this.members, busy = new Set(agents().filter((a) => a.status === "working" || a.status === "blocked").map((a) => a.space));
    const live = (members ?? []).filter((sp) => busy.has(sp.id));
    const danger = (id, text, onClick, filled) => h_flex().id(id).h(34).px(14).flex_none().items_center().rounded(8).text_size(13).font_medium()
      .border_1().border_color(t.blocked).bg(filled ? t.blocked : t.background).text_color(filled ? "#ffffff" : t.blocked).cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click((_e, cx) => onClick(cx)).child(text);
    return v_flex()
      .child(this.section(t, "移除"))
      .child(this.row(t, "移除项目", "保留本地文件、工作树和分支",
        h_flex().justify_end().child(this.confirming ? div()
          : danger("ps-remove", "Remove project…", (cx) => { this.confirming = true; cx.notify(); }, false))))
      .when(this.confirming, (el) => el.child(v_flex().mt(10).p(12).gap(10).rounded(9).border_1().border_color(t.blocked + "88").bg(t.blocked + "14")
        .child(div().text_size(13).text_color(t.foreground).child(members === null ? "正在查找项目工作区…"
          : members.length ? `将关闭 ${members.length} 个工作区，${members.map((sp) => sp.name).join(", ")}.`
          : "移除项目设置和分组"))
        .when(live.length > 0, (e) => e.child(div().text_size(12.5).text_color(t.blocked)
          .child(`将停止 ${live.map((sp) => sp.name).join("、")} 中的智能体`)))
        .child(h_flex().gap(8).justify_end()
          .child(this.button(t, "ps-remove-cancel", "取消", (cx) => { this.confirming = false; cx.notify(); }))
          .when(members !== null, (e) => e.child(danger("ps-remove-confirm", "移除项目", (cx) => this.save(cx, true), true))))));
  }

  render() {
    const t = theme(), p = this.project;
    const body = p === undefined ? div().text_color(t.muted).child(this.loadError ?? "正在读取项目…")
      : p === null ? div().text_color(t.muted).child("当前目录不属于 Git 仓库")
      : v_flex()
        .child(this.preview(t))
        .when(Boolean(this.old), el => el.child(this.row(t, "Old settings on this screen", "Review the paths and script before saving to " + this.machine,
          this.button(t, "ps-import", "Load old settings", cx => { this.fill(this.old); this.old = null; cx.notify(); }))))
        .child(this.section(t, "外观"))
        .child(this.row(t, "显示名称", "在侧栏显示", this.input(t, "ps-name", this.f.name)))
        .child(this.row(t, "项目图标", "自动使用所选图片、GitHub 头像或仓库标志", v_flex().gap(8)
          .child(this.pills(t, "ps-icon", ICONS, this.icon, (v) => { this.icon = v; }))
          .when(this.icon === "emoji", (el) => el.child(this.input(t, "ps-emoji", this.f.emoji, 90)))
          .when(this.icon !== "auto", (el) => el.child(h_flex().gap(6).children(Object.entries(COLORS).map(([k, hex]) =>
            div().id(`ps-color-${k}`).size(22).rounded(11).cursor_pointer().bg(hex).border_2().border_color(k === this.color ? t.foreground : t.popover)
              .on_click((_e, cx) => { this.color = k; cx.notify(); })))))))
        .child(this.section(t, "工作区"))
        .child(this.row(t, "默认基线分支", "新分支起点", this.input(t, "ps-base", this.f.base)))
        .child(this.row(t, "工作区位置", "新工作区的存放目录", h_flex().gap(8)
          .child(div().flex_1().min_w(0).child(this.input(t, "ps-location", this.f.location)))
          .when(!this.machine, el => el.child(this.button(t, "ps-pick", "选择…", (cx) => cx.spawn(async (cx) => {
            const dir = await pickFolder({ prompt: "选择工作区目录" }).catch(() => null);
            if (dir) this.f.location.set_value(this.tilde(portablePath(dir)));
            cx.notify();
          }))))))
        .child(this.row(t, "议题分支名", "可使用 {number} 和 {slug}", this.input(t, "ps-issue", this.f.issue_branch)))
        .child(this.hooks(t))
        .child(this.section(t, "启动选项"))
        .child(this.row(t, "默认 CLI", "在新工作区启动", this.pills(t, "ps-agent",
          [[null, this.machine ? "上次使用" : "跟随全局"], ["", "仅打开终端"], ...this.agents.map((a) => [a.name, a.name])], this.agent, (v) => { this.agent = v; })))
        .when(!this.machine, el => el.child(this.row(t, "Git 与 AI", "分支命名、提交、PR 与冲突解决",
          this.button(t, "ps-git-ai", "配置…", () => openOverlay({ mod: "better-config", kind: "dialog",
            width: 860, height: 620, props: { gitAIProject: p.main } })))))
        .child(this.prompts(t))
        .child(this.removal(t));
    return v_flex().id("project-settings").size_full().bg(t.popover).text_size(13).text_color(t.foreground)
      .child(h_flex().h(52).flex_none().px(20).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().text_size(16).font_semibold().child(this.machine ? "项目设置 · " + this.machine : "项目设置"))
        .child(div().text_size(11.5).text_color(t.dim).child("Esc")))
      .child(div().id("ps-body").flex_1().min_h(0).overflow_y_scrollbar().px(20).py(16).child(body))
      .child(h_flex().h(60).flex_none().px(20).gap(8).items_center().justify_end().border_t(1).border_color(t.border)
        .child(div().flex_1().text_size(11.5).text_color(t.dim).child("留空使用默认设置"))
        .child(this.button(t, "ps-cancel", "取消", () => this.close()))
        .when(Boolean(p), (el) => el.child(this.button(t, "ps-save", this.saving ? "保存中…" : "保存", (cx) => this.save(cx), true))));
  }
}
