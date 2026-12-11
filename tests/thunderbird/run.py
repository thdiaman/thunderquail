"""Checks the privileged parts of the extension in a REAL Thunderbird, using a throwaway profile and Marionette.

Usage: python tests/thunderbird/run.py     (THUNDERBIRD=<path to thunderbird.exe> if it is installed elsewhere)

1. Runs the debug-log file code from extension/overlay/implementation.js: appending, UTF-8, tail reads,
   rotation at 5 MB, the entry size limit, and clearing.
2. Temporarily installs the whole extension and checks that it loads: manifest, background script, permissions
   and the Experiment API schema.
3. Resizes the overlay in a window with multiple tabs and checks that its grab handle stays below the toolbar.
4. Opens the compose assistant from the toolbar and checks that it has a resizable window.

It never touches your own Thunderbird profile. Do not run it while you need the port 2828 for something else.
"""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
EXTENSION = REPO / "extension"
THUNDERBIRD = os.environ.get("THUNDERBIRD") or next((str(path) for path in (
    Path(r"C:\Program Files\Mozilla Thunderbird\thunderbird.exe"),
    Path(r"C:\Program Files (x86)\Mozilla Thunderbird\thunderbird.exe")) if path.is_file()), "thunderbird")

source = (EXTENSION / "overlay" / "implementation.js").read_text(encoding="utf-8")
start = source.index("const { FileUtils } = ChromeUtils.importESModule")
end = source.index("\n}\n", source.index("function clearLog()")) + 3
LOG_CODE = "const Cc = Components.classes, Ci = Components.interfaces;\n" + source[start:end]

LOG_TEST = LOG_CODE + r"""
const results = {};
const dir = logLocation().directory;
results.path = logLocation().file.path;
appendToLog('{"n":1,"text":"héllo ✓"}' + String.fromCharCode(10));
appendToLog('{"n":2}' + String.fromCharCode(10));
appendToLog('{"n":3}' + String.fromCharCode(10));
results.fullRead = readFromLog(1024 * 1024);
results.tailRead = readFromLog(20);
const chunk = "x".repeat(900 * 1024) + String.fromCharCode(10);
for (let index = 0; index < 7; index++) appendToLog(chunk);
const rotated = dir.clone();
rotated.append(LOG_ROTATED);
results.rotatedSize = rotated.exists() ? rotated.fileSize : 0;
results.currentSize = logLocation().file.exists() ? logLocation().file.fileSize : 0;
try { appendToLog("y".repeat(LOG_WRITE_LIMIT + 1)); results.tooLarge = ""; } catch (error) { results.tooLarge = error.message; }
clearLog();
results.afterClear = [logLocation().file.exists(), rotated.exists()];
return results;
"""

LOAD_TEST = r"""
const policy = WebExtensionPolicy.getByID("thunderquail@thunderquail.local");
if (!policy) return { loaded: false };
return { loaded: true, version: policy.extension.version, permissions: [...policy.permissions],
  backgroundState: policy.extension.backgroundState, hasBackground: !!policy.extension.manifest.background };
"""

RESIZE_TEST = r"""
const win = Services.wm.getMostRecentWindow("mail:3pane");
const { document: doc, windowUtils } = win;
const host = doc.getElementById("thunderquail-overlay");
const panel = doc.getElementById("thunderquail-panel");
const toolbox = doc.getElementById("navigation-toolbox");
const grip = panel.querySelector("[title='Drag to resize']");
const top = () => panel.getBoundingClientRect().top;
const above = () => toolbox.getBoundingClientRect().bottom;
const drag = delta => {
  const bounds = grip.getBoundingClientRect();
  const x = bounds.left + bounds.width / 2;
  const y = bounds.top + 6;
  windowUtils.sendMouseEvent("mousemove", x, y, 0, 0, 0);
  windowUtils.sendMouseEvent("mousedown", x, y, 0, 1, 0);
  windowUtils.sendMouseEvent("mousemove", x, y + delta, 0, 0, 0);
  windowUtils.sendMouseEvent("mouseup", x, y + delta, 0, 1, 0);
  return top();
};
const resizeStyle = win.getComputedStyle(grip).getPropertyValue("-moz-window-dragging");
const restored = top();
const smaller = drag(90);
const extended = drag(-1000);
const secondDrag = drag(70);
const maximize = panel.querySelector("[aria-label='Maximize ThunderQuail']");
maximize.click();
const maximized = top();
maximize.click();
return { toolbarBottom: above(), restored, smaller, extended, secondDrag, maximized, afterRestore: top(),
  resizeStyle, hostStyle: win.getComputedStyle(host).getPropertyValue("-moz-window-dragging") };
"""

