// The store package replaces this module with the standard Thunderbird API implementation.
export const isStoreBuild = false;
export const startPlatform = () => {};
export const dismissChat = windowId => browser.quailOverlay.toggle(windowId);
export const getThread = (messageId, includeHeaderIds) => browser.quailOverlay.getThread(messageId, includeHeaderIds);

export async function openSettings(windowId) {
  await browser.quailOverlay.toggle(windowId, false);
  try {
    await browser.runtime.openOptionsPage();
  } catch (error) {
    await browser.quailOverlay.toggle(windowId, true);
    throw error;
  }
}

export const debugLogStorage = {
  append: text => browser.quailOverlay.appendLog(text),
  read: limit => browser.quailOverlay.readLog(limit),
  clear: () => browser.quailOverlay.clearLog(),
  reveal: () => browser.quailOverlay.revealLog(),
  info: () => browser.quailOverlay.getLogInfo()
};
