import { shared, setShared } from "herdr";
import { pathKey } from "./portable.js";

const KEY = "orca.agent-args";

// Split a command's arguments, never interpret shell expressions. Backslashes in
// Windows paths (including UNC prefixes) are literal except before a quote.
export function splitArgs(text) {
  if (/[\0\r\n]/.test(text)) throw Error("启动参数只能填写一行");
  const args = [];
  let word = "", quote = "", started = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], next = text[i + 1];
    if (!quote && /\s/.test(c)) {
      if (started) args.push(word);
      word = "";
      started = false;
      continue;
    }
    started = true;
    if (c === quote) quote = "";
    else if (!quote && (c === "'" || c === '"')) quote = c;
    else if (c === "\\" && quote !== "'" &&
      (next === '"' || (!quote && (next === "'" || next === " ")))) word += text[++i];
    else word += c;
  }
  if (quote) throw Error("引号未闭合");
  if (started) args.push(word);
  return args;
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
  return settings?.[pathKey(main)]?.[key] ?? settings?.global?.[key] ?? "";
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
    group[key] = value.trim();
  }
  if (Object.keys(group).length) all[scope] = group;
  else delete all[scope];
  setShared(KEY, all);
}

export function launchArgv(agent, main, once) {
  return [...agent.run, ...splitArgs(once ?? defaults(agent.key, main))];
}
