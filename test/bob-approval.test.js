const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");

// The approval window (app/controls/review.js) with a fake Electron: enough to show it and answer it.
function load() {
  const ipcMain = new EventEmitter();
  const panels = [];
  const image = {
    getSize: () => ({ width: 100, height: 100 }),
    crop: () => image,
    resize: () => image,
    toDataURL: () => "data:image/png;base64,AA==",
    isEmpty: () => false,
  };
  class BrowserWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = new EventEmitter();
      this.webContents.mainFrame = {};
      this.webContents.send = () => {};
      this.webContents.setWindowOpenHandler = () => {};
      panels.push(this);
    }
    loadFile() {
      return Promise.resolve();
    }
    setContentProtection() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    setBounds() {}
    getBounds() {
      return { x: 0, y: 0, width: 300, height: 200 };
    }
    showInactive() {}
    isDestroyed() {
      return false;
    }
    destroy() {}
  }
  const electron = {
    BrowserWindow,
    ipcMain,
    globalShortcut: { register: () => true, unregister() {} },
    screen: {
      getPrimaryDisplay: () => ({
        workArea: { x: 0, y: 0, width: 1000, height: 800 },
      }),
    },
    nativeImage: { createFromDataURL: () => image },
  };
  const file = path.join(__dirname, "../app/controls/review.js");
  const real = createRequire(file);
  const mod = { exports: {} };
  compileFunction(readFileSync(file, "utf8"), [
    "require",
    "module",
    "exports",
    "__dirname",
  ])(
    (name) => (name === "electron" ? electron : real(name)),
    mod,
    mod.exports,
    path.dirname(file),
  );
  return { approve: mod.exports.approve, ipcMain, panels };
}

// Jon's first approval in Bob.app, 12/17: "TypeError: listen is not a function at IpcMainImpl.painted". With no
// local speech server, main passed listen: false, and optional chaining calls false.
test("an approval that can't hear a spoken answer still shows, and a click answers it", async () => {
  for (const listen of [false, undefined]) {
    const { approve, ipcMain, panels } = load();
    const proposal = {
      step: { action: "click", x: 500, y: 500, effect: "send" },
      frame: "data:image/png;base64,AA==",
      signal: new AbortController().signal,
      kind: "send",
    };
    const answer = approve(proposal, (s) => s, { listen, globalKeys: false });
    await new Promise((r) => setImmediate(r));
    const [panel] = panels;
    const from = {
      sender: panel.webContents,
      senderFrame: panel.webContents.mainFrame,
    };
    assert.doesNotThrow(() => ipcMain.emit("opensky:painted", from, 180));
    ipcMain.emit("opensky:review", from, false);
    assert.equal(await answer, false);
  }
});
