const { ExtensionCommon } = ChromeUtils.importESModule("resource://gre/modules/ExtensionCommon.sys.mjs");
const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
const { ExtensionSupport } = ChromeUtils.importESModule("resource:///modules/ExtensionSupport.sys.mjs");
const { FileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");

// The optional debug log is one file in the local profile folder: <local profile>/thunderquail/thunderquail-debug.jsonl.
// When it passes LOG_LIMIT it moves to thunderquail-debug.1.jsonl, replacing the previous copy.
const LOG_DIRECTORY = "thunderquail";
const LOG_NAME = "thunderquail-debug.jsonl";
const LOG_ROTATED = "thunderquail-debug.1.jsonl";
const LOG_LIMIT = 5 * 1024 * 1024;
const LOG_WRITE_LIMIT = 1024 * 1024;

function logLocation() {
  const directory = Services.dirsvc.get("ProfLD", Ci.nsIFile);
  directory.append(LOG_DIRECTORY);
  const file = directory.clone();
  file.append(LOG_NAME);
  return { directory, file };
}

function appendToLog(text) {
  if (typeof text !== "string" || text.length > LOG_WRITE_LIMIT) {
    throw new Error("The log entry is too large.");
  }
  const { directory, file } = logLocation();
  if (!directory.exists()) directory.create(Ci.nsIFile.DIRECTORY_TYPE, 0o755);
  if (file.exists() && file.fileSize > LOG_LIMIT) {
    const rotated = directory.clone();
    rotated.append(LOG_ROTATED);
    if (rotated.exists()) rotated.remove(false);
    // moveTo changes the object it is called on, so move a copy and keep `file` pointing at the log.
    file.clone().moveTo(null, LOG_ROTATED);
  }
  const stream = FileUtils.openFileOutputStream(file, FileUtils.MODE_WRONLY | FileUtils.MODE_CREATE | FileUtils.MODE_APPEND);
  const converter = Cc["@mozilla.org/intl/converter-output-stream;1"].createInstance(Ci.nsIConverterOutputStream);
  converter.init(stream, "UTF-8");
  try {
    converter.writeString(text);
  } finally {
    converter.close();
  }
}

function readFromLog(maxBytes) {
  const { file } = logLocation();
  if (!file.exists()) return "";
  const input = Cc["@mozilla.org/network/file-input-stream;1"].createInstance(Ci.nsIFileInputStream);
  input.init(file, FileUtils.MODE_RDONLY, 0, 0);
  try {
    const size = file.fileSize;
    const start = Math.max(0, size - Math.max(1, maxBytes));
    if (start) input.QueryInterface(Ci.nsISeekableStream).seek(Ci.nsISeekableStream.NS_SEEK_SET, start);
    // A tail can begin inside a multi-byte character, so undecodable bytes become replacement characters.
    const converter = Cc["@mozilla.org/intl/converter-input-stream;1"].createInstance(Ci.nsIConverterInputStream);
    converter.init(input, "UTF-8", 0, Ci.nsIConverterInputStream.DEFAULT_REPLACEMENT_CHARACTER);
    const parts = [];
    const chunk = {};
    while (converter.readString(0xffffffff, chunk) !== 0) parts.push(chunk.value);
    const text = parts.join("");
    // The tail starts in the middle of a line, so drop that partial line.
    return start ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    input.close();
  }
}

function clearLog() {
  const { directory, file } = logLocation();
  const rotated = directory.clone();
  rotated.append(LOG_ROTATED);
  for (const item of [file, rotated]) if (item.exists()) item.remove(false);
}

const MAIL_WINDOW = "chrome://messenger/content/messenger.xhtml";
const HTML = "http://www.w3.org/1999/xhtml";
const DEFAULT_SIZE = { width: 400, height: 610 };
const SIZE_PREFERENCE = "extensions.thunderquail.overlaySize";
const PANEL_BOTTOM = 30;

function savedSize() {
  try {
    const { width, height } = JSON.parse(Services.prefs.getStringPref(SIZE_PREFERENCE, "null"));
    if (Number.isFinite(width) && width >= 280 && Number.isFinite(height) && height >= 300) {
      return { width, height };
    }
  } catch {
    // New or invalid preferences use the default panel size.
  }
  return { ...DEFAULT_SIZE };
}

this.quailOverlay = class extends ExtensionCommon.ExtensionAPI {
  onStartup() {
    this.windows = new Map();
    this.listener = `${this.extension.id}-overlay`;
    ExtensionSupport.registerWindowListener(this.listener, {
      chromeURLs: [MAIL_WINDOW],
      onLoadWindow: window => this.mount(window),
      onUnloadWindow: window => this.unmount(window)
    });
  }

  mount(window) {
    if (this.windows.has(window)) {
      return;
    }
    const extension = this.extension;
    const doc = window.document;
    const element = name => doc.createElementNS(HTML, name);
    const host = element("div");
    host.id = "thunderquail-overlay";
    host.style.cssText = `position:fixed;right:16px;bottom:${PANEL_BOTTOM}px;z-index:2147483647;color-scheme:light dark;-moz-window-dragging:no-drag;`;

    const launcher = element("button");
    launcher.setAttribute("aria-label", "Open ThunderQuail");
    launcher.title = "Open ThunderQuail";
    launcher.setAttribute("aria-expanded", "false");
    launcher.setAttribute("aria-controls", "thunderquail-panel");
    launcher.style.cssText = "appearance:none;box-sizing:border-box;display:grid;place-items:center;background:#155e63;color:white;border:1px solid #2c7a7b;border-radius:50%;width:46px;height:46px;min-width:0;min-height:0;padding:0;cursor:pointer;box-shadow:0 3px 14px #0003;";
    const icon = element("img");
    icon.src = extension.baseURI.resolve("overlay/quail.svg");
    icon.alt = "";
    icon.style.transform = "scaleX(-1)";
    icon.width = 28;
    icon.height = 28;
    launcher.append(icon);

    const panel = element("section");
    panel.id = "thunderquail-panel";
    panel.hidden = true;
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", "ThunderQuail assistant");
    panel.style.cssText = "position:relative;box-sizing:border-box;background:Canvas;color:CanvasText;border:1px solid GrayText;border-radius:14px;overflow:hidden;box-shadow:0 6px 28px #0005;";

    const bar = element("header");
    bar.style.cssText = "position:relative;z-index:1;height:40px;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;padding:0 12px 0 23px;background:#155e63;color:white;font:600 14px system-ui;";
    const title = element("span");
    title.textContent = "ThunderQuail";
    const controls = element("div");
    controls.style.cssText = "display:flex;align-items:center;gap:1px;";
    const button = (glyph, label) => {
      const node = element("button");
      node.textContent = glyph;
      node.title = label;
      node.setAttribute("aria-label", label);
      node.style.cssText = "appearance:none;box-sizing:border-box;color:white;background:transparent;border:0;width:29px;height:29px;min-width:0;min-height:0;cursor:pointer;font:600 17px system-ui;padding:0;";
      return node;
    };
    const minimize = button("−", "Minimize ThunderQuail");
    const maximize = button("□", "Maximize ThunderQuail");
    const reset = button("↺", "Restore default size");
    controls.append(minimize, maximize, reset);
    bar.append(title, controls);
    const resize = element("div");
    resize.title = "Drag to resize";
    resize.style.cssText = "position:absolute;z-index:2;left:0;top:0;width:22px;height:32px;cursor:nwse-resize;touch-action:none;-moz-window-dragging:no-drag;background:linear-gradient(135deg,transparent 20%,#fff9 21%,#fff9 29%,transparent 30%,transparent 43%,#fff9 44%,#fff9 52%,transparent 53%) 5px 6px / 13px 13px no-repeat;";
    panel.append(bar, resize);
    host.append(panel, launcher);
    doc.documentElement.append(host);

    let size = savedSize();
    let maximized = false;
    let frame;
    let drag;
    // The toolbox contains Thunderbird's draggable title bar and tab strip. Its height changes when tabs open or close.
    const toolbox = doc.getElementById("navigation-toolbox");
    let topInset;
    const updateTopInset = () => {
      topInset = Math.max(50, Math.ceil(toolbox?.getBoundingClientRect().bottom ?? 0) + 8);
      host.style.setProperty("--thunderquail-top-inset", `${topInset}px`);
    };
    const toolboxObserver = new window.ResizeObserver(updateTopInset);
    if (toolbox) toolboxObserver.observe(toolbox);
    updateTopInset();
    const availableHeight = `max(0px, calc(100vh - var(--thunderquail-top-inset) - ${PANEL_BOTTOM}px))`;
    const applySize = () => {
      panel.style.width = maximized ? "calc(100vw - 32px)" : `min(${size.width}px, calc(100vw - 32px))`;
      panel.style.height = maximized ? availableHeight : `min(${size.height}px, ${availableHeight})`;
      const title = maximized ? "Restore previous size" : "Maximize ThunderQuail";
      maximize.textContent = maximized ? "❐" : "□";
      maximize.title = title;
      maximize.setAttribute("aria-label", title);
      resize.hidden = maximized;
    };
    const saveSize = () => Services.prefs.setStringPref(SIZE_PREFERENCE, JSON.stringify(size));
    const finishDrag = () => {
      if (!drag) return;
      const { id, listeners } = drag;
      drag = undefined;
      listeners.abort();
      if (resize.hasPointerCapture(id)) resize.releasePointerCapture(id);
      if (frame) frame.style.pointerEvents = "";
      saveSize();
    };
    maximize.addEventListener("click", () => {
      finishDrag();
      maximized = !maximized;
      applySize();
    });
    reset.addEventListener("click", () => {
      finishDrag();
      maximized = false;
      size = { ...DEFAULT_SIZE };
      saveSize();
      applySize();
    });
    const moveDrag = event => {
      if (drag?.id !== event.pointerId) return;
      if (!(event.buttons & 1)) {
        finishDrag();
        return;
      }
      size = {
        width: Math.round(Math.max(280, Math.min(window.innerWidth - 32, drag.width + drag.x - event.clientX))),
        height: Math.round(Math.max(300, Math.min(window.innerHeight - topInset - PANEL_BOTTOM,
          drag.height + drag.y - event.clientY)))
      };
      applySize();
    };
    resize.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      finishDrag();
      const { width, height } = panel.getBoundingClientRect();
      const listeners = new window.AbortController();
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, width, height, listeners };
      const options = { capture: true, signal: listeners.signal };
      const end = event => {
        if (event.pointerId === drag?.id) finishDrag();
      };
      window.addEventListener("pointermove", moveDrag, options);
      window.addEventListener("pointerup", end, options);
      window.addEventListener("pointercancel", end, options);
      window.addEventListener("blur", finishDrag, { signal: listeners.signal });
      resize.addEventListener("lostpointercapture", end, options);
      // Keep the embedded remote browser from taking mouse input during a resize.
      if (frame) frame.style.pointerEvents = "none";
      resize.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    applySize();

    const setVisible = opening => {
      if (opening === !panel.hidden) return;
      finishDrag();
      launcher.setAttribute("aria-expanded", String(opening));
      panel.hidden = !opening;
      launcher.style.display = opening ? "none" : "grid";
      if (!opening) {
        launcher.focus();
        return;
      }
      if (!frame) {
        frame = doc.createXULElement("browser");
        frame.setAttribute("type", "content");
        frame.setAttribute("nodefaultsrc", "true");
        frame.setAttribute("disableglobalhistory", "true");
        frame.setAttribute("messagemanagergroup", "webext-browsers");
        frame.setAttribute("selectmenulist", "ContentSelectDropdown");
        frame.setAttribute("autocompletepopup", "PopupAutoComplete");
        frame.setAttribute("initialBrowsingContextGroupId", extension.policy.browsingContextGroupId);
        frame.setAttribute("webextension-view-type", "popup");
        if (extension.remote) {
          frame.setAttribute("remote", "true");
          frame.setAttribute("remoteType", extension.remoteType);
        }
        frame.style.cssText = "position:absolute;display:block;top:40px;left:0;width:100%;height:calc(100% - 40px);border:0;";
        panel.append(frame);
        ExtensionParent.apiManager.emit("extension-browser-inserted", frame);
        const windowId = extension.windowManager.getWrapper(window).id;
        const url = extension.baseURI.resolve(`chat.html?window=${windowId}`);
        frame.loadURI(Services.io.newURI(url), { triggeringPrincipal: extension.principal });
      }
      minimize.focus();
    };
    const toggle = () => setVisible(panel.hidden);
    launcher.addEventListener("click", toggle);
    minimize.addEventListener("click", toggle);
    host.addEventListener("keydown", event => {
      if (event.key === "Escape" && !panel.hidden) {
        toggle();
      }
    });
    this.windows.set(window, { host, toggle, setVisible, finishDrag, toolboxObserver });
  }

  unmount(window) {
    const overlay = this.windows.get(window);
    overlay?.finishDrag();
    overlay?.toolboxObserver.disconnect();
    overlay?.host.remove();
    this.windows.delete(window);
  }

  onShutdown(isAppShutdown) {
    if (!isAppShutdown && this.windows) {
      ExtensionSupport.unregisterWindowListener(this.listener);
      for (const window of this.windows.keys()) {
        this.unmount(window);
      }
      Services.obs.notifyObservers(null, "startupcache-invalidate");
    }
  }

  getAPI(context) {
    return {
      quailOverlay: {
        appendLog: async text => appendToLog(text),
        readLog: async maxBytes => readFromLog(maxBytes),
        clearLog: async () => clearLog(),
        revealLog: async () => {
          const { directory, file } = logLocation();
          const target = file.exists() ? file : directory;
          if (target.exists()) target.reveal();
        },
        getLogInfo: async () => {
          const { file } = logLocation();
          return { path: file.path, size: file.exists() ? file.fileSize : 0 };
        },
        getThread: async (messageId, includeHeaderIds) => {
          const manager = context.extension.messageManager;
          const header = manager.get(messageId);
          const thread = header?.folder?.msgDatabase?.getThreadContainingMsgHdr(header);
          const total = thread?.numChildren ?? 1;
          const ids = new Set([messageId]);
          const first = Math.max(0, total - 23);
          const headerIds = [];
          for (let index = includeHeaderIds ? 0 : first; thread && index < total; index++) {
            const child = thread.getChildHdrAt(index);
            if (includeHeaderIds && child?.messageId) headerIds.push(child.messageId);
            if (index < first) continue;
            const id = child && manager.convert(child)?.id;
            if (Number.isInteger(id)) ids.add(id);
          }
          return { ids: [...ids], total, ...(includeHeaderIds && { headerIds }) };
        },
        toggle: async (windowId, visible) => {
          const window = this.extension.windowManager.get(windowId, context).window;
          const overlay = this.windows?.get(window);
          if (typeof visible === "boolean") {
            overlay?.setVisible(visible);
          } else {
            overlay?.toggle();
          }
        }
      }
    };
  }
};
