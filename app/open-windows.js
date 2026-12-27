// What's open on his Mac: the apps, their windows and which is in front, so an app that's there gets used instead of a new page
// of its site. macOS's own list of windows, asked for with each job. A window's title can be private, so it goes only where the
// picture of his screen goes, to the hands, and into no log.
const fs = require("node:fs");
const APPS = 14;
const TITLES = 4;
const clean = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
// Not something he opened.
const SYSTEM =
  /^(?:window server|dock|control cent(?:er|re)|notification cent(?:er|re)|spotlight|systemuiserver|wallpaper|loginwindow|screenshot|textinputmenuagent|universalcontrol|bob|opensky|electron)$/i;

// From raw windows, front first: [{id, app, title, layer, onScreen, width, height}] → [{app, titles, windows, onScreen}].
// windows: how many of them are on the screen (two can have the same title, or none).
function tidy(windows) {
  const apps = new Map();
  const counted = new Set();
  for (const w of windows) {
    const app = clean(w.app);
    if (!app || SYSTEM.test(app) || w.layer) continue;
    const title = clean(w.title);
    // Helpers keep little nameless windows out of sight.
    if (!title && (!w.onScreen || w.width < 100 || w.height < 100)) continue;
    const entry = apps.get(app) ?? {
      app,
      titles: [],
      windows: 0,
      onScreen: false,
    };
    entry.onScreen ||= !!w.onScreen;
    // The list has what's on the screen twice.
    if (w.onScreen && w.width >= 100 && w.height >= 100 && !counted.has(w.id)) {
      if (w.id) counted.add(w.id);
      entry.windows++;
    }
    if (title && title !== app && !entry.titles.includes(title))
      entry.titles.push(title);
    apps.set(app, entry);
  }
  const list = [...apps.values()];
  // On the screen first, in their order there; then what's minimized or on another desktop.
  return [
    ...list.filter((a) => a.onScreen),
    ...list.filter((a) => !a.onScreen),
  ].slice(0, APPS);
}
// Whose window is at this place (points on the main screen), from the front: its process, or 0 when that isn't known, or something
// lies over it that isn't a window (an open menu). mine: Bob's own process; his bar and his cursor let clicks through or move away.
function ownerAt(windows, { x, y }, mine) {
  for (const w of windows) {
    if (!w.onScreen || w.pid === mine) continue;
    if (x < w.x || y < w.y || x >= w.x + w.width || y >= w.y + w.height)
      continue;
    // The Dock and the menu bar keep a layer over the whole screen.
    if (SYSTEM.test(clean(w.app))) continue;
    return w.layer ? 0 : w.pid;
  }
  return 0;
}
// For the hands, in one line.
function openNow(list) {
  if (!list?.length) return "";
  const one = (a, i) => {
    const titles = a.titles.slice(0, TITLES).map((t) => `“${t}”`);
    const more = a.titles.length - TITLES;
    const about = [
      i === 0 && a.onScreen ? "in front" : a.onScreen ? "" : "out of sight",
      a.windows > 1 ? `${a.windows} windows here` : "",
    ].filter(Boolean);
    return `${a.app}${about.length ? ` (${about.join(", ")})` : ""}${titles.length ? `: ${titles.join(", ")}${more > 0 ? ` and ${more} more` : ""}` : ""}`;
  };
  return `Open on his Mac now, front first: ${list.map(one).join("; ")}.`;
}

// Sites with an app of the same name: claude.ai is Claude, app.slack.com is Slack.
const NAMES = {
  "chatgpt.com": "ChatGPT",
  "chat.openai.com": "ChatGPT",
  "web.whatsapp.com": "WhatsApp",
  "web.telegram.org": "Telegram",
  "teams.microsoft.com": "Microsoft Teams",
  "teams.live.com": "Microsoft Teams",
  "outlook.office.com": "Microsoft Outlook",
  "outlook.live.com": "Microsoft Outlook",
  "app.zoom.us": "zoom.us",
  "messages.google.com": "",
};
const word = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
// The open app that this address belongs to, if there is one. Never a browser.
function appFor(url, list) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
  const parts = host.split(".");
  const known = Object.hasOwn(NAMES, host) ? NAMES[host] : null;
  if (known === "") return "";
  const name = word(known ?? parts.at(-2) ?? "");
  if (name.length < 3) return "";
  return (list || []).find((a) => word(a.app) === name)?.app ?? "";
}

