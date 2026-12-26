import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { home, knownAgents } from "herdr";
import { readProjects } from "./project-store.js";
import { writeProject } from "./project-write.js";
import { discoverModels } from "./git-ai.js";
import { launchCLI, launchOptions } from "./launch-options.js";
import { defaultCLI, defaults, normalizeArgs, override, saveArgs, saveDefaultCLI, splitArgs } from "./agent-launch.js";

export const LAUNCH_SECTION = "*launch";

export class LaunchSettings {
  constructor(target = "") {
    this.scope = target;
    this.fields = new Map();
    this.catalogs = new Map();
  }

  detect(cx) {
    if (this.busy || this.saving) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async next => {
      try {
        const [agents, store] = await Promise.all([
          knownAgents(), readProjects(null, home()).catch(() => null),
        ]);
        this.agents = agents.filter(a => a.installed);
        this.store = store;
        this.saveError = false;
        this.failed = false;
        this.load();
        this.catalogs.clear();
        this.discover(next, true);
      } catch { this.failed = true; }
      this.busy = false;
      next.notify();
    });
  }

  pickDefault(name, cx) {
    if (!this.scope) {
      saveDefaultCLI(name);
      return cx.notify();
    }
    if (!this.store || this.saving || this.busy) return;
    const { disk, projects } = this.store;
    const root = this.scope;
    const value = { ...projects[root] };
    if (name == null) delete value.agent;
    else value.agent = name;
    this.saving = true;
    this.saveError = false;
    cx.notify();
    cx.spawn(async next => {
      try {
        await writeProject(null, root, disk[root], value);
        projects[root] = disk[root] = value;
      } catch { this.saveError = root; }
      this.saving = false;
      next.notify();
    });
  }

  defaultRow(view, t) {
    const row = h_flex().items_center().gap(10)
      .child(div().flex_1().font_medium().child("默认 CLI"));
    if (this.scope && !this.store) return row.child(div().text_color(t.ansi1).child("无法读取项目设置"));
    if (this.scope && (this.saving || this.busy)) return row.child(this.saving ? "保存中…" : "检测中…");
    const global = defaultCLI();
    const current = this.scope ? this.store.projects[this.scope]?.agent : global;
    const choices = {
      "@inherit": this.scope ? "跟随全局 · " + (global == null ? "上次使用" : global || "仅打开终端") : "上次使用",
      "": "仅打开终端",
      ...Object.fromEntries(this.agents.map(a => [a.name, a.name])),
    };
    if (current && !Object.hasOwn(choices, current)) choices[current] = current + "（未安装）";
    if (this.scope === this.saveError) row.child(div().text_color(t.ansi1).child("保存失败，请重新检测"));
    return row.child(view.dropdown(t, "launch-default", "默认 CLI", choices, current ?? "@inherit",
      (v, cx) => this.pickDefault(v === "@inherit" ? null : v, cx), 210, 240));
  }

  load() {
    this.fields.clear();
    const scope = this.scope;
    for (const { key } of this.agents ?? []) {
      const initial = defaults(key, scope);
      const state = InputState.new({ value: initial, placeholder: "无额外参数" });
      const field = { state, saved: initial, error: "" };
      this.fields.set(key, field);
      const commit = (_, cx) => {
        if (this.fields.get(key) !== field || field.error || state.value() === field.saved) return;
        const text = normalizeArgs(key, state.value());
        saveArgs(key, scope, text);
        field.saved = text;
        if (state.value() !== text) state.set_value(text);
        cx.notify();
      };
      field.commit = commit;
      state.on("change", (_, cx) => {
        try { splitArgs(state.value()); field.error = ""; }
        catch (e) { field.error = e.message; }
        cx.notify();
      });
      state.on("submit", commit);
      state.on("blur", commit);
    }
  }

  discover(cx, refresh = false) {
    const agent = this.agents?.find(a => a.key === this.expanded);
    const cli = agent && launchCLI(agent);
    if (cli && !this.catalogs.has(cli)) discoverModels(this.catalogs, cli, this.scope, cx, refresh);
  }

  render(view, t) {
    const panel = v_flex().gap(10).text_size(13).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().child("CLI 启动参数"))
        .child(view.button(t, "launch-detect", this.busy ? "检测中…" : "重新检测", cx => this.detect(cx))))
      .child(view.scopePicker(t));
    if (this.failed) return panel.child("未能读取 CLI 列表");
    if (!this.agents) return panel.child("正在检测本机 CLI…");
    panel.child(this.defaultRow(view, t));
    if (!this.agents.length) return panel.child("未检测到已安装的 CLI");
    for (const a of this.agents) {
      const field = this.fields.get(a.key);
      const { state, error, saved } = field;
      const changed = override(a.key, this.scope) != null || state.value() !== saved;
      const open = this.expanded === a.key;
      const command = a.run.join(" ");
      const summary = [command, state.value().trim()].filter(Boolean).join(" ");
      const card = v_flex().flex_none().rounded(12).border_1().border_color(t.border).bg(t.background)
        .child(h_flex().id("launch-card-" + a.key).px(16).py(10).gap(12).items_center()
          .role("button").accessibility_label(a.name + (open ? " 收起" : " 展开"))
          .rounded(12).cursor_pointer().hover(s => s.bg(t.hover))
          .on_click((_, cx) => {
            view.handle.focus();
            view.openMenu = null;
            this.expanded = open ? null : a.key;
            this.discover(cx);
            cx.notify();
          })
          .child(h_flex().size(30).flex_none().rounded(8).bg(t.raised).items_center().justify_center()
            .child(a.tint ? svg(a.icon).size(18).text_color(t.foreground) : image(a.icon).size(18)))
          .child(v_flex().flex_1().min_w(0).gap(3)
            .child(div().font_semibold().child(a.name))
            .child(div().truncate().font_family("JetBrains Mono").text_size(11.5).text_color(t.muted).child(summary)))
          .when(!!this.scope && !changed, line => line.child(div().text_color(t.dim).child("跟随全局")))
          .child(h_flex().size(26).flex_none().rounded(7).bg(t.raised).items_center().justify_center()
            .child(svg("mods/better-config/icons/chevron-" + (open ? "down" : "right") + ".svg").size(15).text_color(t.foreground))));
      if (!open) { panel.child(card); continue; }
      const body = v_flex().pl(58).pr(16).pb(14).gap(8);
      const cli = launchCLI(a);
      const item = this.catalogs.get(cli);
      const caption = text => div().text_color(t.muted).child(text);
      const box = () => div().border_1().border_color(t.border).rounded(7).bg(t.popover).px(10)
        .font_family("JetBrains Mono").text_size(12);
      body.child(caption("命令")).child(box().py(7).truncate().tooltip(command).child(command));
      if (cli) {
        for (const option of launchOptions(cli, error ? saved : state.value(), item)) {
          const model = option.key === "model";
          const hint = model && item?.loading ? "读取中…" : model && item?.failed ? "检测失败" : "";
          body.child(h_flex().items_center().gap(10)
            .child(caption(option.label))
            .child(div().flex_1().text_size(12).text_color(t.dim).child(hint))
            .child(view.dropdown(t, "launch-" + option.key, a.name + " " + option.label,
              option.choices, option.value, (value, cx) => {
                if (field.error) return;
                state.set_value(option.change(value));
                field.commit(null, cx);
              }, model && option.value ? 300 : 160, model ? 330 : 188,
              option.key === "permission" && option.value.includes("danger") ? t.ansi3 : null)));
        }
      }
      body.child(h_flex().items_center().h(28).child(div().flex_1().child(caption("参数")))
        .when(changed, line => line.child(view.button(t, "reset-" + a.key, this.scope ? "跟随全局" : "重置", cx => {
          saveArgs(a.key, this.scope, null);
          field.error = "";
          field.saved = defaults(a.key, this.scope);
          state.set_value(field.saved);
          cx.notify();
        }))))
        .child(box().border_color(error ? t.ansi1 : t.border)
          .child(Input.new(state).w_full().h(32).text_color(t.foreground)))
        .when(!!error, el => el.child(div().text_color(t.ansi1).child(error)));
      panel.child(card.child(body));
    }
    return panel;
  }
}
