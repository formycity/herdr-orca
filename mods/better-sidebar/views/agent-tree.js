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
