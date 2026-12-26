import { shared, setShared } from "herdr";
import { pathKey } from "./portable.js";

const KEY = "orca.agent-args";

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

// Interactive Codex accepts a config override, not --model_reasoning_effort.
// Resolve conflicting spellings in argument order without re-quoting other flags.
export function normalizeArgs(key, text) {
  if (key !== "codex" || !text.includes("--model_reasoning_effort")) return text;
  const ranges = [];
  const args = splitArgs(text, ranges);
  const parts = [];
  let pos = 0, effort;
  for (let i = 0; i < args.length && args[i] !== "--"; i++) {
    const start = ranges[i][0];
    const [flag, inline] = args[i].split(/=(.*)/s);
    const direct = flag === "--model_reasoning_effort";
    if (!direct && flag !== "-c" && flag !== "--config") continue;
    const value = inline ?? args[i + 1];
    if (!value || (!direct && !value.startsWith("model_reasoning_effort="))) continue;
    const level = (direct ? value : value.slice("model_reasoning_effort=".length)).replace(/^"(.*)"$/, "$1");
    if (!/^[a-z]+$/.test(level)) continue;
    if (inline == null) i++;
    parts.push(text.slice(pos, start).trim());
    pos = ranges[i][1];
    effort = level;
  }
  if (!effort) return text;
  parts.push("-c model_reasoning_effort=" + effort, text.slice(pos).trim());
  return parts.filter(Boolean).join(" ");
}

export function projectOf(space) {
  const parent = shared("better-sidebar.space-parents")?.[space?.id];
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

export function launchArgv(agent, main, once) {
  const text = once == null ? defaults(agent.key, main) : normalizeArgs(agent.key, once);
  return [...agent.run, ...splitArgs(text)];
}
