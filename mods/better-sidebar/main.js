import { watchBranches } from "./views/task-branch.js";
import { progress, RAIL_WIDTH } from "./views/sidebar-width.js";
import { sidebarGrip } from "./views/sidebar-grip.js";
// Better Sidebar: spaces, agents, a footer and a right panel toggle. A layout puts
// one copy per block, and `view` in its props picks which part it draws.
import { View, div } from "gpui-kit";
import { run, props, shared, setShared, theme, layout } from "herdr";
import { h_flex, v_flex } from "gpui-base";
import { findNode } from "./views/find-node.js";
import { WorkspacePins } from "./views/pins.js";
import { Spaces } from "./views/spaces.js";
import { unassignedTerminals } from "./views/agent-tree.js";
import { readAgents } from "./views/space-agents.js";
import { Agents } from "./views/agents.js";
import { Footer } from "./views/footer.js";
import { PanelToggle } from "./views/panel-toggle.js";
import { Card } from "./views/card.js";
import { Groups } from "./views/groups.js";
import { Note } from "./views/notes.js";
import { TAB_KEY, normalizeTab, blockedCount } from "./views/sidebar-tabs.js";
import { Icon } from "./views/ui.js";

const PARTS = { agents: Agents, footer: Footer, "panel-toggle": PanelToggle, card: Card, groups: Groups, note: Note };

export default class BetterSidebar extends View {
  init(given, cx) {
    const view = props()?.view;
    if (view) {
      const Part = PARTS[view] ?? Spaces;
      this.part = new Part();
      this.part.init(given, cx);
      return;
    }
    watchBranches(cx);
    this.pins = new WorkspacePins();
    this.pins.init(cx);
    this.spaces = new Spaces();
    this.spaces.init(given, cx);
    this.agents = new Agents();
    this.agents.init(given, cx);
    this.tab = normalizeTab(shared(TAB_KEY));
    if (!shared(TAB_KEY)) setShared(TAB_KEY, "workspaces");
  }

  render(cx) {
    if (this.part) return this.part.render(cx);
    const stored = normalizeTab(shared(TAB_KEY));
    this.tab = stored;
    const width = findNode(layout(), "sidebar")?.size?.px ?? Infinity;
    const fade = progress(width, RAIL_WIDTH, 180);
    const spacing = progress(width, 180, 220);
    this.pins.refresh(cx);
    const t = theme();
    const live = readAgents("sidebar");
    const pins = this.spaces.pinnedBar(t, live, this.pins.visible(), width);
    const root = v_flex().size_full().relative().min_h(0).overflow_hidden().bg(t.chrome)
      .when(Boolean(pins), el => el.child(pins));
    if (!fade) return root.child(sidebarGrip(this, t));
    const { listed, all, terminalPanes } = live;
    const blocked = blockedCount(listed);
    const loose = unassignedTerminals(all, terminalPanes, listed);
    if (!loose.length) this.recovering = false;
    const tabButton = (id, label, selected, action, badge = 0) => h_flex().id(id).flex_1().min_w(0).h(30).px(2 + spacing * 8).gap(2 + spacing * 4).items_center().justify_center().rounded(7)
      .text_size(12).font_medium().text_color(selected ? t.foreground : t.dim).bg(selected ? t.selected : t.chrome).cursor_pointer()
      .when(!selected, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .tooltip(label).on_click(action)
      .child(div().min_w(0).truncate().child(label))
      .when(Boolean(badge), el => el.child(h_flex().px(5).rounded(5).bg(t.blocked + "26").text_color(t.blocked).text_size(10).child(String(badge))));
    return root
      .child(h_flex().id("sidebar-tabs").flex_none().h(38).opacity(fade).px(3 + 5 * spacing).gap(4).items_center().border_b(1).border_color(t.border)
        .child(tabButton("tab-workspaces", "Workspaces", stored === "workspaces", () => this.setTab("workspaces")))
        .child(tabButton("tab-agents", "Agents", stored === "agents", () => this.setTab("agents"), blocked)))
      .when(loose.length > 0, el => el.child(
        h_flex().id("unassigned-toggle").opacity(fade).h(28).flex_none().px(10).gap(6).items_center()
          .text_size(12).text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover))
          .tooltip("Live terminals with missing bindings or no visible parent")
          .on_click((_e, cx) => { this.recovering = !this.recovering; cx.notify(); })
          .child(Icon(this.recovering ? "chevron-down" : "chevron-right", 12))
          .child(`Unassigned · ${loose.length}`)))
      .child(v_flex().flex_1().min_h(0).opacity(fade).child(this.recovering ? this.recoveryList(loose, terminalPanes, false, t) : stored === "agents" ? this.agents.render(cx, live) : this.spaces.render(cx, live)))
      .child(sidebarGrip(this, t));
  }

  recoveryList(loose, paneOf, collapsed, t) {
    return v_flex().id("unassigned-list").size_full().overflow_y_scrollbar().px(5)
      .children(loose.map(term => {
        const pane = paneOf.get(term.address);
        const name = term.name || term.program?.name || term.template || term.agent;
        const detail = term.labels?.where || term.cwd;
        return v_flex().id(`recover-${term.address}`).flex_none().px(6).py(5).rounded(6)
          .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
          .tooltip([term.address, name, term.cwd, pane ? "Focus existing pane" : "Preview and keep as tab"].filter(Boolean).join("\n"))
          .on_click((_e, cx) => {
            if (!pane) return run("terminal.peek", { terminal: term.address });
            this.recovering = false;
            run("pane.focus", { pane });
            cx.notify();
          })
          .child(div().truncate().child(collapsed ? term.address.split("/").pop() : [term.address, name].filter(Boolean).join(" · ")))
          .when(!collapsed && Boolean(detail), el => el.child(div().truncate().text_color(t.dim).child(detail)));
      }));
  }

  setTab(tab) { this.recovering = false; this.tab = normalizeTab(tab); setShared(TAB_KEY, this.tab); }
  close(cx) {
    if (this.part) return this.part.close?.(cx);
    this.pins.close();
    return Promise.all([this.spaces?.close?.(cx), this.agents?.close?.(cx)].filter(Boolean));
  }
}
