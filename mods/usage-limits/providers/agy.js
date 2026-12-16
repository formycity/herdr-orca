// Antigravity: `agy usage --json` (helpers/agy-usage.sh).
// The CLI authenticates itself; nothing here sees a token.
import { makeWindow, okReport, errorReport, unavailableReport, toEpoch, jsonLines } from "../lib/report.js";

const SOURCE = "agy CLI";
const HOUR = 3600;
const WEEK = 7 * 24 * HOUR;
const WINDOW_META = {
  "5h": { short: "5h", long: "5-hour", durationSec: 5 * HOUR, order: 0 },
  weekly: { short: "wk", long: "Weekly", durationSec: WEEK, order: 1 },
};

function groupInfo(group, multi) {
  const name = String(group?.name ?? "").trim();
  if (/^gemini\b/i.test(name)) {
    return { primary: true, shortPrefix: null, longPrefix: multi ? "Gemini" : null };
  }
  if (/claude/i.test(name) && /gpt/i.test(name)) {
    return { primary: false, shortPrefix: "3P", longPrefix: "Claude & GPT" };
  }
  const label = name || null;
  return { primary: !multi, shortPrefix: multi ? label : null, longPrefix: multi ? label : null };
}

function windowFromBucket(bucket, info) {
  const key = String(bucket.window ?? "").toLowerCase();
  const meta = WINDOW_META[key];
  const baseShort = meta?.short ?? (bucket.window || bucket.name || bucket.id || "limit");
  const baseLong = meta?.long ?? (bucket.name || bucket.window || bucket.id || "Limit");
  const frac = Math.min(1, Math.max(0, Number(bucket.remaining_fraction)));
  return makeWindow({
    id: String(bucket.id ?? `${info.shortPrefix ?? "default"}:${key || baseShort}`),
    short: info.shortPrefix ? `${info.shortPrefix} ${baseShort}` : baseShort,
    long: info.longPrefix ? `${info.longPrefix} · ${baseLong}` : baseLong,
    percent: (1 - frac) * 100,
    resetsAt: toEpoch(bucket.reset_time),
    durationSec: meta?.durationSec ?? null,
    barDefault: info.primary,
  });
}

function bucketOrder(bucket) {
  const key = String(bucket?.window ?? "").toLowerCase();
  return WINDOW_META[key]?.order ?? 99;
}

function extractMessage(text) {
  const msgs = jsonLines(text);
  const fromLines = msgs.find((m) => m.command?.name === "usage") ?? msgs.at(-1);
  if (fromLines) return fromLines;
  const trimmed = String(text ?? "").trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

export function parse(text, now) {
  const msg = extractMessage(text);
  if (!msg) return errorReport(SOURCE, "No reply from the agy CLI", now);
  if (msg.status && msg.status !== "SUCCESS") {
    return errorReport(SOURCE, String(msg.error ?? msg.response ?? "agy CLI could not read usage"), now);
  }
  const groups = Array.isArray(msg.command?.data?.groups) ? msg.command.data.groups : [];
  const multi = groups.length > 1;
  // Primary (Gemini) group first so the status bar leads with the main 5h/wk windows.
  const orderedGroups = [...groups].sort((a, b) => Number(groupInfo(b, multi).primary) - Number(groupInfo(a, multi).primary));
  const windows = [];
  for (const g of orderedGroups) {
    const info = groupInfo(g, multi);
    const buckets = (Array.isArray(g?.buckets) ? g.buckets : [])
      .filter((b) => b && b.remaining_fraction != null && Number.isFinite(Number(b.remaining_fraction)))
      .sort((a, b) => bucketOrder(a) - bucketOrder(b));
    for (const b of buckets) windows.push(windowFromBucket(b, info));
  }
  if (windows.length === 0) return unavailableReport(SOURCE, "No quota limits", now);
  return okReport(SOURCE, now, windows, null);
}

export default {
  id: "agy",
  name: "Antigravity",
  icon: "icons/antigravity.svg",
  helper: "helpers/agy-usage.sh",
  parse,
};
