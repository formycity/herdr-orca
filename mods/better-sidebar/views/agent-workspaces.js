// Rows read "workspace · detail". Inside a group (a priority folder or a
// section) several agents often share one workspace, so the prefix repeats on
// every row. Gather those agents under one workspace line: the shared prefix is
// pulled out and each row keeps only its distinguishing detail.

export const WORKSPACE_FOLDS_KEY = "agents.workspace-folds";

// Saved workspace folds (open by default); a blocked or broken store reads as none.
export function readWorkspaceFolds(store) {
  try {
    const raw = JSON.parse(store.getItem(WORKSPACE_FOLDS_KEY) ?? "[]");
    return new Set(Array.isArray(raw) ? raw.filter((k) => typeof k === "string" && k.length > 0) : []);
  } catch {
    return new Set();
  }
}

export function writeWorkspaceFolds(store, folds) {
  try {
    store.setItem(WORKSPACE_FOLDS_KEY, JSON.stringify([...folds]));
  } catch {
    // Kept for this session only.
  }
}

const cleanLabel = (raw) => (typeof raw === "string" ? raw.trim() : "");

// Members in order, as entries: a workspace with two or more members becomes
// one entry at its first member's place; the rest stay single agents.
// `labelOf(a)` names the workspace shown on the row; empty or missing labels
// never group.
export function workspaceEntries(members, labelOf) {
  const byLabel = new Map();
  for (const a of members) {
    const label = cleanLabel(labelOf(a));
    if (!label) continue;
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(a);
  }
  const entries = [];
  const placed = new Set();
  for (const a of members) {
    const label = cleanLabel(labelOf(a));
    const group = label ? byLabel.get(label) : null;
    if (!group || group.length < 2) {
      entries.push({ kind: "agent", agent: a });
      continue;
    }
    if (placed.has(label)) continue;
    placed.add(label);
    entries.push({ kind: "workspace", label, members: group });
  }
  return entries;
}

export function groupWorkspacesAtEnd(entries) {
  const singles = [];
  const groups = [];
  for (const entry of entries) {
    if (entry.kind === "workspace") groups.push(entry);
    else singles.push(entry);
  }
  return singles.concat(groups);
}

// Gather unfiled agents inside a section that already holds folder entries:
// folders stay put while unfiled agents of the same workspace share one line.
export function gatherSectionEntries(entries, labelOf) {
  const byLabel = new Map();
  for (const e of entries) {
    if (e.kind !== "agent") continue;
    const label = cleanLabel(labelOf(e.agent));
    if (!label) continue;
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(e.agent);
  }
  const out = [];
  const placed = new Set();
  for (const e of entries) {
    if (e.kind !== "agent") {
      out.push(e);
      continue;
    }
    const label = cleanLabel(labelOf(e.agent));
    const group = label ? byLabel.get(label) : null;
    if (!group || group.length < 2) {
      out.push(e);
      continue;
    }
    if (placed.has(label)) continue;
    placed.add(label);
    out.push({ kind: "workspace", label, members: group });
  }
  return out;
}

// The agents in the order the entries show them.
export const workspaceAgents = (entries) =>
  entries.flatMap((e) => (e.kind === "workspace" || e.kind === "folder" ? e.members : [e.agent]));

// Distinguishing label for a row under a workspace line. Never blank; bare
// numeric tab names read as "Tab N" so they are not mistaken for counts.
export function workspaceRowDetail({ detail, tabName, programName, address }) {
  const raw = [detail, tabName, programName].find((v) => typeof v === "string" && v.trim());
  const text = raw ? raw.trim() : "";
  if (text) return /^\d+$/.test(text) ? `Tab ${text}` : text;
  if (typeof address === "string" && address.trim()) return address.trim().split("/").pop();
  return "Agent";
}

export function sharedMachine(members, machineOf) {
  let shared = null;
  for (const member of members) {
    const machine = machineOf(member);
    if (typeof machine !== "string" || !machine.trim() || (shared !== null && shared !== machine)) return null;
    shared = machine;
  }
  return shared;
}

export function singleWorkspaceEntry(entries) {
  return entries.length === 1 && entries[0].kind === "workspace" ? entries[0] : null;
}
