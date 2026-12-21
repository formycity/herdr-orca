import {
  RANK,
  SECTION,
  SLEEP_SECTION,
  DEFAULT_SLEEP_AFTER_MS,
  positiveMs,
  idleSinceMs,
  derivedStatus,
  sectionRank,
  agentSectionRank,
  groupRank,
  mostUrgent,
  priorityGroups,
  sleepSectionFolded,
  readSectionFolds,
  initialSectionFolds,
  sectionCount,
} from "./agent-sleep.js";

function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const DAY = DEFAULT_SLEEP_AFTER_MS;
const NOW = 1_700_000_000_000;

function idle(over) {
  return derivedStatus({ status: "idle", since: NOW - over, now: NOW, sleepAfterMs: DAY });
}

Deno.test("only a long-idle agent sleeps; the threshold is inclusive", () => {
  equal(idle(DAY - 1), "idle");
  equal(idle(DAY), "sleep");
  equal(idle(DAY + 60_000), "sleep");
  equal(derivedStatus({ status: "blocked", since: NOW - DAY * 3, now: NOW }), "blocked");
  equal(derivedStatus({ status: "done", since: NOW - DAY * 3, now: NOW }), "done");
  equal(derivedStatus({ status: "working", since: NOW - DAY * 3, now: NOW }), "working");
});

Deno.test("focused, Done-hold, and urgent children stay out of sleep", () => {
  const old = { status: "idle", since: NOW - DAY * 2, now: NOW, sleepAfterMs: DAY };
  equal(derivedStatus({ ...old, focused: true }), "idle");
  equal(derivedStatus({ ...old, heldInDone: true }), "idle");
  equal(derivedStatus({ ...old, childStatuses: ["working"] }), "idle");
  equal(derivedStatus({ ...old, childStatuses: ["blocked"] }), "idle");
  equal(derivedStatus({ ...old, childStatuses: ["error"] }), "idle");
  equal(derivedStatus({ ...old, childStatuses: ["idle", "done"] }), "sleep");
});

Deno.test("a missing or zero timestamp is not sleep; since wins over the local stamp", () => {
  equal(positiveMs(0), null);
  equal(positiveMs(null), null);
  equal(idleSinceMs(NOW - DAY, NOW), NOW - DAY);
  equal(idleSinceMs(0, NOW - DAY * 5), null);
  equal(idleSinceMs(null, NOW - DAY, NOW), NOW - DAY);
  equal(idleSinceMs(null, 0, NOW - DAY), NOW - DAY);
  equal(idleSinceMs(null, null, null), null);
  equal(derivedStatus({ status: "idle", since: 0, changedAt: NOW - DAY * 9, now: NOW }), "idle");
  equal(derivedStatus({ status: "idle", since: null, changedAt: NOW - DAY, now: NOW }), "sleep");
  equal(derivedStatus({ status: "idle", since: null, tabChangedAt: NOW - DAY, now: NOW }), "sleep");
  equal(derivedStatus({ status: "idle", since: null, changedAt: 0, tabChangedAt: 0, now: NOW }), "idle");
});

Deno.test("a non-positive threshold never sleeps an agent", () => {
  equal(derivedStatus({ status: "idle", since: 1, now: DAY, sleepAfterMs: 0 }), "idle");
  equal(derivedStatus({ status: "idle", since: 1, now: DAY, sleepAfterMs: -1 }), "idle");
});

