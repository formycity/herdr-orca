// Pack quiet spaces within one folder. Keep expanded worktrees with their repo.
export function workspaceRows(rows, quiet, idsFor) {
  const result = [], sleeping = [];
  function add(batch, chips) {
    const key = (chips ? "sleep-" : "grow-") + batch[0].w.id;
    result.push({ key, ids: batch.flatMap(idsFor), batch, chips });
  }
  const compact = r => !r.w.active && idsFor(r).every(quiet);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!rows[i + 1]?.tree && compact(row)) {
      sleeping.push(row);
      continue;
    }
    add([row], false);
    const children = [];
    while (rows[i + 1]?.tree) {
      const child = rows[++i];
      if (compact(child)) children.push(child);
      else add([child], false);
    }
    if (children.length) add(children, true);
  }
  if (sleeping.length) add(sleeping, true);
  return result;
}
