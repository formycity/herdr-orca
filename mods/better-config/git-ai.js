import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, exec, shared, setShared, spaces } from "herdr";
import { python, pathKey, gitAIChoice } from "./portable.js";

export const AI_SECTION = "*git-ai";
const SETTINGS = "orca.git-ai";
const ACTIONS = { message: "提交信息", description: "PR / MR 标题和描述", branch: "自动命名分支", resolveConflicts: "冲突解决" };
const CACHE_MS = 10 * 60 * 1000;

async function probe(action, cli, main) {
  const helper = appHome() + "/mods/better-changes/source_control.py";
  const result = await exec(python, ["-B", helper, JSON.stringify({ action, cli, main })],
    { cwd: appHome(), timeout: 25000 });
  if (result.code !== 0) throw Error("检测失败");
  const data = JSON.parse(result.stdout);
  if (data.error) throw Error(data.error);
  return data;
}

function currentProject() {
  const active = spaces().find(s => s.active);
  const parent = shared("better-sidebar.space-parents")?.[active?.id];
  if (!parent?.key || active?.machine) return "";
  try {
    return JSON.parse(parent.key)[1].replace(/\\/g, "/").replace(/\/\.git\/?$/, "");
  } catch { return ""; }
}

export class GitAI {
  constructor(target) {
    this.main = target || currentProject();
    this.scope = target ? pathKey(target) : "global";
    this.catalogs = new Map();
  }

  detect(cx, refresh = false) {
    if (this.detecting || [...this.catalogs.values()].some(item => item.loading)) return;
    this.detecting = true;
    this.failed = false;
    cx.notify();
    cx.spawn(async next => {
      try {
        this.tools = (await probe("aiTools")).tools;
        this.catalogs.clear();
        this.discover(next, refresh);
      } catch {
        this.failed = true;
      } finally {
        this.detecting = false;
        next.notify();
      }
    });
  }

  choice(action) {
    return gitAIChoice(shared(SETTINGS), this.scope, action);
  }

  change(action, choice, cx) {
    const all = { ...shared(SETTINGS) };
    const group = { ...all[this.scope] };
    if (choice) group[action] = choice;
    else delete group[action];
    if (Object.keys(group).length) all[this.scope] = group;
    else delete all[this.scope];
    setShared(SETTINGS, all);
    this.discover(cx);
    cx.notify();
  }

  // Coalesce requests across actions. OMP's enabledModels depends on the project.
  discover(cx, refresh = false) {
    for (const action of Object.keys(ACTIONS)) {
      const { cli } = this.choice(action);
      if (!this.tools?.[cli] || this.catalogs.has(cli)) continue;
      const key = "git-ai.models." + cli;
      let cached;
      if (cli !== "omp") {
        try { cached = JSON.parse(localStorage.getItem(key)); } catch {}
      }
      const item = { models: cached?.models || [] };
      this.catalogs.set(cli, item);
      if (!refresh && cached?.at && Date.now() - cached.at < CACHE_MS) continue;
      const main = this.scope === "global" ? "" : this.main;
      item.loading = true;
      cx.spawn(async next => {
        try {
          const result = await probe("aiModels", cli, main);
          if (this.catalogs.get(cli) !== item) return;
          if (!result.models?.length) throw Error("empty");
          item.models = result.models;
          if (cli !== "omp") localStorage.setItem(key, JSON.stringify({ models: item.models, at: Date.now() }));
        } catch {
          item.failed = true;
        } finally {
          item.loading = false;
          if (this.catalogs.get(cli) === item) next.notify();
        }
      });
    }
  }

  render(view, t) {
    const global = this.scope === "global";
    const busy = this.detecting || [...this.catalogs.values()].some(item => item.loading);
    const panel = v_flex().gap(16).text_size(13).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(20).font_semibold().child("Git 与 AI"))
        .child(view.button(t, "ai-detect", busy ? "检测中…" : "重新检测", cx => this.detect(cx, true))))
      .when(!!this.main, el => el.child(h_flex().items_center().gap(12)
        .child(view.segments(t, "ai-scope", { global: "全局", project: "当前项目" },
          global ? "global" : "project", (value, cx) => {
            this.scope = value === "global" ? "global" : pathKey(this.main);
            this.catalogs.delete("omp");
            this.discover(cx);
            cx.notify();
          }))
        .when(!global, line => line.child(div().flex_1().truncate().tooltip(this.main)
          .text_color(t.dim).child(this.main.split("/").pop())))));
    if (this.failed) return panel.child("检测失败，请检查 Python 和插件安装路径");
    if (!this.tools) return panel.child("正在检测本机 CLI…");
    if (!Object.keys(this.tools).length) return panel.child("未检测到支持的 CLI");
    for (const [action, label] of Object.entries(ACTIONS)) {
      const { cli, model } = this.choice(action);
      const inherit = !global && !shared(SETTINGS)?.[this.scope]?.[action];
      const options = { ...(!global ? { inherit: "跟随全局" } : {}), ...this.tools, off: "关闭" };
      const item = this.catalogs.get(cli);
      const names = { "": "CLI 默认模型", ...Object.fromEntries((item?.models || []).map(id => [id, id])) };
      const hint = inherit ? (this.tools[cli] || (cli === "off" ? "已关闭" : cli + " 未安装")) +
        (cli === "off" ? "" : " · " + (model || "CLI 默认模型")) :
        !item ? (cli === "off" ? "" : "未检测到 " + cli) :
        item.loading ? "正在读取模型…" : item.failed ? (item.models.length ? "检测失败，显示上次结果" : "未获取到模型列表") :
        model && !item.models.includes(model) ? "已保存的模型不在当前列表中" : "";
      panel.child(v_flex().gap(9).border_b(1).border_color(t.border).pb(16)
        .child(h_flex().items_center().gap(10).child(div().font_semibold().child(label))
          .child(div().flex_1().truncate().text_color(t.dim).text_size(12).child(hint)))
        .child(h_flex().gap(10).items_center()
          .child(view.dropdown(t, "ai-tool-" + action, label + " CLI", options, inherit ? "inherit" : cli,
            (value, cx) => this.change(action, value === "inherit" ? null : { cli: value, model: "" }, cx), 172))
          .when(!!item && !inherit, line => line.child(view.dropdown(t, "ai-model-" + action,
            label + "模型", names, model, (value, cx) => this.change(action, { cli, model: value }, cx), 330)))));
    }
    return panel;
  }
}
