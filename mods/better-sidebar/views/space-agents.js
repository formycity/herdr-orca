import { compactAgent } from "./agent-tree.js";
// Agents drawn inside the spaces list: each space's agents under its row, their
// sub-agents nested below on tree lines. Shares its look with views/agents.js.
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { agents, terminals, focused, spaces, run, shared, setShared, layout } from "herdr";
import { findNode } from "./find-node.js";
import { nextInlineAgents } from "./toggle-agents.js";
import { TEXT, Icon, MachineTag } from "./ui.js";
import { renameSession, kidStatus, duration, icon, statusMark, statusSlot, agentTreeForRender } from "./agents.js";
import { derivedStatus, mostUrgent, idleSinceMs, DEFAULT_SLEEP_AFTER_MS } from "./agent-sleep.js";
import { agentTrees, topLevelAgents, foreignMachine, subAgentTooltip, subMachineTooltip } from "./agent-tree.js";
import { agentTitleContext, agentTooltip, resolveAgentTitle } from "./agent-title.js";
import { dismissHoverCard } from "./card.js";

// Spaces drawing agents inline; the footer and the spaces header read and set it.
export const INLINE_KEY = "better-sidebar.inline-agents";
export const inlineAgents = () => shared(INLINE_KEY) ?? true;

// Sleep is rank 0, so a comparison that treats 0 as "nothing" would hide an all-sleep summary.

// Everything one render needs: top-level agents per space and every live terminal.
export function readAgents(view) {
  const listed = agents();
  const snapshot = view ? agentTreeForRender(view) : null;
  const all = snapshot?.all ?? terminals();
  const status = new Map(listed.map((a) => [a.address, a.status]));
  const byAddress = new Map(all.map((terminal) => [terminal.address, terminal]));
  const topLevel = topLevelAgents(listed, status, byAddress);
  const bySpace = new Map();
  const tree = snapshot?.tree ?? agentTrees(all);
  for (const a of topLevel) {
    if (!bySpace.has(a.space)) bySpace.set(a.space, []);
    bySpace.get(a.space).push(a);
  }
  return {
    all, terminalPanes: snapshot?.paneOf, activity: new Map(), names: snapshot?.names,
    listed, status, bySpace, byAddress, topLevel, tree,
    paneOf: new Map(listed.map((a) => [a.address, a.pane])),
  };
}

// A render owns this cache. A pin, row and folded group can all ask about
// the same workspace without walking its descendants again.
export function spaceActivity(view, id) {
  // A folder header can render before its first refresh.
  if (!view?.bySpace) return { count: 0, subs: 0, blocked: 0, working: 0, top: null };
  const cached = view.activity?.get(id);
  if (cached) return cached;
  const members = view.bySpace.get(id) ?? [];
  const statuses = [];
  let blocked = 0, working = 0, subs = 0;
  const add = status => {
    statuses.push(status);
    if (status === "blocked") blocked++;
    if (status === "working") working++;
  };
  for (const a of members) {
    add(a.status);
    for (const { t } of view.tree(a.address)) {
      add(kidStatus(t, view.status));
      subs++;
    }
  }
  const result = { count: members.length, subs, blocked, working, top: mostUrgent(statuses) };
  view.activity?.set(id, result);
  return result;
}

export function tally(view, spaceIds) {
  let count = 0, subs = 0, blocked = 0, working = 0;
  const statuses = [];
  for (const id of new Set(spaceIds)) {
    const activity = spaceActivity(view, id);
    count += activity.count;
    subs += activity.subs;
    blocked += activity.blocked;
    working += activity.working;
    statuses.push(activity.top);
  }
  return { count, subs, blocked, working, top: mostUrgent(statuses) };
}

export class SpaceAgents {
  constructor() {
    this.folded = new Set(this.load("agents.folded", []));
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = this.load("agents.changed", {});
    this.sleepAfterMs = DEFAULT_SLEEP_AFTER_MS;
  }

