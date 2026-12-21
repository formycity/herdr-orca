import {
  WORKSPACE_FOLDS_KEY,
  sharedMachine,
  singleWorkspaceEntry,
  groupWorkspacesAtEnd,
  workspaceEntries,
  gatherSectionEntries,
  workspaceAgents,
  readWorkspaceFolds,
  writeWorkspaceFolds,
  workspaceRowDetail,
} from "./agent-workspaces.js";

function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const shape = (entries) =>
  entries.map((e) =>
    e.kind === "workspace"
      ? [e.label, e.members.map((a) => a.address)]
      : e.kind === "folder"
        ? ["folder:" + e.path, e.members.map((a) => a.address)]
        : e.agent.address,
  );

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

Deno.test("agents without a workspace label or with blank labels never group", () => {
  const list = [
    { address: "a", ws: "" },
    { address: "b", ws: "   " },
    { address: "c" },
    { address: "d", ws: "  x  " },
    { address: "e", ws: "x" },
  ];
  equal(shape(workspaceEntries(list, (a) => a.ws)), ["a", "b", "c", ["x", ["d", "e"]]]);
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

Deno.test("unfiled agents in a foldered section gather under workspace lines while folders stay put", () => {
  const entries = [
    { kind: "agent", agent: { address: "a", ws: "orca" } },
    { kind: "folder", path: "work", members: [{ address: "f1" }, { address: "f2" }] },
    { kind: "agent", agent: { address: "b", ws: "solo" } },
    { kind: "agent", agent: { address: "c", ws: "orca" } },
  ];
  const gathered = gatherSectionEntries(entries, (a) => a.ws);
  equal(shape(gathered), [
    ["orca", ["a", "c"]],
    ["folder:work", ["f1", "f2"]],
    "b",
  ]);
  equal(workspaceAgents(gathered).map((a) => a.address), ["a", "c", "f1", "f2", "b"]);
});

Deno.test("workspace folds read and write defensively across corrupt or blocked storage", () => {
  const store = (value) => ({ getItem: () => value });
  equal([...readWorkspaceFolds(store('["sec-1|x","",123,"sec-2|y"]'))], ["sec-1|x", "sec-2|y"]);
  equal([...readWorkspaceFolds(store("not json"))], []);
  equal([...readWorkspaceFolds(store("{}"))], []);
  equal([...readWorkspaceFolds({ getItem: () => { throw new Error("blocked"); } })], []);

  let savedKey = null;
  let savedValue = null;
  writeWorkspaceFolds(
    { setItem: (k, v) => { savedKey = k; savedValue = v; } },
    new Set(["sec-1|x"]),
  );
  equal(savedKey, WORKSPACE_FOLDS_KEY);
  equal(savedValue, '["sec-1|x"]');
  // Throwing storage must not propagate.
  writeWorkspaceFolds({ setItem: () => { throw new Error("quota"); } }, new Set(["sec-1|x"]));
});

Deno.test("workspace row detail prefers title, formats bare tab numbers, and never returns blank", () => {
  equal(workspaceRowDetail({ detail: "Fix tags", tabName: "1", programName: "Claude", address: "elo/t2" }), "Fix tags");
  equal(workspaceRowDetail({ detail: "", tabName: "2", programName: "Claude", address: "elo/t2" }), "Tab 2");
  equal(workspaceRowDetail({ detail: "3", tabName: "3", programName: "Claude", address: "elo/t2" }), "Tab 3");
  equal(workspaceRowDetail({ detail: null, tabName: "", programName: "Claude", address: "elo/t2" }), "Claude");
  equal(workspaceRowDetail({ detail: "", tabName: "  ", programName: "", address: "elo/t2" }), "t2");
  equal(workspaceRowDetail({}), "Agent");
});

Deno.test("sharedMachine requires one common nonempty machine name", () => {
  const shared = (...names) => sharedMachine(names.map((name) => ({ name })), (a) => a.name);
  equal(shared(), null);
  equal(shared("elo"), "elo");
  equal(shared("elo", "elo", "elo"), "elo");
  equal(shared("elo", "other", "elo"), null);
  for (const local of [null, undefined, "", " ", 42]) {
    equal(shared(local), null);
    equal(shared(local, "elo"), null);
    equal(shared("elo", local), null);
  }
});

Deno.test("singleWorkspaceEntry returns only a lone workspace by reference", () => {
  const workspace = { kind: "workspace", label: "xbingo" };
  const agent = { kind: "agent" };
  if (singleWorkspaceEntry([workspace]) !== workspace) throw new Error("Expected original workspace");
  for (const entries of [[], [agent], [{ kind: "folder" }], [workspace, agent], [agent, workspace], [workspace, workspace]]) {
    equal(singleWorkspaceEntry(entries), null);
  }
});

Deno.test("groupWorkspacesAtEnd preserves both orders and matches keyboard navigation", () => {
  const entries = Object.freeze(workspaceEntries(
    ["a", "x", "b", "y", "x", "c", "y"].map((ws, i) => ({ ws, address: String(i) })),
    (a) => a.ws,
  ));
  const ordered = groupWorkspacesAtEnd(entries);
  equal(shape(ordered), ["0", "2", "5", ["x", ["1", "4"]], ["y", ["3", "6"]]]);
  equal(workspaceAgents(ordered).map((a) => a.address), ["0", "2", "5", "1", "4", "3", "6"]);
});

Deno.test("groupWorkspacesAtEnd keeps single agents in order", () => {
  const entries = workspaceEntries([{ address: "b" }, { address: "a" }], (a) => a.address);
  equal(shape(groupWorkspacesAtEnd(entries)), ["b", "a"]);
});

Deno.test("groupWorkspacesAtEnd keeps a sole workspace eligible for folder merging", () => {
  const entries = workspaceEntries([{ address: "a" }, { address: "b" }], () => "x");
  equal(singleWorkspaceEntry(groupWorkspacesAtEnd(entries)), entries[0]);
});

Deno.test("groupWorkspacesAtEnd accepts an empty list", () => {
  equal(groupWorkspacesAtEnd([]), []);
});
