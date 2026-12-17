// Today's API spend from `magpie usage --csv today`. Pure: no Herdr imports.
//
// A row is API spend when provider_account is empty (upstream API key). A row with
// provider_account set is a subscription / OAuth account and is left out entirely.
// Columns are found by header name, never by a fixed index.
import { tokens } from "./format.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TOP = 4;
const SKEW_SEC = 15 * 60;   // collector clock may run a little ahead
const MAX_AGE_SEC = 36 * 3600;
const OFFSET_LIMIT = 16 * 60; // minutes, wider than any real zone

const money = (n) => {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 1e6) / 1e6;
};

const whole = (n) => {
  const x = Number(n);
  if (!Number.isFinite(x) || x <= 0) return 0;
  return Math.round(x);
};

// Date#getTimezoneOffset minutes: UTC+8 is -480. Shift epoch into that local
// clock and read the UTC calendar fields so the result does not depend on
// the machine running the check.
export function localDate(epochSec, tzOffsetMin = new Date(epochSec * 1000).getTimezoneOffset()) {
  const shifted = new Date(Number(epochSec) * 1000 - Number(tzOffsetMin) * 60 * 1000);
  if (Number.isNaN(shifted.getTime())) return "";
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function validOffset(value) {
  // Number(null), Number("") and Number(false) are all 0. Treating those as UTC
  // would skip the viewer-timezone fallback and keep a reading on the wrong day.
  if (value == null || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= OFFSET_LIMIT ? n : null;
}

function numOrNull(value) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// magpie's CSV status column is the HTTP code ("200", "499"), not the word "ok".
function isSuccessStatus(status) {
  const s = String(status ?? "").trim().toLowerCase();
  if (/^[2]\d\d$/.test(s)) return true;
  return s === "ok" || s === "success" || s === "succeeded" || s === "completed" || s === "complete" || s === "done";
}

function blankRow(fields) {
  return fields.length === 0 || fields.every((f) => String(f).trim() === "");
}

// RFC-style CSV: quoted commas, escaped quotes, and newlines inside quotes.
export function parseCsv(text) {
  const s = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let field = "";
  let row = [];
  let quoted = false;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    if (!blankRow(row)) rows.push(row);
    row = [];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"') {
      quoted = true;
      continue;
    }
    if (c === ",") {
      pushField();
      continue;
    }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      pushRow();
      continue;
    }
    field += c;
  }
  if (quoted) return null; // truncated quote: don't guess column alignment
  if (field.length > 0 || row.length > 0) pushRow();
  return rows;
}

function records(text) {
  const table = parseCsv(text);
  if (!table || table.length === 0) return null;
  const header = table[0].map((h) => String(h).trim());
  if (!header.includes("provider_account")) return null;
  const out = [];
  for (let r = 1; r < table.length; r++) {
    const fields = table[r];
    const obj = {};
    for (let c = 0; c < header.length; c++) {
      if (!header[c] || obj[header[c]] != null) continue;
      obj[header[c]] = fields[c] ?? "";
    }
    out.push(obj);
  }
  return out;
}

function cleanBreakdown(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const key = String(item.key ?? "").trim();
    if (!key) continue;
    out.push({
      key,
      costUsd: money(item.costUsd),
      calls: whole(item.calls),
      unpricedCalls: whole(item.unpricedCalls),
      tokens: whole(item.tokens),
    });
    if (out.length >= TOP) break;
  }
  return out;
}

function tokenBag(src) {
  const input = whole(src?.input);
  const output = whole(src?.output);
  const cacheRead = whole(src?.cacheRead);
  const cacheWrite = whole(src?.cacheWrite);
  const reasoning = whole(src?.reasoning);
  const total = whole(src?.total) || input + output + cacheRead + cacheWrite + reasoning;
  return { input, output, cacheRead, cacheWrite, reasoning, total };
}

