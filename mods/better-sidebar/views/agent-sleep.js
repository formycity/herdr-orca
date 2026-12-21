// Idle agents that have been quiet long enough are "sleep": a derived status, not one
// herdr-core reports. Pure logic, no Herdr calls, so `deno test` can check it.
//
// Rank numbers for blocked/done/working/idle stay 4..1. Sleep is 0, so Priority
// section ids stay put (`sec-4` is still Needs you) and saved folder folds do not
// move onto another section. Callers must treat 0 as a real rank (`??`, not `||`).

export const RANK = { blocked: 4, done: 3, working: 2, idle: 1, sleep: 0 };
export const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle", 0: "Sleep" };
export const SLEEP_SECTION = "sec-0";
export const SECTION_FOLDS_KEY = "agents.section-folds";

export const DEFAULT_SLEEP_AFTER = "24h";
export const DEFAULT_SLEEP_AFTER_MS = 24 * 60 * 60 * 1000;

// A usable epoch ms. Zero, negative, NaN and non-numbers are not a start time.
export function positiveMs(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

// Prefer the core's `since` when it sent one (even 0: that must not fall through and
// look ancient). Null means the core omitted it; then the local stamp, then the tab's
// changed_at from the first time this sidebar saw the agent.
export function idleSinceMs(since, changedAt, tabChangedAt) {
  if (since != null) return positiveMs(since);
  return positiveMs(changedAt) ?? positiveMs(tabChangedAt);
}

// A child that should keep its parent out of Sleep and in a higher section.
// `done` is the parent's news, not the child's; `error` is blocked.
function childRank(status) {
  const s = status === "error" ? "blocked" : status === "done" ? "idle" : status;
  const rank = RANK[s];
  return rank == null ? -1 : rank;
}

export function hasUrgentChild(statuses) {
  return (statuses ?? []).some((s) => childRank(s) > RANK.idle);
}

// Only a quiet idle agent becomes sleep. Focused, held in Done, or parenting a
// working/blocked child stays idle (or its real status). No usable timestamp stays idle.
export function derivedStatus({
  status,
  focused = false,
  heldInDone = false,
  childStatuses = [],
  since = null,
  changedAt = null,
  tabChangedAt = null,
  now = 0,
  sleepAfterMs = DEFAULT_SLEEP_AFTER_MS,
} = {}) {
  if (status !== "idle" || focused || heldInDone) return status === "idle" ? "idle" : status;
  if (hasUrgentChild(childStatuses)) return "idle";
  const sinceMs = idleSinceMs(since, changedAt, tabChangedAt);
  if (sinceMs == null || !(sleepAfterMs > 0)) return "idle";
  return now - sinceMs >= sleepAfterMs ? "sleep" : "idle";
}

// Own rank, lifted by a child only when that child is more urgent than idle.
// Idle children must not pull a sleeping parent back into Idle.
export function sectionRank(ownStatus, childStatuses = []) {
  const own = RANK[ownStatus] ?? 0;
  let child = -1;
  for (const s of childStatuses) {
    const rank = childRank(s);
    if (rank > child) child = rank;
  }
  if (child > RANK.idle) return Math.max(own, child);
  return own;
}

// Priority section for one agent. A Done hold stays in Done, but a blocked child
// still outranks that hold.
export function agentSectionRank(input = {}) {
  const shown = input.heldInDone && input.status === "idle" ? "done" : derivedStatus(input);
  return sectionRank(shown, input.childStatuses ?? []);
}

// Missing urgency is Idle. A stored 0 is Sleep and must not be replaced.
export function groupRank(urgency, address) {
  const rank = urgency?.get?.(address);
  return rank ?? RANK.idle;
}

// Highest known status. Sleep (0) still beats "nothing", so an all-sleep tally is sleep.
// Idle (1) beats sleep. Unknown words are ignored.
export function mostUrgent(statuses) {
  let best = null;
  let bestRank = -1;
  for (const s of statuses ?? []) {
    const rank = RANK[s];
    if (rank == null || rank <= bestRank) continue;
    best = s;
    bestRank = rank;
  }
  return best;
}

// Agents already carrying a section rank, highest first, gathered into Priority sections.
export function priorityGroups(agents, rankOf) {
  const ordered = [...agents].sort((a, b) => rankOf(b) - rankOf(a) || (b.seq ?? 0) - (a.seq ?? 0));
  const groups = [];
  for (const agent of ordered) {
    const rank = rankOf(agent);
    const id = `sec-${rank}`;
    const last = groups.at(-1);
    if (last?.id === id) last.members.push(agent);
    else groups.push({ id, label: SECTION[rank] ?? "Idle", rank, members: [agent] });
  }
  return groups;
}

// Sleep starts folded. A saved boolean is the person's choice. Other sections are not
// seeded here: they stay open until folded for the session, as before.
export function sleepSectionFolded(saved) {
  return typeof saved === "boolean" ? saved : true;
}

export function readSectionFolds(store) {
  try {
    const raw = JSON.parse(store.getItem(SECTION_FOLDS_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "boolean"));
  } catch {
    return {};
  }
}

export function writeSectionFolds(store, folds) {
  try {
    store.setItem(SECTION_FOLDS_KEY, JSON.stringify(folds ?? {}));
  } catch {
    // Kept for this session only.
  }
}

export function initialSectionFolds(saved) {
  const folded = new Set();
  if (sleepSectionFolded(saved?.[SLEEP_SECTION])) folded.add(SLEEP_SECTION);
  return folded;
}

export function sectionCount(members, sectionStatus, ownStatusOf, childStatusesOf) {
  if (sectionStatus !== "working" && sectionStatus !== "blocked") return members.length;
  let count = 0;
  for (const member of members) {
    if (ownStatusOf(member) === sectionStatus) count++;
    for (const status of childStatusesOf(member)) {
      if (status === sectionStatus) count++;
    }
  }
  return count || members.length;
}
