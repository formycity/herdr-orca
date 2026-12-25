import { div } from "gpui-kit";
import { h_flex, v_flex, TextareaState } from "gpui-base";
import { exec, appHome, theme, openOverlay, shared, setShared } from "herdr";
import { python } from "../portable.js";
import { TextButton, TextBox, Message, Icon, SplitButton } from "./ui.js";

const progress = {
  fetch: "Fetching…", push: "Pushing…", pull: "Pulling…", sync: "Syncing…",
  lookup: "Checking PR…", create: "Creating PR…", message: "Generating…", description: "Generating…",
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

function syncAction(s) {
  if (!s?.remote || !s.head) return null;
  if (s.behind) return s.ahead ? "sync" : "pull";
  return s.ahead || !s.tracked ? "push" : null;
}

const row = () => h_flex().items_center().gap(4);
const stretch = () => div().flex_1().min_w(0).truncate();
const labels = { push: "Push", pull: "Pull", sync: "Sync", fetch: "Fetch" };

export const sourceMethods = {
  clearSource() {
    this.sourceState = this.prForm = this.pr = this.merge = this.feedback = null;
  },

  async readSource(context) {
    if (this.on || !this.isCurrent(context)) return;
    try {
      const s = await request(this.root, { action: "state" });
      if (!this.isCurrent(context)) return;
      const last = this.sourceState;
      if (last && ["branch", "identity", "target"].some(k => s[k] !== last[k])) {
        this.clearSource();
        this.note = null;
      }
      if (last?.head !== s.head) this.merge = null;
      this.sourceState = s.branch ? s : null;
    } catch (e) {
      if (this.isCurrent(context)) {
        this.clearSource();
        this.note = e.message;
      }
    }
  },

  sourceAction(action, cx) {
    const { root, context, sourceState: s, prForm: form, messageRevision } = this;
    if (!s || this.busy || this.loading || !this.isCurrent(context)) return;
    const data = { ...s, action, merge: this.merge };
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
          setShared("better-changes.reload", { root, on: null, at: Date.now() });
        }
        if (action === "message" && messageRevision === this.messageRevision) {
          this.message = result.title;
          this.input.set_value(result.title);
          this.messageRevision++;
        }
        if (result.pr) {
          this.pr = result.pr;
          this.prForm = null;
          this.openPR();
        } else if (action === "lookup") {
          this.pr = null;
          this.prForm = { base: field("Base branch", 1, s.base), title: field("Title", 1),
                          body: field("Description", 8), draft: false };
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

  openPR() {
    openOverlay({ mod: "issues", kind: "dialog", width: 0.86, height: 0.9, props: { issue: {
      repo: this.sourceState.repo, number: this.pr.number, on: null, pr: true, folder: this.root, machine: null,
    } } });
  },

  sourceButton(action, label, enabled = true) {
    const active = enabled && !this.busy;
    return TextButton({ id: "git-" + action, label,
      onClick: cx => active && this.sourceAction(action, cx),
    }).opacity(active ? 1 : 0.45);
  },

  renderBranch() {
    const s = this.sourceState;
    const t = theme();
    const number = this.pr?.number || shared("better-sidebar.open-prs")?.[s.repo.toLowerCase() + ":" + s.target];
    const target = s.remote + "/" + s.target;
    const box = v_flex().px(10).py(6).gap(4).text_size(12).text_color(t.foreground)
      .border_b(1).border_color(t.border);
    const branch = row().child(Icon("branch")).child(stretch().child(s.branch))
      .child(div().text_color(t.dim).child("↑" + s.ahead + " ↓" + s.behind));
    if (s.repo && s.head && (s.target !== s.base || number))
      branch.child(this.sourceButton("lookup", number ? "#" + number : "Create PR"));
    box.child(branch);
    if (s.repo && s.target !== s.base)
      box.child(div().truncate().text_size(11).text_color(t.dim).child("Base  " + (this.pr?.baseRefName || s.base)));
    if (s.remote) {
      box.child(row().text_size(11).text_color(t.dim)
        .child(stretch().child(target))
        .child(this.sourceButton("fetch", "Fetch"))
        .child(this.sourceButton("pull", "Pull", !!s.head))
        .child(this.sourceButton("push", "Push", !!s.head && !s.behind))
        .child(this.sourceButton("sync", "Sync", !!s.head)));
    }
    return box;
  },

  renderStatus() {
    if (this.merge) return row()
      .child(stretch().child("Diverged"))
      .child(this.sourceButton("sync", "Merge & Push"))
      .child(TextButton({ id: "cancel-merge", label: "Cancel", onClick: cx => { this.merge = null; cx.notify(); } }));
    return Message(this.note || progress[this.operation] || this.feedback || "", !!this.note);
  },

  sourcePrimary(menu) {
    if (this.merge || !this.sourceState || this.commitMode === "amend" || this.stagedCount || this.conflicts) return null;
    const action = this.total ? "stage" : syncAction(this.sourceState);
    if (!action) return null;
    return SplitButton({ id: "commit", icon: action === "stage" ? "plus" : action,
      label: progress[this.operation] || labels[action] || "Stage Files", enabled: !this.busy && !this.loading,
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
      .child(row().child(TextButton({ id: "back-pr", icon: "chevron-left", label: "Changes", onClick: cx => {
        if (!this.busy) { this.prForm = this.note = this.merge = null; cx.notify(); }
      }})).child(stretch()).child("New pull request"))
      .child(div().truncate().child(s.repo + " · " + s.target))
      .child("Base branch")
      .child(TextBox({ id: "pr-base", label: "Base branch", state: f.base, height: 38 }))
      .child(TextBox({ id: "pr-title", label: "Title", state: f.title, height: 48 }))
      .child(TextBox({ id: "pr-body", label: "Description", state: f.body, height: 180 }))
      .child(row().child(TextButton({ id: "draft-pr", label: f.draft ? "✓ Draft" : "Draft", active: f.draft,
        onClick: cx => { if (!this.busy) { f.draft = !f.draft; cx.notify(); } } }))
        .child(stretch()).child(this.sourceButton("description", "✦ Generate with AI", !!f.base.value().trim())));
    if (this.note || this.feedback || this.merge || this.busy) panel.child(this.renderStatus());
    if (this.merge) return panel;
    return panel.child(SplitButton({ id: "submit-pr", icon: action || "branch",
      label: labels[action] || (f.draft ? "Create Draft PR" : "Create PR"),
      enabled: !this.busy && !this.loading && (!!action || valid),
      onClick: cx => this.sourceAction(action || "create", cx), menu: null }));
  },
};
