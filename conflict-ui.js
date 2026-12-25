// Installed next to both PR viewers and the Changes panel.
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, closeOverlay, exec, run, shared, spaces, theme } from "herdr";
import { hostingRequest, gitAIChoice, pathKey } from "./portable.js";

export const hasConflict = pr => pr?.mergeable === "CONFLICTING" || pr?.mergeStateStatus === "DIRTY";
const request = (cwd, data) => hostingRequest(exec, appHome(), cwd, data);
const choice = s => gitAIChoice(shared("orca.git-ai"), s.projectRoot, "resolveConflicts");

export function recoveryTab(space) {
  return space?.tabs.find(t => t.name?.startsWith("解决冲突 · ") && ["working", "blocked"].includes(t.status));
}

export async function launchRecovery(root, state, current, overlay) {
  const space = spaces().find(w => w.active);
  if (!space || space.machine) throw Error("请在本地工作区打开");
  const selected = choice(state);
  if (selected.cli === "off") throw Error("请在「Git 与 AI」启用冲突解决");
  const result = await request(root, { ...state, ...selected, action: "conflictAI" });
  const active = spaces().find(w => w.active);
  if (!current() || active?.id !== space.id || active.tabs.find(t => t.active)?.id !== space.tabs.find(t => t.active)?.id)
    throw Error("工作区已切换，请重试");
  const target = spaces().find(w => !w.machine && pathKey(w.folder) === pathKey(result.folder)) ?? active;
  const name = "解决冲突 · " + (state.branch || state.head.slice(0, 7));
  const prior = recoveryTab(target);
  if (overlay) closeOverlay(overlay);
  if (prior) run("tab.select", { id: prior.id });
  else run("tab.new", { space: target.id, name, folder: result.folder, argv: result.argv });
}

// Only preview on an open review. Never run merge-tree from background badge polling.
export class ReviewConflict {
  constructor(folder, provider, repo, item, cx) {
    this.folder = folder;
    this.data = { provider, repo, number: item.number, base: item.baseRefName, head: item.headRefOid };
    this.reported = hasConflict(item);
    if (this.reported) this.check(cx);
  }

  check(cx) {
    if (this.busy) return;
    this.busy = "正在检查冲突…";
    this.error = "";
    cx.notify();
    cx.spawn(async next => {
      try {
        const { state, summary } = await request(this.folder, { action: "reviewConflict", ...this.data });
        this.summary = summary;
        this.state = { ...state, ...this.data, oid: summary.oid };
      } catch (e) { this.error = e.message; }
      finally { this.busy = ""; next.notify(); }
    });
  }

  start(cx, current, overlay, onLaunch) {
    if (this.busy || !current()) return;
    this.busy = "正在启动 Agent…";
    this.error = "";
    cx.notify();
    cx.spawn(async next => {
      try {
        await launchRecovery(this.folder, this.state, current, overlay);
        onLaunch?.();
      } catch (e) { this.error = e.message; }
      finally { this.busy = ""; next.notify(); }
    });
  }

  render(current, overlay, onLaunch) {
    const t = theme(), summary = this.summary;
    const panel = v_flex().gap(6).text_size(12).text_color(t.foreground);
    const button = (label, fn) => h_flex().id("pr-conflict").rounded(6).h(28).px(8).items_center()
      .justify_center().cursor_pointer().bg(t.raised).hover(el => el.bg(t.hover))
      .on_click((e, cx) => { cx.stop_propagation(); if (current()) fn(cx); }).child(label);
    if (this.reported || summary) panel.child(div().font_semibold().text_color(t.ansi3)
      .child(summary ? summary.count + " 个冲突文件 · 落后 " + summary.behind + " 个提交" : "与目标分支存在冲突"));
    if (summary) {
      for (const file of summary.files.slice(0, 5)) panel.child(div().truncate().tooltip(file).child(file));
      if (summary.count > 5) panel.child("另有 " + (summary.count - 5) + " 个文件");
    }
    if (this.error) panel.child(div().whitespace_normal().text_color(t.dim).child(this.error));
    if (this.busy) panel.child(this.busy);
    else if (!summary) panel.child(button("检查合并冲突", cx => this.check(cx)));
    else if (choice(this.state).cli !== "off")
      panel.child(button("✦ AI 解决冲突", cx => this.start(cx, current, overlay, onLaunch)));
    return panel;
  }
}