// A spend object safe to publish and to render. Null when the shape is unusable.
export function coerceSpend(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (typeof raw.date !== "string" || !DATE.test(raw.date)) return null;
  // Number(null) is 0, so a missing total must not become a real $0 reading.
  if (raw.costUsd == null || raw.calls == null) return null;
  if (!Number.isFinite(Number(raw.costUsd)) || !Number.isFinite(Number(raw.calls))) return null;
  const observedAt = Number(raw.observedAt);
  return {
    date: raw.date,
    observedAt: Number.isFinite(observedAt) ? Math.floor(observedAt) : 0,
    tzOffsetMin: validOffset(raw.tzOffsetMin),
    costUsd: money(raw.costUsd),
    calls: whole(raw.calls),
    unpricedCalls: whole(raw.unpricedCalls),
    tokens: tokenBag(raw.tokens),
    byModel: cleanBreakdown(raw.byModel),
    byAgent: cleanBreakdown(raw.byAgent),
  };
}

export function hasSpend(spend) {
  const clean = coerceSpend(spend);
  return Boolean(clean && (clean.calls > 0 || clean.costUsd > 0));
}

// Current when the collector's own calendar day has not rolled over.
// tzOffsetMin is that window: a remote zone can still be "today" after the
// viewer's midnight, and yesterday's file stops showing at the collector's midnight.
// Without an offset, only the viewer's local date matches — we will not keep
// yesterday on screen just because the reading is recent.
export function isSpendCurrent(spend, nowSec, viewerOffsetMin) {
  const clean = coerceSpend(spend);
  if (!clean || !(clean.calls > 0 || clean.costUsd > 0)) return false;
  const now = Number(nowSec);
  if (!Number.isFinite(now)) return false;
  if (clean.observedAt > now + SKEW_SEC) return false;
  if (now - clean.observedAt > MAX_AGE_SEC) return false;
  if (clean.tzOffsetMin != null) {
    return localDate(clean.observedAt, clean.tzOffsetMin) === clean.date
      && localDate(now, clean.tzOffsetMin) === clean.date;
  }
  const viewer = validOffset(viewerOffsetMin) ?? new Date(now * 1000).getTimezoneOffset();
  return clean.date === localDate(now, viewer);
}

// This computer's switch: off means the bar, the panel and the shared file all omit it.
export function visibleLocalSpend(spend, prefs, nowSec, viewerOffsetMin) {
  if (prefs?.showSpend === false) return null;
  return isSpendCurrent(spend, nowSec, viewerOffsetMin) ? coerceSpend(spend) : null;
}

function modelKey(row) {
  return String(row.requested_model ?? "").trim()
    || String(row.model ?? "").trim()
    || String(row.served_model ?? "").trim()
    || "(unknown)";
}

// `elo/grok-4.7` → { tag: "elo", name: "grok-4.7" }. A bare name has no tag.
// Only a single prefix token counts; `foo bar/baz` stays one label.
export function modelLabel(key) {
  const s = String(key ?? "").trim();
  const i = s.indexOf("/");
  if (i <= 0 || i >= s.length - 1) return { tag: null, name: s };
  const tag = s.slice(0, i);
  const name = s.slice(i + 1).trim();
  if (!name || /\s/.test(tag)) return { tag: null, name: s };
  return { tag, name };
}

function agentKey(row) {
  return String(row.agent ?? "").trim() || "(unknown)";
}

function bump(map, key, cost, unpriced, tokenTotal) {
  let entry = map.get(key);
  if (!entry) {
    entry = { key, costUsd: 0, calls: 0, unpricedCalls: 0, tokens: 0 };
    map.set(key, entry);
  }
  entry.calls += 1;
  entry.costUsd += cost ?? 0;
  if (unpriced) entry.unpricedCalls += 1;
  entry.tokens += tokenTotal;
}

function topEntries(map) {
  return [...map.values()]
    .sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls || a.key.localeCompare(b.key))
    .slice(0, TOP)
    .map((e) => ({
      key: e.key,
      costUsd: money(e.costUsd),
      calls: e.calls,
      unpricedCalls: e.unpricedCalls,
      tokens: e.tokens,
    }));
}

