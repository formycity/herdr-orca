// Usage limits: every Claude Code / Codex / Antigravity limit window in the status bar, and one
// panel when the pointer rests on the Remaining / Used word: the details, and behind ⚙ the
// checkboxes to choose what shows. The percentages, session numbers and today's API spend
// do not open it. Spend (local magpie only) is read-only on other machines.
//
// Each machine runs its own local CLIs (helpers/*.sh) and publishes its visible subscriptions,
// and today's API spend when that switch is on, to data/usage-limits.json. Other connected
// machines read that file read-only and show each machine in its own separated section.
import { View, div, image, svg } from "gpui-kit";
import { HoverCard, h_flex, v_flex } from "gpui-base";
import { exec, focused, machines, theme, props, shared, setShared, appHome, readTextFile, writeTextFile, checking } from "herdr";
import { PROVIDERS } from "./providers/index.js";
import { compactBarWidth, panelOnEnter } from "./lib/view.js";
import { effectivePrefs, isMachineShown, isOnBar, isShown, toggleMachine, toggleOnBar, toggleProvider, toggleShowBars, toggleShowRemaining, toggleShowResetTime, toggleShowSpend, toggleWindow } from "./lib/prefs.js";
import { parseSession, sessionOnBar, sessionView } from "./lib/session.js";
import { coerceSpend, formatCost, isSpendCurrent, parseSpend, spendCard, visibleLocalSpend } from "./lib/spend.js";
import { nextState } from "./lib/state.js";
import { SNAPSHOT_FILE, buildSnapshot, machineBarModels, machineCardModels, parseSnapshot } from "./lib/sync.js";

const MOD = "usage-limits";
const KEY_STATE = "usage-limits.state";
const KEY_PREFS = "usage-limits.prefs";
const KEY_REFRESH = "usage-limits.refresh";
const KEY_REMOTES = "usage-limits.remotes";
const KEY_SPEND = "usage-limits.spend";
const REMOTE_HOMES_SHARED = "my-pane.remote-homes";
const FETCH_EVERY = 5 * 60;       // s, installed local providers
const MISSING_EVERY = 60 * 60;    // s, not-installed local providers
const REMOTE_EVERY = 60;          // s, read-only poll of remote data/usage-limits.json
const STALE_READ_MS = 20 * 1000;  // ms, reap wedged remote reads
const SPEND_FILE = "data/usage-limits.spend.csv";
const SPEND_TIMEOUT_MS = 45 * 1000; // ms, magpie CSV; a wedged attempt is reaped after this
const HOME_TIMEOUT_MS = 10 * 1000;
const REFRESH_COOLDOWN = 30;      // s
const SESSION_EVERY = 10 * 1000;  // ms, at most this often on hover
const AGENTS = { "claude-code": "claude", codex: "codex" }; // Herdr's app name → session.sh
const PANEL_W = 360;
const PANEL_BAR_W = 96;
// The percent column fits "100%", or "100% left" when showing what remains.
const PCT_W = { used: 40, remaining: 66 };
const SESSION_BAR_W = 60;
const LEFT_W = 48;                // the time-left column in the panel
const PANEL_OPEN_DELAY = 350;     // ms, so passing over the bar doesn't flash it
const PANEL_CLOSE_DELAY = 300;    // ms, lets the pointer cross from the bar to the card

const now = () => Math.floor(Date.now() / 1000);
const states = () => shared(KEY_STATE) ?? {};
const remotes = () => {
  const raw = shared(KEY_REMOTES);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
};

function levelColor(level, t) {
  if (level === "hot") return t.ansi1 ?? t.blocked;
  if (level === "warn") return t.ansi3 ?? t.done;
  return t.ansi2 ?? t.working;
}

const textColor = (level, text, t) => (level === "ok" ? (text === "—" ? t.dim : t.foreground) : levelColor(level, t));

function usageBar(width, fill, tick, color, t) {
  return div().relative().w(width).h(6).rounded(3).bg(t.raised).flex_none()
    .child(div().absolute().left(0).top(0).h(6).rounded(3).w(Math.round(width * fill)).bg(color))
    .when(tick != null, (b) => b.child(div().absolute().top(-1).left(Math.round(width * tick)).w(1).h(8).bg(t.foreground).opacity(0.75)));
}

