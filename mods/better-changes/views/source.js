import { syncAction, primaryAction, actionLabel } from "../git/actions.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, TextareaState } from "gpui-base";
import { spaces, exec, appHome, theme, openOverlay, shared, setShared } from "herdr";
import { pathKey, python } from "../portable.js";
import { TextButton, TextBox, Message, Icon, SplitButton, Menu, MenuOption, MenuDivider } from "./ui.js";

const reviewName = s => s?.provider === "GitLab" ? "MR" : "PR";
const webPath = s => s.server + "/" + s.repo + (s.provider === "GitLab" ? "/-" : "");

const progress = {
  fetch: "正在获取…", push: "正在推送…", pull: "正在拉取…", sync: "正在同步…",
  lookup: "正在检查请求…", create: "正在创建请求…", message: "正在生成…", description: "正在生成…",
};

async function request(root, data) {
  const args = ["-B", appHome() + "/mods/better-changes/source_control.py", JSON.stringify(data)];
  const result = await exec(python, args, { cwd: root, timeout: 240000 });
  if (result.code !== 0) throw new Error(result.stderr || "Git helper failed");
  const response = JSON.parse(result.stdout);
  if (response.error) throw new Error(response.error);
  return response;
}

function field(label, rows, value = "") {
  const input = TextareaState.new({ placeholder: label, rows });
  input.set_value(value);
  input.on("change", (_e, cx) => cx.notify());
  return input;
}

const row = () => h_flex().items_center().gap(4);
const stretch = () => div().flex_1().min_w(0).truncate();
const labels = { push: "推送", pull: "拉取", sync: "同步", fetch: "获取" };

