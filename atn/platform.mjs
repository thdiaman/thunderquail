export { getThread } from "./thread-context.mjs";
export { debugLogStorage } from "./local-debug-log.mjs";
import { listenForDebugLogRequests } from "./local-debug-log.mjs";

export const isStoreBuild = true;
export const openSettings = () => browser.runtime.openOptionsPage();

export async function dismissChat() {
  const { id } = await browser.windows.getCurrent();
  await browser.windows.update(id, { state: "minimized" });
}

const chatWindowKey = id => `chat-window:${id}`;
const opening = new Set();

async function openChat({ windowId }) {
  if (opening.has(windowId)) return;
  opening.add(windowId);
  try {
    const key = chatWindowKey(windowId);
    const { [key]: previous } = await browser.storage.session.get(key);
    if (previous !== undefined) {
      try {
        const chat = await browser.windows.get(previous);
        await browser.windows.update(chat.id, chat.state === "minimized"
          ? { state: "normal", focused: true } : { focused: true });
        return;
      } catch {
        // The user closed the old chat window.
      }
    }
    const owner = await browser.windows.get(windowId);
    const width = 460;
    const chat = await browser.windows.create({
      url: browser.runtime.getURL(`chat.html?window=${windowId}`),
      type: "popup", width, height: 720,
      left: owner.left + Math.max(0, owner.width - width - 16),
      top: owner.top + 44
    });
    await browser.storage.session.set({ [key]: chat.id });
  } finally {
    opening.delete(windowId);
  }
}

export function startPlatform() {
  listenForDebugLogRequests();
  browser.action.onClicked.addListener(tab => {
    openChat(tab).catch(console.error);
  });
  browser.windows.onRemoved.addListener(windowId => {
    browser.storage.session.remove(chatWindowKey(windowId)).catch(console.error);
  });
}
