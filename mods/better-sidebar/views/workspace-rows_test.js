import { workspaceRows } from "./workspace-rows.js";
import { derivedStatus } from "./agent-sleep.js";

const row = (id, active = false, tree = null) => ({ w: { id, active }, tree });
function check(rows, states, expected) {
  const quiet = id => (states[id] ?? []).every(status => status === "sleep");
  const blocks = workspaceRows(rows, quiet, r => r.covered ?? [r.w.id]);
  const actual = blocks.map(b => [b.chips, ...b.ids]);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(JSON.stringify(actual));
}

Deno.test("empty and sleeping spaces share a strip, selected empty space stays full", () => {
  check([row("empty"), row("selected", true), row("old"), row("busy")],
    { old: ["sleep", "sleep"], busy: ["sleep", "working"] },
    [[false, "selected"], [false, "busy"], [true, "empty", "old"]]);
});

Deno.test("three-hour boundary and pending children", () => {
  const state = (age, childStatuses = []) => derivedStatus({
    status: "idle", now: 20000000, since: 20000000 - age, sleepAfterMs: 10800000, childStatuses,
  });
  check([row("old"), row("recent"), row("waiting")],
    { old: [state(10800000)], recent: [state(10799999)], waiting: [state(12000000, ["blocked"])] },
    [[false, "recent"], [false, "waiting"], [true, "old"]]);
});

Deno.test("worktrees stay with their repo and folded worktrees keep urgent parents visible", () => {
  check([row("repo"), row("branch", false, "└─"), { ...row("other"), covered: ["other", "pending"] }, row("empty")],
    { pending: ["blocked"] }, [[false, "repo"], [true, "branch"], [false, "other", "pending"], [true, "empty"]]);
});
