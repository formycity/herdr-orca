// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "my-pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.

import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, spaces, machines, props, run, theme, home, exec, shared, setShared, checking, terminals, agents, openOverlay } from "herdr";

const REMOTE_HOMES_KEY = "my-pane.remote-homes";
const RETRY_MS = 30 * 1000;
const inflight = new Set();
const refreshed = new Set();
const failedAt = new Map();

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function machineOf(p) {
  const space = spaces().find((s) => s.tabs.some((tab) => tab.id === p.tab));
  if (space) return space.machine ?? null;
  for (const id of [p.pane, p.terminal, p.tab]) {
    if (typeof id === "string" && id.includes("/")) return id.slice(0, id.indexOf("/"));
  }
  return null;
}

function normalizePath(p) {
  if (typeof p !== "string") return "";
  const norm = p.replace(/\\/g, "/");
  if (norm === "/" || /^[a-zA-Z]:\/?$/.test(norm)) return norm;
  return norm.replace(/\/+$/, "");
}

function matchHome(cwd, h) {
  const nh = normalizePath(h);
  if (!nh || nh === "/" || /^[a-zA-Z]:\/?$/.test(nh)) return null;
  const nc = normalizePath(cwd);
  const win = /^[a-zA-Z]:\//.test(nh);
  const cmpCwd = win ? nc.toLowerCase() : nc;
  const cmpHome = win ? nh.toLowerCase() : nh;
  if (cmpCwd === cmpHome) return "~";
  if (cmpCwd.startsWith(cmpHome + "/")) return "~" + cwd.slice(nh.length);
  return null;
}

function normalizeHomes(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const out = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  }
  return out;
}

function folder(cwd, homes) {
  if (!cwd) return { text: "", matched: false };
  for (const h of normalizeHomes(homes)) {
    const short = matchHome(cwd, h);
    if (short !== null) return { text: short, matched: true };
  }
  return { text: cwd, matched: false };
}

function readRemoteHomes() {
  const raw = shared(REMOTE_HOMES_KEY);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

async function queryRemoteHomes(machine) {
  let res = null;
  try {
    res = await exec("sh", ["-c", 'printf "%s\\n%s\\n" "$HOME" "$(cd "$HOME" 2>/dev/null && pwd -P)"'], { on: machine, timeout: 10000 });
  } catch {}
  if (res?.code === 0) {
    const homes = normalizeHomes(res.stdout.split(/\r?\n/));
    if (homes.length) return homes;
  }
  try {
    res = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on: machine, timeout: 10000 });
  } catch {}
  if (res?.code === 0) {
    const homes = normalizeHomes([res.stdout]);
    if (homes.length) return homes;
  }
  return null;
}

function ensureRemoteHome(machine, cx, matched) {
  if (!machine || checking() || inflight.has(machine)) return;
  const cached = normalizeHomes(readRemoteHomes()[machine]);
  if (cached.length && (matched || refreshed.has(machine))) return;
  const state = machines().find((m) => m.name === machine)?.layout;
  if (state === "unavailable") return;
  const lastFail = failedAt.get(machine);
  if (lastFail && Date.now() - lastFail < RETRY_MS) return;

  inflight.add(machine);
  cx.spawn(async (cx) => {
    try {
      const homes = await queryRemoteHomes(machine);
      if (homes?.length) {
        refreshed.add(machine);
        failedAt.delete(machine);
        const prev = readRemoteHomes();
        const next = homes.length === 1 ? homes[0] : homes;
        if (JSON.stringify(prev[machine]) !== JSON.stringify(next)) {
          setShared(REMOTE_HOMES_KEY, { ...prev, [machine]: next });
        }
      } else {
        failedAt.set(machine, Date.now());
      }
    } finally {
      inflight.delete(machine);
      cx.notify();
    }
  });
}

export default class Pane extends View {
  init() { this.hovered = false; }

  button(t, id, icon, command, args, tip) {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .when(Boolean(tip), (el) => el.tooltip(tip))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/my-pane/${icon}.svg`).size(14));
  }

  render(cx) {
    const t = theme();
    const all = panes();
    const p = all.find((x) => x.pane === props()?.pane);
    if (!p) return div();
    const name = shared("better-sidebar.session-names")?.[p.terminal] || p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = icon(p.program, 14, t.dim);
    const st = p.status;
    const pane = p.pane;
    const canDetach = Boolean(p.terminal) && all.filter((x) => x.tab === p.tab).length > 1;
    const term = terminals().find((x) => x.address === p.terminal);
    const mine = p.terminal?.includes("/") ? p.terminal.split("/")[0] : "";
    const canMove = Boolean(term && !term.parent && term.state === "live" && all.some((other) => {
      if (!other.terminal || other.terminal === p.terminal) return false;
      const host = terminals().find((x) => x.address === other.terminal);
      return host && host.state === "live" && (host.address.includes("/") ? host.address.split("/")[0] : "") === mine
        && (host.program?.agent || agents().some((a) => a.address === host.address));
    }));
    const machine = machineOf(p);
    const homes = machine ? readRemoteHomes()[machine] : home();
    const dir = folder(p.cwd, homes);
    if (machine && p.cwd) ensureRemoteHome(machine, cx, dir.matched);
    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.background)
      .border_b(1)
      .border_color(t.border)
      .text_size(12)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_click(() => run("pane.focus", { pane }))
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
      .child(div().flex_1().truncate().text_color(t.dim).child(dir.text))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el
        .when(Boolean(p.terminal), el => el.child(
          div().id(`ph-name-${pane}`).p(3).rounded(4).text_color(t.dim)
            .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip("Rename session")
            .on_click((_e, cx) => {
              cx.stop_propagation();
              openOverlay({ mod: "my-menu", kind: "dialog", width: 400, height: 174, props: { tab: "session-name", target: { terminal: p.terminal } } });
            }).child(svg("mods/workspace-chrome/square-pen.svg").size(14))))
        .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }, "Split right"))
        .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }, "Split down"))
        .when(canDetach, el => el.child(this.button(t, `ph-t-${pane}`, "pop-out", `my-tabs.detach-pane:${pane}`, {}, "Move to new tab")))
        .when(canMove, (el) => el.child(
          div().id(`ph-under-${pane}`).p(3).rounded(4).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .tooltip("Move under another pane")
            .on_click((_e, cx) => {
              cx.stop_propagation();
              openOverlay({ mod: "my-menu", kind: "dialog", width: 480, height: 476, props: { tab: "move-under", target: { terminal: p.terminal } } });
            })
            .child(svg("mods/workspace-chrome/terminal.svg").size(14)),
        ))
        .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }, p.zoomed ? "Unzoom" : "Zoom"))
        .child(this.button(t, `ph-x-${pane}`, "close", `my-tabs.close-pane:${pane}`, {}, "Close pane")));
  }
}
