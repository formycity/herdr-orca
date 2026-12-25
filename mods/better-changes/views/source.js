import { ReviewConflict, launchRecovery, hasConflict } from "../conflict-ui.js";
import { syncAction, primaryAction, actionLabel, needsTargetCheck } from "../git/actions.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, TextareaState } from "gpui-base";
import { spaces, exec, appHome, theme, openOverlay, shared, setShared } from "herdr";
import { pathKey, python, gitAIChoice } from "../portable.js";
import { TextButton, TextBox, Message, Icon, SplitButton, Menu, MenuOption, MenuDivider } from "./ui.js";

const reviewName = s => s?.provider === "GitLab" ? "MR" : "PR";
const webPath = s => s.server + "/" + s.repo + (["GitLab", "CNB"].includes(s.provider) ? "/-" : "");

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
    this.busy = true;
    this.note = this.feedback = this.confirmReview = null;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await request(root, data);
        if (!this.isCurrent(context)) return;
        if (result.instances) {
          this.refreshReview();
          this.platformForm = { instances: result.instances,
            server: field("https://git.example.com", 1, data.provider && data.provider !== "GitHub" ? data.server : ""),
            kind: data.provider && data.provider !== "GitHub" ? data.provider : "GitLab" };
        }
        if (result.pr) {
          this.pr = result.pr;
          this.refreshReview();
          this.showReview = true;
          if (result.pr.state !== "MERGED") this.feedback = "合并状态待确认，请刷新";
        }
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
    const title = f ? "Git 托管平台" : reviewName(s) + " #" + pr.number;
    const panel = v_flex().id("platform-panel").flex_1().min_h(0).overflow_y_scrollbar()
      .p(10).gap(10).text_size(13).text_color(theme().foreground)
      .child(row().child(button("platform-back", "‹ 变更", () => {
        this.platformForm = this.showReview = this.confirmReview = this.note = this.feedback = null;
      })).child(stretch()).child(title));
    if (f) {
      panel.child(row().child("GitHub").child(stretch()).child("github.com · gh")
        .child(action("githubTest", "测试连接")));
      panel.child(row().child("腾讯 CNB").child(stretch()).child("cnb.cool · cnb")
        .child(action("cnbTest", "测试 CLI")));
      for (const [server, instance] of Object.entries(f.instances)) {
        panel.child(row().child(stretch().tooltip(server).child(instance.provider + " · " + instance.login))
          .child(button("choose-" + server, "管理", () => {
            f.server.set_value(server); f.kind = instance.provider; this.note = this.feedback = null;
          }))).child(div().truncate().tooltip(server).child(server));
      }
      const choices = row();
      for (const kind of ["GitLab", "Gitea", "Gitee", "CNB"])
        choices.child(button("type-" + kind, kind, () => {
          f.kind = kind;
          if (kind === "CNB") f.server.set_value("https://cnb.cool");
          else if (kind === "Gitee") f.server.set_value("https://gitee.com");
          else if (["https://gitee.com", "https://cnb.cool"].includes(f.server.value())) f.server.set_value("");
        }, f.kind === kind));
      panel.child("添加或更新实例").child(choices)
        .child(TextBox({ id: "server-url", label: "服务器地址", state: f.server, height: 44 }))
        .child(action("connect", "从剪贴板读取令牌并连接"));
      if (f.instances[f.server.value().trim().replace(/\/+$/, "")]?.provider === f.kind)
        panel.child(row().child(action("test", "测试连接")).child(stretch()).child(action("disconnect", "移除授权")));
    } else {
      const merged = pr.state === "MERGED";
      panel.child(div().whitespace_normal().child(pr.title))
        .child(div().whitespace_normal().child(pr.headRefName + " → " + pr.baseRefName))
        .child(row().child(merged ? "已合并" : pr.isDraft ? "草稿" : pr.state === "OPEN" ? "待合并" : "已关闭")
          .child(stretch()).child(button("open-review", "在浏览器打开", cx =>
            cx.open_url(webPath(s) + (lab ? "/merge_requests/" : "/pulls/") + pr.number)))
          .child(this.sourceButton("lookup", "刷新")));
      const recovery = this.recovery;
      if (!merged && recovery && pr.state === "OPEN")
        panel.child(recovery.render(() => this.recovery === recovery && this.pr === pr && this.showReview &&
          !this.busy && this.isCurrent(this.context), null, () => { this.showReview = false; }));
      if (merged && this.workspaceTarget())
        panel.child(button("review-delete", "删除工作区…", () => this.deleteWorkspace()));
      else if (!merged && pr.state === "OPEN" && !pr.isDraft && !pr.isCrossRepository && !hasConflict(pr) && !recovery?.summary && !recovery?.busy) {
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
    this.recovery = this.abortToken = this.showReview = this.confirmReview = null;
    this.scopeOpen = this.filterOpen = false;
    this.fileFilter?.set_value("");
    this.scope = "all";
    this.review = null;
    this.prIntent = false;
    this.sourceState = this.prForm = this.pr = this.merge = this.feedback = null;
    this.targetCheck = null;
  },

  // Only one remote check per local tip, never one per file event or status poll.
  checkTarget(s, context, cx) {
    if (!needsTargetCheck(s)) {
      this.targetCheck = null;
      return;
    }
    const key = JSON.stringify([this.root, s.remote, s.identity, s.target, s.head]);
    if (this.targetCheck?.key === key) {
      Object.assign(s, this.targetCheck.flags);
      return;
    }
    const root = this.root;
    const check = this.targetCheck = { key, flags: { checkingTarget: true } };
    Object.assign(s, check.flags);
    cx.spawn(async next => {
      let result;
      try {
        result = await request(root, { ...s, action: "refreshTarget" });
      } catch { /* Offline: keep known tracking data, never assume a missing branch. */ }
      if (this.disposed || this.targetCheck !== check) return;
      if (!this.isCurrent(context)) {
        this.targetCheck = null;
        return;
      }
      const unknown = result ? !!result.missing && s.tracked : !s.tracked;
      check.flags = { checkingTarget: false, targetUnknown: unknown };
      if (result?.changed) {
        // The first local read can still be loading. Let follow() consume the reload once idle.
        setShared("better-changes.reload", { root, on: null, at: Date.now() });
      } else {
        Object.assign(this.sourceState, check.flags);
        next.notify();
      }
    });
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
      if (last?.pause?.token !== s.pause?.token) {
        this.abortToken = null;
        if (s.pause && this.merge) this.note = null;
      }
      this.sourceState = s.branch || s.pause ? s : null;
      this.checkTarget(s, context, cx);
      if (s.tracked && (!s.upstream || s.upstream === "refs/remotes/" + s.remote + "/" + s.branch)) {
        setShared("better-changes.checkout", { root: this.root, head: s.head, branch: s.branch,
          ahead: s.ahead, behind: s.behind, at: Date.now() });
      }
    } catch (e) {
      if (this.isCurrent(context)) {
        this.clearSource();
        this.note = e.message;
      }
    }
  },

  aiChoice(action) {
    return gitAIChoice(shared("orca.git-ai"), this.sourceState?.projectRoot, action);
  },

  sourceAction(action, cx) {
    const { root, context, sourceState: s, prForm: form, messageRevision } = this;
    if (!s || this.busy || !this.isCurrent(context)) return;
    if (action === "checking") return;
    if (action === "publish") action = "push";
    if (this.loading) {
      if (action === "lookup") cx.timer.after(100, next => {
        if (this.isCurrent(context) && this.sourceState?.branch === s.branch && !this.prForm)
          this.sourceAction("lookup", next);
      });
      return;
    }
    if (action === "fetch") this.targetCheck = null;
    const data = { ...s, action, merge: this.merge };
    if (action === "message" || action === "description") {
      const choice = this.aiChoice(action);
      if (choice.cli === "off") {
        this.note = "请先在插件设置的「Git 与 AI」中启用此功能";
        cx.notify();
        return;
      }
      Object.assign(data, choice);
    }
    if (form) Object.assign(data, {
      base: form.base.value().trim(), title: form.title.value(), body: form.body.value(), draft: form.draft,
    });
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
          this.reload = Date.now();
          setShared("better-changes.reload", { root, on: null, at: this.reload });
          this.refreshReview();
        }
        if (action === "message" && messageRevision === this.messageRevision) {
          this.message = result.title;
          this.input.set_value(result.title);
          this.messageRevision++;
        }
        if (result.pr) {
          this.prIntent = false;
          this.pr = result.pr;
          this.refreshReview();
          this.prForm = null;
          this.confirmReview = false;
          if (s.provider === "GitHub") this.openPR();
          else {
            this.showReview = true;
            this.recovery = result.pr.state === "OPEN" && !result.pr.isCrossRepository
              ? new ReviewConflict(root, s.provider, s.repo, result.pr, cx) : null;
          }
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
        if (this.isCurrent(context)) {
          if (action === "push") this.targetCheck = null;
          this.note = e.message;
        }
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

  refreshReview() {
    setShared("better-changes.review-refresh", { root: this.root, at: Date.now() });
  },

  displayedReview() {
    const s = this.sourceState;
    if (!s || this.showReview) return this.pr;
    const key = JSON.stringify([this.on ?? null, this.root]);
    const pr = shared("better-sidebar.reviews")?.[key];
    if (pr?.identity !== s.identity || pr?.branch !== s.branch || pr.state === "CLOSED") return this.pr;
    return pr;
  },

  mergedNumber() {
    const s = this.sourceState;
    if (!s?.repo) return null;
    if (s.provider !== "GitHub") {
      const pr = this.displayedReview();
      return pr?.state === "MERGED" && pr.headRefOid === s.head ? pr.number : null;
    }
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
    if (s.provider !== "GitHub") {
      const pr = this.displayedReview();
      return pr?.state === "OPEN" ? pr.number : this.mergedNumber();
    }
    return this.mergedNumber() || this.pr?.number || shared("better-sidebar.open-prs")?.[s.repo.toLowerCase() + ":" + s.target];
  },

  recover(action, cx) {
    const { sourceState: s, context, root } = this;
    if (!s || this.busy || this.loading || this.recoveryRunning || !this.isCurrent(context)) return;
    this.busy = true;
    this.note = this.feedback = this.merge = this.abortToken = null;
    cx.notify();
    cx.spawn(async next => {
      const current = () => this.isCurrent(context) && this.sourceState === s;
      try {
        if (action === "conflictAI") await launchRecovery(root, s, current);
        else {
          const result = await request(root, { ...s, action });
          if (current()) this.feedback = result.status;
        }
      } catch (e) { if (current()) this.note = e.message; }
      finally { this.busy = false; this.refresh(next); next.notify(); }
    });
  },

  renderRecovery() {
    const s = this.sourceState, pause = s.pause, t = theme();
    const names = { merge: "合并中", rebase: "变基中", "cherry-pick": "拣选中", revert: "还原中" };
    const button = (id, label, onClick, active = false) =>
      TextButton({ id, label, active, onClick: cx => { if (!this.busy && !this.loading) onClick(cx); } })
        .opacity(this.busy ? 0.5 : 1);
    const box = v_flex().px(12).py(9).gap(7).bg(t.raised).text_size(13).text_color(t.foreground)
      .child(row().child(div().font_semibold().text_color(t.ansi3).child(names[pause?.kind] || "存在冲突"))
        .child(stretch().child(s.branch || s.head.slice(0, 7)))
        .when(!!this.conflicts, el => el.child(this.conflictPaths.length + " 个冲突")));
    const controls = row();
    if (this.recoveryRunning) {
      controls.child(div().text_color(t.dim).child("Agent 正在处理冲突…"));
    } else if (pause && this.abortToken === pause.token) {
      controls.child(button("confirm-abort", "确认中止", cx => this.recover("abortGit", cx), true))
        .child(button("cancel-abort", "取消", cx => { this.abortToken = null; cx.notify(); }));
    } else {
      if (!this.conflicts && pause)
        controls.child(button("continue-git", "继续", cx => this.recover("continueGit", cx), true));
      else if (this.aiChoice("resolveConflicts").cli !== "off")
        controls.child(button("resolve-ai", "✦ AI 解决冲突", cx => this.recover("conflictAI", cx), true));
      controls.child(stretch());
      if (pause) controls.child(button("abort-git", "中止…", cx => { this.abortToken = pause.token; cx.notify(); }));
    }
    box.child(controls);
    if (this.busy || this.note) box.child(Message(this.busy ? "正在处理…" : this.note, !!this.note));
    return box;
  },

  renderBranch() {
    const s = this.sourceState;
    const t = theme();
    const number = this.prNumber();
    const base = this.displayedReview()?.baseRefName || s.base;
    const branch = row().gap(7).child(Icon("branch"))
      .child(stretch().font_medium().tooltip(s.branch).child(s.branch));
    if (s.ahead || s.behind)
      branch.child(div().text_color(t.dim).child("↑" + s.ahead + " ↓" + s.behind));
    const remote = syncAction(s);
    if (remote && this.total && !this.merge && remote !== "publish")
      branch.child(this.sourceButton(remote, actionLabel(remote, s), remote !== "checking"));
    else if (s.repo && s.head && (number || (s.target !== s.base && !remote)))
      branch.child(this.sourceButton("lookup", this.mergedNumber() ? "已合并 #" + number : number ? reviewName(s) + " #" + number : "创建 " + reviewName(s)));
    const box = v_flex().px(12).py(7).gap(3).text_size(13).text_color(t.foreground).child(branch);
    box.child(row().child(TextButton({ id: "hosting", label: (s.provider || "托管平台") + "  ▾",
      onClick: cx => this.platformAction("instances", cx) }))
      .when(!!s.repo, el => el.child(TextButton({ id: "forge-issues", label: "议题",
        onClick: () => {
          if (!this.isCurrent(this.context)) return;
          const props = s.provider === "GitHub" ? {} : { issue: {
            folder: this.root, provider: s.provider, identity: s.identity, pr: false,
          } };
          openOverlay({ mod: "issues", kind: "dialog", width: 0.92, height: 0.9, props });
        } }))).child(stretch())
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
    if (s.repo && s.head && (s.target !== s.base || this.prNumber())) items.push(option("lookup", "branch", this.prNumber() ? "查看 " + reviewName(s) : "创建 " + reviewName(s)));
    if (s.remote && s.head && !s.checkingTarget && !s.targetUnknown) {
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
    if (s && (s.linked || !syncAction(s)) && this.mergedNumber() && !this.total && this.commitMode !== "amend" && !this.merge) {
      const remove = !!this.workspaceTarget();
      return SplitButton({ id: "commit", menu, icon: remove ? "trash" : "branch",
        label: remove ? "删除工作区…" : "查看已合并 " + reviewName(s) + " #" + this.mergedNumber(),
        primary: false, enabled: !this.busy,
        onClick: cx => remove ? this.deleteWorkspace() : this.sourceAction("lookup", cx) });
    }
    const action = primaryAction(this);
    if (!action) return null;
    const label = actionLabel(action, s) || (this.prNumber() ? "查看 " + reviewName(s) + " #" + this.prNumber() : "创建 " + reviewName(s));
    const icons = { stage: "plus", lookup: "branch", publish: "push", checking: "refresh", fetch: "refresh" };
    return SplitButton({ id: "commit", icon: icons[action] || action,
      label: progress[this.operation] || label, enabled: action !== "checking" && !this.busy && (!this.loading || action === "lookup"),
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
        .child(stretch()).when(this.aiChoice("description").cli !== "off", el =>
          el.child(this.sourceButton("description", "✦ AI 生成", !!f.base.value().trim()))));
    if (this.note || this.feedback || this.merge || this.busy) panel.child(this.renderStatus());
    if (this.merge) return panel;
    return panel.child(SplitButton({ id: "submit-pr", icon: action === "publish" ? "push" : action === "checking" || action === "fetch" ? "refresh" : action || "branch",
      label: actionLabel(action, s) || (f.draft ? "创建草稿 " + reviewName(s) : "创建 " + reviewName(s)),
      enabled: action !== "checking" && !this.busy && !this.loading && (!!action || valid),
      onClick: cx => this.sourceAction(action || "create", cx), menu: null }));
  },
};