export const sourceMethods = {
  platformAction(action, cx) {
    const s = this.sourceState;
    if (this.busy || !s || !this.isCurrent(this.context)) return;
    const { context, root, platformForm: f } = this;
    const data = { ...s, action };
    if (f && ["connect", "test", "disconnect"].includes(action)) {
      data.server = f.server.value().trim();
      data.provider = f.kind;
    }
    if (action === "accept") Object.assign(data, { number: this.pr.number, base: this.pr.baseRefName });
    if (action === "newIssue") Object.assign(data, { title: this.issueForm.title.value(), body: this.issueForm.body.value() });
    this.reviewRevision = (this.reviewRevision || 0) + 1;
    this.busy = true;
    this.note = this.feedback = this.confirmReview = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await request(root, data);
        if (!this.isCurrent(context)) return;
        if (result.instances) {
          this.nextHostedCheck = 0;
          this.platformForm = { instances: result.instances,
            server: field("https://git.example.com", 1, data.provider && data.provider !== "GitHub" ? data.server : ""),
            kind: data.provider && data.provider !== "GitHub" ? data.provider : "GitLab" };
        }
        if (result.pr) {
          this.pr = result.pr;
          this.showReview = true;
          if (result.pr.state !== "MERGED") this.feedback = "合并状态待确认，请刷新";
        }
        if (action === "newIssue") this.issueForm = this.issueList = null;
        if (result.issues) this.issueList = result.issues;
        if (result.status) this.feedback = result.status;
      } catch (e) {
        if (this.isCurrent(context)) this.note = e.message;
      } finally {
        this.busy = false;
        this.refresh(cx);
        cx.notify();
      }
    });
  },

  renderPlatform() {
    const s = this.sourceState;
    const f = this.platformForm;
    const pr = this.pr;
    const lab = s.provider === "GitLab";
    const button = (id, label, fn, active = false) => TextButton({ id, label, active, onClick: cx => {
      if (!this.busy && this.isCurrent(this.context)) { fn(cx); cx.notify(); }
    }});
    const action = (id, label) => button("platform-" + id, label, cx => this.platformAction(id, cx));
    const title = f ? "Git 托管平台" : this.issueList ? "议题" : reviewName(s) + " #" + pr.number;
    const panel = v_flex().id("platform-panel").flex_1().min_h(0).overflow_y_scrollbar()
      .p(10).gap(10).text_size(13).text_color(theme().foreground)
      .child(row().child(button("platform-back", "‹ 变更", () => {
        this.platformForm = this.issueForm = this.issueList = this.showReview = this.confirmReview = this.note = this.feedback = null;
      })).child(stretch()).child(title));
    if (f) {
      panel.child(row().child("GitHub").child(stretch()).child("github.com · gh")
        .child(action("githubTest", "测试连接")));
      for (const [server, instance] of Object.entries(f.instances)) {
        panel.child(row().child(stretch().tooltip(server).child(instance.provider + " · " + instance.login))
          .child(button("choose-" + server, "管理", () => {
            f.server.set_value(server); f.kind = instance.provider; this.note = this.feedback = null;
          }))).child(div().truncate().tooltip(server).child(server));
      }
      const choices = row();
      for (const kind of ["GitLab", "Gitea", "Gitee"])
        choices.child(button("type-" + kind, kind, () => {
          f.kind = kind;
          if (kind === "Gitee") f.server.set_value("https://gitee.com");
          else if (f.server.value() === "https://gitee.com") f.server.set_value("");
        }, f.kind === kind));
      panel.child("添加或更新实例").child(choices)
        .child(TextBox({ id: "server-url", label: "服务器地址", state: f.server, height: 44 }))
        .child(action("connect", "从剪贴板读取令牌并连接"));
      if (f.instances[f.server.value().trim().replace(/\/+$/, "")]?.provider === f.kind)
        panel.child(row().child(action("test", "测试连接")).child(stretch()).child(action("disconnect", "移除授权")));
    } else if (this.issueList) {
      if (this.issueForm) {
        panel.child(TextBox({ id: "issue-title", label: "标题", state: this.issueForm.title, height: 42 }))
          .child(TextBox({ id: "issue-body", label: "描述", state: this.issueForm.body, height: 160 }))
          .child(action("newIssue", "创建议题"));
      } else {
        panel.child(row().child(button("new-issue", "新建议题", () => {
          this.issueForm = { title: field("标题", 1), body: field("描述", 6) };
        })).child(stretch()).child(action("issues", "刷新")));
        if (!this.issueList.length) panel.child("暂无待处理议题");
        for (const item of this.issueList)
          panel.child(div().id("issue-" + item.number).cursor_pointer().whitespace_normal()
            .on_click((_e, cx) => cx.open_url(webPath(s) + "/issues/" + item.number))
            .child("#" + item.number + "  " + item.title));
      }
    } else {
      const merged = pr.state === "MERGED";
      panel.child(div().whitespace_normal().child(pr.title))
        .child(div().whitespace_normal().child(pr.headRefName + " → " + pr.baseRefName))
        .child(row().child(merged ? "已合并" : pr.isDraft ? "草稿" : pr.state === "OPEN" ? "待合并" : "已关闭")
          .child(stretch()).child(button("open-review", "在浏览器打开", cx =>
            cx.open_url(webPath(s) + (lab ? "/merge_requests/" : "/pulls/") + pr.number)))
          .child(this.sourceButton("lookup", "刷新")));
      if (merged && this.workspaceTarget())
        panel.child(button("review-delete", "删除工作区…", () => this.deleteWorkspace()));
      else if (!merged && pr.state === "OPEN" && !pr.isDraft && !pr.isCrossRepository) {
        if (s.head !== pr.headRefOid) panel.child("提交已变化，请同步并刷新");
        else if (this.confirmReview) panel.child(row().child(action("accept", "确认合并到 " + pr.baseRefName))
          .child(button("cancel-review", "取消", () => { this.confirmReview = false; })));
        else panel.child(button("review-merge", "合并 " + reviewName(s), () => { this.confirmReview = true; }));
      }
      if (pr.body) panel.child(div().whitespace_normal().child(pr.body));
    }
    if (this.busy || this.note || this.feedback) panel.child(Message(this.note || this.feedback || "正在处理…", !!this.note));
    return panel;
  },

  clearSource() {
    this.nextHostedCheck = 0;
    this.issueList = this.issueForm = this.showReview = this.confirmReview = null;
    this.scopeOpen = this.filterOpen = false;
    this.fileFilter?.set_value("");
    this.scope = "all";
    this.review = null;
    this.prIntent = false;
    this.sourceState = this.prForm = this.pr = this.merge = this.feedback = null;
  },

  async readSource(context, cx) {
    if (this.on || !this.isCurrent(context)) return;
    try {
      const s = await request(this.root, { action: "state" });
      if (!this.isCurrent(context)) return;
      const last = this.sourceState;
      if (last && ["branch", "identity", "target"].some(k => s[k] !== last[k])) {
        this.clearSource();
        this.note = null;
      }
      if (last?.head !== s.head) {
        this.confirmReview = null;
        if (this.pr?.state === "MERGED") this.pr = this.showReview = null;
        this.merge = null;
        this.feedback = null;
      }
      this.sourceState = s.branch ? s : null;
      if (s.repo && s.provider !== "GitHub" && s.head && s.target !== s.base &&
          !this.busy && !this.showReview && !this.prForm && !this.platformForm &&
          (!this.nextHostedCheck || last?.head !== s.head || Date.now() >= this.nextHostedCheck)) {
        this.nextHostedCheck = Date.now() + 60000;
        const revision = this.reviewRevision;
        const root = this.root;
        cx.spawn(async next => {
          const result = await request(root, { ...s, action: "lookup" }).catch(() => null);
          if (!result) return;
          if (!this.isCurrent(context) || this.busy || this.prForm || this.showReview ||
              this.reviewRevision !== revision || this.sourceState?.identity !== s.identity ||
              this.sourceState?.head !== s.head || this.sourceState?.branch !== s.branch) return;
          this.pr = result.pr;
          next.notify();
        });
      }
    } catch (e) {
      if (this.isCurrent(context)) {
        this.clearSource();
        this.note = e.message;
      }
    }
  },

  sourceAction(action, cx) {
    const { root, context, sourceState: s, prForm: form, messageRevision } = this;
    if (!s || this.busy || !this.isCurrent(context)) return;
    if (action === "publish") action = "push";
    if (this.loading) {
      if (action === "lookup") cx.timer.after(100, next => {
        if (this.isCurrent(context) && this.sourceState?.branch === s.branch && !this.prForm)
          this.sourceAction("lookup", next);
      });
      return;
    }
    const data = { ...s, action, merge: this.merge };
    if (form) Object.assign(data, {
      base: form.base.value().trim(), title: form.title.value(), body: form.body.value(), draft: form.draft,
    });
    this.reviewRevision = (this.reviewRevision || 0) + 1;
    this.busy = true;
    this.operation = action;
    this.note = this.feedback = this.merge = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await request(root, data);
        if (!this.isCurrent(context)) return;
        if (result.merge) this.merge = result.merge;
        if (result.status) {
          this.feedback = result.status;
          setShared("better-changes.reload", { root, on: null, at: Date.now() });
        }
        if (action === "message" && messageRevision === this.messageRevision) {
          this.message = result.title;
          this.input.set_value(result.title);
          this.messageRevision++;
        }
        if (result.pr) {
          this.prIntent = false;
          this.pr = result.pr;
          this.prForm = null;
          this.confirmReview = false;
          if (s.provider === "GitHub") this.openPR();
          else this.showReview = true;
        } else if (action === "lookup") {
          this.pr = this.showReview = null;
          if (this.total) {
            this.prIntent = true;
            this.scope = "local";
            this.filterOpen = false;
            this.fileFilter.set_value("");
            return;
          }
          this.startPR(s);
        } else if (action === "description" && form === this.prForm &&
            data.base === form.base.value().trim() && data.title === form.title.value() && data.body === form.body.value()) {
          form.title.set_value(result.title);
          form.body.set_value(result.body);
        }
      } catch (e) {
        if (this.isCurrent(context)) this.note = e.message;
      } finally {
        this.busy = false;
        this.operation = null;
        this.refresh(cx);
        cx.notify();
      }
    });
  },

  startPR(s) {
    this.prIntent = false;
    this.scope = "all";
    this.prForm = { base: field("目标分支", 1, s.base), title: field("标题", 1),
                    body: field("描述", 8), draft: false };
  },

  renderIntent() {
    return row().text_size(12).text_color(theme().foreground)
      .child(stretch().child("准备创建 " + reviewName(this.sourceState)))
      .when(!!this.total && !!this.review?.total, el => el.child(TextButton({
        id: "committed-only", label: "仅使用已提交内容", onClick: cx => {
          if (!this.busy && this.isCurrent(this.context)) { this.startPR(this.sourceState); cx.notify(); }
        },
      })))
      .child(TextButton({ id: "cancel-intent", label: "取消", onClick: cx => {
        this.prIntent = false;
        this.scope = "all";
        cx.notify();
      }}));
  },

  workspaceTarget() {
    const s = this.sourceState;
    const space = spaces().find(w => w.active);
    if (!s?.linked || !space || space.machine || pathKey(space.folder) !== pathKey(this.root)) return null;
    return { space: space.id, folder: this.root, action: "remove", head: s.head, branch: s.branch,
      repo: s.repo, number: this.prNumber(), merged: !!this.mergedNumber(), pr: s.repo + "#" + this.prNumber() };
  },

  deleteWorkspace() {
    const target = this.workspaceTarget();
    if (target && !this.busy && this.isCurrent(this.context))
      openOverlay({ mod: "my-worktree", kind: "dialog", width: 480, height: 400, props: target });
  },

  mergedNumber() {
    const s = this.sourceState;
    if (!s?.repo) return null;
    if (s.provider !== "GitHub") return this.pr?.state === "MERGED" && this.pr.headRefOid === s.head ? this.pr.number : null;
    const key = s.repo.toLowerCase() + ":" + s.target + ":" + s.head;
    const event = shared("issues.merged");
    if (event?.key === key) return event.number;
    if (this.pr?.state === "MERGED" && this.pr.headRefOid === s.head) return this.pr.number;
    return shared("better-sidebar.merged-prs")?.[key];
  },

  openPR() {
    openOverlay({ mod: "issues", kind: "dialog", width: 0.86, height: 0.9, props: { issue: {
      workspace: this.workspaceTarget(), repo: this.sourceState.repo, number: this.pr.number, on: null, pr: true, folder: this.root, machine: null,
    } } });
  },

  sourceButton(action, label, enabled = true) {
    const active = enabled && !this.busy && (!this.loading || action === "lookup");
    return TextButton({ id: "git-" + action, label,
      onClick: cx => active && this.sourceAction(action, cx),
    }).opacity(active ? 1 : 0.45);
  },

  prNumber() {
    const s = this.sourceState;
    if (s.provider !== "GitHub") return this.pr?.number;
    return this.mergedNumber() || this.pr?.number || shared("better-sidebar.open-prs")?.[s.repo.toLowerCase() + ":" + s.target];
  },

  renderBranch() {
    const s = this.sourceState;
    const t = theme();
    const number = this.prNumber();
    const base = this.pr?.baseRefName || s.base;
    const branch = row().gap(7).child(Icon("branch"))
      .child(stretch().font_medium().tooltip(s.branch).child(s.branch));
    if (s.ahead || s.behind)
      branch.child(div().text_color(t.dim).child("↑" + s.ahead + " ↓" + s.behind));
    if (s.repo && s.head)
      branch.child(this.sourceButton("lookup", this.mergedNumber() ? "已合并 #" + number : number ? reviewName(s) + " #" + number : "创建 " + reviewName(s)));
    const box = v_flex().px(12).py(7).gap(3).text_size(13).text_color(t.foreground).child(branch);
    box.child(row().child(TextButton({ id: "hosting", label: (s.provider || "托管平台") + "  ▾",
      onClick: cx => this.platformAction("instances", cx) }))
      .when(!!s.repo && s.provider !== "GitHub", el => el.child(TextButton({ id: "forge-issues", label: "议题",
        onClick: cx => this.platformAction("issues", cx) }))).child(stretch())
      .when(!!s.server, el => el.child(div().truncate().text_size(11).text_color(t.dim).child(s.server.replace(/^https?:\/\//, "")))));
    if (s.remote) {
      const target = s.remote + "/" + base;
      box.child(row().text_size(11).text_color(t.dim)
        .child(stretch().tooltip(target).child("↳  " + target))
        .child(this.sourceButton("fetch", "获取")));
    }
    return box;
  },

  remoteOptions() {
    const s = this.sourceState;
    if (!s || this.busy) return [];
    const option = (action, icon, label) => MenuOption({
      id: "remote-" + action, icon, label, onClick: cx => {
        this.commitMenuOpen = false;
        this.sourceAction(action, cx);
        cx.notify();
      },
    });
    const items = [MenuDivider()];
    if (s.repo && s.head) items.push(option("lookup", "branch", this.prNumber() ? "查看 " + reviewName(s) : "创建 " + reviewName(s)));
    if (s.remote && s.head) {
      if (!s.behind) items.push(option("push", "push", "推送"));
      if (s.tracked) items.push(option("pull", "pull", "拉取"));
      items.push(option("sync", "sync", "同步"));
    }
    if (s.remote) items.push(option("fetch", "refresh", "获取"));
    if (this.workspaceTarget()) items.push(MenuDivider(), MenuOption({
      id: "delete-workspace", label: "删除工作区…", icon: "trash",
      onClick: cx => { this.commitMenuOpen = false; this.deleteWorkspace(); cx.notify(); },
    }));
    return items.length > 1 ? items : [];
  },

  renderFileTools(count) {
    const t = theme();
    const scopes = { all: "所有更改", local: "未提交", branch: "已提交" };
    const menu = Menu({
      id: "change-scope", open: !!this.scopeOpen, focus: this.scopeFocus, anchor: "top_left",
      onOpenChange: (open, cx) => { this.scopeOpen = open; cx.notify(); },
      trigger: row().id("scope-trigger").cursor_pointer().child(scopes[this.scope] || scopes.all).child(Icon("chevron-down", 12)),
      children: Object.entries(scopes).map(([key, label]) => MenuOption({
        id: "scope-" + key, icon: key === "branch" ? "commit" : "file", label, selected: this.scope === key,
        onClick: cx => { this.scope = key; this.scopeOpen = false; cx.notify(); },
      })),
    });
    return v_flex().px(10).py(6).gap(6).text_size(12).text_color(t.foreground)
      .child(row().child(menu).child(stretch().text_size(11).text_color(t.dim).child(count + " 个文件"))
        .child(TextButton({ id: "filter-files", icon: "search", label: "", active: !!this.filterOpen, onClick: cx => {
          this.filterOpen = !this.filterOpen;
          if (this.filterOpen) this.fileFilter.focus();
          else this.fileFilter.set_value("");
          cx.notify();
        }}))
        .child(TextButton({ id: "toggle-view", icon: this.view === "tree" ? "flat" : "tree", label: "",
          onClick: cx => this.setView(this.view === "tree" ? "flat" : "tree", cx) })))
      .when(!!this.filterOpen, el => el.child(Input.new(this.fileFilter).h(28).px(6).rounded(5).bg(t.raised)));
  },

  renderStatus() {
    if (this.merge) return row()
      .child(stretch().child("分支已分叉"))
      .child(this.sourceButton("sync", "合并并推送"))
      .child(TextButton({ id: "cancel-merge", label: "取消", onClick: cx => { this.merge = null; cx.notify(); } }));
    return Message(this.note || progress[this.operation] || this.feedback || "", !!this.note);
  },

  sourcePrimary(menu) {
    const s = this.sourceState;
    if (s && this.mergedNumber() && !this.total && this.commitMode !== "amend" && !this.merge) {
      const remove = !!this.workspaceTarget();
      return SplitButton({ id: "commit", menu, icon: remove ? "trash" : "branch",
        label: remove ? "删除工作区…" : "查看已合并 " + reviewName(s) + " #" + this.mergedNumber(),
        primary: false, enabled: !this.busy,
        onClick: cx => remove ? this.deleteWorkspace() : this.sourceAction("lookup", cx) });
    }
    const action = primaryAction(this);
    if (!action) return null;
    const label = actionLabel(action, s) || (this.prNumber() ? "查看 " + reviewName(s) + " #" + this.prNumber() : "创建 " + reviewName(s));
    const icons = { stage: "plus", lookup: "branch", publish: "push" };
    return SplitButton({ id: "commit", icon: icons[action] || action,
      label: progress[this.operation] || label, enabled: !this.busy && (!this.loading || action === "lookup"),
      onClick: cx => action === "stage" ? this.indexAction("stage", null, cx) : this.sourceAction(action, cx), menu });
  },

  renderPR() {
    const f = this.prForm;
    const s = this.sourceState;
    const t = theme();
    const action = syncAction(s);
    const valid = !!f.title.value().trim() && !!f.base.value().trim() && f.base.value().trim() !== s.target;
    const panel = v_flex().id("pr-form").flex_1().min_h(0).overflow_y_scrollbar()
      .gap(10).p(10).text_size(12).text_color(t.foreground)
      .child(row().child(TextButton({ id: "back-pr", icon: "chevron-left", label: "变更", onClick: cx => {
        if (!this.busy) { this.prForm = this.note = this.merge = null; cx.notify(); }
      }})).child(stretch()).child("新建 " + reviewName(s)))
      .child(div().truncate().text_color(t.dim).tooltip(s.repo).child(s.repo))
      .child(row().child(Icon("branch")).child(stretch().tooltip(s.target).child(s.target)))
      .child("目标分支")
      .child(TextBox({ id: "pr-base", label: "目标分支", state: f.base, height: 38 }))
      .child(TextBox({ id: "pr-title", label: "标题", state: f.title, height: 48 }))
      .child(TextBox({ id: "pr-body", label: "描述", state: f.body, height: 180 }))
      .child(row().child(TextButton({ id: "draft-pr", label: f.draft ? "✓ 草稿" : "草稿", active: f.draft,
        onClick: cx => { if (!this.busy) { f.draft = !f.draft; cx.notify(); } } }))
        .child(stretch()).child(this.sourceButton("description", "✦ AI 生成", !!f.base.value().trim())));
    if (this.note || this.feedback || this.merge || this.busy) panel.child(this.renderStatus());
    if (this.merge) return panel;
    return panel.child(SplitButton({ id: "submit-pr", icon: action === "publish" ? "push" : action || "branch",
      label: actionLabel(action, s) || (f.draft ? "创建草稿 " + reviewName(s) : "创建 " + reviewName(s)),
      enabled: !this.busy && !this.loading && (!!action || valid),
      onClick: cx => this.sourceAction(action || "create", cx), menu: null }));
  },
};