// null: CSV that cannot be classified (no header, missing provider_account, broken quotes).
// A header-only file is a real empty day, not a failure.
export function parseSpend(text, nowSec, opts = {}) {
  const now = Math.floor(Number(nowSec));
  if (!Number.isFinite(now)) return null;
  const rows = records(text);
  if (!rows) return null;
  const tzOffsetMin = opts.tzOffsetMin == null ? new Date(now * 1000).getTimezoneOffset() : validOffset(opts.tzOffsetMin);
  const offset = tzOffsetMin == null ? new Date(now * 1000).getTimezoneOffset() : tzOffsetMin;
  const byModel = new Map();
  const byAgent = new Map();
  const bag = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
  let costUsd = 0;
  let calls = 0;
  let unpricedCalls = 0;

  for (const row of rows) {
    if (String(row.provider_account ?? "").trim() !== "") continue;
    const cost = numOrNull(row.cost_usd);
    const input = numOrNull(row.input_tokens) ?? 0;
    const output = numOrNull(row.output_tokens) ?? 0;
    const cacheRead = numOrNull(row.cache_read_tokens) ?? 0;
    const cacheWrite = numOrNull(row.cache_write_tokens) ?? 0;
    const reasoning = numOrNull(row.reasoning_tokens) ?? 0;
    const tokenTotal = input + output + cacheRead + cacheWrite + reasoning;
    const priced = cost != null;
    const unpriced = !priced && (isSuccessStatus(row.status) || tokenTotal > 0);
    calls += 1;
    if (priced) costUsd += cost;
    if (unpriced) unpricedCalls += 1;
    bag.input += input;
    bag.output += output;
    bag.cacheRead += cacheRead;
    bag.cacheWrite += cacheWrite;
    bag.reasoning += reasoning;
    bump(byModel, modelKey(row), cost, unpriced, tokenTotal);
    bump(byAgent, agentKey(row), cost, unpriced, tokenTotal);
  }

  return coerceSpend({
    date: localDate(now, offset),
    observedAt: now,
    tzOffsetMin: offset,
    costUsd,
    calls,
    unpricedCalls,
    tokens: {
      input: bag.input,
      output: bag.output,
      cacheRead: bag.cacheRead,
      cacheWrite: bag.cacheWrite,
      reasoning: bag.reasoning,
      total: bag.input + bag.output + bag.cacheRead + bag.cacheWrite + bag.reasoning,
    },
    byModel: topEntries(byModel),
    byAgent: topEntries(byAgent),
  });
}

// $0.00 / $0.23 / $12.34 under $100; $123.4 from $100 up. Unpriced calls add "+".
export function formatCost(usd, unpriced = false) {
  let n = Number(usd);
  if (!Number.isFinite(n)) n = 0;
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  let body;
  if (abs < 100) body = `$${abs.toFixed(2)}`;
  else if (abs < 1000) body = `$${abs.toFixed(1).replace(/\.0$/, "")}`;
  else if (abs < 10000) body = `$${Math.round(abs)}`;
  else body = `$${(abs / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${sign}${body}${unpriced ? "+" : ""}`;
}

export function spendBarText(spend) {
  const clean = coerceSpend(spend);
  if (!clean) return "";
  return `API ${formatCost(clean.costUsd, clean.unpricedCalls > 0)}`;
}

// Rough px at the status-bar size, including the gap before the label.
// A little high on purpose: when the bar is tight, progress bars fold first.
export function spendBarWidth(spend) {
  const text = spendBarText(spend);
  return text ? 12 + 6.8 * text.length : 0;
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

// Hover subsection. Model rows, not agents: cost splits by model, and the panel
// keeps at most four detail lines. byAgent stays on the snapshot for callers.
export function spendCard(spend) {
  const clean = coerceSpend(spend);
  if (!clean) return null;
  const plus = clean.unpricedCalls > 0;
  const t = clean.tokens;
  const parts = [plural(clean.calls, "call")];
  if (plus) parts.push(`${clean.unpricedCalls} unpriced`);
  if (t.input) parts.push(`${tokens(t.input)} in`);
  if (t.output) parts.push(`${tokens(t.output)} out`);
  const cache = t.cacheRead + t.cacheWrite;
  if (cache) parts.push(`${tokens(cache)} cache`);
  if (t.reasoning) parts.push(`${tokens(t.reasoning)} reasoning`);
  if (parts.length === 1 && t.total) parts.push(`${tokens(t.total)} tok`);
  return {
    title: "Today's API spend",
    total: formatCost(clean.costUsd, plus),
    summary: parts.join(" · "),
    rows: clean.byModel.slice(0, TOP).map((row) => {
      const parts = modelLabel(row.key);
      return {
        label: row.key,
        tag: parts.tag,
        name: parts.name,
        detail: plural(row.calls, "call"),
        cost: formatCost(row.costUsd, row.unpricedCalls > 0),
      };
    }),
  };
}
