// Better Sidebar: spaces, agents, a footer and a right panel toggle. A layout puts
// one copy per block, and `view` in its props picks which part it draws.
import { View } from "gpui-kit";
import { props, shared, setShared, agents, theme, layout } from "herdr";
import { h_flex, v_flex } from "gpui-base";
import { findNode } from "./views/find-node.js";
import { Spaces } from "./views/spaces.js";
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
    const collapsed = (findNode(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
    const t = theme();
    const blocked = blockedCount(agents());
    const tabButton = (id, label, selected, action, badge = 0) => h_flex().id(id).flex_1().min_w(0).h(30).px(collapsed ? 0 : 10).gap(6).items_center().justify_center().rounded(7)
      .text_size(12).font_medium().text_color(selected ? t.foreground : t.dim).bg(selected ? t.selected : t.chrome).cursor_pointer()
      .when(!selected, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .tooltip(label).on_click(action)
      .child(collapsed ? Icon(id === "tab-workspaces" ? "folder" : "bot", 14) : label)
      .when(Boolean(badge) && !collapsed, el => el.child(h_flex().px(5).rounded(5).bg(t.blocked + "26").text_color(t.blocked).text_size(10).child(String(badge))))
      .when(Boolean(badge) && collapsed, el => el.child(h_flex().size(5).rounded_full().bg(t.blocked)));
    return v_flex().size_full().min_h(0).bg(t.chrome)
      .child(h_flex().id("sidebar-tabs").flex_none().h(38).px(collapsed ? 5 : 8).gap(4).items_center().border_b(1).border_color(t.border)
        .child(tabButton("tab-workspaces", "Workspaces", stored === "workspaces", () => this.setTab("workspaces")))
        .child(tabButton("tab-agents", "Agents", stored === "agents", () => this.setTab("agents"), blocked)))
      .child(v_flex().flex_1().min_h(0).child(stored === "agents" ? this.agents.render(cx) : this.spaces.render(cx)));
  }

  setTab(tab) { this.tab = normalizeTab(tab); setShared(TAB_KEY, this.tab); }
  close(cx) {
    if (this.part) return this.part.close?.(cx);
    return Promise.all([this.spaces?.close?.(cx), this.agents?.close?.(cx)].filter(Boolean));
  }
}
