import { ReviewConflict } from "./conflict-ui.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Textarea, TextareaState, InputState, Input } from "gpui-base";
import { appHome, closeOverlay, exec, theme, setShared } from "herdr";
import { hostingRequest } from "./portable.js";

const request = (cwd, data) => hostingRequest(exec, appHome(), cwd, data);
export const hostedState = cwd => request(cwd, { action: "state" });
const row = () => h_flex().gap(8).items_center().flex_none();
const fill = () => div().flex_1().min_w(0).truncate();
const status = i => i.state === "MERGED" ? "已合并" : i.state === "CLOSED" ? "已关闭" : i.isDraft ? "草稿" : "进行中";

export class HostedIssues {
  constructor(host, cwd, badge, cx, state) {
    this.host = host;
    this.cwd = cwd;
    this.state = state;
    this.badge = badge;
    this.pr = !!badge?.pr;
    this.number = badge?.number;
    this.items = [];
    this.page = this.commentsPage = 1;
    this.search = InputState.new({ placeholder: "筛选本页标题或编号" });
    this.search.on("change", (_, cx) => cx.notify());
    this.resetEditor();
    this.load(cx);
  }

  resetEditor() {
    this.title = InputState.new({ placeholder: "标题" });
    this.body = TextareaState.new({ placeholder: this.creating ? "描述" : "写评论…", rows: 4 });
  }

