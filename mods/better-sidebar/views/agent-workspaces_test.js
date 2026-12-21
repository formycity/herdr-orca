import { workspaceEntries, workspaceAgents } from "./agent-workspaces.js";

function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const shape = (entries) =>
  entries.map((e) => (e.kind === "workspace" ? [e.label, e.members.map((a) => a.address)] : e.agent.address));

Deno.test("two or more under one workspace gather at the first member's place", () => {
  const list = [
    { address: "a", ws: "x" },
    { address: "b", ws: "y" },
    { address: "c", ws: "x" },
    { address: "d", ws: "z" },
    { address: "e", ws: "x" },
  ];
  const entries = workspaceEntries(list, (a) => a.ws);
  equal(shape(entries), [["x", ["a", "c", "e"]], "b", "d"]);
  equal(workspaceAgents(entries).map((a) => a.address), ["a", "c", "e", "b", "d"]);
});

Deno.test("a workspace holding one member stays inline", () => {
  const list = [
    { address: "a", ws: "x" },
    { address: "b", ws: "y" },
  ];
  equal(shape(workspaceEntries(list, (a) => a.ws)), ["a", "b"]);
});

Deno.test("agents without a workspace label never group", () => {
  const list = [
    { address: "a", ws: "" },
    { address: "b", ws: "" },
    { address: "c" },
  ];
  equal(shape(workspaceEntries(list, (a) => a.ws)), ["a", "b", "c"]);
});

Deno.test("folded workspace entries keep member order and empty lists are fine", () => {
  equal(workspaceAgents(workspaceEntries([], () => "x")), []);
  const list = [
    { address: "a", ws: "w" },
    { address: "b", ws: "w" },
  ];
  const entries = workspaceEntries(list, (a) => a.ws);
  equal(entries.length, 1);
  equal(entries[0].label, "w");
  equal(entries[0].members.map((a) => a.address), ["a", "b"]);
});
