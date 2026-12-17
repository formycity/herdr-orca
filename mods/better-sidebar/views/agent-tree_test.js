import { agentTrees, applyAdopted } from "./agent-tree.js";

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
