import { TAB_KEY, normalizeTab, nextTab, blockedCount } from "./sidebar-tabs.js";
const assertEquals = (actual, expected) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
};

Deno.test("sidebar tab defaults to workspaces", () => {
  assertEquals(TAB_KEY, "better-sidebar.sidebar-tab");
  assertEquals(normalizeTab(undefined), "workspaces");
});

Deno.test("sidebar tabs switch both ways", () => {
  assertEquals(nextTab("workspaces"), "agents");
  assertEquals(nextTab("agents"), "workspaces");
});

Deno.test("sidebar tab state normalizes invalid values", () => {
  assertEquals(normalizeTab("bad-value"), "workspaces");
});

Deno.test("blocked badge counts only blocked agents", () => {
  assertEquals(blockedCount([{ status: "blocked" }, { status: "working" }, { status: "blocked" }]), 2);
  assertEquals(blockedCount([]), 0);
});