  setSleepAfter(ms) {
    this.sleepAfterMs = ms > 0 ? ms : DEFAULT_SLEEP_AFTER_MS;
  }

  load(key, fallback) {
    try {
      const raw = JSON.parse(localStorage.getItem(key) ?? "null");
      if (raw == null) return fallback;
      // Stored UI state from an older shape must not reach the renderer.
      const wantArray = Array.isArray(fallback);
      if (wantArray !== Array.isArray(raw)) return fallback;
      if (!wantArray && (typeof raw !== "object" || raw === null)) return fallback;
      return raw;
    } catch {
      return fallback;
    }
  }

  // Read once per render; done and idle count as one state for the elapsed time.
  refresh(spaceList, snapshot) {
    this.view = snapshot ?? readAgents("spaces");
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    this.shown = focused()?.agent;
    this.spaceMachines = new Map(spaceList.map((sp) => [sp.id, sp.machine ?? null]));
    const folderPaths = shared("better-sidebar.space-folder-paths") ?? {};
    this.titleContext = agentTitleContext(spaceList, this.view.byAddress, this.view.topLevel, folderPaths);
    const now = (this.now = Date.now());
    // A space whose layout is still arriving can have no tabs yet: read it as empty.
    const tabs = new Map(spaceList.flatMap((sp) => sp.tabs ?? []).map((tab) => [tab.id, tab]));
    this.tabChangedAt = new Map([...tabs].map(([id, tab]) => [id, tab.changed_at]));
    let dirty = false;
    for (const a of this.view.listed) {
      const s = a.status === "done" ? "idle" : a.status;
      const seen = this.changed[a.address];
      if (seen?.s === s) continue;
      // First sight: the tab knows when it last changed, better than "now".
      this.changed[a.address] = { s, at: seen ? now : (tabs.get(a.tab)?.changed_at ?? now) };
      dirty = true;
    }
    if (!dirty) return;
    const live = new Set(this.view.listed.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!live.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("agents.changed", JSON.stringify(this.changed));
  }

  // Empty spaces compact too. Use the same clock and child activity as the agent rows.
  quiet(spaceId) {
    return (this.view.bySpace.get(spaceId) ?? []).every(a =>
      compactAgent(this.shownStatus(a, this.view.tree(a.address)), this.view.tree(a.address)));
  }

  has(spaceId) {
    return (this.view?.bySpace.get(spaceId)?.length ?? 0) > 0;
  }

  grouped(spaceId) {
    const active = [], sleeping = [];
    for (const a of this.view.bySpace.get(spaceId) ?? []) {
      const subs = this.view.tree(a.address);
      const shown = this.shownStatus(a, subs);
      (compactAgent(shown, subs) ? sleeping : active).push({ a, subs, shown });
    }
    return { active, sleeping };
  }

  // agent.next / agent.prev follow the order drawn here.
  order(spaceIds) {
    const out = [];
    for (const id of spaceIds) {
      const { active, sleeping } = this.grouped(id);
      for (const { a, subs } of [...active, ...sleeping])
        out.push(a.address, ...subs.map((s) => s.t.address).filter((x) => this.view.status.has(x)));
    }
    return out;
  }

  rows(spaceId, t, indent) {
    const { active, sleeping } = this.grouped(spaceId);
    const workspaceMachine = this.spaceMachines?.get(spaceId) ?? null;
    const rows = active.flatMap(({ a, subs, shown }) => {
      const row = this.agentRow(a, subs, t, indent, shown);
      if (this.folded.has(a.address)) return [row];
      return [row, ...subs.map((s) => this.subRow(s, t, indent + 6, workspaceMachine))];
    });
    if (sleeping.length) {
      rows.push(h_flex().w_full().flex_none().flex_wrap().pl(indent).pr(8).py(2).gap(4)
        .children(sleeping.map(({ a, subs, shown }) => this.agentRow(a, subs, t, indent, shown))));
    }
    return rows;
  }

  // A folded space's line: "2 agents · 3 sub" and the most urgent state.
  summary(spaceIds, t) {
    const { count, subs, top } = tally(this.view, spaceIds);
    if (!count) return null;
    const text = `${count} agent${count === 1 ? "" : "s"}${subs ? ` · ${subs} sub` : ""}`;
    return h_flex().flex_none().gap(5).items_center().text_size(TEXT.caption).text_color(t.muted)
      .child(text)
      .when(top === "idle" || top === "sleep", el => el.child(statusMark(t, spaceIds.every(id => this.quiet(id)) ? "sleep" : top)));
  }

  // A folded folder's line: how many need you, then how many are working.
  folderSummary(spaceIds, t) {
    const { blocked, working } = tally(this.view, spaceIds);
    if (!blocked && !working) return null;
    return h_flex().flex_none().gap(6).items_center().text_size(TEXT.caption)
      .when(blocked > 0, (el) => el.child(div().flex_none().px(5).py(1).rounded(4).bg(t.blocked + "26").text_color(t.blocked)
        .font_semibold().child(`${blocked} need${blocked === 1 ? "s" : ""} you`)))
      .when(working > 0, (el) => el.child(h_flex().flex_none().gap(4).items_center().text_color(t.working)
        .child(Icon("spinner").size(11).flex_none().spin(900)).child(`${working} working`)));
  }

  toggle(addr, cx) {
    if (!this.folded.delete(addr)) this.folded.add(addr);
    localStorage.setItem("agents.folded", JSON.stringify([...this.folded]));
    cx.notify();
  }

  // A sub-agent kept as a pane is focused there; one without a pane is peeked.
  open(addr) {
    const pane = this.view.paneOf.get(addr);
    if (pane) run("pane.focus", { pane });
    else run("terminal.peek", { terminal: addr });
  }

  agentRow(a, subs, t, indent, shown) {
    const pic = icon(a.program, 14, t.foreground);
    const ctx = this.titleContext(a);
    const tooltip = [a.address, agentTooltip(a, ctx)].filter(Boolean).join("\n");
    const row = h_flex().id(`sa-${a.address}`).flex_none().items_center().rounded(7).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_hover((on) => { if (on) dismissHoverCard(); })
      .on_mouse_down("right", (_e, cx) => renameSession(a.address, cx))
      .on_click(() => run("pane.focus", { pane: a.pane }));
    if (compactAgent(shown, subs)) {
      return row.size(24).justify_center().bg(t.raised).tooltip(`Sleep · ${tooltip}`)
        .child(pic ? div().opacity(0.62).child(pic) : statusMark(t, shown));
    }
    const when = idleSinceMs(a.since, this.changed[a.address]?.at, this.tabChangedAt?.get(a.tab));
    const color = !a.focused && shown === "idle" ? t.muted : t.foreground;
    const name = this.view.names?.[a.address] ?? resolveAgentTitle(a, ctx) ?? (a.program?.name || (ctx.tabName ?? a.tab_name) || "");
    return row.h(24).pl(indent).pr(8).gap(7).tooltip(tooltip)
      .when(a.focused, (el) => el.bg(t.raised))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(color).child(name))
      .when(subs.length > 0, (el) => el.child(this.foldButton(a, subs, t)))
      .when(Boolean(when), (el) => el.child(div().flex_none().text_size(TEXT.caption).text_color(t.dim).child(duration(this.now - when))))
      .child(statusMark(t, shown));
  }

