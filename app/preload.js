const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("sky", {
  on: (name, fn) => {
    if (["ui", "mark", "clear", "press"].includes(name))
      ipc.on(name, (_, ...args) => fn(...args));
  },
  send: (name, ...args) => {
    if (
      [
        "resize",
        "stop",
        "hide",
        "result",
        "audio",
        "command",
        "next",
        "warm",
        "peer",
      ].includes(name)
    )
      ipc.send(name, ...args);
  },
  invoke: (name, ...args) => {
    if (
      [
        "voice",
        "offer",
        "useBob",
        "settings",
        "set",
        "connect",
        "models",
        "permissions",
        "testAccess",
        "shortcut",
        "startAtLogin",
        "checkUpdates",
        "openLink",
        "openSetup",
      ].includes(name)
    )
      return ipc.invoke(name, ...args);
  },
});
