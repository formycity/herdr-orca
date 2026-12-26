import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const mods = process.argv[2] || fileURLToPath(new URL("../mods", import.meta.url));
const portable = readFileSync(process.argv[2] ? mods + "/better-config/portable.js" : mods + "/../portable.js");
const { python, pathKey, gitAIChoice, portablePath, absolute } = await import("data:text/javascript;base64," + portable.toString("base64"));
const storage = new Map(), calls = [], pending = [];
const cx = { notify() {}, spawn: fn => pending.push(fn(cx)) };
async function drain() {
  while (pending.length) await Promise.all(pending.splice(0));
}
const host = {
  python, pathKey, gitAIChoice, portablePath, absolute, appHome: () => "/herdr",
  spaces: () => [{ id: "a", active: true }, { id: "b" }, { id: "c", machine: "remote" }, { id: "d" }],
  shared: key => storage.get(key), setShared: (key, data) => storage.set(key, data),
  localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  exec: async (_, args) => {
    const request = JSON.parse(args.at(-1));
    if (request.action === "aiTools") return { code: 0, stdout: '{"tools":{"codex":"Codex","omp":"OMP"}}' };
    calls.push(request);
    return { code: 0, stdout: JSON.stringify({ models: [request.cli + "/one"] }) };
  },
};
const launch = readFileSync((process.argv[2] ? mods + "/better-config" : mods + "/..") + "/agent-launch.js", "utf8");
const source = launch + "\n" + ["git-ai", "projects"].map(f => readFileSync(mods + "/better-config/" + f + ".js", "utf8")).join("\n");
const { GitAI, projectChoices } = Function(...Object.keys(host), source.replace(/^import .*;/gm, "").replaceAll("export ", "")
  + "\nreturn { GitAI, projectChoices }")(...Object.values(host));
storage.set("better-sidebar.space-parents", {
  a: { key: JSON.stringify([null, "C:/Code/Repo/.git"]), label: "Repo" },
  b: { key: JSON.stringify([null, "C:/Code/Repo/.git"]), root: "D:/worktree" },
  c: { key: JSON.stringify(["remote", "/remote/.git"]) },
  d: { key: JSON.stringify([null, "/code/tools/.git"]), label: "开发工具" },
});
storage.set("orca.projects", ["c:\\code\\repo", "D:/Other/Repo", "/code/closed"]);
assert.deepEqual(projectChoices(""), {
  "": "全局", "C:/Code/Repo": "Repo（当前） · C:/Code/Repo", "/code/tools": "开发工具",
  "D:/Other/Repo": "Repo · D:/Other/Repo", "/code/closed": "closed",
});
assert.equal(projectChoices("/code/direct")["/code/direct"], "direct");
console.log("项目列表、工作区去重、同名路径、已关闭项目和远程隔离通过");
const global = new GitAI();
assert.equal(global.main, "C:/Code/Repo");
global.detect(cx);
await drain();
assert.equal(calls.length, 1);
global.change("message", { cli: "omp", model: "omp/one" }, cx);
global.change("description", { cli: "off" }, cx);
await drain();
const project = new GitAI("C:/Code/Repo");
project.detect(cx);
await drain();
assert.deepEqual(calls.map(c => [c.cli, c.main]), [["codex", ""], ["omp", ""], ["omp", "C:/Code/Repo"]]);
assert.equal(project.choice("message").model, "omp/one");
project.change("message", { cli: "codex", model: "codex/one" }, cx);
assert.equal(project.choice("description").cli, "off");
assert.equal(project.choice("branch").cli, "codex");
assert.equal(global.choice("message").cli, "omp");
assert.equal(new GitAI("D:/Elsewhere").choice("message").cli, "omp");
assert.equal(new GitAI("c:\\code\\repo\\").choice("message").model, "codex/one");
project.change("message", null, cx);
assert.equal(project.choice("message").model, "omp/one");
assert.equal(storage.get("orca.git-ai")["c:/code/repo"], undefined);
project.detect(cx, true);
await drain();
assert.equal(calls.length, 5);
console.log("Git AI 检测去重、缓存、项目继承、覆盖和恢复通过");
