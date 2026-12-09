// The optional debug log. It is off unless the user turns it on in Settings > Privacy, and it never leaves the machine:
// the privileged part of the extension (overlay/implementation.js) appends one JSON line per event to
// <local profile>/thunderquail/thunderquail-debug.jsonl.
//
// Two levels. "metadata" records what happened: actions, tool names, counts, sizes, timings, states and errors.
// "content" also records prompts, search queries, subjects and replies. Credentials are masked at both levels.
import { redactCredentials } from "./privacy.mjs";
import { debugLogStorage } from "./platform.mjs";

export const DEBUG_LEVELS = ["off", "metadata", "content"];
const FLUSH_DELAY_MS = 400;
const RETRY_AFTER_FAILURE_MS = 30_000;
const MAX_QUEUED_LINES = 500;
const METADATA_STRING_LIMIT = 300;
const CONTENT_STRING_LIMIT = 6000;
const MAX_ITEMS = 50;

let level = "off";
let page = "page";
let secrets = [];
let queue = [];
let timer;
let retryAt = 0;
let lastError = "";
let sink = debugLogStorage.append;
const session = Math.random().toString(36).slice(2, 8);

export const normalizeLevel = value => DEBUG_LEVELS.includes(value) ? value : "off";
export const debugLevel = () => level;
export const debugLogStatus = () => ({ level, lastError, queued: queue.length });

/** Replaces the function that writes a batch of lines. Used by tests. */
export function setLogSink(write) {
  sink = write;
}

/** Credentials that must never appear in the log, such as the provider key and companion token. */
export function setLogSecrets(values) {
  secrets = values.filter(value => typeof value === "string" && value.length >= 8);
}

export function errorInfo(error) {
  return {
    name: error?.name,
    message: String(error?.message ?? error),
    ...(error?.status !== undefined && { status: error.status }),
    ...(typeof error?.stack === "string" && { stack: error.stack.split("\n").slice(0, 6).join("\n") })
  };
}

export function startTimer() {
  const started = performance.now();
  return () => Math.round(performance.now() - started);
}

function clean(value, limit, depth = 0) {
  if (typeof value === "string") {
    const text = redactCredentials(value, secrets).text;
    return text.length > limit ? `${text.slice(0, limit)}… [${text.length - limit} more characters]` : text;
  }
  if (value === null || typeof value === "number" || typeof value === "boolean" || value === undefined) return value;
  if (value instanceof Error) return clean(errorInfo(value), limit, depth);
  if (value instanceof Date) return value.toISOString();
  if (depth > 4) return "[nested]";
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map(item => clean(item, limit, depth + 1));
    return value.length > MAX_ITEMS ? [...items, `[${value.length - MAX_ITEMS} more items]`] : items;
  }
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value).slice(0, MAX_ITEMS)
      .map(([key, item]) => [key, clean(item, limit, depth + 1)]));
  }
  return String(value);
}

async function writeQueue() {
  timer = undefined;
  if (!queue.length) return;
  if (Date.now() < retryAt) {
    schedule();
    return;
  }
  const lines = queue;
  queue = [];
  try {
    await sink(lines.join(""));
    lastError = "";
  } catch (error) {
    lastError = String(error?.message ?? error);
    retryAt = Date.now() + RETRY_AFTER_FAILURE_MS;
    queue = [...lines, ...queue].slice(-MAX_QUEUED_LINES);
    schedule();
  }
}

function schedule() {
  timer ??= setTimeout(writeQueue, FLUSH_DELAY_MS);
}

export async function flushDebugLog() {
  clearTimeout(timer);
  timer = undefined;
  retryAt = 0;
  await writeQueue();
}

/**
 * Records one event. `meta` must hold only metadata (counts, sizes, states, names). `content` is written only at the
 * "content" level. Does nothing, at no cost, while the log is off.
 */
export function debugLog(area, event, meta = {}, content) {
  if (level === "off") return;
  const line = {
    t: new Date().toISOString(), s: session, page, area, event,
    data: clean(meta, METADATA_STRING_LIMIT),
    ...(level === "content" && content !== undefined && { content: clean(content, CONTENT_STRING_LIMIT) })
  };
  queue.push(`${JSON.stringify(line)}\n`);
  if (queue.length > MAX_QUEUED_LINES) queue.shift();
  schedule();
}

/**
 * Reads the saved level and follows later changes. `onChange(level)` runs when the level changes.
 * @returns {Promise<string>} the current level
 */
export async function initDebugLog(pageName, { onChange } = {}) {
  page = pageName;
  try {
    level = normalizeLevel((await browser.storage.local.get({ debug_log: "off" })).debug_log);
  } catch {
    level = "off";
  }
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !("debug_log" in changes)) return;
    const previous = level;
    const next = normalizeLevel(changes.debug_log.newValue);
    // Record the change in whichever of the two levels is on, and flush before the log stops.
    level = next === "off" ? previous : next;
    if (next !== previous) debugLog("log", "level", { from: previous, to: next });
    level = next;
    if (next === "off") flushDebugLog();
    onChange?.(next);
  });
  globalThis.addEventListener?.("pagehide", () => { flushDebugLog(); });
  if (level !== "off") {
    let version;
    try {
      version = browser.runtime.getManifest().version;
    } catch { /* The version is only informational. */ }
    debugLog("log", "started", { level, version, userAgent: globalThis.navigator?.userAgent });
  }
  onChange?.(level);
  return level;
}
