// A pane parked under another pane. Core cannot change parent, so the sidebar
// supplies it. A child that has its pane back is independent again.
export function applyAdopted(terminals, adopted, shown) {
  const map = adopted && typeof adopted === "object" ? adopted : {};
  const live = new Set();
  for (const t of terminals) if (t?.state === "live") live.add(t.address);
  const visible = shown instanceof Set ? shown : new Set(shown ?? []);
  return terminals.map((t) => {
    const parent = map[t.address];
    if (!parent || t.parent || t.address === parent || visible.has(t.address)) return t;
    if (!live.has(t.address) || !live.has(parent)) return t;
    return { ...t, parent };
  });
}

export function topLevelAgents(listed, status, byAddress) {
  // The tree includes live descendants even when an intermediate helper has
  // no pane. A listed grandchild must not also start a second workspace tree.
  const nested = new Map();
  function hasListedAncestor(address) {
    let parent = byAddress.get(address)?.parent;
    if (!parent) return false;
    if (status.has(parent)) return true;
    const path = new Set();
    while (parent && !status.has(parent) && !nested.has(parent)) {
      const terminal = byAddress.get(parent);
      if (terminal?.state !== "live" || path.has(parent)) return false;
      path.add(parent);
      parent = terminal.parent;
    }
    const found = status.has(parent) || nested.get(parent) === true;
    for (const id of path) nested.set(id, found);
    return found;
  }
  return listed.filter(a => !hasListedAncestor(a.address));
}

export function agentTrees(terminals) {
  const children = new Map();
  for (const terminal of terminals) {
    if (terminal.state !== "live") continue;
    if (!children.has(terminal.parent)) children.set(terminal.parent, []);
    children.get(terminal.parent).push(terminal);
  }
  const walk = (address, lead) => {
    const kids = children.get(address) ?? [];
    return kids.flatMap((child, index) => {
      const last = index === kids.length - 1;
      return [
        { t: child, lines: [...lead, last ? "└" : "├"] },
        ...walk(child.address, [...lead, last ? "" : "│"]),
      ];
    });
  };
  const trees = new Map();
  return (address) => {
    if (!trees.has(address)) trees.set(address, walk(address, []));
    return trees.get(address);
  };
}

// A pane already has a tab. Only listed agents can anchor a sidebar subtree.
// Walk down from those roots so lost parents and disconnected cycles are recoverable.
export function unassignedTerminals(all, paneOf, listed) {
  const live = all.filter(t => t.state === "live");
  const children = new Map();
  for (const t of live) {
    if (!children.has(t.parent)) children.set(t.parent, []);
    children.get(t.parent).push(t.address);
  }
  const reachable = new Set(listed.map(a => a.address));
  for (const address of reachable)
    for (const child of children.get(address) ?? []) reachable.add(child);
  return live.filter(t => {
    // A live pane can survive missing core labels. Offer focus, never a second pane.
    if (paneOf.has(t.address)) return !t.labels?.["herdr.space"] || !t.labels?.["herdr.tab"];
    return !reachable.has(t.address);
  });
}

export function compactAgent(status, subs) {
  return status === "sleep" && subs.length === 0;
}

// The machine a terminal runs on: the address prefix (`vps/t7`), or null for this computer.
export function terminalMachine(address) {
  if (typeof address !== "string") return null;
  const slash = address.indexOf("/");
  return slash > 0 ? address.slice(0, slash) : null;
}

// A sub-agent whose machine differs from its workspace's (null = this computer).
// Returns the sub-agent's machine label, or null when both run on the same machine.
export function foreignMachine(address, workspaceMachine) {
  const machine = terminalMachine(address);
  const host = typeof workspaceMachine === "string" && workspaceMachine ? workspaceMachine : null;
  if (machine === host) return null;
  return machine ?? "local";
}

export function subMachineTooltip(foreign) {
  return foreign === "local" ? "Sub-agent on this computer" : `Sub-agent on ${foreign}`;
}

export function subAgentTooltip(k, foreign) {
  const label = k.name || k.template || k.program?.name;
  const place = foreign ? (foreign === "local" ? "on this computer" : `on ${foreign}`) : null;
  const meta = [k.address, k.parent, place].filter(Boolean).join(" · ");
  return [label && label !== k.address ? label : null, meta].filter(Boolean).join("\n");
}