async function writeLocalSnapshot(text) {
  const file = `${appHome().replace(/\/$/, "")}/${SNAPSHOT_FILE}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const expected = await readTextFile(file).catch(() => null);
    if (expected === text) return true;
    try {
      await writeTextFile(file, text, expected);
      return true;
    } catch {
      if (attempt === 0) {
        const dir = file.slice(0, file.lastIndexOf("/"));
        await exec("mkdir", ["-p", dir]).catch(() => {});
      }
    }
  }
  return false;
}

export default class UsageLimits extends View {
  init(_props, cx) {
    this.width = 0;
    this.panel = "limits"; // or "settings"
    this.leftAt = null;    // ms, when the pointer left the bar and the panel
    this.terminal = null;  // the focused terminal the session below belongs to
    this.session = null;   // { data: Session, title } or null
    this.sessionAt = 0;    // ms, last session read
    this.sessionBusy = false;
    this.lastFetch = {};   // providerId → epoch s of last local attempt
    this.busy = {};        // providerId → local fetch in flight
    this.spend = coerceSpend(shared(KEY_SPEND)); // last reading; null when missing or unusable
    this.spendInstalled = null;
    this.spendBusy = false;
    this.spendStarted = 0;   // ms, so a hung exec cannot block the next attempt forever
    this.lastSpendFetch = 0;
    this.publishing = false;
    this.publishDirty = false;
    this.remoteHomes = {};     // machine → remote HOME path
    this.remoteReading = {};   // machine → ms startedAt
    this.remoteLastRead = {};  // machine → epoch s
    this.seenRefresh = shared(KEY_REFRESH) ?? 0;
    if (!checking()) {
      this.publishLocal(cx);
      this.tick(cx, true);
      cx.timer.every(60 * 1000, (cx) => this.tick(cx, false));
    }
  }

  // Only this machine writes its own data/usage-limits.json (other machines read it read-only).
  publishLocal(cx) {
    if (checking()) return;
    this.publishDirty = true;
    if (this.publishing) return;
    this.publishing = true;
    cx.spawn(async () => {
      try {
        while (this.publishDirty) {
          this.publishDirty = false;
          const prefs = this.prefs();
          const spend = visibleLocalSpend(this.spend, prefs, now());
          const body = JSON.stringify(buildSnapshot(states(), prefs, undefined, spend, now()), null, 2) + "\n";
          await writeLocalSnapshot(body);
        }
      } finally {
        this.publishing = false;
      }
    });
  }

  connectedRemotes() {
    return machines()
      .filter((m) => m.name != null && m.layout !== "unavailable")
      .map((m) => m.name)
      .sort((a, b) => a.localeCompare(b));
  }

  activeRemotes() {
    const all = remotes();
    const out = {};
    for (const name of this.connectedRemotes()) {
      if (all[name]) out[name] = all[name];
    }
    return out;
  }

  async resolveRemoteHome(machine) {
    if (this.remoteHomes[machine]) return this.remoteHomes[machine];
    const fromShared = shared(REMOTE_HOMES_SHARED)?.[machine];
    const candidate = Array.isArray(fromShared) ? fromShared[0] : fromShared;
    if (typeof candidate === "string" && candidate.trim()) {
      this.remoteHomes[machine] = candidate.trim().replace(/\/+$/, "");
      return this.remoteHomes[machine];
    }
    try {
      const r = await exec("printenv", ["HOME"], { on: machine, timeout: HOME_TIMEOUT_MS });
      if (r.code === 0 && r.stdout.trim()) {
        this.remoteHomes[machine] = r.stdout.trim().replace(/\/+$/, "");
        return this.remoteHomes[machine];
      }
    } catch {
      // Unreachable: ask again next poll.
    }
    return null;
  }

  // Read-only poll of a connected remote machine's data/usage-limits.json.
  readRemote(machine, cx) {
    if (checking() || !machine) return;
    const started = this.remoteReading[machine];
    if (started && Date.now() - started < STALE_READ_MS) return;
    const token = Date.now();
    this.remoteReading[machine] = token;
    this.remoteLastRead[machine] = now();
    cx.spawn(async (cx) => {
      try {
        const homeDir = await this.resolveRemoteHome(machine);
        if (!homeDir) return;
        const text = await readTextFile(`${homeDir}/.config/herdr-app/${SNAPSHOT_FILE}`, { on: machine });
        const prev = remotes();
        let next = prev[machine] ?? null;
        if (text === null) {
          next = null;
        } else {
          const parsed = parseSnapshot(text);
          if (!parsed) return; // keep last good snapshot on invalid/partial file
          next = parsed;
        }
        if (JSON.stringify(prev[machine] ?? null) !== JSON.stringify(next)) {
          const updated = { ...prev };
          if (next) updated[machine] = next;
          else delete updated[machine];
          setShared(KEY_REMOTES, updated);
          cx.notify();
        }
      } catch {
        // Unreachable: keep the last snapshot while connected.
      } finally {
        if (this.remoteReading[machine] === token) delete this.remoteReading[machine];
      }
    });
  }

  pollRemotes(cx, force) {
    if (checking()) return;
    const t = now();
    for (const name of this.connectedRemotes()) {
      if (force || t - (this.remoteLastRead[name] ?? 0) >= REMOTE_EVERY) this.readRemote(name, cx);
    }
  }

  // Fetch whatever is due, then redraw (countdowns and pace move every minute).
  tick(cx, force) {
    const st = states();
    for (const p of PROVIDERS) {
      const every = st[p.id]?.installed === false ? MISSING_EVERY : FETCH_EVERY;
      if (force || now() - (this.lastFetch[p.id] ?? 0) >= every) this.fetch(p, cx);
    }
    const spendEvery = this.spendInstalled === false ? MISSING_EVERY : FETCH_EVERY;
    if (force || now() - (this.lastSpendFetch ?? 0) >= spendEvery) this.fetchSpend(cx);
    this.pollRemotes(cx, force);
    this.readSession(cx);
    cx.notify();
  }

  fetch(p, cx) {
    if (checking() || this.busy[p.id]) return;
    this.busy[p.id] = true;
    this.lastFetch[p.id] = now();
    cx.spawn(async (cx) => {
      let next;
      const prev = states()[p.id] ?? { report: null, lastGood: null, installed: null };
      try {
        const r = await exec("sh", [`${appHome()}/mods/${MOD}/${p.helper}`]);
        next = r.code === 127 ? nextState(prev, null, false) : nextState(prev, p.parse(r.stdout, now()), true);
      } catch (e) {
        next = { ...prev, report: { status: "error", message: String(e?.message ?? e), plan: null, observedAt: now(), source: p.helper, windows: [] } };
      }
      this.busy[p.id] = false;
      setShared(KEY_STATE, { ...states(), [p.id]: next });
      this.publishLocal(cx);
      cx.notify();
    });
  }

  // Local magpie only. Never pass `on:` — a remote machine's spend arrives through its snapshot.
  // The CSV is written to a file: a day's usage is hundreds of KB, and piping that
  // through exec can fill the pipe and never exit. A hung attempt is reaped so the
  // next tick can try again; otherwise yesterday's reading stays up and the $ disappears.
  fetchSpend(cx) {
    if (checking()) return;
    if (this.spendBusy && Date.now() - (this.spendStarted ?? 0) < SPEND_TIMEOUT_MS + 5000) return;
    const token = Date.now();
    this.spendBusy = true;
    this.spendStarted = token;
    this.lastSpendFetch = now();
    cx.spawn(async (cx) => {
      const prev = this.spend;
      let next = prev;
      const file = `${appHome().replace(/\/$/, "")}/${SPEND_FILE}`;
      try {
        const r = await exec("sh", [`${appHome()}/mods/${MOD}/helpers/magpie-spend.sh`, file], { timeout: SPEND_TIMEOUT_MS });
        if (this.spendStarted !== token) return;
        if (r.code === 127) {
          this.spendInstalled = false;
          next = null;
        } else if (r.code === 0) {
          this.spendInstalled = true;
          const text = await readTextFile(file);
          const parsed = text == null ? null : parseSpend(text, now());
          // A broken CSV is not an empty day: keep the last reading if it is still today.
          next = parsed ?? (isSpendCurrent(prev, now()) ? prev : null);
        } else if (!isSpendCurrent(prev, now())) {
          next = null;
        }
      } catch {
        if (this.spendStarted !== token) return;
        if (!isSpendCurrent(prev, now())) next = null;
      } finally {
        if (this.spendStarted === token) this.spendBusy = false;
      }
      if (this.spendStarted !== token) return;
      const changed = JSON.stringify(prev ?? null) !== JSON.stringify(next ?? null);
      this.rememberSpend(next);
      if (changed) this.publishLocal(cx);
      cx.notify();
    });
  }

  // Keep the last reading across reload. The first publish otherwise runs with an
  // empty this.spend and strips spend from data/usage-limits.json. A later day is
  // still hidden by isSpendCurrent; this only stops the empty first frame.
  rememberSpend(next) {
    this.spend = next ?? null;
    if (checking()) return;
    const prev = shared(KEY_SPEND) ?? null;
    if (JSON.stringify(prev) !== JSON.stringify(this.spend)) setShared(KEY_SPEND, this.spend);
  }

  // Terminal → its agent's process → that process's session. Any step failing means
  // no block at all: another session's numbers would be worse than none.
  readSession(cx) {
    if (checking() || this.sessionBusy) return; // a hung hc mustn't pile up; it re-reads below if focus moved
    const terminal = this.terminal;
    this.sessionAt = Date.now();
    if (!terminal) {
      this.session = null;
      return;
    }
    this.sessionBusy = true;
    cx.spawn(async (cx) => {
      let next = null;
      try {
        const info = JSON.parse((await exec("hc", ["get", terminal])).stdout);
        const app = AGENTS[info.status?.app];
        const pid = info.foreground?.pid;
        if (app && pid) {
          const r = await exec("sh", [`${appHome()}/mods/${MOD}/helpers/session.sh`, app, String(pid)]);
          const data = r.code === 0 ? parseSession(r.stdout, app) : null;
          if (data) next = { data, title: (info.cwd ?? "").split("/").pop() };
        }
      } catch {
        next = null;
      } finally {
        this.sessionBusy = false;
      }
      if (terminal !== this.terminal) {
        this.readSession(cx); // focus moved on while this was reading
        return;
      }
      this.session = next;
      cx.notify();
    });
  }

  cooling() {
    return now() - Math.floor((shared(KEY_REFRESH) ?? 0) / 1000) < REFRESH_COOLDOWN;
  }

  refresh(cx) {
    if (!this.cooling()) setShared(KEY_REFRESH, Date.now());
    cx.notify();
  }

  // Herdr's props come from props(), not init's first argument (shipped mods ignore it too).
  prefs() {
    return effectivePrefs(shared(KEY_PREFS), props());
  }

  hover(on, cx) {
    if (!on) {
      this.leftAt = Date.now();
      return;
    }
    this.panel = panelOnEnter(this.panel, this.leftAt, Date.now(), PANEL_CLOSE_DELAY);
    this.leftAt = null;
    if (Date.now() - this.sessionAt >= SESSION_EVERY) this.readSession(cx);
    cx.notify();
  }

  show(panel, cx) {
    this.panel = panel;
    cx.notify();
  }

  // ---------- status bar ----------

  machineTag(m, t) {
    return h_flex()
      .flex_none()
      .gap(4)
      .px(5)
      .py(1)
      .rounded(4)
      .bg(t.raised)
      .items_center()
      .text_size(10.5)
      .text_color(t.muted)
      .child(svg(`mods/workspace-chrome/${m.remote ? "server" : "monitor"}.svg`).size(10).flex_none().text_color(t.dim))
      .child(m.label);
  }

  renderBar(cx) {
    const t = theme();
    const st = states();
    const active = this.activeRemotes();
    const prefs = this.prefs();
    const bar = machineBarModels(st, active, prefs, now(), undefined, this.spend);
    const numbers = sessionOnBar(this.session?.data, prefs);
    const numbersWidth = numbers.reduce((w, n) => w + 7 * n.text.length + 14, numbers.length ? 14 : 0);
    const left = props()?.align === "left";
    const root = h_flex().id("root").size_full().px(12).gap(10).items_center().overflow_hidden()
      .when(left, (e) => e.justify_start()).when(!left, (e) => e.justify_end())
      .bg(t.chrome).border_t(1).border_color(t.border).text_size(11.8).text_color(t.muted)
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); });
    // The full panel opens only on the Remaining / Used word. The percentages,
    // session numbers and spend already say enough and do not open it.
    // Hide the word when every shown machine is spend-only; the empty gauge keeps it.
    const showLimitLabel = bar.empty || bar.machines.some((m) => m.groups.length > 0);
    const label = div().id("ul-remaining").flex_none().px(4).py(2).rounded(4).text_color(t.dim)
      .hover((s) => s.bg(t.hover))
      .on_hover((on, cx) => this.hover(on, cx))
      .child(prefs.showRemaining ? "Remaining" : "Used");
    const showBars = prefs.showBars && compactBarWidth(bar, numbersWidth, true) <= this.width - 70;
    const metrics = h_flex().id("ul-metrics").gap(14).items_center().flex_none();
    if (numbers.length) {
      metrics.child(h_flex().id("ul-session").gap(10).items_center().flex_none()
        .children(numbers.map((n) => div().whitespace_nowrap().text_color(textColor(n.level, n.text, t)).child(n.text))));
    }
    if (bar.empty) {
      metrics.child(div().id("ul-empty").child(svg(`mods/${MOD}/icons/gauge.svg`).size(14)));
    } else {
      const showMachineLabels = bar.machines.length > 1 || bar.machines[0].remote;
      bar.machines.forEach((m, i) => {
        if (i > 0 || numbers.length) metrics.child(div().w(1).h(14).bg(t.border).flex_none());
        const section = h_flex().id(`ul-m-${m.id ?? "local"}`).gap(12).items_center().flex_none();
        if (showMachineLabels) section.child(this.machineTag(m, t));
        m.groups.forEach((g) => section.child(this.compactGroup(g, showBars, t, m.id ?? "local")));
        if (m.spend) section.child(this.spendTag(m.spend, t, m.id ?? "local"));
        metrics.child(section);
      });
    }
    const panel = machineCardModels(st, active, now(), undefined, prefs.showRemaining, this.spend, prefs);
    // With no CLI installed there are no limits to show, so settings are all there is.
    const body = this.panel === "settings" || panel.empty ? this.settings(!panel.empty, cx, t) : this.limits(panel, t);
    const cooling = this.cooling();
    let row = root;
    if (showLimitLabel) {
      row = row.child(HoverCard.new("ul-panel").anchor(left ? "bottom_left" : "bottom_right").open_delay(PANEL_OPEN_DELAY).close_delay(PANEL_CLOSE_DELAY)
        .trigger(label)
        .content(body));
    }
    return row.child(metrics)
      .child(this.iconButton("ul-bar-refresh", "refresh", cooling ? "Refreshing…" : "Refresh now", !cooling, (cx) => this.refresh(cx), t));
  }

  spendTag(spend, t, machineKey) {
    const plus = spend.unpricedCalls > 0 ? ` · ${spend.unpricedCalls} unpriced` : "";
    return h_flex().id(`ul-spend-${machineKey}`).gap(4).flex_none().items_center()
      .tooltip(`Today's API spend${plus}`)
      .child(div().text_color(t.dim).child("API"))
      .child(div().whitespace_nowrap().text_color(t.foreground).child(formatCost(spend.costUsd, spend.unpricedCalls > 0)));
  }

  // Icon, one bar for the first window, then every window as text joined by ·.
  compactGroup(g, showBars, t, machineKey) {
    const first = g.segments[0];
    const parts = [];
    g.segments.forEach((s, i) => {
      if (i > 0) parts.push(div().text_color(t.dim).child("·"));
      parts.push(div().whitespace_nowrap().text_color(s.level === "ok" ? (s.text === "—" ? t.dim : t.foreground) : levelColor(s.level, t)).child(s.compact));
    });
    return h_flex().id(`ul-${machineKey}-${g.providerId}`).gap(8).items_center().flex_none().opacity(g.dim ? 0.55 : 1)
      .child(image(g.icon).size(14))
      .when(g.mark != null, (e) => e.child(div().text_color(t.dim).child(g.mark)))
      .when(showBars && first != null, (e) => e.child(usageBar(44, first.fill, null, first.level === "ok" ? t.muted : levelColor(first.level, t), t)))
      .child(h_flex().gap(6).items_center().children(parts));
  }

  // ---------- panel: limits ----------

  cardRow(r, keyPrefix, t) {
    return v_flex().gap(3)
      .child(h_flex().id(`ul-row-${keyPrefix}-${r.id}`).gap(8).items_center()
        .when(r.hint != null, (e) => e.tooltip(r.hint))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(r.long))
        .child(usageBar(PANEL_BAR_W, r.fill, r.tick, levelColor(r.level, t), t))
        .child(div().w(this.prefs().showRemaining ? PCT_W.remaining : PCT_W.used).flex_none().flex().justify_end().whitespace_nowrap().text_color(textColor(r.level, r.percent, t)).child(r.percent))
        .child(div().w(LEFT_W).flex_none().flex().justify_end().whitespace_nowrap().text_size(11).text_color(t.dim).child(r.left)))
      .when(r.detail !== "", (e) => e.child(div().text_size(11).text_color(t.dim).truncate().child(r.detail)));
  }

  cardGroup(g, machineKey, t) {
    return v_flex().gap(8)
      .child(h_flex().gap(6).items_center()
        .child(image(g.icon).size(13))
        .child(div().flex_none().font_semibold().child(g.name))
        .when(g.plan != null, (e) => e.child(div().flex_none().px(5).rounded(4).bg(t.raised).text_size(10).text_color(t.accent).child(g.plan)))
        .child(div().flex_1())
        .child(div().min_w(0).truncate().text_size(11).text_color(g.failed ? levelColor("hot", t) : t.dim).child(g.status)))
      .when(g.age != null, (e) => e.child(div().text_size(11).text_color(t.dim).child(g.age)))
      .child(v_flex().gap(6).opacity(g.dim ? 0.55 : 1).children(g.rows.map((r) => this.cardRow(r, `${machineKey}-${g.providerId}`, t))));
  }

  // At most four model lines, each truncated so a long name cannot widen the 360px card.
  spendBlock(spend, machineKey, t) {
    const card = spendCard(spend);
    if (!card) return null;
    return v_flex().id(`ul-spend-card-${machineKey}`).gap(4)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_none().font_semibold().child(card.title))
        .child(div().flex_1())
        .child(div().flex_none().whitespace_nowrap().child(card.total)))
      .child(div().text_size(11).text_color(t.dim).truncate().child(card.summary))
      .children(card.rows.map((r, i) => h_flex().id(`ul-spend-row-${machineKey}-${i}`).gap(8).items_center()
        .when(Boolean(r.tag), (e) => e.tooltip(r.label))
        .child(h_flex().flex_1().min_w(0).gap(6).items_center()
          .child(div().min_w(0).truncate().text_color(t.muted)
            .when(Boolean(r.tag), (n) => n.flex_initial())
            .when(!r.tag, (n) => n.flex_1())
            .child(r.name))
          .when(Boolean(r.tag), (e) => e.child(div().flex_none().h(16).px(5).flex().items_center().rounded(4).bg(t.raised).text_size(10).text_color(t.dim).child(r.tag)))
          .when(Boolean(r.tag), (e) => e.child(div().flex_1().min_w(0))))
        .child(div().flex_none().whitespace_nowrap().text_size(11).text_color(t.dim).child(r.detail))
        .child(div().w(72).flex_none().flex().justify_end().whitespace_nowrap().child(r.cost))));
  }

  sessionBlock(v, t) {
    const stats = [v.context.detail, v.calls, v.compactions, v.last].filter(Boolean).join(" · ");
    return v_flex().gap(4)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_none().font_semibold().child("This session"))
        .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(v.title))
        .when(v.context.fill != null, (r) => r.child(usageBar(SESSION_BAR_W, v.context.fill, null, levelColor(v.context.level, t), t)))
        .child(div().flex_none().whitespace_nowrap().text_color(textColor(v.context.level, v.context.text, t)).child(`ctx ${v.context.text}`)))
      .child(div().text_size(11).text_color(t.dim).child(stats));
  }

  iconButton(id, icon, label, enabled, onClick, t) {
    return div().id(id).size(24).rounded(5).flex().items_center().justify_center().tooltip(label)
      .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx)))
      .child(svg(`mods/${MOD}/icons/${icon}.svg`).size(14).text_color(enabled ? t.muted : t.dim));
  }

  shell(t) {
    return v_flex().id("ul-panel-body").w(PANEL_W).p(14).gap(14).rounded(10).border(1).border_color(t.border).bg(t.popover).shadow_lg()
      .text_size(12.5).text_color(t.foreground)
      .on_hover((on, cx) => this.hover(on, cx));
  }

  limits(model, t) {
    const body = this.shell(t);
    const showHeaders = model.machines.length > 1 || (model.machines[0]?.remote ?? false);
    model.machines.forEach((m, i) => {
      const section = v_flex().gap(12)
        .when(i > 0, (e) => e.pt(12).border_t(1).border_color(t.border));
      if (showHeaders) {
        section.child(h_flex().gap(6).items_center()
          .child(svg(`mods/workspace-chrome/${m.remote ? "server" : "monitor"}.svg`).size(12).flex_none().text_color(t.dim))
          .child(div().flex_1().text_size(11).font_semibold().text_color(t.muted).child(m.label))
          .when(m.remote, (e) => e.child(div().text_size(10).text_color(t.dim).child("read-only"))));
      }
      m.groups.forEach((g) => section.child(this.cardGroup(g, m.id ?? "local", t)));
      if (m.spend) {
        const block = this.spendBlock(m.spend, m.id ?? "local", t);
        if (block) section.child(block);
      }
      body.child(section);
    });
    const session = sessionView(this.session?.data, this.session?.title);
    if (session) body.child(v_flex().pt(10).border_t(1).border_color(t.border).child(this.sessionBlock(session, t)));
    const cooling = this.cooling();
    return body.child(h_flex().gap(2).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child("Local CLIs · remotes read data/usage-limits.json."))
      .child(this.iconButton("ul-refresh", "refresh", cooling ? "Refreshing…" : "Refresh now", !cooling, (cx) => this.refresh(cx), t))
      .child(this.iconButton("ul-settings", "gear", "Settings", true, (cx) => this.show("settings", cx), t)));
  }

  // ---------- panel: settings ----------

  check(id, on, label, onToggle, t, indent = 0, extra = null) {
    return h_flex().id(id).gap(8).items_center().pl(indent).py(3).rounded(4).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { onToggle(cx); cx.notify(); })
      .child(div().size(13).rounded(3).border(1).border_color(on ? t.accent : t.input).bg(on ? t.accent : t.popover)
        .flex().items_center().justify_center().text_size(9).text_color(t.accent_foreground).child(on ? "✓" : ""))
      .children(label)
      .when(extra != null, (e) => e.child(div().text_color(t.dim).truncate().child(extra)));
  }

  settings(canGoBack, cx, t) {
    const prefs = this.prefs();
    const st = states();
    const save = (p, publish = false) => {
      setShared(KEY_PREFS, p);
      if (publish) this.publishLocal(cx);
    };
    const rows = [];
    for (const p of PROVIDERS) {
      const s = st[p.id] ?? {};
      const on = isShown(prefs, p.id);
      const reason = s.installed === false ? "not installed" : s.report && s.report.status !== "ok" ? s.report.message : null;
      rows.push(this.check(`p-${p.id}`, on, [image(p.icon).size(13), div().text_color(s.installed === false ? t.dim : t.foreground).child(p.name)],
        () => save(toggleProvider(this.prefs(), p.id), true), t, 0, reason));
      const windows = (s.report?.status === "ok" ? s.report : s.lastGood)?.windows ?? [];
      for (const w of windows) {
        const def = w.barDefault !== false;
        rows.push(this.check(`w-${p.id}-${w.id}`, on && isShown(prefs, p.id, w.id, def), [div().text_color(on ? t.muted : t.dim).child(w.long)],
          () => save(toggleWindow(this.prefs(), p.id, w.id, def), true), t, 21));
      }
    }
    const connected = this.connectedRemotes();
    const allRemotes = remotes();
    return this.shell(t)
      .child(h_flex().gap(6).items_center().h(24)
        .when(canGoBack, (e) => e.child(this.iconButton("ul-back", "back", "Back to limits", true, (cx) => this.show("limits", cx), t)))
        .child(div().font_semibold().child("Settings")))
      .child(div().text_size(11).text_color(t.dim).child("This computer's bar & shared usage."))
      .child(v_flex().gap(1).children(rows))
      .when(connected.length > 0, (e) => e
        .child(div().h(1).bg(t.border).flex_none())
        .child(v_flex().gap(1)
          .child(div().font_semibold().pb(3).child("Remote machines (read-only)"))
          .children(connected.map((name) => {
            const snap = allRemotes[name];
            const hasData = Boolean(snap && (Object.keys(snap.states ?? {}).length > 0 || isSpendCurrent(snap.spend, now())));
            return this.check(`m-${name}`, isMachineShown(prefs, name),
              [svg("mods/workspace-chrome/server.svg").size(12).text_color(t.dim), div().text_color(t.foreground).child(name)],
              () => save(toggleMachine(this.prefs(), name)), t, 0, hasData ? null : "no shared data");
          }))))
      .child(div().h(1).bg(t.border).flex_none())
      .child(this.check("opt-spend", prefs.showSpend !== false,
        [div().text_color(t.foreground).child("Today's API spend")],
        (cx) => {
          const next = toggleShowSpend(this.prefs());
          save(next, true);
          if (next.showSpend) this.fetchSpend(cx);
        }, t, 0, this.spendInstalled === false ? "not installed" : null))
      .child(this.check("opt-reset-time", prefs.showResetTime, [div().text_color(t.foreground).child("Always show time to reset")],
        () => save(toggleShowResetTime(this.prefs())), t))
      .child(this.check("opt-bars", prefs.showBars, [div().text_color(t.foreground).child("Show bars")],
        () => save(toggleShowBars(this.prefs())), t))
      .child(this.check("opt-remaining", prefs.showRemaining, [div().text_color(t.foreground).child("Show remaining instead of used")],
        () => save(toggleShowRemaining(this.prefs())), t))
      .child(div().h(1).bg(t.border).flex_none())
      .child(v_flex().gap(1)
        .child(div().font_semibold().pb(3).child("This session"))
        .children(["Context", "Calls", "Compactions"].map((name) => {
          const row = name.toLowerCase();
          return this.check(`s-${row}`, isOnBar(prefs, row), [div().text_color(t.foreground).child(name)],
            () => save(toggleOnBar(this.prefs(), row)), t);
        })))
      .child(div().text_size(10.5).text_color(t.dim).child("Each machine owns its data/usage-limits.json."));
  }

  render(cx) {
    const terminal = focused()?.terminal ?? null;
    if (terminal !== this.terminal) {
      this.terminal = terminal;
      this.session = null;
      this.readSession(cx);
    }
    if (!checking()) {
      for (const name of this.connectedRemotes()) {
        if (!this.remoteLastRead[name]) this.readRemote(name, cx);
      }
    }
    const asked = shared(KEY_REFRESH) ?? 0;
    if (asked !== this.seenRefresh) {
      this.seenRefresh = asked;
      for (const p of PROVIDERS) this.fetch(p, cx);
      this.fetchSpend(cx);
      this.pollRemotes(cx, true);
    }
    return this.renderBar(cx);
  }
}