let read = null;
// The first call on a Mac leaves a mark until it has worked. Found at a later start, it took the app down then: never again.
let mark = null;
function tryOnce(file) {
  mark = file;
}
function firstTime(call) {
  if (!mark) return call();
  const file = mark;
  mark = null;
  if (fs.existsSync(file)) throw Error("It went wrong before.");
  fs.writeFileSync(file, "");
  const out = call();
  fs.rmSync(file, { force: true });
  return out;
}
function mac() {
  const ffi = require("koffi");
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const listing = lib.func(
    "void *CGWindowListCopyWindowInfo(uint32_t, uint32_t)",
  );
  const count = lib.func("long CFArrayGetCount(void *)");
  const at = lib.func("void *CFArrayGetValueAtIndex(void *, long)");
  const value = lib.func("void *CFDictionaryGetValue(void *, void *)");
  const release = lib.func("void CFRelease(void *)");
  const type = lib.func("unsigned long CFGetTypeID(void *)");
  const stringType = lib.func("unsigned long CFStringGetTypeID(void)")();
  const numberType = lib.func("unsigned long CFNumberGetTypeID(void)")();
  const booleanType = lib.func("unsigned long CFBooleanGetTypeID(void)")();
  const makeString = lib.func(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const getString = lib.func(
    "bool CFStringGetCString(void *, void *, long, uint32_t)",
  );
  const getNumber = lib.func("bool CFNumberGetValue(void *, long, void *)");
  const isTrue = lib.func("bool CFBooleanGetValue(void *)");
  const rect = lib.func(
    "bool CGRectMakeWithDictionaryRepresentation(void *, void *)",
  );
  const utf8 = 0x08000100;
  // These names are their own text, so they needn't be looked up in the library.
  const keys = Object.fromEntries(
    [
      "kCGWindowNumber",
      "kCGWindowOwnerPID",
      "kCGWindowOwnerName",
      "kCGWindowName",
      "kCGWindowLayer",
      "kCGWindowIsOnscreen",
      "kCGWindowBounds",
    ].map((k) => [k, makeString(null, k, utf8)]),
  );
  const text = (ref) => {
    if (!ref || type(ref) !== stringType) return "";
    const buf = Buffer.alloc(1024);
    return getString(ref, buf, buf.length, utf8)
      ? buf.toString("utf8", 0, buf.indexOf(0))
      : "";
  };
  const number = (ref) => {
    if (!ref || type(ref) !== numberType) return 0;
    const buf = Buffer.alloc(8);
    // kCFNumberSInt32Type
    return getNumber(ref, 3, buf) ? buf.readInt32LE(0) : 0;
  };
  const window = (info) => {
    const size = new Float64Array(4);
    const bounds = value(info, keys.kCGWindowBounds);
    if (bounds) rect(bounds, size);
    const shown = value(info, keys.kCGWindowIsOnscreen);
    return {
      id: number(value(info, keys.kCGWindowNumber)),
      pid: number(value(info, keys.kCGWindowOwnerPID)),
      x: size[0],
      y: size[1],
      app: text(value(info, keys.kCGWindowOwnerName)),
      title: text(value(info, keys.kCGWindowName)),
      layer: number(value(info, keys.kCGWindowLayer)),
      onScreen: !!shown && type(shown) === booleanType && isTrue(shown),
      width: size[2],
      height: size[3],
    };
  };
  const windows = (which) => {
    const all = listing(which, 0);
    if (!all) return [];
    try {
      return Array.from({ length: Math.min(count(all), 400) }, (_, i) =>
        window(at(all, i)),
      );
    } finally {
      release(all);
    }
  };
  // Without the desktop's own parts (16). What's on the screen (1) comes front first; then all the rest.
  return () => [...windows(17), ...windows(16)];
}
// What's open, or [] when it can't be known (then Bob works from the picture, as before).
function whatsOpen(platform = process.platform, make = mac) {
  if (platform !== "darwin") return [];
  try {
    return tidy(firstTime(() => (read ??= make())()));
  } catch {
    read = () => [];
    return [];
  }
}
// The process whose window is at this place, or 0.
function whoseAt(place, mine = process.pid, platform = process.platform) {
  if (platform !== "darwin") return 0;
  try {
    return ownerAt(
      firstTime(() => (read ??= mac())()),
      place,
      mine,
    );
  } catch {
    return 0;
  }
}
module.exports = {
  whoseAt,
  ownerAt,
  whatsOpen,
  tryOnce,
  tidy,
  openNow,
  appFor,
};
