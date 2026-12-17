import {
  folderEntries,
  folderColor,
  resolveFolderColor,
  folderTint,
  stackedPrograms,
  defaultFolded,
  isFolded,
  foldKey,
  readFolds,
  stripFolder,
  entryAgents,
  folderKey,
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

Deno.test("by folder name, the same name under different projects is one tag", () => {
  const tagged = {
    a: "alpha/杂活",
    b: "beta/杂活",
    c: "alpha/其他",
    d: "杂活",
    e: "beta/feat/杂活",
  };
  const list = ["a", "b", "c", "d", "e"].map((address) => ({ address, space: address }));
  const entries = folderEntries(list, "sec-1", tagged, since({}), {}, true);
  equal(shape(entries), [["杂活", ["a", "b", "d", "e"], true], "c"]);
  equal(entries[0].paths, ["alpha/杂活", "beta/杂活", "杂活", "beta/feat/杂活"]);
  equal(entries[0].byName, true);
  equal(entries[0].key, "sec-1|杂活");
  equal(folderKey("beta/feat/杂活", true), "杂活");
  equal(folderKey("work/api", false), "work/api");
});

Deno.test("by folder name, one agent in that name stays flat", () => {
  const list = [
    { address: "a", space: "s1" },
    { address: "e", space: "s4" },
  ];
  equal(shape(folderEntries(list, "sec-1", paths, since({}), {}, true)), ["a", "e"]);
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
  equal(["sec-4", "sec-3", "sec-2", "sec-1", "sec-0"].map(defaultFolded), [false, true, true, true, true]);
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
    { id: "r", name: "work", color: "ansi6", home: "elo", parent: null },
    { id: "l", name: "work", color: "ansi4", home: null, parent: null },
    { id: "p", name: "home", color: "", home: null, parent: null },
    { id: "q", name: "home", color: "ansi6", home: "elo", parent: null },
    { id: "k", name: "api", color: "ansi2", home: null, parent: "l" },
    { id: "n", name: "bare", color: null, home: null, parent: null },
    { id: "z", name: "杂活", color: "ansi5", home: null, parent: "l" },
    { id: "zr", name: "杂活", color: "ansi1", home: "elo", parent: null },
  ];
  equal(folderColor(groups, "work"), "ansi4");
  equal(folderColor(groups, "home"), "ansi6");
  equal(folderColor(groups, "work/api"), "ansi2");
  equal(folderColor(groups, "杂活", true), "ansi5");
  equal(folderColor(groups, "api", true), "ansi2");
  equal(folderColor(groups, "bare"), null);
  equal(folderColor(groups, "missing"), null);
  equal(folderColor(undefined, "work"), null);
});

Deno.test("folder icon color resolves theme tokens and hex, with a muted fallback", () => {
  const theme = { ansi4: "#3366cc", ansi6: "#33aa99", ansi2: "invalid", muted: "#888888" };
  equal(resolveFolderColor("ansi4", theme), "#3366cc");
  equal(resolveFolderColor("ansi6", theme), "#33aa99");
  equal(resolveFolderColor("#abc", theme), "#abc");
  equal(resolveFolderColor("#abcdEF", theme), "#abcdEF");
  equal(resolveFolderColor("#abcdef80", theme), "#abcdef80");
  equal(resolveFolderColor("ansi2", theme), theme.muted);
  equal(resolveFolderColor("unknown", theme), theme.muted);
  equal(resolveFolderColor("#12345", theme), theme.muted);
  equal(resolveFolderColor(null, theme), theme.muted);
});

Deno.test("a folder tint is one soft block, and a missing color stays plain", () => {
  equal(folderTint("#3366cc"), "#3366cc33");
  equal(folderTint("#abc"), "#aabbcc33");
  equal(folderTint("#abcdef80"), "#abcdef33");
  equal(folderTint("#12345"), null);
  equal(folderTint(null), null);
});

Deno.test("rows inside a folder drop its path", () => {
  equal(stripFolder("work/my-space", "work"), "my-space");
  equal(stripFolder("work/api/x", "work/api"), "x");
  equal(stripFolder("workbench", "work"), "workbench");
  equal(stripFolder("work", "work"), "work");
});

Deno.test("a folder-name tag keeps the project prefix and drops the shared name", () => {
  equal(stripFolder("alpha/杂活/my-space", "alpha/杂活", "杂活"), "alpha/my-space");
  equal(stripFolder("beta/feat/杂活/s", "beta/feat/杂活", "杂活"), "beta/feat/s");
  equal(stripFolder("杂活/my-space", "杂活", "杂活"), "my-space");
  equal(stripFolder("work/api/x", "work/api", null), "x");
});

Deno.test("the icon stack takes up to three distinct programs in newest-first order", () => {
  const codex = { key: "codex", icon: "codex.svg" };
  const claude = { icon: "claude.svg" };
  const gemini = { key: "gemini" };
  const members = [
    codex, { key: "codex", icon: "other.svg" }, claude, { ...claude }, gemini, { key: "extra" },
  ].map((program) => ({ program }));
  equal(stackedPrograms(members), [codex, claude, gemini]);
  equal(stackedPrograms(members, 2), [codex, claude]);
});

Deno.test("the icon stack repeats a program when all members use it", () => {
  const program = { key: "codex", icon: "codex.svg" };
  equal(stackedPrograms([{ program }, { program }, { program }]), [program, program]);
});

Deno.test("missing programs leave slots for fallback icons", () => {
  const stack = stackedPrograms([{}, {}]);
  equal(stack.length, 2);
  equal(stack.every((program) => program === undefined), true);
});