COMPOSE_ASSISTANT = r"""
const browser = [...Services.wm.getEnumerator(null)].flatMap(win => [...win.document.querySelectorAll("browser")])
  .find(item => /\/compose\.html\?tab=\d+/.test(item.currentURI?.spec));
if (!browser) return null;
const { width, height } = browser.getBoundingClientRect();
return { width, height, standalone: browser.ownerDocument.documentURI.endsWith("/extensionPopup.xhtml") };
"""


class Marionette:
    def __init__(self):
        self.sock = None
        self.counter = 0
        for _ in range(120):
            try:
                self.sock = socket.create_connection(("127.0.0.1", 2828), timeout=2)
                break
            except OSError:
                time.sleep(0.5)
        if self.sock is None:
            raise SystemExit("Could not connect to Thunderbird's Marionette port 2828.")
        self.sock.settimeout(60)
        self.receive()

    def receive(self):
        data = b""
        while b":" not in data:
            data += self.sock.recv(1)
        length, _, rest = data.partition(b":")
        while len(rest) < int(length):
            rest += self.sock.recv(int(length) - len(rest))
        return json.loads(rest.decode("utf-8"))

    def command(self, name, params):
        self.counter += 1
        body = json.dumps([0, self.counter, name, params]).encode("utf-8")
        self.sock.sendall(str(len(body)).encode() + b":" + body)
        while True:
            message = self.receive()
            if isinstance(message, list) and message[1] == self.counter:
                return message[2] or message[3]

    def run(self, script):
        reply = self.command("WebDriver:ExecuteScript", {"script": script, "args": []})
        if "error" in reply:
            raise SystemExit(f"Script failed: {reply['message']}")
        return reply["value"]


