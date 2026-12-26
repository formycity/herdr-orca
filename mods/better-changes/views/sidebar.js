// The sidebar: its tabs, options menu, file groups and commit views.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, shared, setShared } from "herdr";
import { fileTree, timeAgo } from "../git/model.js";
import {
  TEXT,
  SPIN_MS,
  codeFont,
  FileIcon,
  Chevron,
  Panel,
  PanelHeader,
  HeaderTab,
  IconButton,
  TextButton,
  GroupHeader,
  Row,
  DiffStat,
  StatusLetter,
  Message,
  Menu,
  MenuLabel,
  MenuDivider,
  MenuOption,
  TextBox,
  SplitButton,
  SplitTrigger,
} from "./ui.js";

const VIEWS = [
  { id: "flat", label: "列表", icon: "flat" },
  { id: "tree", label: "目录树", icon: "tree" },
];
const LAYOUTS = [
  { id: "inline", label: "行内", icon: "diff-inline" },
  { id: "split", label: "并排", icon: "diff-split" },
];
const ROWS_PER_PAGE = 80;

export const sidebarMethods = {
  // ── Preferences ───────────────────────────────────────────────────────────

  setTab(tab, cx) {
    this.tab = tab;
    localStorage.setItem("tab", tab);
    if (tab === "commit") this.loadCommits(cx);
    cx.notify();
  },

  setView(view, cx) {
    this.view = view;
    this.filePages = {};
    localStorage.setItem("view", view);
    cx.notify();
  },

  toggleGroup(scope, cx) {
    if (!this.collapsed.delete(scope)) this.collapsed.add(scope);
    localStorage.setItem("collapsed", JSON.stringify([...this.collapsed]));
    cx.notify();
  },

  setDiffLayout(style, cx) {
    this.diffLayout = style;
    localStorage.setItem("diff-layout", style);
    setShared("better-changes.diff-layout", style);
    cx.notify();
  },

  // ── Sidebar ───────────────────────────────────────────────────────────────

  render() {
    if (this.mode === "panel-key") return div();
    if (this.mode === "pane-header") return this.renderPaneHeader();
    if (this.mode === "diff") return this.renderDiff();
    // A space switch can render before the next context poll or before Git returns.
    if (this.removingWorkspace())
      return Panel({ id: "better-changes" }).child(Message("正在删除工作区…"));
    if (this.context && !this.isCurrent(this.context))
      return Panel({ id: "better-changes" }).child(Message("正在加载变更…"));
    return Panel({ id: "better-changes" })
      .child(this.renderHeader())
      .child(
        this.tab === "commit"
          ? this.selectedCommit
            ? this.renderCommit()
            : this.renderHistory()
          : this.renderChanges(),
      );
  },

  renderHeader() {
    const unpushed = this.committed?.unpushed.size;
    return PanelHeader()
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .ml(-8) // Lines the pills up with the list rows below.
          .gap(4)
          .items_center()
          .role("tab_list")
          .child(
            HeaderTab({
              id: "tab-changes",
              label: "变更",
              count: this.total || null,
              active: this.tab === "changes",
              onClick: (cx) => this.setTab("changes", cx),
            }),
          )
          .child(
            HeaderTab({
              id: "tab-commit",
              label: "提交历史",
              count: unpushed,
              active: this.tab === "commit",
              onClick: (cx) => this.setTab("commit", cx),
            }),
          ),
      )
      .child(
        IconButton({
          id: "refresh",
          icon: "refresh",
          label: "刷新",
          spinning: this.refreshSpinning,
          onClick: (cx) => this.refreshAll(cx),
        }),
      )
      .child(this.renderMore());
  },

  refreshAll(cx) {
    if (!this.targetCheck?.flags.checkingTarget) this.targetCheck = null;
    this.refreshReview();
    this.refresh(cx);
    if (this.tab === "commit") this.loadCommits(cx);
    if (this.refreshSpinning) return;
    this.refreshSpinning = true;
    cx.notify();
    cx.timer.after(SPIN_MS, (cx) => this.stopSpinningWhenRead(cx));
  },

  // Git usually answers at once, so the icon always makes a full turn to be seen.
  stopSpinningWhenRead(cx) {
    if (this.loading || this.commitsLoading) {
      cx.timer.after(SPIN_MS, (cx) => this.stopSpinningWhenRead(cx));
      return;
    }
    this.refreshSpinning = false;
    cx.notify();
  },

  renderMore() {
    const option = (group, choice, selected, set) =>
      MenuOption({
        id: `${group}-${choice.id}`,
        icon: choice.icon,
        label: choice.label,
        selected,
        onClick: (cx) => {
          this.menuOpen = false;
          set(choice.id, cx);
          cx.notify();
        },
      });
    return Menu({
      id: "more",
      open: this.menuOpen,
      focus: this.menuFocus,
      onOpenChange: (open, cx) => {
        this.menuOpen = open;
        cx.notify();
      },
      trigger: IconButton({ id: "more-trigger", icon: "more", label: "选项" }),
      children: [
        MenuLabel("变更"),
        ...VIEWS.map((v) =>
          option("view", v, this.view === v.id, (id, cx) => this.setView(id, cx)),
        ),
        MenuDivider(),
        MenuLabel("差异"),
        ...LAYOUTS.map((l) =>
          option("layout", l, this.diffLayout === l.id, (id, cx) => this.setDiffLayout(id, cx)),
        ),
      ],
    });
  },

  renderChanges() {
    const recovering = !!this.sourceState && !!(this.conflicts || this.sourceState.pause);
    if (!recovering && this.sourceState && (this.platformForm || (this.showReview && this.pr))) return this.renderPlatform();
    if (!recovering && this.prForm && !this.error) return this.renderPR();
    const list = v_flex().id("changes-list").flex_1().min_h(0).overflow_y_scrollbar().p(6);
    if (this.error) return list.child(Message(this.error, true));
    const query = this.filterOpen ? this.fileFilter.value().trim().toLowerCase() : "";
    const matches = f => f.path.toLowerCase().includes(query);
    const files = this.scope === "branch" ? [] : this.files.filter(matches);
    const conflicts = files.filter((f) => f.conflict);
    const unstaged = files.filter((f) => f.unstaged && !f.conflict);
    const staged = files.filter((f) => f.staged);
    const committed = this.scope !== "local" && this.review?.total ? this.review : null;
    const reviewed = committed?.files.filter(matches) ?? [];
    const count = new Set([...files, ...reviewed].map(f => f.path)).size;
    if (!conflicts.length && !unstaged.length && !staged.length && !reviewed.length)
      list.child(Message(this.loading || !this.root ? "正在加载变更…" : query ? "没有匹配的文件" : "暂无变更"));
    this.groupsDrawn = 0;
    this.addGroup(list, "conflict", "冲突", conflicts);
    this.addGroup(list, "staged", "已暂存", staged);
    this.addGroup(list, "unstaged", "未暂存", unstaged);
    if (committed)
      this.addGroup(
        list,
        "committed",
        "已提交",
        reviewed,
        `对比 ${committed.name}`,
        query ? reviewed.length : committed.total,
      );
    const limit = this.settings.limits.files;
    if (this.total > limit)
      list.child(Message(`Showing the first ${limit.toLocaleString()} changed files.`));
    return v_flex().id("changes").flex_1().min_h(0)
      .when(recovering, el => el.child(this.renderRecovery()))
      .when(!recovering && !!this.sourceState, el => el.child(this.renderBranch()))
      .when(!recovering, el => el.child(this.renderCommitBox()))
      .child(this.renderFileTools(count))
      .child(list);
  },

  renderCommitBox() {
    const t = theme();
    const hint = this.commitBoxHint();
    return v_flex()
      .id("commit-box")
      .flex_none()
      .p(10)
      .gap(8)
      .border_b(1)
      .border_color(t.border)
      .on_key_down((e, cx) => {
        if (this.typing && ["cmd-enter", "ctrl-enter"].includes(e.keystroke)) {
          cx.stop_propagation();
          this.commit(cx);
        }
      })
      .when(!!this.prIntent, el => el.child(this.renderIntent()))
      .when(!!(this.note || this.merge || this.feedback || this.busy), el => el.child(this.renderStatus()))
      .when(!!this.sourceState && !!this.stagedCount && this.aiChoice("message").cli !== "off", el => el.child(
        h_flex().justify_end().child(this.sourceButton("message", "✦ AI 生成", !this.conflicts && !this.amendLoading))
      ))
      .when(!!this.stagedCount || !!this.message || this.commitMode === "amend", el => el.child(
        TextBox({
          id: "commit-message",
          state: this.input,
          focused: this.typing,
          label: "提交信息",
        }),
      ))
      .child(this.renderCommitButton())
      .when(Boolean(hint), (el) =>
        el.child(
          div()
            .text_size(TEXT.caption)
            .text_color(this.commitMode === "amend" ? t.working : t.dim)
            .whitespace_normal()
            .child(hint ?? ""),
        ),
      );
  },

  commitBoxHint() {
    if (this.amendLoading) return "正在加载最近提交…";
    if (this.conflicts) return "请先解决冲突并暂存文件";
    if (this.commitMode === "amend") {
      return "将修改最近一次提交";
    }
    return null;
  },

  commitButtonLabel() {
    if (this.operation === "commit") return "正在提交…";
    if (this.operation === "amend") return "正在修改提交…";
    return this.commitMode === "amend" ? "修改上次提交" : "提交";
  },

  renderCommitButton() {
    const amend = this.commitMode === "amend";
    const menu = this.renderCommitMenu();
    return this.sourcePrimary(menu) || SplitButton({
      id: "commit",
      icon: amend ? "amend" : "commit",
      label: this.commitButtonLabel(),
      enabled: this.canCommit(),
      primary: !amend,
      onClick: (cx) => this.commit(cx),
      menu,
    });
  },

  renderCommitMenu() {
    const amend = this.commitMode === "amend";
    const choose = (mode) => (cx) => this.setCommitMode(mode, cx);
    const options = [
      MenuOption({
        id: "mode-commit",
        icon: "commit",
        label: "提交",
        selected: !amend,
        onClick: choose("commit"),
      }),
    ];
    if (this.hasHead) {
      options.push(
        MenuOption({
          id: "mode-amend",
          icon: "amend",
          label: "修改上次提交",
          selected: amend,
          onClick: choose("amend"),
        }),
      );
    }
    return Menu({
      id: "commit-menu",
      open: this.commitMenuOpen,
      focus: this.commitMenuFocus,
      anchor: "top_right",
      onOpenChange: (open, cx) => {
        this.commitMenuOpen = open;
        cx.notify();
      },
      trigger: SplitTrigger({ id: "commit-options", label: "提交和远程操作" }),
      children: [...options, ...this.remoteOptions()],
    });
  },

  addGroup(list, scope, label, files, detail, count = files.length) {
    if (!files.length) return;
    const collapsed = this.collapsed.has(scope);
    const bulk = {
      unstaged: { action: "stage", icon: "plus", label: "全部暂存" },
      staged: { action: "unstage", icon: "minus", label: "全部取消暂存" },
    }[scope];
    list.child(
      GroupHeader({
        id: `group-${scope}`,
        label,
        count,
        detail,
        danger: scope === "conflict",
        collapsed,
        divided: this.groupsDrawn++ > 0,
        action:
          bulk && !this.fileFilter.value().trim() &&
          TextButton({
            id: `${bulk.action}-all`,
            icon: bulk.icon,
            label: bulk.label,
            onClick: (cx) => this.indexAction(bulk.action, null, cx),
          }),
        onClick: (cx) => this.toggleGroup(scope, cx),
      }),
    );
    if (collapsed) return;
    this.addRows(list, scope, files);
  },

  // A group's files, flat or nested as chosen in the options menu.
  addRows(list, scope, files) {
    const closed = new Set(
      [...this.closed]
        .filter((key) => key.startsWith(`${scope}:`))
        .map((key) => key.slice(scope.length + 1)),
    );
    // Bound native element creation even for large generated changesets.
    const rows = this.view === "flat" ? files : fileTree(files, closed);
    const pages = Math.ceil(rows.length / ROWS_PER_PAGE);
    const page = Math.max(0, Math.min(this.filePages[scope] ?? 0, pages - 1));
    if (pages > 1) {
      const bar = h_flex().gap(6).justify_center().items_center();
      const button = (label, to) => TextButton({ id: `page-${scope}-${to}`, label,
        onClick: cx => { this.filePages[scope] = to; cx.notify(); } });
      if (page) bar.child(button("上一页", page - 1));
      bar.child(`${page + 1} / ${pages}`);
      if (page + 1 < pages) bar.child(button("下一页", page + 1));
      list.child(bar);
    }
    const open = shared("better-changes.selection");
    for (const row of rows.slice(page * ROWS_PER_PAGE, (page + 1) * ROWS_PER_PAGE))
      list.child(
        row.kind === "folder"
          ? this.folderRow(row, scope, closed.has(row.path))
          : this.fileRow(this.view === "flat" ? row : row.file, scope, row.depth ?? 0, open),
      );
  },

  folderRow(row, scope, closed) {
    const t = theme();
    const key = `${scope}:${row.path}`;
    return Row({
      id: `folder-${key}`,
      depth: row.depth,
      stem: !closed,
      onClick: (cx) => {
        if (closed) this.closed.delete(key);
        else this.closed.add(key);
        cx.notify();
      },
    })
      .child(Chevron(!closed))
      .when(Boolean(this.fileIcons), (el) =>
        el.child(FileIcon({ icons: this.fileIcons, path: `${this.root}/${row.path}`, dir: true, open: !closed, t })),
      )
      .child(div().flex_1().min_w(0).truncate().child(row.name));
  },

  fileRow(file, scope, depth, open) {
    const t = theme();
    const parts = file.path.split("/");
    const name = parts.pop();
    const tree = this.view === "tree";
    const stats =
      scope === "staged" ? file.stagedStats : scope === "unstaged" ? file.unstagedStats : file;
    const status =
      scope === "staged"
        ? file.stagedStatus
        : scope === "unstaged"
          ? file.unstagedStatus
          : file.status;
    const row = Row({
      id: `file-${scope}-${file.path}`,
      depth,
      selected: open?.context === this.context && open?.path === file.path && open?.scope === scope,
      onClick: (cx) => this.pick(file, scope, cx),
    }).child(FileIcon({ icons: this.fileIcons, path: `${this.root}/${file.path}`, color: t.muted, t }));
    if (tree) row.child(div().flex_1().min_w(0).truncate().child(name));
    else
      row.child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(6)
          .items_center()
          .child(div().max_w(190).flex_none().truncate().child(name))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(TEXT.small)
              .text_color(t.dim)
              .child(parts.join("/")),
          ),
      );
    if (file.conflict)
      row.child(
        div().flex_none().text_size(TEXT.caption).text_color(t.ansi1).child(file.conflictKind),
      );
    else row.child(DiffStat(stats)).child(StatusLetter(status));
    if (scope === "unstaged")
      row.child(
        IconButton({
          id: `stage-${file.path}`,
          icon: "plus",
          label: "暂存",
          small: true,
          onClick: (cx) => this.indexAction("stage", file.path, cx),
        }),
      );
    if (scope === "staged")
      row.child(
        IconButton({
          id: `unstage-${file.path}`,
          icon: "minus",
          label: "取消暂存",
          small: true,
          onClick: (cx) => this.indexAction("unstage", file.path, cx),
        }),
      );
    return row;
  },

  renderHistory() {
    const list = v_flex().id("commit-list").flex_1().min_h(0).overflow_y_scrollbar().p(6);
    if (this.commitsError) return list.child(Message(this.commitsError, true));
    if (!this.commits.length)
      return list.child(
        Message(this.commitsLoading || !this.root ? "正在加载历史…" : "暂无提交"),
      );
    this.groupsDrawn = 0;
    const remote = this.committed;
    const more = this.commitsDone ? "" : "+";
    const local = this.branch ?? "HEAD";
    if (!remote) {
      this.addCommits(list, {
        scope: "branch",
        label: local,
        count: `${this.commits.length}${more}`,
        commits: this.commits,
        withMore: true,
      });
      return list;
    }
    const notPulled = (n) => (n ? `${n} not pulled` : null);
    const detail = (...parts) => parts.filter(Boolean).join(" · ");
    const head = this.remoteHead;
    const pushed = this.commits.filter((c) => !remote.unpushed.has(c.hash));
    this.addCommits(list, {
      scope: "branch",
      label: local,
      count: remote.unpushed.size,
      commits: this.commits.filter((c) => remote.unpushed.has(c.hash)),
    });
    if (head && head.target !== remote.name) {
      // A feature branch: what the remote branch has, then the default branch under it.
      const onBranch = pushed.filter((c) => head.ahead.has(c.hash));
      const onDefault = pushed.filter((c) => !head.ahead.has(c.hash));
      this.addCommits(list, {
        scope: "remote",
        label: remote.name,
        count: onBranch.length,
        commits: onBranch,
        detail: notPulled(this.behind),
      });
      this.addCommits(list, {
        scope: "default",
        label: head.name,
        count: `${onDefault.length}${more}`,
        commits: onDefault,
        detail: detail(head.target, notPulled(head.behind)),
        withMore: true,
      });
      return list;
    }
    this.addCommits(list, {
      scope: "remote",
      label: remote.name,
      count: `${pushed.length}${more}`,
      commits: pushed,
      detail: detail(head?.name, notPulled(this.behind)),
      withMore: true,
    });
    return list;
  },

  addCommits(list, { scope, label, count, commits, detail, withMore = false }) {
    if (!commits.length) return;
    const t = theme();
    const collapsed = this.collapsed.has(scope);
    list.child(
      GroupHeader({
        id: `group-${scope}`,
        label,
        count,
        detail,
        collapsed,
        divided: this.groupsDrawn++ > 0,
        onClick: (cx) => this.toggleGroup(scope, cx),
      }),
    );
    if (collapsed) return;
    for (const commit of commits) list.child(this.commitRow(commit));
    if (withMore && !this.commitsDone)
      list.child(
        Row({ id: "commits-more", onClick: (cx) => this.loadCommits(cx, true) })
          .justify_center()
          .text_size(TEXT.small)
          .text_color(t.muted)
          .child(this.commitsLoading ? "加载中…" : "加载更多"),
      );
  },

  commitRow(commit) {
    const t = theme();
    return h_flex()
      .id(`commit-${commit.hash}`)
      .flex_none()
      .px(8)
      .py(6)
      .gap(8)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.openCommit(commit, cx))
      .child(
        v_flex()
          .flex_1()
          .min_w(0)
          .gap(1)
          .child(div().truncate().child(commit.subject))
          .child(
            div()
              .truncate()
              .text_size(TEXT.caption)
              .text_color(t.dim)
              .child(`${commit.author} · ${timeAgo(commit.at)}`),
          ),
      )
      .child(
        div()
          .flex_none()
          .text_size(TEXT.caption)
          .text_color(t.dim)
          .font_family(codeFont())
          .child(commit.short),
      );
  },

  renderCommit() {
    return v_flex()
      .id("commit-detail")
      .flex_1()
      .min_h(0)
      .child(this.renderCommitTopRow())
      .child(
        v_flex()
          .id("commit-scroll")
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .child(this.renderCommitAbout())
          .child(this.renderCommitChanges()),
      );
  },

  // Only a commit the remote has can be opened there.
  commitUrl(commit) {
    if (this.committed?.unpushed.has(commit.hash)) return null;
    const s = this.sourceState;
    if (s?.repo && s.provider !== "GitHub")
      return s.server + "/" + s.repo + (["GitLab", "CNB"].includes(s.provider) ? "/-/commit/" : s.provider === "Gitee" ? "/commits/" : "/commit/") + commit.hash;
    if (!this.repo) return null;
    return `https://github.com/${this.repo}/commit/${commit.hash}`;
  },

  renderCommitTopRow() {
    const t = theme();
    const commit = this.selectedCommit;
    const url = this.commitUrl(commit);
    const row = PanelHeader()
      .px(8)
      .gap(4)
      .child(
        IconButton({
          id: "commit-back",
          icon: "chevron-left",
          label: "返回提交历史",
          onClick: (cx) => {
            this.selectedCommit = null;
            this.commitToken++;
            cx.notify();
          },
        }),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(TEXT.small)
          .text_color(t.dim)
          .font_family(codeFont())
          .child(commit.short),
      );
    if (url) {
      row.child(
        IconButton({
          id: "commit-open",
          icon: "external-link",
          label: "在浏览器打开",
          onClick: (cx) => cx.open_url(url),
        }),
      );
    }
    return row;
  },

  renderCommitAbout() {
    const t = theme();
    const commit = this.selectedCommit;
    const when = new Date(commit.at * 1000).toLocaleString();
    const about = v_flex()
      .id("commit-about")
      .flex_none()
      .px(14)
      .py(10)
      .gap(4)
      .border_b(1)
      .border_color(t.border)
      .child(div().font_medium().whitespace_normal().child(commit.subject))
      .child(
        div()
          .text_size(TEXT.caption)
          .text_color(t.dim)
          .whitespace_normal()
          .child(`${commit.author} · ${when}`),
      );
    if (commit.body) {
      about.child(
        div()
          .pt(6)
          .text_size(TEXT.small)
          .text_color(t.muted)
          .whitespace_normal()
          .child(commit.body),
      );
    }
    return about;
  },

  renderCommitChanges() {
    const changes = v_flex().id("commit-changes").flex_none().p(6);
    if (this.commitFilesError) return changes.child(Message(this.commitFilesError, true));
    if (this.commitFilesLoading) return changes.child(Message("正在加载变更…"));
    if (this.commitFiles.length) {
      changes.child(
        GroupHeader({ id: "group-commit", label: "变更", count: this.commitFiles.length }),
      );
    }
    this.addRows(changes, "commit", this.commitFiles);
    return changes;
  },
};
