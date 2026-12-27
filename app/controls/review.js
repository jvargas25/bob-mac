const path = require("node:path");
const {
  BrowserWindow,
  ipcMain,
  globalShortcut,
  screen,
  nativeImage,
} = require("electron");
const { question } = require("./question");
const { samePatch, sameShapes, sameAgain } = require("./patch");
const { SIZE, gray, share, turned, without, under } = require("../calm");

// Compare the same patch of the proposed and current view. This catches a
// moving target even when the app offers no usable accessibility metadata.
function region(frame, step, marker) {
  const image = nativeImage.createFromDataURL(frame);
  const { width, height } = image.getSize();
  if (!width || !height) throw Error("Cannot check the current screen.");
  if (!step.action.includes("click")) return image;
  const w = Math.min(240, width),
    h = Math.min(108, height);
  const x = Math.min(
    width - w,
    Math.max(0, Math.round((step.x * width) / 1000 - w / 2)),
  );
  const y = Math.min(
    height - h,
    Math.max(0, Math.round((step.y * height) / 1000 - h / 2)),
  );
  if (marker) {
    marker.x = Math.min(width - 1, Math.round((step.x * width) / 1000)) - x;
    marker.y = Math.min(height - 1, Math.round((step.y * height) / 1000)) - y;
    Object.assign(marker, { across: width, down: height });
  }
  return image.crop({ x, y, width: w, height: h });
}
// Two pictures of the same page? A clock or a button that shrank doesn't matter; a new page, a dialog or a menu does.
// typed: the fields he typed in since.
function samePage(old, current, typed) {
  if (!old || !current) return false;
  if (old === current) return true;
  const small = (url) =>
    gray(
      nativeImage
        .createFromDataURL(url)
        .resize({ width: SIZE.w, height: SIZE.h, quality: "good" })
        .toBitmap(),
    );
  const was = small(old);
  const now = small(current);
  return !turned(was, without(was, now, typed)) && !under(was, now, typed);
}
// The same around this place, whatever moves elsewhere (an ad, pictures still loading): most of the width, so a list row
// that moved shows, and a fifth of the height.
const NEAR = 0.03;
function sameNear(old, current, step) {
  if (!old || !current || step?.x == null) return false;
  if (old === current) return true;
  const band = (url) => {
    const image = nativeImage.createFromDataURL(url);
    const { width, height } = image.getSize();
    const [w, h] = [Math.round(width * 0.7), Math.round(height * 0.2)];
    const at = (v, all, size) =>
      Math.max(
        0,
        Math.min(all - size, Math.round((v * all) / 1000 - size / 2)),
      );
    return gray(
      image
        .crop({
          x: at(step.x, width, w),
          y: at(step.y, height, h),
          width: w,
          height: h,
        })
        .resize({ width: SIZE.w, height: SIZE.h, quality: "good" })
        .toBitmap(),
    );
  };
  return share(band(old), band(current)) < NEAR;
}
// Nearly every bit of it looks different: it went dark, or light. Another page keeps most of its background.
function recolored(old, current) {
  if (!old || !current || old === current) return false;
  const small = (url) =>
    gray(
      nativeImage
        .createFromDataURL(url)
        .resize({ width: SIZE.w, height: SIZE.h, quality: "good" })
        .toBitmap(),
    );
  return share(small(old), small(current)) > 0.6;
}
// Did anything change right under the pointer, a tick or a dot? Both pictures must show the pointer in the same place.
function sameSpot(old, current, step) {
  if (!old || !current || old === current) return true;
  const at = {};
  const a = region(old, step, at),
    b = region(current, step);
  const { width, height } = a.getSize();
  const size = b.getSize();
  if (size.width !== width || size.height !== height) return true;
  return samePatch(a.toBitmap(), b.toBitmap(), width, [], { at, side: 22 });
}
// The pointer's places (0 to 1000 across the screen) in the pictures; shapes: a control that only changed color passes.
function patchMatches(old, current, step, { pointers = [], shapes } = {}) {
  if (!old || !current) return false;
  if (old === current) return !nativeImage.createFromDataURL(old).isEmpty();
  const at = {};
  const a = region(old, step, at),
    b = region(current, step);
  const size = a.getSize(),
    other = b.getSize();
  if (size.width !== other.width || size.height !== other.height) return false;
  const first = a.toBitmap(),
    second = b.toBitmap();
  if (!first.length || first.length !== second.length) return false;
  const click = Number.isFinite(at.x);
  const spots = click
    ? pointers.map((p) => ({
        x: at.x + ((p.x - step.x) * at.across) / 1000,
        y: at.y + ((p.y - step.y) * at.down) / 1000,
      }))
    : [];
  return (
    samePatch(first, second, size.width, spots) ||
    (!!shapes &&
      click &&
      (shapes === "again"
        ? sameAgain(first, second, size.width, at, spots)
        : sameShapes(first, second, size.width, at, spots, {
            nearby: shapes === "close",
          })))
  );
}

let pending,
  counter = 0;
const shortcut = "CommandOrControl+Shift+Enter";
const width = 352;
const wait = 24000;
// A click that was already on its way shouldn't answer a new question.
const settle = 400;

