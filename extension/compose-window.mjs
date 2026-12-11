export const COMPOSE_SIZE_KEY = "compose_window_size";

const opening = new Set();
const windowKey = tabId => `compose-assistant:${tabId}`;

export async function captureCompose(tabId) {
  await browser.scripting.executeScript({ target: { tabId }, files: ["compose-editor.js"] });
  return browser.tabs.sendMessage(tabId, { type: "thunderquail-compose-capture" });
}

async function openComposeAssistant(tab) {
  if (tab.type !== "messageCompose" || opening.has(tab.id)) return;
  const key = windowKey(tab.id);
  opening.add(tab.id);
  try {
    const { [key]: previous } = await browser.storage.session.get(key);
    if (previous !== undefined) {
      try {
        const assistant = await browser.windows.get(previous);
        await browser.windows.update(previous, assistant.state === "minimized"
          ? { state: "normal", focused: true } : { focused: true });
        return;
      } catch {
        await browser.storage.session.remove(key);
      }
    }

    // Capture while this compose window still has focus.
    const snapshot = await captureCompose(tab.id).catch(() => undefined);
    const url = new URL(browser.runtime.getURL("compose.html"));
    url.searchParams.set("tab", tab.id);
    if (snapshot?.id) url.searchParams.set("snapshot", snapshot.id);
    const { [COMPOSE_SIZE_KEY]: size } = await browser.storage.local.get(COMPOSE_SIZE_KEY);
    const width = Number.isInteger(size?.width) && size.width >= 320 ? size.width : 575;
    const height = Number.isInteger(size?.height) && size.height >= 300 ? size.height : 660;
    const owner = await browser.windows.get(tab.windowId);
    const assistant = await browser.windows.create({
      url: url.href, type: "popup", width, height,
      left: owner.left + Math.max(0, owner.width - width - 16), top: owner.top + 44
    });
    await browser.storage.session.set({ [key]: assistant.id });
    if (!await browser.tabs.get(tab.id).catch(() => null)) await closeComposeAssistant(tab.id);
  } finally {
    opening.delete(tab.id);
  }
}

async function closeComposeAssistant(tabId) {
  const key = windowKey(tabId);
  const { [key]: assistant } = await browser.storage.session.get(key);
  if (assistant === undefined) return;
  await browser.storage.session.remove(key);
  await browser.windows.remove(assistant).catch(() => {});
}

export function startComposeAssistant() {
  browser.composeAction.onClicked.addListener(tab => openComposeAssistant(tab).catch(console.error));
  browser.tabs.onRemoved.addListener(tabId => closeComposeAssistant(tabId).catch(console.error));
}
