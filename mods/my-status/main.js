import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, theme, run, window, keys, props, shared } from "herdr";

export default class WorkspaceStatus extends View {
  // The focused terminal's folder and branch, on its space's machine.
  target() {
    const pane = panes().find((p) => p.focused);
    const space = spaces().find((s) => s.active);
    if (!pane?.cwd) return null;
    const current = shared("better-sidebar.space-parents")?.[space?.id];
    const branch = (current?.cwd === pane.cwd && current.branch) || pane.branch;
    if (!branch) return null;
    return { cwd: pane.cwd, branch, on: space?.machine ?? null, key: JSON.stringify([space?.machine ?? null, pane.cwd]) };
  }

  // The palette key as actually bound, not a hardcoded one; without a
  // binding the hint stays useful ("commands") instead of lying.
  hint(t) {
    const mac = window()?.platform === "macos";
    const mod = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const b = keys().find((k) => k.section === "global" && k.action === "app.palette");
    const parts = b && b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b?.keys.split("-");
    const key = parts && parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
    return key ? `${key}  命令` : "命令";
  }

  prIcons(pr, t) {
    if (!pr) return [];
    const merged = pr.state === "MERGED";
    const color = merged ? t.ansi5 : pr.state === "CLOSED" ? t.ansi1 : pr.isDraft ? t.dim : t.ansi2;
    const status = merged ? "merged" : pr.state === "CLOSED" ? "closed" : pr.isDraft ? "draft" : "open";
    const issues = pr.closingIssuesReferences ?? [];
    const icon = (id, name, c, tip, url) => div().id(id).cursor_pointer().tooltip(tip)
      .on_click((_, cx) => cx.open_url(url))
      .child(svg(`mods/my-status/icons/${name}.svg`).size(14).text_color(c));
    return [
      issues.length > 0 && icon("issue", "issue", t.muted, `Linked: ${issues.map((i) => `#${i.number}`).join(", ")}`, issues[0].url),
      icon("pr", "pr", color, `#${pr.number} ${pr.title} (${status})`, pr.url),
    ].filter(Boolean);
  }

  render(cx) {
    const t = theme();
    const space = spaces().find(s => s.active);
    const label = (icon, text) => h_flex().gap(6).items_center().child(svg(`mods/workspace-chrome/${icon}.svg`).size(13)).child(text);
    // part "machine": the machine only (right end); "commands": branch, PR and palette hint
    const part = props()?.part;
    let pr = null, branch = space?.branch;
    if (part !== "machine") {
      const tg = this.target();
      branch = tg?.branch ?? branch;
      const entry = tg && shared("better-sidebar.reviews")?.[tg.key];
      pr = entry?.branch === branch ? entry : null;
    }
    return h_flex().size_full().px(14).gap(16).items_center().bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .when(part !== "commands", el => el.child(label(space?.machine ? "server" : "monitor", space?.machine ?? "本机")))
      .when(part !== "machine", el => el
        .child(div().flex_1())
        .when(Boolean(branch), el => el.child(label("branch", branch)))
        .child(h_flex().gap(10).items_center().children(this.prIcons(pr, t)))
        .child(div().id("palette").text_color(t.dim).on_click(() => run("app.palette")).child(this.hint(t))));
  }
}
