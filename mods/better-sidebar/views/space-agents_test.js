import { nextInlineAgents } from "./toggle-agents.js";

function equal(actual, expected) {
  if (actual !== expected) throw new Error(`Expected ${expected}, got ${actual}`);
}

Deno.test("Agents switch toggles between the two consistent states", () => {
  equal(nextInlineAgents({ hidden: true }, true), false);
  equal(nextInlineAgents({ hidden: false }, false), true);
});

Deno.test("Agents switch repairs both out-of-sync states", () => {
  equal(nextInlineAgents({ hidden: false }, true), true);
  equal(nextInlineAgents({ hidden: true }, false), false);
});

Deno.test("without an Agents panel, switch only flips the inline setting", () => {
  equal(nextInlineAgents(null, true), false);
  equal(nextInlineAgents(null, false), true);
});
