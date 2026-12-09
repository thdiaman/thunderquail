const STORE_KEY = "local_debug_log";
const LIMIT = 1024 * 1024;
const encoder = new TextEncoder();
const bytes = line => encoder.encode(line).length;
let inBackground = false;
let pending = Promise.resolve();

function recentLines(text, limit) {
  const lines = text.trimEnd().split("\n");
  let size = 0;
  let first = lines.length;
  while (first > 0) {
    const nextSize = size + bytes(lines[first - 1]) + 1;
    if (nextSize > limit) break;
    size = nextSize;
    first--;
  }
  return first === lines.length || !text ? "" : `${lines.slice(first).join("\n")}\n`;
}

function withLog(operation, value) {
  const result = pending.then(async () => {
    if (operation === "clear") return browser.storage.local.remove(STORE_KEY);
    const { [STORE_KEY]: text = "" } = await browser.storage.local.get(STORE_KEY);
    if (operation === "info") return { size: bytes(text) };
    if (operation === "read") return recentLines(text, value);
    if (operation === "append") {
      await browser.storage.local.set({ [STORE_KEY]: recentLines(text + value, LIMIT) });
    }
  });
  pending = result.catch(() => {});
  return result;
}

function request(operation, value) {
  return inBackground ? withLog(operation, value)
    : browser.runtime.sendMessage({ type: "thunderquail-debug-log", operation, value });
}

export function listenForDebugLogRequests() {
  inBackground = true;
  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === browser.runtime.id && message?.type === "thunderquail-debug-log") {
      return withLog(message.operation, message.value);
    }
  });
}

export const debugLogStorage = {
  append: text => request("append", text),
  read: limit => request("read", limit),
  clear: () => request("clear"),
  info: () => request("info")
};
