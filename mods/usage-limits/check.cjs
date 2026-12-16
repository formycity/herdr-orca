// node mods/usage-limits/check.cjs: Antigravity (agy) usage parsing and bar/card integration.
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

(async () => {
  const agyMod = await import(pathToFileURL(path.join(__dirname, "providers/agy.js")).href);
  const { PROVIDERS } = await import(pathToFileURL(path.join(__dirname, "providers/index.js")).href);
  const { barModel, cardModel } = await import(pathToFileURL(path.join(__dirname, "lib/view.js")).href);
  const { effectivePrefs, toggleMachine, toggleProvider, toggleWindow } = await import(pathToFileURL(path.join(__dirname, "lib/prefs.js")).href);
  const { buildSnapshot, machineBarModels, machineCardModels, parseSnapshot } = await import(pathToFileURL(path.join(__dirname, "lib/sync.js")).href);

  assert.ok(PROVIDERS.some((p) => p.id === "agy"), "agy provider is registered");

  const now = Math.floor(Date.parse("2026-12-15T06:20:00Z") / 1000);
  const sample = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Claude and GPT models",
            buckets: [
              { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1 },
              { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.75, reset_time: "2026-12-15T10:20:00Z" },
            ],
          },
          {
            name: "Gemini Models",
            buckets: [
              { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.4828596, reset_time: "2026-12-21T04:09:36Z" },
              { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.8406747, reset_time: "2026-12-15T10:48:35Z" },
            ],
          },
        ],
      },
    },
  });

  // 1. Orders primary Gemini group first and 5h before weekly within each group.
  const report = agyMod.parse(sample, now);
  assert.equal(report.status, "ok");
  assert.deepEqual(
    report.windows.map((w) => [w.id, w.short, w.long, w.percent]),
    [
      ["gemini-5h", "5h", "Gemini · 5-hour", 16],
      ["gemini-weekly", "wk", "Gemini · Weekly", 52],
      ["3p-5h", "3P 5h", "Claude & GPT · 5-hour", 25],
      ["3p-weekly", "3P wk", "Claude & GPT · Weekly", 0],
    ],
  );
  assert.equal(report.windows[0].durationSec, 5 * 3600);
  assert.equal(report.windows[1].durationSec, 7 * 24 * 3600);
  assert.equal(report.windows[3].resetsAt, null);

  // 2. Compact bar hides 3P by default, while hover card still shows all 4 windows.
  assert.equal(report.windows[0].barDefault, undefined);
  assert.equal(report.windows[1].barDefault, undefined);
  assert.equal(report.windows[2].barDefault, false);
  assert.equal(report.windows[3].barDefault, false);

  const states = { agy: { report, lastGood: report, installed: true } };
  const prefs = effectivePrefs(null, { showRemaining: true });
  const bar = barModel(states, prefs, now, [agyMod.default]);
  assert.equal(bar.groups.length, 1);
  assert.equal(bar.groups[0].icon, "icons/antigravity.svg");
  assert.deepEqual(
    bar.groups[0].segments.map((s) => s.compact),
    ["84% 4h 28m", "48% 5d 21h"],
  );

  // Opting a 3P window back in via Settings shows it on the bar; toggling again hides it.
  const optedIn = toggleWindow(prefs, "agy", "3p-5h", false);
  assert.deepEqual(
    barModel(states, optedIn, now, [agyMod.default]).groups[0].segments.map((s) => s.compact),
    ["84% 4h 28m", "48% 5d 21h", "75% 3P 5h"],
  );
  assert.deepEqual(
    barModel(states, toggleWindow(optedIn, "agy", "3p-5h", false), now, [agyMod.default]).groups[0].segments.map((s) => s.compact),
    ["84% 4h 28m", "48% 5d 21h"],
  );

  const card = cardModel(states, now, [agyMod.default], true);
  assert.equal(card.groups[0].name, "Antigravity");
  assert.deepEqual(
    card.groups[0].rows.map((r) => [r.long, r.percent]),
    [
      ["Gemini · 5-hour", "84% left"],
      ["Gemini · Weekly", "48% left"],
      ["Claude & GPT · 5-hour", "75% left"],
      ["Claude & GPT · Weekly", "100% left"],
    ],
  );

  // 2b. Providers with no data are hidden from both bar and card; providers with lastGood stay visible.
  const claudeStub = { id: "claude", name: "Claude", icon: "icons/claude.svg" };
  const codexStub = { id: "codex", name: "Codex", icon: "icons/codex.svg" };
  const mixedStates = {
    claude: {
      installed: true,
      report: { status: "error", message: "No reply", plan: null, observedAt: now, source: "claude CLI", windows: [] },
      lastGood: null,
    },
    codex: {
      installed: true,
      report: { status: "error", message: "timeout", plan: null, observedAt: now, source: "codex", windows: [] },
      lastGood: report,
    },
    agy: { installed: true, report: null, lastGood: null },
  };
  const mixedBar = barModel(mixedStates, prefs, now, [claudeStub, codexStub, agyMod.default]);
  assert.deepEqual(mixedBar.groups.map((g) => g.providerId), ["codex"]);
  assert.equal(mixedBar.groups[0].mark, "!");
  const mixedCard = cardModel(mixedStates, now, [claudeStub, codexStub, agyMod.default], true);
  assert.deepEqual(mixedCard.groups.map((g) => g.providerId), ["codex"]);

  // 3. Single-group response omits redundant group prefix in long labels and accepts pretty JSON.
  const single = agyMod.parse(
    JSON.stringify(
      {
        status: "SUCCESS",
        command: {
          name: "usage",
          data: {
            groups: [
              {
                name: "Gemini Models",
                buckets: [{ id: "gemini-5h", window: "5h", remaining_fraction: 0.9 }],
              },
            ],
          },
        },
      },
      null,
      2,
    ),
    now,
  );
  assert.equal(single.status, "ok");
  assert.equal(single.windows[0].long, "5-hour");
  assert.equal(single.windows[0].percent, 10);

  // 4. Error / empty responses.
  assert.equal(agyMod.parse("", now).status, "error");
  assert.equal(agyMod.parse(JSON.stringify({ status: "ERROR", error: "not logged in" }), now).message, "not logged in");
  assert.equal(agyMod.parse(JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [] } } }), now).status, "unavailable");

  // 5. Per-machine snapshot publishing: includes only visible providers that have data.
  const localPrefsHideClaude = toggleProvider(prefs, "claude");
  const snap = buildSnapshot(
    {
      claude: { installed: true, report, lastGood: report },
      codex: { installed: true, report: { status: "error", message: "no reply", plan: null, observedAt: now, source: "codex", windows: [] }, lastGood: null },
      agy: { installed: true, report, lastGood: report },
    },
    localPrefsHideClaude,
    [claudeStub, codexStub, agyMod.default],
  );
  assert.deepEqual(Object.keys(snap.states), ["agy"], "hidden and empty providers are not published");
  const roundTripped = parseSnapshot(JSON.stringify(snap));
  assert.ok(roundTripped);
  assert.deepEqual(Object.keys(roundTripped.states), ["agy"]);
  assert.equal(parseSnapshot("not json"), null);
  assert.equal(parseSnapshot(JSON.stringify({ version: 2, states: {} })), null);

  // 6. Multi-machine bar/card models: local first, remotes sorted, hiddenMachines hides remote on bar only.
  const remoteAgyReport = agyMod.parse(
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini Models",
              buckets: [{ id: "gemini-5h", window: "5h", remaining_fraction: 0.6, reset_time: "2026-12-15T09:20:00Z" }],
            },
            {
              name: "Claude and GPT models",
              buckets: [{ id: "3p-5h", window: "5h", remaining_fraction: 0.9 }],
            },
          ],
        },
      },
    }),
    now,
  );
  const eloSnap = buildSnapshot({ agy: { installed: true, report: remoteAgyReport, lastGood: remoteAgyReport } }, prefs, [agyMod.default]);
  const vpsSnap = buildSnapshot(
    { agy: { installed: true, report: remoteAgyReport, lastGood: remoteAgyReport } },
    toggleWindow(prefs, "agy", "3p-5h", false),
    [agyMod.default],
  );
  const remoteMap = { vps: vpsSnap, elo: eloSnap };
  const multiBar = machineBarModels(states, remoteMap, prefs, now, [agyMod.default]);
  assert.deepEqual(
    multiBar.machines.map((m) => m.id),
    [null, "elo", "vps"],
  );
  // elo hides 3P on bar by default; vps opted 3P into its own shared visibility.
  assert.deepEqual(multiBar.machines[1].groups[0].segments.map((s) => s.compact), ["60% 3h 0m"]);
  assert.deepEqual(multiBar.machines[2].groups[0].segments.map((s) => s.compact), ["60% 3h 0m", "90% 3P 5h"]);

  // Viewer hiding a remote machine hides it from bar only, keeping hover card complete.
  const hideElo = toggleMachine(prefs, "elo");
  assert.deepEqual(
    machineBarModels(states, remoteMap, hideElo, now, [agyMod.default]).machines.map((m) => m.id),
    [null, "vps"],
  );
  assert.deepEqual(
    machineCardModels(states, remoteMap, now, [agyMod.default], true).machines.map((m) => m.id),
    [null, "elo", "vps"],
  );

  console.log("usage-limits: ok");
})();
