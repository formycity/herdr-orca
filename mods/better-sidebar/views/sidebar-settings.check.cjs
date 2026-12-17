// node mods/better-sidebar/views/sidebar-settings.check.cjs
// Settings merge and the schema Better Config reads. settings.js imports herdr, so the
// functions are loaded from a rewritten copy rather than the app runtime.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");

function read(name) {
  return fs.readFileSync(path.join(root, name), "utf8");
}

async function loadSettingsFns() {
  const src = read("settings.js").replace(
    'import { readTextFile, appHome } from "herdr";',
    "const readTextFile = async () => null;\nconst appHome = () => '/tmp';",
  );
  return import("data:text/javascript," + encodeURIComponent(src));
}

function leaf(schema, dotted) {
  return dotted.split(".").reduce((at, key) => at?.properties?.[key], schema?.properties?.settings);
}

(async () => {
  const { mergeSettings, duration } = await loadSettingsFns();
  const mod = JSON.parse(read("mod.json"));
  const schema = JSON.parse(read("mod.schema.json"));
  const defaults = { git: { retry_after: "15s" }, pull_request_status: true, live_ports: false, agents: { sleep_after: "24h" } };

  const problems = [];
  const merged = mergeSettings(defaults, mod.settings, problems);
  assert.deepEqual(problems, [], "mod.json settings must fit the shared defaults");
  assert.equal(merged.agents.sleep_after, "24h");
  assert.equal(merged.git.retry_after, "15s");
  assert.equal(merged.pull_request_status, true);
  assert.equal(duration(merged.agents.sleep_after, 0), 24 * 60 * 60 * 1000);
  assert.equal(duration("12h", 0), 12 * 60 * 60 * 1000);
  assert.equal(duration("48h", 0), 48 * 60 * 60 * 1000);
  assert.equal(duration("0h", 24 * 60 * 60 * 1000), 24 * 60 * 60 * 1000);

  const stale = [];
  mergeSettings({ git: { retry_after: "15s" }, pull_request_status: true }, mod.settings, stale);
  assert.ok(stale.some((p) => p === "agents is not a setting"), stale.join("; "));
  const half = [];
  mergeSettings({ ...defaults, agents: {} }, mod.settings, half);
  assert.ok(half.some((p) => p === "agents.sleep_after is not a setting"), half.join("; "));

  const wrong = [];
  const kept = mergeSettings(defaults, { agents: { sleep_after: true }, pull_request_status: "yes" }, wrong);
  assert.equal(kept.agents.sleep_after, "24h");
  assert.equal(kept.pull_request_status, true);
  assert.ok(wrong.some((p) => p.includes("agents.sleep_after")));
  assert.ok(wrong.some((p) => p.includes("pull_request_status")));

  for (const [key, format, fallback] of [
    ["git.retry_after", "duration", "15s"],
    ["agents.sleep_after", "duration", "24h"],
  ]) {
    const spec = leaf(schema, key);
    assert.equal(spec?.type, "string", key);
    assert.equal(spec?.format, format, key);
    assert.equal(spec?.default, fallback, key);
    assert.equal(typeof spec?.title, "string", key);
    assert.equal(typeof spec?.description, "string", key);
  }
  const pr = leaf(schema, "pull_request_status");
  assert.equal(pr?.type, "boolean");
  assert.equal(pr?.default, true);
  const ports = leaf(schema, "live_ports");
  assert.equal(ports?.type, "boolean");
  assert.equal(ports?.default, false);
  assert.equal(typeof pr?.title, "string");
  assert.equal(typeof pr?.description, "string");

  const shared = read("views/sidebar-settings.js");
  const spaces = read("views/spaces.js");
  const agents = read("views/agents.js");
  assert.match(shared, /sleep_after: DEFAULT_SLEEP_AFTER/);
  assert.match(shared, /retry_after: "15s"/);
  assert.match(shared, /pull_request_status: true/);
  assert.match(shared, /live_ports: false/);
  assert.match(spaces, /loadSidebarSettings/);
  assert.match(spaces, /from "\.\/sidebar-settings\.js"/);
  assert.doesNotMatch(spaces, /const DEFAULT_SETTINGS/);
  assert.match(agents, /loadSidebarSettings/);
  assert.match(agents, /SLEEP_SECTION/);
  assert.match(read("views/space-agents.js"), /derivedStatus/);
  assert.match(read("views/agents.js"), /Icon\("moon", 11\)/);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