def launch(prefs=""):
    profile = Path(tempfile.mkdtemp(prefix="tq-tb-"))
    (profile / "user.js").write_text(
        'user_pref("xpinstall.signatures.required", false);\nuser_pref("extensions.experiments.enabled", true);\n'
        'user_pref("extensions.autoDisableScopes", 0);\nuser_pref("datareporting.policy.dataSubmissionEnabled", false);\n'
        'user_pref("app.update.enabled", false);\n' + prefs, encoding="utf-8")
    process = subprocess.Popen([THUNDERBIRD, "-profile", str(profile), "-no-remote", "-headless", "-marionette",
                                "-remote-allow-system-access"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return process


def stop(process):
    subprocess.run(["taskkill", "/T", "/F", "/PID", str(process.pid)], capture_output=True)


failures = []


def check(label, ok, detail=""):
    print(f"  {'ok  ' if ok else 'FAIL'} {label}{' :: ' + str(detail) if detail and not ok else ''}")
    if not ok:
        failures.append(label)


process = launch()
try:
    client = Marionette()
    client.command("WebDriver:NewSession", {"capabilities": {}})
    client.command("Marionette:SetContext", {"value": "chrome"})

    print("[log file code]")
    result = client.run(LOG_TEST)
    check("lives in the local profile folder with the agreed name",
          result["path"].replace("\\", "/").endswith("/thunderquail/thunderquail-debug.jsonl"), result["path"])
    check("appends and reads back UTF-8", result["fullRead"] == '{"n":1,"text":"héllo ✓"}\n{"n":2}\n{"n":3}\n', result["fullRead"])
    check("a tail starts at a whole line", result["tailRead"] == '{"n":2}\n{"n":3}\n', result["tailRead"])
    check("rotates past 5 MB and keeps the old log", result["rotatedSize"] > 5 * 1024 * 1024, result["rotatedSize"])
    check("keeps writing to the main file after rotating", 900 * 1024 < result["currentSize"] < 1024 * 1024, result["currentSize"])
    check("rejects an oversized entry", "too large" in result["tooLarge"], result["tooLarge"])
    check("clear removes both files", result["afterClear"] == [False, False], result["afterClear"])

    print("[whole extension]")
    client.run("""
Services.prefs.setStringPref("extensions.thunderquail.overlaySize", JSON.stringify({width: 400, height: 2000}));
return true;
""")
    installed = client.command("Addon:Install", {"path": str(EXTENSION), "temporary": True})
    check("installs as a temporary add-on", installed.get("value") == "thunderquail@thunderquail.local", installed)
    time.sleep(6)
    info = client.run(LOAD_TEST)
    check("loaded", info["loaded"], info)
    if info["loaded"]:
        manifest = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))
        check("version matches the manifest", info["version"] == manifest["version"], info["version"])
        check("background script is running", info["hasBackground"] and info["backgroundState"] == "running", info)
        check("alarms permission granted", "alarms" in info["permissions"], info["permissions"])
        check("messagesUpdate permission granted (marking mail as read)", "messagesUpdate" in info["permissions"], info["permissions"])

        print("[overlay resize]")
        client.run("""
const doc = Services.wm.getMostRecentWindow("mail:3pane").document;
doc.getElementById("thunderquail-overlay").querySelector("button").click();
doc.getElementById("tabmail").openTab("contentTab", {url: "about:blank", background: true});
return true;
""")
        time.sleep(0.5)
        resize = client.run(RESIZE_TEST)
        boundary = resize["toolbarBottom"]
        check("the large saved size, dragged size and maximized size stay below the toolbar",
              all(resize[key] >= boundary + 7 for key in ("restored", "extended", "maximized")), resize)
        check("the handle resizes the panel again after reaching its top limit",
              resize["smaller"] > resize["restored"] + 60 and resize["secondDrag"] > resize["extended"] + 50, resize)
        check("restoring from maximized keeps the previous size", abs(resize["afterRestore"] - resize["secondDrag"]) <= 1, resize)
        check("the overlay and handle are excluded from window dragging",
              resize["resizeStyle"] == resize["hostStyle"] == "no-drag", resize)

        print("[compose assistant]")
        client.run("""
const { classes: Cc, interfaces: Ci } = Components;
const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
const identity = MailServices.accounts.createIdentity();
identity.email = "demo@example.com";
const params = Cc["@mozilla.org/messengercompose/composeparams;1"].createInstance(Ci.nsIMsgComposeParams);
params.type = Ci.nsIMsgCompType.New;
params.format = Ci.nsIMsgCompFormat.PlainText;
params.identity = identity;
params.composeFields = Cc["@mozilla.org/messengercompose/composefields;1"].createInstance(Ci.nsIMsgCompFields);
Services.ww.openWindow(null, "chrome://messenger/content/messengercompose/messengercompose.xhtml",
  "_blank", "all,chrome,dialog=no,status,toolbar", params);
return true;
""")
        for _ in range(20):
            clicked = client.run("""
const win = Services.wm.getMostRecentWindow("msgcompose");
const button = win?.document.getElementById("thunderquail_thunderquail_local-composeAction-toolbarbutton");
if (!button) return false;
button.click();
return true;
""")
            if clicked:
                break
            time.sleep(0.25)
        check("compose toolbar has a ThunderQuail button", clicked)
        if clicked:
            for _ in range(20):
                assistant = client.run(COMPOSE_ASSISTANT)
                if assistant and assistant["standalone"] and assistant["width"] >= 300 and assistant["height"] >= 100:
                    break
                time.sleep(0.25)
            check("compose toolbar opens a visible standalone window",
                  assistant and assistant["standalone"] and assistant["width"] >= 300 and assistant["height"] >= 100, assistant)
            if assistant and assistant["standalone"]:
                client.run('Services.wm.getMostRecentWindow("mail:extensionPopup").resizeBy(100, 50); return true;')
                for _ in range(20):
                    resized = client.run(COMPOSE_ASSISTANT)
                    if resized and resized["width"] > assistant["width"] + 50:
                        break
                    time.sleep(0.25)
                check("the assistant window and its content resize together",
                      resized and resized["width"] > assistant["width"] + 50, resized)
finally:
    stop(process)

print("FAILURES:", len(failures))
sys.exit(1 if failures else 0)