Deno.test("section rank keeps sleep below idle, and idle children do not wake it", () => {
  equal(RANK, { blocked: 4, done: 3, working: 2, idle: 1, sleep: 0 });
  equal(SECTION[0], "Sleep");
  equal(SLEEP_SECTION, "sec-0");
  const old = { status: "idle", since: NOW - DAY * 2, now: NOW };
  equal(agentSectionRank(old), RANK.sleep);
  equal(agentSectionRank({ ...old, childStatuses: ["idle"] }), RANK.sleep);
  equal(agentSectionRank({ ...old, childStatuses: ["done"] }), RANK.sleep);
  equal(agentSectionRank({ ...old, childStatuses: ["working"] }), RANK.working);
  equal(agentSectionRank({ ...old, childStatuses: ["blocked"] }), RANK.blocked);
  equal(agentSectionRank({ ...old, heldInDone: true }), RANK.done);
  equal(agentSectionRank({ ...old, heldInDone: true, childStatuses: ["blocked"] }), RANK.blocked);
  equal(sectionRank("sleep", ["idle"]), RANK.sleep);
  equal(sectionRank("idle", []), RANK.idle);
});

Deno.test("a zero urgency is Sleep, not Idle", () => {
  equal(groupRank(new Map([["a", 0]]), "a"), RANK.sleep);
  equal(groupRank(new Map(), "missing"), RANK.idle);
  equal(groupRank(new Map([["a", RANK.idle]]), "a"), RANK.idle);
});

Deno.test("Priority groups put Sleep after Idle", () => {
  const agents = [
    { address: "old", seq: 1 },
    { address: "fresh", seq: 3 },
    { address: "work", seq: 2 },
    { address: "need", seq: 4 },
    { address: "done", seq: 5 },
  ];
  const ranks = { old: RANK.sleep, fresh: RANK.idle, work: RANK.working, need: RANK.blocked, done: RANK.done };
  const groups = priorityGroups(agents, (a) => ranks[a.address]);
  equal(groups.map((g) => [g.id, g.label, g.members.map((a) => a.address)]), [
    ["sec-4", "Needs you", ["need"]],
    ["sec-3", "Done", ["done"]],
    ["sec-2", "Working", ["work"]],
    ["sec-1", "Idle", ["fresh"]],
    ["sec-0", "Sleep", ["old"]],
  ]);
});

Deno.test("an all-sleep tally is sleep; any idle outranks it", () => {
  equal(mostUrgent(["sleep", "sleep"]), "sleep");
  equal(mostUrgent(["sleep", "idle"]), "idle");
  equal(mostUrgent(["idle", "sleep", "working"]), "working");
  equal(mostUrgent([]), null);
  equal(mostUrgent(["nope"]), null);
});

Deno.test("Sleep starts folded, and a saved choice wins", () => {
  equal(sleepSectionFolded(undefined), true);
  equal(sleepSectionFolded(false), false);
  equal([...initialSectionFolds({})], [SLEEP_SECTION]);
  equal([...initialSectionFolds({ [SLEEP_SECTION]: false })], []);
  equal([...initialSectionFolds({ [SLEEP_SECTION]: true })], [SLEEP_SECTION]);
  const store = (value) => ({ getItem: () => value });
  equal(readSectionFolds(store(`{"${SLEEP_SECTION}":false,"bad":1}`)), { [SLEEP_SECTION]: false });
  equal(readSectionFolds(store("not json")), {});
  equal(readSectionFolds(store("[1]")), {});
  equal(readSectionFolds({ getItem: () => { throw new Error("blocked"); } }), {});
});

const countSection = (members, status) => sectionCount(members, status, (a) => a.status, (a) => a.children);

Deno.test("Working counts matching parents and children independently", () => {
  const busy = { status: "working", children: ["working", "idle", "working"] };
  const quiet = { status: "idle", children: ["working"] };
  equal(countSection([busy], "working"), 3);
  equal(countSection([quiet], "working"), 1);
  equal(countSection([busy, quiet], "working"), 4);
});

Deno.test("Needs you counts only blocked parents and children", () => {
  equal(countSection([{ status: "blocked", children: ["blocked", "working"] }], "blocked"), 2);
});

Deno.test("other sections and unmatched statuses keep the member count", () => {
  const members = [{ status: "idle", children: ["idle", "idle", "done", "done", "done"] }];
  for (const status of ["done", "idle", "sleep", null, "working", "blocked"]) {
    equal(countSection(members, status), members.length);
  }
});