  load(cx, mutation) {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const s = this.state ??= await hostedState(this.cwd);
        if (!s.provider || s.provider === "GitHub" || (this.badge && this.badge.identity !== s.identity))
          throw new Error("仓库已变化，请重新打开窗口");
        const send = (action, data = {}) => request(this.cwd, {
          ...s, action, number: this.number, pr: this.pr, closed: !!this.closed, merged: this.closed === "merged", ...data,
        });
        if (mutation) {
          await send(mutation, { title: this.title.value(), body: this.body.value(),
            closed: this.item?.state === "OPEN" });
          if (mutation === "newIssue") {
            this.creating = this.closed = false;
            this.page = 1;
            this.search.set_value("");
          }
          this.resetEditor();
          setShared("issues.changed", { at: Date.now() });
        }
        if (this.number) {
          const data = await send("discussion", { page: this.commentsPage });
          this.item = data.item;
          this.recovery = this.pr && this.item.state === "OPEN" && !this.item.isCrossRepository
            ? new ReviewConflict(this.cwd, s.provider, s.repo, this.item, cx) : null;
          this.comments = data.comments;
          this.error = data.warning;
        } else {
          this.items = (await send("board", { page: this.page })).items;
        }
      } catch (e) { this.error = e.message; }
      finally { this.busy = false; cx.notify(); }
    });
  }

  list(cx, pr, closed = false, page = 1) {
    this.pr = pr;
    this.closed = closed;
    this.page = page;
    this.items = [];
    this.item = this.number = this.creating = null;
    this.search.set_value("");
    this.resetEditor();
    this.load(cx);
  }

  render() {
    const t = theme(), s = this.state;
    const button = (id, label, fn, solid = false) =>
      this.host.btn(id, t, label, cx => { if (!this.busy) fn(cx); }, { solid }).opacity(this.busy ? 0.55 : 1);
    const chip = (id, label, active, fn) =>
      this.host.chip(id, label, active, t, cx => { if (!this.busy) fn(cx); });
    const prefix = this.pr && s?.provider === "GitLab" ? "!" : "#";
    const box = v_flex().id("hosted-issues").size_full().min_h(0).rounded(12).overflow_hidden()
      .bg(t.background).text_color(t.foreground).text_size(14).p(20).gap(14);
    const header = row().child(this.host.btn("exit", t, "关闭窗口", () => closeOverlay(this.host.overlay)))
      .child(fill().child(s ? s.provider + "  ·  " + s.server + "/" + s.repo : "正在读取仓库…"));
    if (this.number || this.creating)
      header.child(button("back", "返回列表", cx => this.list(cx, this.pr, this.closed, this.page)));
    if (!this.creating) header.child(button("refresh", "刷新", cx => this.load(cx)));
    box.child(header);
    if (this.error) box.child(div().text_color(t.ansi1).whitespace_normal().child(this.error));
    if (this.busy) box.child(div().text_color(t.dim).child("处理中…"));
    const content = v_flex().id("discussion").flex_1().min_h(0).gap(10).overflow_y_scrollbar();
    const editor = () => Textarea.new(this.body).id("body").w_full().h(112).p(10).bg(t.raised).rounded(8);
    if (this.creating) {
      return box.child(Input.new(this.title).h(40).px(10).bg(t.raised).rounded(8)).child(editor())
        .child(row().child(button("create", "创建议题", cx => this.load(cx, "newIssue"), true)));
    }
    if (this.number) {
      const i = this.item;
      if (!i) return box;
      const bar = row().child(div().text_color(t.ansi2).child(status(i)))
        .child(fill().font_semibold().tooltip(i.title).child(prefix + i.number + "  " + i.title))
        .child(button("web", "在浏览器打开", cx => cx.open_url(i.url)));
      if (!this.pr) bar.child(button("state", i.state === "OPEN" ? "关闭议题" : "重新打开", cx => this.load(cx, "issueState")));
      box.child(bar);
      if (this.pr) content.child(div().text_color(t.dim).child(i.headRefName + " → " + i.baseRefName));
      const recovery = this.recovery;
      if (this.pr && recovery) content.child(recovery.render(() => this.item === i && !this.busy, this.host.overlay));
      content.child(div().whitespace_normal().child(i.body || "暂无描述"));
      for (const c of this.comments)
        content.child(v_flex().gap(6).p(12).rounded(8).bg(t.raised)
          .child(div().font_medium().child(c.author)).child(div().whitespace_normal().child(c.body)));
      const controls = row().child(button("comment", "发表评论", cx => this.load(cx, "comment"), true));
      if (this.commentsPage > 1) controls.child(button("earlier", "上一页评论", cx => { this.commentsPage--; this.load(cx); }));
      if (this.comments.length >= 30) controls.child(button("later", "下一页评论", cx => { this.commentsPage++; this.load(cx); }));
      return box.child(content).child(editor()).child(controls);
    }
    const labPR = this.pr && s?.provider === "GitLab";
    const tabs = row().child(chip("issues", "议题", !this.pr, cx => this.list(cx, false)))
      .child(chip("prs", s?.provider === "GitLab" ? "合并请求 MR" : "拉取请求 PR", this.pr, cx => this.list(cx, true)))
      .child(fill().child(Input.new(this.search).h(34).px(10).rounded(6).bg(t.raised)))
      .child(chip("open", "进行中", !this.closed, cx => this.list(cx, this.pr)))
      .child(chip("closed", labPR ? "已关闭" : "已结束", this.closed === true, cx => this.list(cx, this.pr, true)));
    if (labPR) tabs.child(chip("merged", "已合并", this.closed === "merged", cx => this.list(cx, true, "merged")));
    if (!this.pr) tabs.child(button("new", "新建议题", cx => {
      this.creating = true; this.resetEditor(); cx.notify();
    }, true));
    box.child(tabs);
    const query = this.search.value().trim().toLowerCase();
    const visible = this.items.filter(i => (prefix + i.number + " " + i.title).toLowerCase().includes(query));
    if (!visible.length && !this.busy && !this.error) content.child("暂无匹配记录");
    for (const i of visible)
      content.child(row().id("row-" + i.number).h(42).px(12).rounded(6).cursor_pointer().hover(e => e.bg(t.hover))
        .child(div().text_color(t.dim).child(prefix + i.number)).child(fill().child(i.title))
        .child(div().text_color(t.dim).child(status(i))).on_click((_, cx) => {
          if (this.busy) return;
          this.number = i.number;
          this.commentsPage = 1;
          this.load(cx);
        }));
    const footer = row().child(fill().child("第 " + this.page + " 页"));
    if (this.page > 1) footer.child(button("prev", "上一页", cx => this.list(cx, this.pr, this.closed, this.page - 1)));
    if (this.items.length >= 30) footer.child(button("next", "下一页", cx => this.list(cx, this.pr, this.closed, this.page + 1)));
    return box.child(content).child(footer);
  }
}