  // An agent's own status, or "blocked" when one of its folded sub-agents needs you.
  shownStatus(a, subs) {
    if (!this.view) return a.status;
    const kids = subs.map((s) => kidStatus(s.t, this.view.status));
    // A folded child that needs you still shows on the parent; that outranks sleep.
    if (this.folded.has(a.address) && kids.includes("blocked")) return "blocked";
    return derivedStatus({
      status: a.status,
      focused: a.focused,
      childStatuses: kids,
      since: a.since,
      changedAt: this.changed?.[a.address]?.at,
      tabChangedAt: this.tabChangedAt?.get(a.tab),
      now: this.now ?? Date.now(),
      sleepAfterMs: this.sleepAfterMs ?? DEFAULT_SLEEP_AFTER_MS,
    });
  }

  // The sub-agents' chevron; folded, their count in the most urgent one's color.
  foldButton(a, subs, t) {
    const open = !this.folded.has(a.address);
    const top = mostUrgent(subs.map((s) => kidStatus(s.t, this.view.status)));
    return h_flex()
      .id(`sa-fold-${a.address}`)
      .h(18)
      .px(3)
      .gap(3)
      .flex_none()
      .items_center()
      .rounded(4)
      .text_size(TEXT.caption)
      .text_color(open ? t.dim : (t[top] ?? t.dim))
      .tooltip(open ? "Hide sub-agents" : `Show ${subs.length} sub-agent${subs.length === 1 ? "" : "s"}`)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.toggle(a.address, cx);
      })
      .child(Icon(`chevron-${open ? "down" : "right"}`, 11))
      .when(!open, (el) => el.child(String(subs.length)));
  }

  subRow(s, t, indent, workspaceMachine = null) {
    const k = s.t;
    const st = kidStatus(k, this.view.status);
    const pic = icon(k.program, 13, t.foreground);
    const on = k.address === this.shown;
    const foreign = foreignMachine(k.address, workspaceMachine);
    return h_flex()
      .id(`sa-sub-${k.address}`)
      .h(24)
      .flex_none()
      .pl(indent)
      .pr(8)
      .items_center()
      .rounded(7)
      .cursor_pointer()
      .when(on, (el) => el.bg(t.raised))
      .hover((x) => x.bg(t.hover))
      .on_hover((on) => { if (on) dismissHoverCard(); })
      .on_mouse_down("right", (_e, cx) => renameSession(k.address, cx))
      .on_click(() => this.open(k.address))
      .children(s.lines.map((l) => this.line(l, t)))
      .when(Boolean(pic), (el) => el.child(div().flex_none().mr(7).opacity(0.85).child(pic)))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.small)
        .text_color(on || st === "blocked" ? t.foreground : t.muted)
        .child(k.name || k.template || k.program?.name || k.address))
      .tooltip(subAgentTooltip(k, foreign))
      .when(Boolean(foreign), (el) => el.child(div().flex_none().ml(5).child(MachineTag(foreign, subMachineTooltip(foreign)))))
      .when(Boolean(k.name || k.template || k.program?.name), (el) => el.child(
        div().flex_none().ml(5).text_size(11).text_color(t.dim).child(k.address.split("/").pop())))
      .child(statusSlot(t, st).ml(5));
  }

  // One tree column: │ runs through, ├ runs through with an elbow, └ ends in one.
  line(l, t) {
    const col = div().relative().w(11).h(24).mr(6).flex_none();
    if (!l) return col;
    const through = div().absolute().left(0).top(0).bottom(0).border_l(1.5).border_color(t.input);
    const elbow = div().absolute().left(0).top(0).w(9).h(12).border_l(1.5).border_b(1.5).rounded_bl(6).border_color(t.input);
    if (l === "│") return col.child(through);
    if (l === "├") return col.child(through).child(elbow);
    return col.child(elbow);
  }
}

// Turns agents in spaces on or off; the Agents panel shows when they're off.
export function setInlineAgents(on, layoutNode) {
  setShared(INLINE_KEY, on);
  if (layoutNode) run(on ? "layout.hide" : "layout.show", { id: layoutNode.id });
}

// One switch for the Agents panel and inline agents. The panel's actual visibility
// is authoritative, which also repairs states left out of sync by older controls.
export function toggleAgents() {
  const node = findNode(layout(), "agents");
  const on = nextInlineAgents(node, inlineAgents());
  setInlineAgents(on, node);
}


// Spaces' ids, for counting everything (the footer).
export const allSpaceIds = () => spaces().map((s) => s.id);
