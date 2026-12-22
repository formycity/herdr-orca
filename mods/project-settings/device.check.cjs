// node mods/project-settings/device.check.cjs — isolated machines, real Python writer.
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { promisify } = require("node:util");
const execute = promisify(require("node:child_process").execFile);
const scratch = fs.mkdtempSync("/tmp/project-machines-");
const home = on => path.join(scratch, on ?? "local");
const file = on => home(on) + "/.config/herdr-app/data/project-settings.json";
const root = "/work/同名 repo's", old = { name: "local", icon: { kind: "emoji", emoji: "🐳" } };
const key = on => JSON.stringify([on, root]);
const legacy = { [key(null)]: old, [key("lab")]: { name: "old remote", setup: "danger" } };
const jobs = [];
let tick;
const cx = { notify() {}, spawn(fn) { jobs.push(fn(cx)); }, timer: { every(ms, fn) { tick = fn; } } };
const source = name => fs.readFileSync(path.join(__dirname, name + ".js"), "utf8");
const env = {
  shared: () => legacy, machineHome: home, machines: () => [null, "lab"].map(name => ({ name, layout: "ready" })),
  readTextFile: async (p, { on }) => { assert.equal(p, file(on)); return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null; },
  exec: async (cmd, args, { on }) => {
    assert.equal(cmd, "python3");
    return { code: 0, ...await execute(cmd, args, { env: { ...process.env, HOME: home(on) } }) };
  },
  View: class {}, checking: () => false, branches: async () => ({ base: "main" }),
  localStorage: { getItem: () => null }, teamScript: async () => null,
};
function load(name, symbol) {
  const code = source(name).replace(/^import .*;$/gm, "").replaceAll("export default ", "").replaceAll("export ", "");
  return Function(...Object.keys(env), code + "\nreturn " + symbol)(...Object.values(env));
}
async function test() {
  for (const mod of ["../new-worktree", "../better-sidebar/views"])
    assert.equal(source(mod + "/project-store"), source("project-store"));
  assert.equal(source("../better-sidebar/views/project-write"), source("project-write"));
  Object.assign(env, load("project-store", "({readProjects,legacy})"), load("project-write", "({writeProject})"));
  const { readProjects, writeProject } = env;
  const display = load("../better-sidebar/views/project-sync", "watchProjects")(cx);
  await Promise.all(jobs.splice(0));
  assert.deepEqual(display[key(null)], old);
  assert.equal(display[key("lab")], undefined);
  assert.equal(fs.existsSync(file("lab")), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(file(null))).projects[root], old);
  assert.equal(env.legacy("lab")[root].setup, "danger");
  const dialog = new (load("main", "ProjectSettings"))();
  const field = () => ({ value() { return this.text; }, set_value(text) { this.text = text; } });
  Object.assign(dialog, { machine: "lab", home: home("lab"), project: { main: root }, close() {},
    f: Object.fromEntries("name emoji base location issue_branch setup issue_prompt pr_prompt".split(" ").map(k => [k, field()])) });
  dialog.fill(env.legacy("lab")[root]);
  dialog.f.location.set_value("~/worktrees");
  assert(!fs.existsSync(file("lab")));
  dialog.save(cx);
  await Promise.all(jobs.splice(0));
  const remote = (await readProjects("lab", home("lab"))).disk[root];
  assert.equal(remote.location, home("lab") + "/worktrees");
  assert.equal(remote.setupWhen, "ask");
  assert.deepEqual((await readProjects(null, home(null))).disk[root], old);
  await Promise.all([writeProject("lab", root, remote, { setup: "never auto", name: "owner" }),
    writeProject("lab", "/other", null, { name: "other" })]);
  await assert.rejects(writeProject("lab", root, remote, {}), /changed/);
  tick(cx);
  await Promise.all(jobs.splice(0));
  assert.equal(display[key("lab")].name, "owner");
  assert.equal(display[key("lab")].setup, undefined);
  const calls = [];
  env.run = (...args) => calls.push(args);
  env.spaces = () => [];
  env.hookEnv = () => [];
  env.localStorage.setItem = () => {};
  const work = new (load("../new-worktree/main", "NewWorktree"))();
  Object.assign(work, { on: "lab", home: home("lab"), setPick() {}, agents: [], plan: () => ({}) });
  await work.choose({ main: root }, cx);
  assert.equal(work.setupScript, "never auto");
  assert.equal(work.runSetup, null);
  work.go(cx);
  assert.match(work.error, /Choose/);
  assert.equal(calls.length, 0);
  work.runSetup = true;
  work.name = { value: () => "" };
  work.task = () => null;
  await work.open("/checkout", cx);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].machine, "lab");
  assert.match(calls[0][1].argv.at(-1), /never auto/);
  // No client alias is stored in the owner document.
  const ownerDisk = JSON.parse(fs.readFileSync(file("lab")));
  assert.equal(ownerDisk.projects[root].name, "owner");
  assert.equal(ownerDisk.projects["/other"].name, "other");
  await writeProject(null, root, old, {});
  assert.deepEqual((await readProjects(null, home(null))).projects[root], {});
  fs.writeFileSync(file("lab"), "{broken");
  await assert.rejects(readProjects("lab", home("lab")));
  await assert.rejects(writeProject("lab", root, null, {}));
  assert.equal(fs.readFileSync(file("lab"), "utf8"), "{broken");
  const dir = path.dirname(file("lab")) + "/paddock-icons";
  fs.mkdirSync(dir);
  fs.writeFileSync(dir + "/custom.png", "sample");
  fs.writeFileSync(dir + "/../../shared.json", JSON.stringify({ "paddock.projects": { "": { list: [{ root, id: 1 }] } },
    "paddock.icons": { ":1": "data/paddock-icons/custom.png" } }));
  const pick = load("../better-sidebar/git/project-icons", "PICK");
  const icon = await env.exec("python3", ["-c", pick, root], { on: "lab" });
  assert.equal(Buffer.from(icon.stdout.split("\n")[1], "base64").toString(), "sample");
  console.log("PASS owner isolation, migration, explicit import, CAS, setup consent, reset, corruption, picked icon");
}
test().finally(() => fs.rmSync(scratch, { recursive: true, force: true }));
