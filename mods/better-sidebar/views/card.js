// The hover card beside a worktree row: its PR, its issue and its note, drawn like
// Herdr's menus. Opened by spaces.js as a window overlay. A click on the plug opens
// the same view with portsOnly, as a popup.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, theme, shared, setShared, closeOverlay, openOverlay, exec, settings, notify, spaces } from "herdr";
import { prAppearance } from "../git/pr-status.js";
import { TEXT, SIZE, RADIUS, Icon } from "./ui.js";
import { noteOf, openNote } from "./notes.js";

export const HOVER_KEY = "better-sidebar.hover";
// The live-ports list, opened by a click on the plug. Not a hover card.
export const PORTS_KEY = "better-sidebar.ports";
// A hovered row's fresh PR and issue (spaces.js refreshHovered): { space, prs?, issue?, loading }.
export const LIVE_KEY = "better-sidebar.card-live";

// The spaces list owns the card, but the pointer can leave into the agents list
// without a hover-out (the card is another window). Either side can close it.
export function dismissHoverCard() {
  const h = shared(HOVER_KEY) ?? {};
  if (!h.overlay && !h.row && !h.card) return;
  if (h.overlay) closeOverlay(h.overlay);
  setShared(HOVER_KEY, { row: null, card: false, overlay: null });
}

const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 45 ? "just now" : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
};
const stop = (_e, cx) => cx.stop_propagation();

export class Card {
  init() {}

  // A click beside a popup closes it without telling the spaces list. Clear the
  // open mark so the plug can open again on the next click.
  close() {
    const p = props();
    if (!p?.portsOnly) return;
    const open = shared(PORTS_KEY);
    if (open?.overlay === p.overlay) setShared(PORTS_KEY, null);
  }

  // Leaving the card closes it unless the pointer went back to its row.
  // cardAt is when the pointer last entered, so a hover-out that never arrives
  // (moving into the agents list) cannot keep a stale `card: true` forever.
  hover(hovered, cx) {
    const p = props();
    const h = shared(HOVER_KEY) ?? {};
    setShared(HOVER_KEY, { ...h, card: hovered, ...(hovered ? { cardAt: Date.now() } : {}) });
    if (!hovered) cx.timer.after(250, () => {
      const now = shared(HOVER_KEY) ?? {};
      if (!now.card && now.row !== p.space) {
        closeOverlay(p.overlay);
        const latest = shared(HOVER_KEY) ?? {};
        if (latest.overlay === p.overlay) setShared(HOVER_KEY, { row: null, card: false, overlay: null });
      }
    });
  }

  view(repo, number, pr, provider, identity) {
    const p = props();
    closeOverlay(p.overlay);
    openOverlay({ mod: "issues", kind: "dialog", width: 0.86, height: 0.9, props: { issue: {
      provider, identity, repo, number, on: null, pr, folder: p.folder, machine: p.machine } } });
  }

  copy(text) {
    exec("sh", ["-c", 'printf %s "$1" | pbcopy', "copy", text]).catch(() => null);
    notify({ title: "Link copied", body: text, timeout: 2000 });
  }

  button(id, icon, label, t, onClick) {
    return div().id(id).size(SIZE.iconSmall).flex_none().flex().items_center().justify_center().rounded(RADIUS.control)
      .text_color(t.dim).cursor_pointer().tooltip(label)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(Icon(icon, 13));
  }

  label(t, text) {
    return div().px(8).pt(6).pb(3).text_size(TEXT.caption).font_medium().text_color(t.dim).child(text);
  }

  divider(t) {
    return div().h(1).mx(3).my(4).flex_none().bg(t.border);
  }

