// What the person chose to see on the bar; the hover panel always shows everything.
// Limits are opt-out lists, so anything new shows by itself. Session numbers are opt-in.
// Prefs: { hidden: [providerId], hiddenWindows: ["<providerId>:<windowId>"], showResetTime: bool,
//          showBars: bool, showSpend: bool, sessionOnBar: ["context"|"calls"|"compactions"] }
// showResetTime: every window shows its time to reset, not only amber and red ones.
// showBars: each limit has its bar when there's room; off, the bar shows numbers only.
// showSpend: today's API spend on this computer's bar, panel and shared file. Default on.
//            Off shares nothing: the field is left out of data/usage-limits.json.

const normalize = (p) => ({
  hidden: [...(p?.hidden ?? [])],
  hiddenWindows: [...(p?.hiddenWindows ?? [])],
  shownWindows: [...(p?.shownWindows ?? [])],
  hiddenMachines: [...(p?.hiddenMachines ?? [])],
  showResetTime: p?.showResetTime === true,
  showBars: p?.showBars !== false,
  showRemaining: p?.showRemaining === true,
  showSpend: p?.showSpend !== false,
  sessionOnBar: [...(p?.sessionOnBar ?? [])],
});

// Saved choices win once they exist; until then the layout's props preset them.
export function effectivePrefs(saved, props) {
  return normalize(saved ?? props);
}

export function isShown(prefs, providerId, windowId, defaultShown = true) {
  if (prefs.hidden.includes(providerId)) return false;
  if (windowId == null) return true;
  const key = `${providerId}:${windowId}`;
  return defaultShown ? !prefs.hiddenWindows.includes(key) : prefs.shownWindows.includes(key);
}

export function isMachineShown(prefs, machineId) {
  return machineId == null || !(prefs?.hiddenMachines ?? []).includes(machineId);
}

const flip = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

export function toggleProvider(prefs, providerId) {
  return { ...normalize(prefs), hidden: flip(prefs.hidden, providerId) };
}

export function toggleWindow(prefs, providerId, windowId, defaultShown = true) {
  const next = normalize(prefs);
  const key = `${providerId}:${windowId}`;
  if (defaultShown) return { ...next, hiddenWindows: flip(next.hiddenWindows, key) };
  return { ...next, shownWindows: flip(next.shownWindows, key) };
}

export function toggleMachine(prefs, machineId) {
  const next = normalize(prefs);
  return { ...next, hiddenMachines: flip(next.hiddenMachines, machineId) };
}

export function toggleShowResetTime(prefs) {
  return { ...normalize(prefs), showResetTime: !prefs.showResetTime };
}

export function toggleShowBars(prefs) {
  return { ...normalize(prefs), showBars: !prefs.showBars };
}

export function toggleShowRemaining(prefs) {
  return { ...normalize(prefs), showRemaining: !prefs.showRemaining };
}

export function toggleShowSpend(prefs) {
  const next = normalize(prefs);
  return { ...next, showSpend: !next.showSpend };
}

export const isOnBar = (prefs, row) => prefs.sessionOnBar.includes(row);

export function toggleOnBar(prefs, row) {
  return { ...normalize(prefs), sessionOnBar: flip(prefs.sessionOnBar, row) };
}
