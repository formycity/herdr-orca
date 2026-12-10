import {
  folderEntries,
  folderColor,
  defaultFolded,
  isFolded,
  foldKey,
  readFolds,
  stripFolder,
  entryAgents,
} from "./agent-folders.js";

function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const shape = (entries) =>
  entries.map((e) =>
    e.kind === "folder" ? [e.path, e.members.map((a) => a.address), e.folded] : e.agent.address,
  );

const paths = { s1: "work", s2: "work", s3: "home", r1: "work", s4: "work/api" };
const since = (map) => (a) => map[a.address] ?? 0;

Deno.test("two or more in a folder gather; one alone and unfiled agents stay flat", () => {
  const list = [
    { address: "a", space: "s1" },
    { address: "b", space: "s3" },
    { address: "c", space: "s2" },
    { address: "d", space: "nowhere" },
    { address: "e", space: "s4" },
  ];
  const entries = folderEntries(list, "sec-1", paths, since({}), {});
  equal(shape(entries), [["work", ["a", "c"], true], "b", "d", "e"]);
  equal(entries[0].key, "sec-1|work");
});

Deno.test("same folder name across machines merges into one group", () => {
  const list = [
    { address: "a", space: "s1" },
    { address: "elo/t3", space: "r1" },
  ];
  equal(shape(folderEntries(list, "sec-2", paths, since({}), {})), [["work", ["a", "elo/t3"], true]]);
});

Deno.test("groups sit at their newest member's place; members keep their order", () => {
  // byUrgency order within a section: newest first.
  const list = [
    { address: "x", space: "s3" },
    { address: "a", space: "s1" },
    { address: "y", space: "nowhere" },
    { address: "c", space: "s2" },
    { address: "h", space: "s3" },
  ];
  const times = { x: 50, a: 40, y: 30, c: 20, h: 10 };
  const entries = folderEntries(list, "sec-1", paths, since(times), {});
  equal(shape(entries), [["home", ["x", "h"], true], ["work", ["a", "c"], true], "y"]);
  equal(entries.map((e) => e.since), [50, 40, 30]);
  equal(entryAgents(entries).map((a) => a.address), ["x", "h", "a", "c", "y"]);
});

Deno.test("plan A defaults and saved folds override them", () => {
  equal(["sec-4", "sec-3", "sec-2", "sec-1"].map(defaultFolded), [false, true, true, true]);
  equal(isFolded({}, "sec-4", "work"), false);
  equal(isFolded({}, "sec-1", "work"), true);
  const folds = { [foldKey("sec-4", "work")]: true, [foldKey("sec-1", "work")]: false };
  equal(isFolded(folds, "sec-4", "work"), true);
  equal(isFolded(folds, "sec-1", "work"), false);
  const list = [
    { address: "a", space: "s1" },
    { address: "c", space: "s2" },
  ];
  equal(folderEntries(list, "sec-4", paths, since({}), {})[0].folded, false);
  equal(folderEntries(list, "sec-1", paths, since({}), folds)[0].folded, false);
});

Deno.test("saved folds read defensively", () => {
  const store = (value) => ({ getItem: () => value });
  equal(readFolds(store('{"sec-1|work":false,"bad":1}')), { "sec-1|work": false });
  equal(readFolds(store("not json")), {});
  equal(readFolds(store("[1]")), {});
  equal(readFolds({ getItem: () => { throw new Error("blocked"); } }), {});
});

Deno.test("folder color: this computer first, then a remote, then none", () => {
  const groups = [
    { id: "r", name: "work", color: "#222222", home: "elo", parent: null },
    { id: "l", name: "work", color: "#111111", home: null, parent: null },
    { id: "p", name: "home", color: "", home: null, parent: null },
    { id: "q", name: "home", color: "#333333", home: "elo", parent: null },
    { id: "k", name: "api", color: "#444444", home: null, parent: "l" },
    { id: "n", name: "bare", color: null, home: null, parent: null },
  ];
  equal(folderColor(groups, "work"), "#111111");
  equal(folderColor(groups, "home"), "#333333");
  equal(folderColor(groups, "work/api"), "#444444");
  equal(folderColor(groups, "bare"), null);
  equal(folderColor(groups, "missing"), null);
  equal(folderColor(undefined, "work"), null);
});

Deno.test("rows inside a folder drop its path", () => {
  equal(stripFolder("work/my-space", "work"), "my-space");
  equal(stripFolder("work/api/x", "work/api"), "x");
  equal(stripFolder("workbench", "work"), "workbench");
  equal(stripFolder("work", "work"), "work");
});
