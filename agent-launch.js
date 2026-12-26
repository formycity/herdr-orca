import { appHome, exec, shared, setShared } from "herdr";
import { pathKey, python } from "./portable.js";

const KEY = "orca.agent-args";
const DEFAULT_CLI = "orca.default-cli";

// Project settings store agent names. An empty name explicitly opens a terminal.
export function defaultCLI(projectAgent, last = null) {
  return projectAgent ?? shared(DEFAULT_CLI) ?? last;
}

export function saveDefaultCLI(name) {
  setShared(DEFAULT_CLI, name);
}

// Split a command's arguments, never interpret shell expressions. Backslashes in
// Windows paths (including UNC prefixes) are literal except before a quote.
export function splitArgs(text, ranges) {
  if (/[\0\r\n]/.test(text)) throw Error("启动参数只能填写一行");
  const args = [];
  let word = "", quote = "", started = false, start;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], next = text[i + 1];
    if (!quote && /\s/.test(c)) {
      if (started) { args.push(word); ranges?.push([start, i]); }
      word = "";
      started = false;
      continue;
    }
    if (!started) start = i;
    started = true;
    if (c === quote) quote = "";
    else if (!quote && (c === "'" || c === '"')) quote = c;
    else if (c === "\\" && quote !== "'" &&
      (next === '"' || (!quote && (next === "'" || next === " ")))) word += text[++i];
    else word += c;
  }
  if (quote) throw Error("引号未闭合");
  if (started) { args.push(word); ranges?.push([start, text.length]); }
  return args;
}

const PROFILE = "herdr-orca-effort-";
const CONFIG = "model_reasoning_effort=";

function effortLevel(value) {
  return /^[a-z]{1,24}$/.test(value) ? value : null;
}

// Use a named profile unless the user has already supplied their own.
// Codex accepts only one --profile, so a custom profile keeps the legacy override.
// Resolve conflicting spellings in argument order without re-quoting other flags.
export function normalizeArgs(key, text) {
  if (key !== "codex" || (!text.includes("model_reasoning_effort") && !text.includes(PROFILE))) return text;
  const ranges = [];
  const args = splitArgs(text, ranges);
  const parts = [];
  let pos = 0, effort, custom = false;
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    const start = ranges[i][0];
    const [flag, inline] = args[i].split(/=(.*)/s);
    const value = inline ?? args[i + 1];
    if (!value) continue;
    let level;
    if (flag === "-p" || flag === "--profile") {
      if (!value.startsWith(PROFILE) || !effortLevel(value.slice(PROFILE.length))) {
        custom = true;
        continue;
      }
      level = value.slice(PROFILE.length);
    } else if (flag === "--model_reasoning_effort") {
      level = value;
    } else if ((flag === "-c" || flag === "--config") && value.startsWith(CONFIG)) {
      level = value.slice(CONFIG.length).replace(/^"(.*)"$/, "$1");
    } else continue;
    if (!effortLevel(level)) continue;
    if (inline == null) i++;
    parts.push(text.slice(pos, start).trim());
    pos = ranges[i][1];
    effort = level;
  }
  if (!effort) return text;
  parts.push((custom ? "-c " + CONFIG : "--profile " + PROFILE) + effort, text.slice(pos).trim());
  return parts.filter(Boolean).join(" ");
}

export function projectOf(space, parents = shared("better-sidebar.space-parents")) {
  const parent = parents?.[space?.id];
  if (!parent?.key || space?.machine) return "";
  try {
    return JSON.parse(parent.key)[1].replace(/\\/g, "/").replace(/\/\.git\/?$/, "");
  } catch { return ""; }
}

export function defaults(key, main) {
  const settings = shared(KEY);
  return normalizeArgs(key, settings?.[pathKey(main)]?.[key] ?? settings?.global?.[key] ?? "");
}

export function override(key, main) {
  return shared(KEY)?.[main ? pathKey(main) : "global"]?.[key];
}

export function saveArgs(key, main, value) {
  const scope = main ? pathKey(main) : "global";
  const all = { ...shared(KEY) };
  const group = { ...all[scope] };
  if (value == null || (!main && !value.trim())) delete group[key];
  else {
    splitArgs(value);
    group[key] = normalizeArgs(key, value.trim());
  }
  if (Object.keys(group).length) all[scope] = group;
  else delete all[scope];
  setShared(KEY, all);
}

export async function launchArgv(agent, main, once) {
  const text = once == null ? defaults(agent.key, main) : normalizeArgs(agent.key, once);
  const args = splitArgs(text);
  if (agent.key === "codex") {
    const end = args.indexOf("--");
    const index = args.findIndex((v, i) => v === "--profile" && args[i + 1]?.startsWith(PROFILE));
    if (index >= 0 && (end < 0 || index < end)) {
      const level = effortLevel(args[index + 1].slice(PROFILE.length));
      if (level) {
        const helper = appHome() + "/mods/better-config/codex_profile.py";
        const custom = agent.run.some(v => /^(?:-p|--profile)(?:=|$)/.test(v));
        const ready = !custom && await exec(python, ["-I", "-B", helper, level],
          { cwd: appHome(), timeout: 5000 }).catch(() => null);
        if (ready?.code !== 0) args.splice(index, 2, "-c", CONFIG + level);
      }
    }
  }
  return [...agent.run, ...args];
}
