import {
  agentTrees,
  applyAdopted,
  unassignedTerminals,
  compactAgent,
  terminalMachine,
  foreignMachine,
  subMachineTooltip,
  subAgentTooltip,
} from "./agent-tree.js";

Deno.test("indexed subtree preserves display order and connector lines", () => {
  const tree = agentTrees([
    { address: "first", parent: "root", state: "live" },
    { address: "ignored", parent: "root", state: "exited" },
    { address: "last", parent: "root", state: "live" },
    { address: "grandchild", parent: "first", state: "live" },
  ]);
  const rows = tree("root");
  const actual = JSON.stringify(rows.map(({ t, lines }) => [t.address, lines]));
  const expected = JSON.stringify([["first", ["├"]], ["grandchild", ["│", "└"]], ["last", ["└"]]]);
  if (actual !== expected || tree("root") !== rows || tree("missing").length) throw new Error(`Bad tree: ${actual}`);
});

Deno.test("an adopted pane nests under the chosen pane, and a visible pane stays independent", () => {
  const terminals = [
    { address: "parent", parent: null, state: "live" },
    { address: "child", parent: null, state: "live" },
    { address: "shown", parent: null, state: "live" },
  ];
  const adopted = applyAdopted(terminals, { child: "parent", shown: "parent", gone: "parent" }, new Set(["shown"]));
  const tree = agentTrees(adopted);
  const rows = tree("parent").map(({ t }) => t.address);
  if (JSON.stringify(rows) !== JSON.stringify(["child"])) throw new Error(`Bad adopted tree: ${rows}`);
  if (adopted.find((t) => t.address === "shown").parent) throw new Error("visible pane was adopted");
});

Deno.test("missing parents, unbound panes and detached terminals are reachable without cwd matching", () => {
  const live = (address, parent = null) => ({ address, parent, state: "live", cwd: "/same" });
  const root = { ...live("elo/t2gc"), labels: { "herdr.space": "sp", "herdr.tab": "tb" } };
  const panes = new Map([[root.address, "p1"], ["elo/t2f4", "p2"]]);
  const all = [root, live("elo/t23c", "t18n"), live("elo/t2f4"), live("loose"),
    live("a", "b"), live("b", "a"), { address: "old", state: "exited" }];
  const ids = unassignedTerminals(all, panes, [root, all[2]]).map(t => t.address);
  if (ids.join() !== "elo/t23c,elo/t2f4,loose,a,b") throw new Error(ids.join());
});

Deno.test("parked children stay under a sleeping parent across status changes and return to recovery if orphaned", () => {
  const root = { address: "elo/t2gc", state: "live", labels: { "herdr.space": "sp", "herdr.tab": "tb" } };
  const panes = new Map([[root.address, "p"]]);
  for (const status of [null, "idle", "done", "working"]) {
    const child = { address: "elo/t1yy", state: "live", name: "release", status };
    const all = applyAdopted([root, child], { [child.address]: root.address }, new Set(panes.keys()));
    const subs = agentTrees(all)(root.address);
    if (subs[0]?.t.address !== child.address || compactAgent("sleep", subs)) throw new Error("hidden child");
    if (unassignedTerminals(all, panes, [root]).length) throw new Error("duplicate");
    if (unassignedTerminals([all[1]], panes, [])[0]?.address !== child.address) throw new Error("lost child");
  }
  if (!compactAgent("sleep", []) || compactAgent("idle", [])) throw new Error("unexpected compact row");
});

Deno.test("a sub-agent on another machine than its workspace is tagged; same machine is not", () => {
  if (terminalMachine("elo/t2g") !== "elo") throw new Error("remote prefix");
  if (terminalMachine("t18n") !== null) throw new Error("local bare");
  if (terminalMachine("/t18n") !== null) throw new Error("leading slash");
  if (terminalMachine("") !== null || terminalMachine(null) !== null) throw new Error("empty or null");
  if (foreignMachine("vsg/t2g", "elo") !== "vsg") throw new Error("cross remote");
  if (foreignMachine("elo/t2g", "elo") !== null) throw new Error("same remote");
  if (foreignMachine("t18n", null) !== null) throw new Error("both local");
  if (foreignMachine("t18n", "") !== null) throw new Error("empty workspace machine is local");
  if (foreignMachine("elo/t2g", null) !== "elo") throw new Error("remote sub in local workspace");
  if (foreignMachine("t18n", "elo") !== "local") throw new Error("local sub in remote workspace");
});

Deno.test("sub-agent tooltips handle local, remote, long names, and missing parents cleanly", () => {
  if (subMachineTooltip("elo") !== "Sub-agent on elo") throw new Error("remote badge tip");
  if (subMachineTooltip("local") !== "Sub-agent on this computer") throw new Error("local badge tip");
  const full = subAgentTooltip({ address: "vsg/t2g", parent: "elo/t1", name: "review" }, "vsg");
  if (full !== "review\nvsg/t2g · elo/t1 · on vsg") throw new Error(`unexpected full tip: ${full}`);
  const local = subAgentTooltip({ address: "t18n", parent: "elo/t1" }, "local");
  if (local !== "t18n · elo/t1 · on this computer") throw new Error(`unexpected local tip: ${local}`);
  const orphan = subAgentTooltip({ address: "elo/t9" }, null);
  if (orphan !== "elo/t9") throw new Error(`unexpected orphan tip: ${orphan}`);
});
