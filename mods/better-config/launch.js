import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { knownAgents } from "herdr";
import { discoverModels } from "./git-ai.js";
import { launchCLI, launchOptions } from "./launch-options.js";
import { defaults, normalizeArgs, override, saveArgs, splitArgs } from "./agent-launch.js";

export const LAUNCH_SECTION = "*launch";

export class LaunchSettings {
  constructor(main, project) {
    this.main = main;
    this.scope = project ? main : "";
    this.fields = new Map();
    this.catalogs = new Map();
  }

  detect(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();
    cx.spawn(async next => {
      try {
        this.agents = (await knownAgents()).filter(a => a.installed);
        this.failed = false;
        this.load();
        this.catalogs.clear();
        this.discover(next, true);
      } catch { this.failed = true; }
      this.busy = false;
      next.notify();
    });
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
      .when(!!this.main, el => el.child(h_flex().items_center().gap(12)
        .child(view.segments(t, "launch-scope", { global: "全局", project: "当前项目" },
          this.scope ? "project" : "global", (v, cx) => {
            this.scope = v === "project" ? this.main : "";
            view.openMenu = null;
            this.load();
            this.catalogs.delete("omp");
            this.discover(cx);
            cx.notify();
          }))
        .when(!!this.scope, line => line.child(div().flex_1().truncate().tooltip(this.main)
          .text_color(t.dim).child(this.main.split("/").pop())))));
    if (this.failed) return panel.child("未能读取 CLI 列表");
    if (!this.agents?.length) return panel.child(this.busy ? "正在检测本机 CLI…" : "未检测到已安装的 CLI");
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
