const singleLine = (raw) => typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
const key = (raw) => singleLine(raw).toLowerCase();
const matches = (text, ...values) => values.some((value) => key(text) === key(value));
const stripLeadingMarks = (text) => text.replace(/^[^\p{L}\p{N}]+/u, "");

export function cleanTitle(raw, { program, spaceName, argv }) {
  const text = singleLine(raw);
  // Keep path prefixes visible while checking for noise, even after a status icon.
  const candidate = text.replace(/^[^\p{L}\p{N}/~\\]+/u, "");
  if (/^(?:~[/\\]|[/\\]|[a-z]:[/\\])/i.test(candidate) || text.includes("@")) return null;

  const title = stripLeadingMarks(text);
  if (!title || matches(title, program?.name, program?.key, spaceName)) return null;
  if (/\s--?[a-z]/i.test(text)) return null;
  const [first, ...args] = title.split(" ");
  const executable = Array.isArray(argv) && typeof argv[0] === "string"
    ? argv[0].split(/[/\\]/).pop()
    : null;
  if (args.length && matches(first, program?.key, executable)) return null;
  return title;
}

function reportLine(line) {
  return singleLine(line.trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/\[([^\]]+)\]\((?:[^\s()]|\([^()]*\))+\)/g, "$1")
    .replace(/\*\*|__|`/g, ""));
}

function reportText(raw) {
  if (typeof raw === "string") return raw;
  if (!raw || typeof raw !== "object") return "";
  if (typeof raw.msg === "string") return raw.msg;
  return typeof raw.message === "string" ? raw.message : "";
}

export function cleanReport(raw) {
  return reportLine(reportText(raw).trimStart().split(/[\r\n]/, 1)[0]) || null;
}

export function cleanTabName(raw, { program, spaceName }) {
  const name = stripLeadingMarks(singleLine(raw));
  if (!name || /^\d+$/.test(name) || matches(name, program?.name, program?.key, spaceName)) return null;
  return name;
}

function paneName(agent, spaceName) {
  const name = singleLine(agent.pane_name);
  return name && !matches(name, spaceName) ? name : null;
}

function shorten(text, limit) {
  const chars = Array.from(text);
  return chars.length > limit ? chars.slice(0, limit - 1).join("").trimEnd() + "…" : text;
}

export function resolveAgentTitle(agent, ctx) {
  const { tabName = agent.tab_name, sharedTab, report, argv } = ctx;
  const { program, space_name: spaceName } = agent;
  const tab = cleanTabName(tabName, { program, spaceName });
  const title = paneName(agent, spaceName)
    ?? (sharedTab ? null : tab)
    ?? cleanTitle(agent.title, { program, spaceName, argv });
  if (title) return title;
  const summary = cleanReport(report);
  return summary ? shorten(summary, 120) : tab;
}

export function agentTooltip(agent, ctx) {
  const { tabName = agent.tab_name, multipleTabs, report, argv, folderPath } = ctx;
  const { program, space_name: spaceName, address } = agent;
  const seen = new Set();
  const unique = (raw) => {
    const text = singleLine(raw);
    if (!text || seen.has(key(text))) return "";
    seen.add(key(text));
    return text;
  };
  const space = unique(spaceName);
  const folder = unique(folderPath);
  const tab = unique(multipleTabs ? tabName : cleanTabName(tabName, { program, spaceName }));
  const pane = unique(paneName(agent, spaceName));
  const machine = address?.includes("/") ? address.split("/")[0] : "";
  const place = [folder, space].filter(Boolean).join("/");
  const context = [place, tab].filter(Boolean).join(" / ");
  const location = [context, pane].filter(Boolean).join(" · ");
  const programTitle = [unique(program?.name), unique(cleanTitle(agent.title, { program, spaceName, argv }))]
    .filter(Boolean).join(" · ");
  const summary = unique(reportText(report).split(/\r\n?|\n/).map(reportLine).filter(Boolean).join(" "));
  return [
    [location, machine && `(${machine})`].filter(Boolean).join(" "),
    programTitle,
    summary && shorten(summary, 240),
  ].filter(Boolean).join("\n");
}

// Index the existing render snapshots so each row can use its own terminal and tab.
export function agentTitleContext(spaces, byAddress, topLevel, folderPaths) {
  const tabs = new Map();
  for (const space of spaces) {
    const list = space.tabs ?? [];
    list.forEach((tab, index) => tabs.set(tab.id, {
      tabName: tab.name,
      tabNumber: String(index + 1),
      multipleTabs: list.length > 1,
    }));
  }
  const counts = new Map();
  for (const agent of topLevel) counts.set(agent.tab, (counts.get(agent.tab) ?? 0) + 1);
  return (agent) => {
    const terminal = byAddress.get(agent.address);
    return {
      ...tabs.get(agent.tab),
      sharedTab: (counts.get(agent.tab) ?? 0) > 1,
      report: terminal?.report,
      argv: terminal?.argv,
      folderPath: folderPaths[agent.space],
    };
  };
}