  // A PR or issue: the row opens it in the viewer; copy and GitHub sit on the right.
  item(t, { id, icon, color, state, title, repo, number, url, pr, provider, identity }) {
    return h_flex().id(id).px(8).py(6).gap(9).items_start().rounded(RADIUS.row).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); this.view(repo, number, pr, provider, identity); })
      .child(div().pt(1).child(Icon(icon, 14).text_color(color)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().truncate().text_size(TEXT.menu).text_color(t.foreground).child(title))
        .child(h_flex().gap(5).items_center().text_size(TEXT.caption).text_color(t.dim)
          .child(div().flex_none().child((provider === "GitLab" ? "!" : "#") + number))
          .child(div().flex_none().text_color(color).child(state))
          .child(div().min_w(0).truncate().child(repo))))
      .child(h_flex().flex_none().gap(1)
        .child(this.button(`${id}-copy`, "copy", "复制链接", t, () => this.copy(url)))
        .child(this.button(`${id}-open`, "external", "在浏览器打开", t, (cx) => cx.open_url(url))));
  }

  // The note's lines; a click edits it.
  note(t, space, text) {
    return v_flex().id("card-note").px(8).py(5).gap(1).rounded(RADIUS.row).cursor_pointer().tooltip("Edit note")
      .text_size(TEXT.small).text_color(t.foreground).hover((s) => s.bg(t.hover)).on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); closeOverlay(props().overlay); openNote(space); })
      .children(text.split("\n").map((line) => div().child(line || " ")));
  }

  port(t, port, mono) {
    // live-ports marks a port on another machine's localhost reachable: false; this computer can't open it.
    const url = port.reachable === false ? null : `http://${port.address}`;
    const where = port.machine ?? "local";
    return h_flex().id(`card-port-${where}-${port.pid}-${port.port}`).h(SIZE.row).flex_none().px(8).gap(9).items_center()
      .rounded(RADIUS.row).tooltip(url ? `Open ${url} · PID ${port.pid}` : `PID ${port.pid} on ${port.machine}`)
      .when(Boolean(url), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
        .on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); cx.open_url(url); }))
      .child(div().size(6).flex_none().rounded(3).bg(t.working))
      .child(div().w(44).flex_none().font_family(mono).text_size(TEXT.small).font_medium().text_color(t.foreground).child(String(port.port)))
      .child(div().flex_none().text_size(TEXT.small).text_color(t.muted).child(port.name))
      .child(div().flex_1().min_w(0).truncate().text_size(TEXT.caption).text_color(t.dim).child(url || !port.machine ? port.address : `${port.address} on ${port.machine}`));
  }

  render() {
    const p = props(), t = theme(), live = shared(LIVE_KEY);
    // Whichever is newer: the hover refresh's answer for this row, or what the card opened with.
    const mine = live?.space === p.space;
    const src = mine && live.prs && (live.updated ?? 0) >= (p.updated ?? 0) ? live : p;
    const prs = src.prs ?? [], issue = src.issue, refreshing = Boolean(mine && live.loading);
    const failed = Boolean(mine && live.failed), updated = src.updated;
    const ports = shared("live-ports")?.bySpace?.[p.space] ?? [];
    const mono = settings().font_family ?? "JetBrains Mono";
    if (p.portsOnly) {
      const rows = ports.length
        ? [this.label(t, ports.length === 1 ? "Live port" : `Live ports · ${ports.length}`), ...ports.map((port) => this.port(t, port, mono))]
        : [div().px(8).py(6).text_size(TEXT.caption).text_color(t.dim).child("No live ports")];
      return v_flex().id("space-ports").w_full().p(5).gap(1).bg(t.popover).text_color(t.foreground).children(rows);
    }
    const sections = [];
    const space = spaces().find((s) => s.id === p.space), note = noteOf(space);
    if (note) sections.push([this.label(t, "Note"), this.note(t, space, note)]);
    if (prs.length) sections.push([this.label(t, prs.length > 1 ? `合并请求 · ${prs.length}` : "合并请求"),
      ...prs.map((pr) => {
        const look = prAppearance(pr, t);
        return this.item(t, { id: `card-pr-${pr.number}`, icon: look.icon, color: look.color, state: look.label, title: pr.title,
          provider: pr.provider, identity: pr.identity, repo: pr.repository, number: pr.number, pr: true, url: pr.url || `https://github.com/${pr.repository}/pull/${pr.number}` });
      })]);
    if (issue) {
      const open = issue.state === "OPEN";
      sections.push([this.label(t, "Issue"), this.item(t, { id: `card-issue-${issue.number}`, icon: open ? "issue" : "issue-closed",
        color: open ? t.ansi2 : t.ansi5, state: open ? "Open" : "Closed", title: issue.title,
        repo: issue.repository, number: issue.number, pr: false, url: issue.url })]);
    }
    // Ports are a click on the plug, not part of this hover card.
    return v_flex().id("space-card").w_full().p(5).gap(1).bg(t.popover).text_color(t.foreground)
      .on_hover((hovered, cx) => this.hover(hovered, cx))
      .children(sections.flatMap((rows, n) => (n ? [this.divider(t), ...rows] : rows)))
      // How fresh this is: refreshing, couldn't refresh, or when GitHub last answered.
      .when(prs.length > 0 || Boolean(issue), (el) => el.child(h_flex().px(8).pt(4).pb(2).gap(6).items_center()
        .text_size(TEXT.caption).text_color(failed ? t.ansi3 : t.dim)
        .when(refreshing, (row) => row.child(Icon("spinner", 11).spin(900)).child("刷新中…"))
        .when(!refreshing && failed, (row) => row.child(`连接失败${updated ? ` · from ${ago(updated)}` : ""}`))
        .when(!refreshing && !failed && Boolean(updated), (row) => row.child(`Updated ${ago(updated)}`))));
  }
}
