// Cross-machine usage snapshots: each machine publishes only its own visible
// subscriptions, and today's API spend when that machine is showing it, to
// data/usage-limits.json. Other machines read the file read-only.
import { isMachineShown, isShown } from "./prefs.js";
import { coerceSpend, isSpendCurrent, visibleLocalSpend } from "./spend.js";
import { barModel, cardModel } from "./view.js";
import { PROVIDERS } from "../providers/index.js";

export const SNAPSHOT_FILE = "data/usage-limits.json";
const VERSION = 1;

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const hasWindows = (st) => {
  if (!isObject(st) || st.installed === false) return false;
  const src = st.report?.status === "ok" ? st.report : st.lastGood;
  return Array.isArray(src?.windows) && src.windows.length > 0;
};

// Local machine's publishable snapshot: only providers this machine allows and has data for.
// `spend` is included only when this machine is showing it and the reading has calls or cost.
// Pass `now` so a reading from yesterday is not written out as today.
export function buildSnapshot(states, prefs, providers = PROVIDERS, spend = null, now = null) {
  const out = {};
  let updatedAt = 0;
  for (const p of providers) {
    if (!isShown(prefs, p.id)) continue;
    const st = states?.[p.id];
    if (!hasWindows(st)) continue;
    out[p.id] = st;
    const at = Number(st.report?.observedAt ?? st.lastGood?.observedAt ?? 0);
    if (at > updatedAt) updatedAt = at;
  }
  const published = publishableSpend(spend, prefs, now);
  if (published && published.observedAt > updatedAt) updatedAt = published.observedAt;
  const snap = {
    version: VERSION,
    updatedAt,
    states: out,
    prefs: {
      hiddenWindows: [...(prefs?.hiddenWindows ?? [])],
      shownWindows: [...(prefs?.shownWindows ?? [])],
    },
  };
  if (published) snap.spend = published;
  return snap;
}

function publishableSpend(spend, prefs, now) {
  if (prefs?.showSpend === false || !spend) return null;
  const clean = coerceSpend(spend);
  if (!clean || !(clean.calls > 0 || clean.costUsd > 0)) return null;
  if (now != null && !isSpendCurrent(clean, now)) return null;
  return clean;
}

// Parses a remote machine's data/usage-limits.json. Returns null on invalid text.
export function parseSnapshot(text) {
  let raw;
  try {
    raw = JSON.parse(String(text ?? ""));
  } catch {
    return null;
  }
  if (!isObject(raw) || raw.version !== VERSION || !isObject(raw.states)) return null;
  const p = isObject(raw.prefs) ? raw.prefs : {};
  return {
    version: VERSION,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
    states: raw.states,
    prefs: {
      hidden: Array.isArray(p.hidden) ? p.hidden.filter((x) => typeof x === "string") : [],
      hiddenWindows: Array.isArray(p.hiddenWindows) ? p.hiddenWindows.filter((x) => typeof x === "string") : [],
      shownWindows: Array.isArray(p.shownWindows) ? p.shownWindows.filter((x) => typeof x === "string") : [],
    },
    // Missing or malformed spend must not drop the rest of the snapshot.
    spend: coerceSpend(raw.spend),
  };
}

// Remote machine controls which of its own providers/windows are shared; viewer controls display style.
function remoteViewPrefs(snapshot, viewerPrefs) {
  return {
    hidden: snapshot?.prefs?.hidden ?? [],
    hiddenWindows: snapshot?.prefs?.hiddenWindows ?? [],
    shownWindows: snapshot?.prefs?.shownWindows ?? [],
    showResetTime: viewerPrefs.showResetTime,
    showBars: viewerPrefs.showBars,
    showRemaining: viewerPrefs.showRemaining,
    sessionOnBar: [],
  };
}

function shownSpend(spend, now) {
  return isSpendCurrent(spend, now) ? coerceSpend(spend) : null;
}

// Bar model grouped by machine: this computer first, then connected remotes by name.
// A machine with no subscription windows still appears when it has today's API spend.
export function machineBarModels(localStates, remoteSnapshots, viewerPrefs, now, providers = PROVIDERS, localSpend = null) {
  const list = [];
  const local = barModel(localStates ?? {}, viewerPrefs, now, providers);
  const spend = visibleLocalSpend(localSpend, viewerPrefs, now);
  if (!local.empty || spend) list.push({ id: null, label: "Local", remote: false, groups: local.groups, spend });

  const names = Object.keys(remoteSnapshots ?? {}).sort((a, b) => a.localeCompare(b));
  for (const name of names) {
    if (!isMachineShown(viewerPrefs, name)) continue;
    const snap = remoteSnapshots[name];
    if (!snap) continue;
    const model = barModel(snap.states, remoteViewPrefs(snap, viewerPrefs), now, providers);
    const remoteSpend = shownSpend(snap.spend, now);
    if (!model.empty || remoteSpend) list.push({ id: name, label: name, remote: true, groups: model.groups, spend: remoteSpend });
  }
  return { machines: list, empty: list.length === 0 };
}

// Hover panel grouped by machine: shows everything published by each machine (ignoring hiddenMachines).
// Pass viewerPrefs so this computer's spend switch hides local spend here too. Remotes are unaffected.
export function machineCardModels(localStates, remoteSnapshots, now, providers = PROVIDERS, remaining = false, localSpend = null, viewerPrefs = null) {
  const list = [];
  const local = cardModel(localStates ?? {}, now, providers, remaining);
  const spend = viewerPrefs ? visibleLocalSpend(localSpend, viewerPrefs, now) : shownSpend(localSpend, now);
  if (!local.empty || spend) list.push({ id: null, label: "This computer", remote: false, groups: local.groups, spend });

  const names = Object.keys(remoteSnapshots ?? {}).sort((a, b) => a.localeCompare(b));
  for (const name of names) {
    const snap = remoteSnapshots[name];
    if (!snap) continue;
    const model = cardModel(snap.states, now, providers, remaining);
    const remoteSpend = shownSpend(snap.spend, now);
    if (!model.empty || remoteSpend) list.push({ id: name, label: name, remote: true, groups: model.groups, spend: remoteSpend });
  }
  return { machines: list, empty: list.length === 0 };
}