function pictureOf(step, frame, item) {
  if (step.action.includes("click")) {
    const marker = {};
    const picture = region(frame, step, marker).toDataURL();
    // Ring the whole control when its size is known.
    if (item) {
      const size = nativeImage.createFromDataURL(frame).getSize();
      marker.w = (item.w * size.width) / 1000 || 0;
      marker.h = (item.h * size.height) / 1000 || 0;
    }
    return { picture, marker };
  }
  if (step.action !== "copy_region") return {};
  const image = region(frame, step),
    size = image.getSize();
  const picture = image
    .crop({
      x: Math.floor((size.width * step.x) / 1000),
      y: Math.floor((size.height * step.y) / 1000),
      width: Math.max(1, Math.floor((size.width * step.w) / 1000)),
      height: Math.max(1, Math.floor((size.height * step.h) / 1000)),
    })
    .resize(
      size.width * step.w > size.height * step.h
        ? { width: 320 }
        : { height: 180 },
    )
    .toDataURL();
  return { picture };
}

function approve(
  proposal,
  tr,
  {
    locale = "en",
    display,
    anchor,
    globalKeys = true,
    listen,
    onShortcut,
    onVisible,
    onEnd,
    onStop,
  } = {},
) {
  const { step, frame, signal } = proposal;
  if (signal.aborted || pending) return Promise.resolve(false);
  const mac = process.platform === "darwin";
  const words = question(proposal, tr, {
    voice: !!listen,
    keys: globalKeys ? (mac ? "⌘ ⇧ Return" : "Ctrl + Shift + Enter") : "",
  });
  const { picture, marker } = pictureOf(step, frame, proposal.item);
  return new Promise((resolve) => {
    const { workArea } = display || screen.getPrimaryDisplay();
    const { x, y, height } = workArea;
    // Drop down from the bar, so the question looks like part of it.
    const center = anchor?.center ?? x + workArea.width / 2;
    const top = anchor?.top ?? y + 7;
    const panel = new BrowserWindow({
      focusable: false,
      frame: false,
      transparent: true,
      resizable: false,
      hasShadow: mac,
      show: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      width,
      height: 200,
      x: Math.round(
        Math.max(x, Math.min(center - width / 2, x + workArea.width - width)),
      ),
      y: Math.round(top),
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        // The hidden panel must decode the preview before it can be shown.
        backgroundThrottling: false,
        preload: path.join(__dirname, "review-preload.js"),
      },
    });
    let registered = false,
      ready = 0,
      read = false,
      voice;
    const trusted = (event) =>
      !panel.isDestroyed() &&
      event.sender === panel.webContents &&
      event.senderFrame === panel.webContents.mainFrame;
    const respond = (event, answer) => {
      if (!trusted(event)) return;
      if (answer === "stop") {
        finish(false, "stop");
        onStop?.();
      } else if (answer !== true) finish(false, "no");
      else if (read && performance.now() - ready >= settle)
        finish(true, "allow");
    };
    const reached = (event) => {
      if (trusted(event)) read = true;
    };
    const painted = (event, size) => {
      if (!trusted(event) || ready || pending !== panel) return;
      const tall = Math.min(
        height - 24,
        Math.max(120, Number.isFinite(size) ? Math.ceil(size) : 200),
      );
      panel.setBounds({
        ...panel.getBounds(),
        width,
        height: tall,
        y: Math.round(Math.max(y, Math.min(top, y + height - tall))),
      });
      onVisible?.(true);
      panel.showInactive();
      ready = performance.now();
      registered =
        globalKeys &&
        globalShortcut.register(shortcut, () => {
          if (pending !== panel || signal.aborted || !read) return;
          onShortcut?.();
          finish(true, "allow");
        });
      // Start after the question is on screen. Only a whole “Allow” counts,
      // and paying, deleting and running commands can’t be allowed this way.
      voice = (typeof listen === "function" ? listen : undefined)?.({
        words: { yes: words.yes, no: words.no },
        answer: (yes) => {
          if (pending !== panel) return;
          if (!yes) finish(false, "no");
          else if (words.spoken && read) finish(true, "allow");
        },
        level: (value) =>
          panel.isDestroyed() || panel.webContents.send("level", value),
      });
    };
    const finish = (answer = false, why = "gone") => {
      if (pending !== panel) return;
      pending = null;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      ipcMain.off("opensky:review", respond);
      ipcMain.off("opensky:painted", painted);
      ipcMain.off("opensky:read", reached);
      if (registered) globalShortcut.unregister(shortcut);
      voice?.close();
      if (!panel.isDestroyed()) panel.destroy();
      if (ready) onVisible?.(false);
      const allowed = answer && !!ready && !signal.aborted;
      onEnd?.(allowed ? "allow" : why, words);
      resolve(allowed);
    };
    const cancel = () => finish(false);
    pending = panel;
    counter++;
    const timer = setTimeout(() => finish(false, "timeout"), wait);
    signal.addEventListener("abort", cancel, { once: true });
    ipcMain.on("opensky:review", respond);
    ipcMain.on("opensky:painted", painted);
    ipcMain.on("opensky:read", reached);
    panel.webContents.once("preload-error", cancel);
    panel.on("closed", cancel);
    panel.webContents.once("render-process-gone", cancel);
    panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    panel.webContents.on("will-navigate", (e) => e.preventDefault());
    panel.setContentProtection(true);
    panel.setAlwaysOnTop(true, "floating");
    panel.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    panel
      .loadFile(path.join(__dirname, "review.html"))
      .then(() => {
        if (pending !== panel) return;
        panel.webContents.send("proposal", {
          ...words,
          locale,
          picture,
          marker,
          platform: process.platform,
          waiting: tr("Waiting for you"),
          stop: tr("Stop"),
          scroll: tr("Scroll to the end first"),
        });
      })
      .catch(cancel);
  });
}
module.exports = {
  approve,
  patchMatches,
  sameSpot,
  samePage,
  sameNear,
  recolored,
  reviewing: () => !!pending,
  reviewCount: () => counter,
};
