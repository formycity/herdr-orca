// Rows read "workspace · detail". Inside a group (a priority folder or a
// section) several agents often share one workspace, so the prefix repeats on
// every row. Gather those agents under one workspace line: the shared prefix is
// pulled out and each row keeps only its distinguishing detail.

// Members in order, as entries: a workspace with two or more members becomes
// one entry at its first member's place; the rest stay single agents.
// `labelOf(a)` names the workspace shown on the row; empty or missing labels
// never group.
export function workspaceEntries(members, labelOf) {
  const byLabel = new Map();
  for (const a of members) {
    const label = labelOf(a);
    if (!label) continue;
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(a);
  }
  const entries = [];
  const placed = new Set();
  for (const a of members) {
    const label = labelOf(a);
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

// The agents in the order the entries show them.
export const workspaceAgents = (entries) =>
  entries.flatMap((e) => (e.kind === "workspace" ? e.members : [e.agent]));
