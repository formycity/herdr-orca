// node mods/usage-limits/check.cjs: Antigravity (agy) usage parsing, API spend, and bar/card integration.
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

(async () => {
  const agyMod = await import(pathToFileURL(path.join(__dirname, "providers/agy.js")).href);
  const { PROVIDERS } = await import(pathToFileURL(path.join(__dirname, "providers/index.js")).href);
  const { barModel, cardModel } = await import(pathToFileURL(path.join(__dirname, "lib/view.js")).href);
  const { effectivePrefs, toggleMachine, toggleProvider, toggleShowBars, toggleShowSpend, toggleWindow } = await import(pathToFileURL(path.join(__dirname, "lib/prefs.js")).href);
  const { buildSnapshot, machineBarModels, machineCardModels, parseSnapshot } = await import(pathToFileURL(path.join(__dirname, "lib/sync.js")).href);
  const { compactBarWidth } = await import(pathToFileURL(path.join(__dirname, "lib/view.js")).href);
  const {
    coerceSpend, formatCost, isSpendCurrent, localDate, modelLabel, parseSpend, spendBarText, spendBarWidth, spendCard,
  } = await import(pathToFileURL(path.join(__dirname, "lib/spend.js")).href);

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

  // 7. Today's API spend: quoted CSV, API vs subscription, unpriced "+", cross-day, sharing.
  const epoch = (iso) => Math.floor(Date.parse(iso) / 1000);
  const SGT = -480;
  assert.equal(formatCost(0), "$0.00");
  assert.equal(formatCost(0.23), "$0.23");
  assert.equal(formatCost(12.34), "$12.34");
  assert.equal(formatCost(123.4), "$123.4");
  assert.equal(formatCost(12.34, true), "$12.34+");

  // Columns are deliberately not in magpie's order. A quoted comma sits before cost.
  const raw = [
    "error_message,provider_account,status,cost_usd,requested_model,agent,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,provider_key_id",
    "ok,,200,1.50,plain,OpenCode,10,1,0,0,0,key-1",
    '"skip, me",subscriber@example.com,200,9.99,codex/gpt,codex,10,10,0,0,0,',
    '"multi',
    'line, ""still""",,200,3.25,"elo/gpt, ""fast""",OpenCode,4,2,1,0,1,key-2',
    "",
    ",,200,,elo/deepseek,Codex,3,0,0,0,0,key-3",
    "nope,,499,,failed,agy,0,0,0,0,0,",
    ",,499,,failed-tokens,agy,2,0,0,0,0,",
    "0,,200,0,free,Mypeless,1,0,0,0,0,",
    '"space",   ,200,0.50,ws,Codex,1,0,0,0,0,',
  ].join("\n");
  const at = epoch("2026-12-16T06:00:00Z"); // 14:00 in UTC+8
  const spend = parseSpend(raw, at, { tzOffsetMin: SGT });
  assert.equal(spend.date, "2026-12-16");
  assert.equal(spend.tzOffsetMin, SGT);
  assert.equal(spend.calls, 7, "subscription row is not a call");
  assert.equal(spend.costUsd, 5.25, "subscription $9.99 is excluded; whitespace account counts as API");
  assert.equal(spend.unpricedCalls, 2, "empty cost + success, and empty cost + tokens; errors without tokens are not unpriced");
  assert.equal(spend.tokens.input, 21);
  assert.equal(spend.tokens.output, 3);
  assert.equal(spend.tokens.cacheRead, 1);
  assert.equal(spend.tokens.cacheWrite, 0);
  assert.equal(spend.tokens.reasoning, 1);
  assert.equal(spend.tokens.total, 26);
  assert.equal(spend.byModel[0].key, 'elo/gpt, "fast"');
  assert.equal(spend.byModel[0].costUsd, 3.25);
  assert.equal(spendBarText(spend), "API $5.25+");
  const spendView = spendCard(spend);
  assert.equal(spendView.title, "Today's API spend");
  assert.equal(spendView.total, "$5.25+");
  assert.match(spendView.summary, /7 calls/);
  assert.match(spendView.summary, /2 unpriced/);
  assert.ok(spendView.rows.length <= 4);
  assert.equal(spendView.rows[0].label, 'elo/gpt, "fast"');
  assert.equal(spendView.rows[0].tag, "elo");
  assert.equal(spendView.rows[0].name, 'gpt, "fast"');
  assert.equal(spendView.rows[0].cost, "$3.25");
  assert.equal(modelLabel("gpt-6-luna").tag, null);
  assert.equal(modelLabel("gateway/gpt-6.3-astra").tag, "gateway");
  assert.equal(modelLabel("gateway/gpt-6.3-astra").name, "gpt-6.3-astra");
  assert.equal(modelLabel("foo bar/baz").tag, null, "a spaced prefix is not a route tag");
  assert.equal(modelLabel("a/b/c").name, "b/c");

  // Same rows, magpie column order and CRLF, must not depend on indexes.
  const magpieOrder = "time,agent,requested_model,provider,model,input_tokens,output_tokens,cache_write_tokens,cache_read_tokens,reasoning_tokens,cost_usd,status,provider_key_id,provider_account";
  const reshuffled = [
    magpieOrder,
    "t,OpenCode,plain,elo,plain,10,1,0,0,0,1.50,200,key-1,",
    "t,codex,codex/gpt,codex,codex,10,10,0,0,0,9.99,200,,subscriber@example.com",
  ].join("\r\n") + "\r\n";
  const reshuffledSpend = parseSpend(reshuffled, at, { tzOffsetMin: SGT });
  assert.equal(reshuffledSpend.calls, 1);
  assert.equal(reshuffledSpend.costUsd, 1.5);

  assert.equal(parseSpend("", at), null);
  assert.equal(parseSpend("cost_usd,status\n1,200\n", at), null, "cannot classify without provider_account");
  assert.equal(parseSpend('provider_account,cost_usd\n"broken,at', at), null);
  const emptyDay = parseSpend("provider_account,cost_usd,status\n", at, { tzOffsetMin: SGT });
  assert.equal(emptyDay.calls, 0);
  assert.equal(isSpendCurrent(emptyDay, at), false, "an empty day is hidden, not shown as $0");

  // Top 4 by cost, not by CSV order. Fifth model and agent are dropped.
  const rankCsv = [
    "provider_account,cost_usd,status,requested_model,agent",
    ",5,200,m5,a5",
    ",1,200,m1,a1",
    ",4,200,m4,a4",
    ",2,200,m2,a2",
    ",3,200,m3,a3",
  ].join("\n");
  const ranked = parseSpend(rankCsv, at, { tzOffsetMin: SGT });
  assert.deepEqual(ranked.byModel.map((r) => r.key), ["m5", "m4", "m3", "m2"]);
  assert.deepEqual(ranked.byAgent.map((r) => r.key), ["a5", "a4", "a3", "a2"]);
  assert.equal(spendCard(ranked).rows.length, 4);

  // Collector timezone is the expiry window: still "today" there after the viewer's midnight,
  // and gone at the collector's own midnight. No offset: do not keep yesterday just because it is recent.
  assert.equal(localDate(epoch("2026-12-16T16:30:00Z"), SGT), "2026-12-17");
  assert.equal(isSpendCurrent(spend, epoch("2026-12-16T15:00:00Z")), true); // 23:00 SGT
  assert.equal(isSpendCurrent(spend, epoch("2026-12-16T16:30:00Z")), false); // 00:30 SGT next day
  // Collected at 02:00 SGT Dec 16. Still that day at 06:00 SGT, which is still Dec 15 in UTC-8.
  const early = parseSpend(raw, epoch("2026-12-15T18:00:00Z"), { tzOffsetMin: SGT });
  assert.equal(early.date, "2026-12-16");
  assert.equal(isSpendCurrent(early, epoch("2026-12-15T22:00:00Z")), true);
  const noOffset = { ...early, tzOffsetMin: null };
  assert.equal(isSpendCurrent(noOffset, epoch("2026-12-15T22:00:00Z"), 480), false);
  assert.equal(isSpendCurrent({ ...spend, tzOffsetMin: null }, epoch("2026-12-16T08:00:00Z"), 0), true);
  // 18:00Z is still Dec 16 in UTC and already Dec 17 in SGT. A missing offset must
  // use the viewer zone. Number(null) === 0 used to pretend this was UTC and return true.
  const evening = epoch("2026-12-16T18:00:00Z");
  assert.equal(localDate(evening, 0), "2026-12-16");
  assert.equal(localDate(evening, SGT), "2026-12-17");
  const bare = { date: "2026-12-16", observedAt: epoch("2026-12-16T12:00:00Z"), tzOffsetMin: null, costUsd: 1.5, calls: 2 };
  assert.equal(coerceSpend(bare).tzOffsetMin, null);
  assert.equal(coerceSpend({ ...bare, tzOffsetMin: "" }).tzOffsetMin, null);
  assert.equal(coerceSpend({ ...bare, tzOffsetMin: false }).tzOffsetMin, null);
  assert.equal(coerceSpend({ ...bare, tzOffsetMin: 0 }).tzOffsetMin, 0, "a real UTC offset is kept");
  assert.equal(coerceSpend({ ...bare, costUsd: null }), null);
  assert.equal(coerceSpend({ ...bare, calls: null }), null);
  assert.equal(isSpendCurrent(bare, evening, SGT), false);
  assert.equal(isSpendCurrent({ ...bare, tzOffsetMin: 0 }, evening, SGT), true);
  const ahead = { ...spend, observedAt: epoch("2026-12-16T06:20:00Z") };
  assert.equal(isSpendCurrent(ahead, epoch("2026-12-16T06:00:00Z")), false, "a reading from the future is not current");

  const prefsOn = effectivePrefs(null, {});
  assert.equal(prefsOn.showSpend, true);
  const prefsOff = toggleShowSpend(prefsOn);
  assert.equal(prefsOff.showSpend, false);
  assert.equal(toggleShowSpend(prefsOff).showSpend, true);
  assert.equal(toggleShowBars(prefsOff).showSpend, false, "other toggles keep the spend switch");

  const withSpend = buildSnapshot({}, prefsOn, [], spend, at);
  assert.equal(withSpend.version, 1);
  assert.equal(withSpend.spend.costUsd, 5.25);
  assert.equal(withSpend.updatedAt, at);
  assert.equal(buildSnapshot({}, prefsOff, [], spend, at).spend, undefined, "off: do not publish spend");
  assert.equal(buildSnapshot({}, prefsOn, [], spend, epoch("2026-12-16T16:30:00Z")).spend, undefined, "yesterday is not published as today");
  assert.equal(buildSnapshot({}, prefsOn, [], emptyDay, at).spend, undefined);
  const roundSpend = parseSnapshot(JSON.stringify(withSpend));
  assert.equal(roundSpend.version, 1);
  assert.equal(roundSpend.spend.costUsd, 5.25);
  assert.deepEqual(roundSpend.spend.byModel.map((r) => r.key), spend.byModel.map((r) => r.key));

  const legacy = parseSnapshot(JSON.stringify({ version: 1, updatedAt: at, states: { agy: states.agy }, prefs: {} }));
  assert.equal(legacy.spend, null, "older snapshots stay valid");
  const badSpend = parseSnapshot(JSON.stringify({ version: 1, updatedAt: at, states: {}, spend: "nope" }));
  assert.ok(badSpend);
  assert.equal(badSpend.spend, null);

  const spendOnly = { elo: { version: 1, updatedAt: at, states: {}, prefs: {}, spend } };
  const staleSpend = { ...spend, date: "2026-12-15", observedAt: epoch("2026-12-15T12:00:00Z") };
  const staleOnly = { vps: { version: 1, updatedAt: staleSpend.observedAt, states: {}, prefs: {}, spend: staleSpend } };
  const noData = { idle: { version: 1, updatedAt: 0, states: {}, prefs: {}, spend: null } };

  const spendBar = machineBarModels({}, { ...spendOnly, ...staleOnly, ...noData }, prefsOn, at, []);
  assert.deepEqual(spendBar.machines.map((m) => m.id), ["elo"], "no subscription and no fresh spend stays hidden");
  assert.equal(spendBar.machines[0].groups.length, 0);
  assert.equal(spendBar.machines[0].spend.costUsd, 5.25);
  assert.equal(spendBarText(spendBar.machines[0].spend), "API $5.25+");

  const spendMixedBar = machineBarModels(states, spendOnly, prefsOn, at, [agyMod.default], spend);
  assert.deepEqual(spendMixedBar.machines.map((m) => m.id), [null, "elo"]);
  assert.ok(spendMixedBar.machines[0].groups.length > 0);
  assert.equal(spendMixedBar.machines[0].spend.calls, 7);

  const hiddenRemote = machineBarModels({}, spendOnly, toggleMachine(prefsOn, "elo"), at, []);
  assert.equal(hiddenRemote.empty, true, "hiddenMachines hides the remote bar, spend included");
  const hiddenCard = machineCardModels({}, spendOnly, at, [], false, null, prefsOn);
  assert.deepEqual(hiddenCard.machines.map((m) => m.id), ["elo"]);
  assert.equal(hiddenCard.machines[0].spend.costUsd, 5.25);

  const localOffBar = machineBarModels({}, spendOnly, prefsOff, at, [], spend);
  assert.deepEqual(localOffBar.machines.map((m) => m.id), ["elo"], "the local switch does not hide a remote's published spend");
  assert.equal(localOffBar.machines[0].spend.costUsd, 5.25);
  const localOffCard = machineCardModels({}, spendOnly, at, [], false, spend, prefsOff);
  assert.equal(localOffCard.machines[0].id, "elo");
  assert.equal(localOffCard.machines.find((m) => m.id == null), undefined);

  const wider = compactBarWidth(spendBar, 0, true);
  const without = compactBarWidth({ machines: spendBar.machines.map((m) => ({ ...m, spend: null })) }, 0, true);
  assert.equal(wider - without, spendBarWidth(spendBar.machines[0].spend));
  assert.ok(spendBarWidth(spend) > spendBarWidth({ ...spend, costUsd: 1, unpricedCalls: 0 }));

  console.log("usage-limits: ok");
})();
