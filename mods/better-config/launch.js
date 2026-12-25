import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { knownAgents } from "herdr";
import { defaults, override, saveArgs, splitArgs } from "./agent-launch.js";

export const LAUNCH_SECTION = "*launch";

export class LaunchSettings {
  constructor(main, project) {
    this.main = main;
    this.scope = project ? main : "";
    this.fields = new Map();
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
        saveArgs(key, scope, state.value());
        field.saved = state.value();
        cx.notify();
      };
      state.on("change", (_, cx) => {
        try { splitArgs(state.value()); field.error = ""; }
        catch (e) { field.error = e.message; }
        cx.notify();
      });
      state.on("submit", commit);
      state.on("blur", commit);
    }
  }

  render(view, t) {
    const panel = v_flex().gap(16).text_size(13).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().child("CLI 启动参数"))
        .child(view.button(t, "launch-detect", this.busy ? "检测中…" : "重新检测", cx => this.detect(cx))))
      .when(!!this.main, el => el.child(h_flex().items_center().gap(12)
        .child(view.segments(t, "launch-scope", { global: "全局", project: "当前项目" },
          this.scope ? "project" : "global", (v, cx) => {
            this.scope = v === "project" ? this.main : "";
            this.load();
            cx.notify();
          }))
        .when(!!this.scope, line => line.child(div().flex_1().truncate().tooltip(this.main)
          .text_color(t.dim).child(this.main.split("/").pop())))));
    if (this.failed) return panel.child("未能读取 CLI 列表");
    if (!this.agents?.length) return panel.child(this.busy ? "正在检测本机 CLI…" : "未检测到已安装的 CLI");
    for (const a of this.agents) {
      const { state, error, saved } = this.fields.get(a.key);
      const changed = override(a.key, this.scope) != null || state.value() !== saved;
      panel.child(v_flex().gap(8)
        .child(h_flex().items_center().gap(8).h(28)
          .child(a.tint ? svg(a.icon).size(16).text_color(t.foreground) : image(a.icon).size(16))
          .child(div().font_semibold().child(a.name))
          .child(div().flex_1().truncate().text_color(t.dim).child(a.run.join(" ")))
          .when(!!this.scope && !changed, line => line.child(div().text_color(t.dim).child("跟随全局")))
          .when(changed, line => line.child(view.button(t, "reset-" + a.key, this.scope ? "跟随全局" : "重置", cx => {
            saveArgs(a.key, this.scope, null);
            const field = this.fields.get(a.key);
            field.error = "";
            field.saved = defaults(a.key, this.scope);
            state.set_value(field.saved);
            cx.notify();
          }))))
        .child(div().border_1().border_color(error ? t.ansi1 : t.border).rounded(7).bg(t.background).px(10)
          .child(Input.new(state).w_full().h(32).text_color(t.foreground)))
        .when(!!error, el => el.child(div().text_color(t.ansi1).child(error))));
    }
    return panel;
  }
}
