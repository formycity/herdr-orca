import {
  agentTitleContext,
  agentTooltip,
  cleanReport,
  cleanTabName,
  cleanTitle,
  resolveAgentTitle,
} from "./agent-title.js";

const claude = { name: "Claude Code", key: "claude-code" };
const antigravity = { name: "Antigravity", key: "antigravity" };
const launch = "agy --dangerously-skip-permissions";

function equal(actual, expected) {
  if (actual !== expected) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("Claude Code titles surface under numeric and same-space tabs", () => {
  const agent = { space_name: "foodb", program: claude, title: "✦ 🐋 远程主机   macOS 支持", tab_name: "1" };
  equal(resolveAgentTitle(agent, {}), "远程主机 macOS 支持");
  equal(resolveAgentTitle({ ...agent, title: "Off-release-handoff-2026-12-03.md" }, { tabName: "foodb" }),
    "Off-release-handoff-2026-12-03.md");
});

Deno.test("Antigravity launch noise falls through to the first Markdown report line", () => {
  const agent = { space_name: "orca", tab_name: "1", title: launch, program: antigravity };
  const report = "\n  ## **[Fix sidebar](https://example.org/job)** with `Deno` and __tests__\nMore details";
  equal(resolveAgentTitle(agent, { report, argv: ["/bin/agy"] }), "Fix sidebar with Deno and tests");
  equal(cleanReport("\n  `**__`  \n"), null);
  equal(cleanReport(null), null);
});

Deno.test("agents sharing one tab use reports from their own terminals", () => {
  const agent = { space: "orca", space_name: "orca", tab: "tab", title: launch, program: antigravity };
  const first = { ...agent, address: "t1" };
  const second = { ...agent, address: "t2" };
  const byAddress = new Map([
    ["t1", { report: "Fix Spaces scrolling" }],
    ["t2", { report: "Review remote support" }],
  ]);
  for (const name of ["orca", "orca work"]) {
    const context = agentTitleContext([{ tabs: [{ id: "tab", name }] }], byAddress, [first, second], {});
    equal(context(first).sharedTab, true);
    equal(resolveAgentTitle(first, context(first)), "Fix Spaces scrolling");
    equal(resolveAgentTitle(second, context(second)), "Review remote support");
  }
  equal(resolveAgentTitle(first, { sharedTab: true, tabName: "orca work" }), "orca work");
});

Deno.test("structured Antigravity reports supply the title and tooltip summary", () => {
  const agent = { space_name: "orca", tab_name: "2", title: launch, program: antigravity };
  const report = { app: "antigravity", state: "done", msg: "**側边栏无法滚动到底故障排查**\n已修复", message: "Ignored" };
  equal(resolveAgentTitle(agent, { report }), "側边栏无法滚动到底故障排查");
  equal(agentTooltip(agent, { report }), "orca\nAntigravity\n側边栏无法滚动到底故障排查 已修复");
});

Deno.test("structured reports without msg use message if present", () => {
  const agent = { space_name: "orca", tab_name: "1", title: "OpenCode", program: { name: "OpenCode" } };
  const report = { app: "opencode", state: "idle" };
  equal(cleanReport(report), null);
  equal(resolveAgentTitle(agent, { report }), null);
  equal(agentTooltip(agent, { report }), "orca\nOpenCode");
  const withMessage = { ...report, msg: 42, message: "**Review ready**" };
  equal(resolveAgentTitle(agent, { report: withMessage }), "Review ready");
  equal(agentTooltip(agent, { report: withMessage }), "orca\nOpenCode\nReview ready");
});

Deno.test("a pane rename wins, followed by a single agent's current manual tab name", () => {
  const agent = { space_name: "orca", tab_name: "1", title: "Terminal title", program: claude };
  equal(resolveAgentTitle(agent, { tabName: "ws-errror" }), "ws-errror");
  equal(resolveAgentTitle({ ...agent, pane_name: " ✦ My pane " }, { tabName: "ws-errror" }), "✦ My pane");
  equal(resolveAgentTitle({ ...agent, pane_name: "ORCA" }, { tabName: "ws-errror" }), "ws-errror");
});

Deno.test("program names, paths, hosts, duplicate space names and commands are noise", () => {
  const options = {
    program: { name: "OpenCode", key: "open-code" },
    spaceName: "multica",
    argv: ["/opt/bin/oc"],
  };
  for (const title of [
    "OpenCode", "OPEN-CODE", "Multica", "✦ 🐋 ", "~/repo", "/tmp/repo", "✦ /tmp/repo",
    "C:\\repo", "user@host", "oc chat", "open-code chat", "agy --dangerously-skip-permissions",
  ]) {
    equal(cleanTitle(title, options), null);
  }
  for (const tab of ["12", " ", "OpenCode", "MULTICA"]) equal(cleanTabName(tab, options), null);
  equal(cleanTabName(" ✦ My   tab ", options), "My tab");
  equal(resolveAgentTitle({ space_name: "multica", tab_name: "1", title: "multica" }, {}), null);
});

Deno.test("tooltip includes context and longer summary without repeating the title", () => {
  const agent = {
    space_name: "orca", tab_name: "2", pane_name: "Review", title: "✦ Review",
    program: claude, address: "vps/t3",
  };
  const report = "**Changes ready**\n" + "鲸".repeat(250);
  const ctx = { folderPath: "Projects/Herdr", multipleTabs: true, report };
  equal(agentTooltip(agent, ctx), `Projects/Herdr/orca / 2 · Review (vps)\nClaude Code\nChanges ready ${"鲸".repeat(225)}…`);
  equal(agentTooltip({ ...agent, tab_name: "orca" }, { report: "**Review**" }),
    "orca · Review (vps)\nClaude Code");
  equal(agentTooltip({ ...agent, title: "Fix titles", pane_name: null }, { report: "`Fix titles`" }),
    "orca (vps)\nClaude Code · Fix titles");
  equal(resolveAgentTitle({ ...agent, pane_name: null, title: launch }, { report: "鲸".repeat(130) }),
    "鲸".repeat(119) + "…");
});
