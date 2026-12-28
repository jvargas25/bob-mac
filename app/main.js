const {
  app,
  BrowserWindow,
  globalShortcut,
  Notification,
  ipcMain,
  screen,
  desktopCapturer,
  session,
  systemPreferences,
  safeStorage,
  clipboard,
  ClipboardItem,
  nativeImage,
  powerMonitor,
  shell,
} = require("electron");
// The request must survive failed session detection. Exit before registering
// provider handlers or loading saved auto-listen preferences on any fallback.
const waylandOnly = process.env.OPENSKY_WAYLAND_LOCAL === "1";
const linux = process.platform === "linux";
const driver = linux ? require("./linux").linux() : require("./native");
const { wayland } = driver;
if (waylandOnly && !wayland) {
  console.error(
    "OPENSKY_WAYLAND_LOCAL requires a niri or Sway Wayland session.",
  );
  return app.exit(1);
}

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const {
  languageCatalog,
  languageCode,
  languageInstructions,
  whisperLanguage,
} = require("./languages");
const { LocalCommands, folders, programs, validate } = require("./commands");
const { windowsApps, openWindowsApp } = require("./windows-apps");
const Live = require("./realtime");
// Bob on the Mac (this fork): his dashboard is the brain, this app Bob's body
// at the desk.
const BobLive = require("./bob-live");
const { BobAstra } = require("./bob-astra");
const { BobDuo } = require("./bob-duo");
const { Hands, pickAstra } = require("./astra");
const { pair: pairDashboard, BobLink, dashboardUrl } = require("./bob");
const { whyNot, sayWhetherHere } = require("./handoffs");
const { BobCursor } = require("./bob-cursor");
const { OwnEscape } = require("./own-escape");
const { rested, borrow, near } = require("./beside");
const { whatsOpen, whoseAt, openNow, tryOnce } = require("./open-windows");
const { bringForward } = require("./forward");
const { LastEnd } = require("./last-end");
const { BobUpdates, readBuild } = require("./bob-update");
const { Gemini } = require("./gemini");
const LocalVision = require("./local-vision");
const MiniCPM = require("./minicpm");
const { Vercel, CustomGateway, gatewayModels } = require("./vercel");
const { DeepSeek, deepseekModels } = require("./deepseek");
const {
  ready,
  discover,
  transcribe,
  endpoint,
  usePackagedWhisper,
  WhisperUnavailable,
} = require("./local-services");
const { WhisperServer } = require("./whisper");
const { Subscription, Server } = require("./codex");
const { OpenRouter, OpenRouterText, catalog } = require("./openrouter");
const { OpenAI, Google } = require("./openai");
const { TrustedRouter, trustedRouterModels } = require("./trustedrouter");
const {
  takeProviderEnvironment,
  availableKey,
  modelSettings,
  credentials,
  readKey,
  saveConfig,
  codexModels,
  liveModels,
  slots,
} = require("./providers");
const { setOption, useBob, askMode } = require("./options");
const { checkKey, inspectServer } = require("./connections");
const { trouble, unanswered, unsure } = require("./trouble");
const { serviceName, isLive } = require("./ai");
const { Hotkey, labels } = require("./hotkey");
const { useConnectorFolder, installConnector } = require("./connector");
const codex = require("./codex");
const { OnDevice } = require("./on-device");
const { Setup } = require("./setup-window");
const { Presence } = require("./presence");
const { normalizeBaseUrl } = require("./gateway-url");
const { Updates } = require("./updates");
const { permissions, requestMicrophone, OldAccess } = require("./permissions");
const { compact, BarBounds } = require("./bar-bounds");
const { Visibility, watchActiveWindow } = require("./visibility");
const { Guard, needsReview } = require("./controls/guard");
const { Answer } = require("./controls/answer");
const { frontApp, appOf } = require("./controls/front");
const { Numbers, numberCommand } = require("./controls/numbers");
const { platformAccess } = require("./controls/platform");
const { pointTarget } = require("./controls/map");
const {
  closeLabelWorker,
  findPhrase,
  readWords,
  warmWords,
} = require("./pointing");
const { named: costly } = require("./controls/cost");
const { isWorkflow, managesWorkflows, workflow } = require("./workflows");
const {
  approve,
  patchMatches,
  sameSpot,
  samePage,
  sameNear,
  recolored,
  reviewing,
  reviewCount,
} = require("./controls/review");
const { patience } = require("./calm");
const ahead = require("./ahead");
const { paste } = require("./paste");
const { readPage } = require("./read-page");
const { hisBrowser, runMac } = require("./mac-actions");
const { portalDisplay, portalSource } = require("./gnome");
const { Login, LOGIN_FLAG } = require("./login");
const {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  typeWindowsText,
} = require("./input-guard");
const { language, translate } = require("./i18n");
let locale = "en";
const tr = (text, values) => translate(locale, text, values);
let visibility;
const provider = () =>
  config.provider || availableKey(config, providerEnv) || "chatgpt";
// This fork starts by pairing with his dashboard (Bob becomes the connection); macOS asks for each access when it's first
// needed.
const firstPairing = () => !config.provider && !config.bobSecret;
let auth;
async function account(login) {
  auth?.close("Sign-in cancelled.");
  const client = (auth = new Server());
  try {
    const list = async () =>
      codexModels((await client.request("model/list")).data);
    if (await client.account()) return await list();
    if (!login) return [];
    const { authUrl, loginId } = await client.request("account/login/start", {
      type: "chatgpt",
    });
    const url = new URL(authUrl);
    if (url.origin !== "https://auth.openai.com")
      throw Error("Unexpected sign-in location.");
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Sign-in timed out. Try again.")),
        180000,
      );
      client.onError = (message) => {
        clearTimeout(timer);
        reject(Error(message));
      };
      client.onEvent = ({ method, params }) => {
        if (method !== "account/login/completed" || params.loginId !== loginId)
          return;
        clearTimeout(timer);
        if (params.success) resolve(true);
        else reject(Error("Sign-in was cancelled."));
      };
      shell.openExternal(authUrl).catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    return await list();
  } finally {
    client.close();
    if (auth === client) auth = null;
  }
}
const localOnlyMessage = "Try scroll, screenshot, open or label.";
function setupHandler(name, fn) {
  if (!waylandOnly) ipcMain.handle(name, fn);
}
const shortcuts = new LocalCommands();
// Keep overlay bounds and input transparency under XWayland. Hyprland handles
// actual input and capture, including native Wayland clients.
// GNOME does the same through its desktop portal.
const compositor = Boolean(driver.hypr || driver.gnome);
if (compositor) app.commandLine.appendSwitch("ozone-platform", "x11");
// Electron selects Wayland or X11 before running this file. Let the GNOME
// relaunch pass the original environment to Opensky itself, once.
const relaunch =
  driver.gnome &&
  !process.argv.includes("--stop") &&
  !process.argv.some((arg) => arg.startsWith("--ozone-platform="));
const providerEnv = relaunch ? {} : takeProviderEnvironment(process.env);
const mac = process.platform === "darwin";
let bar,
  overlay,
  presence,
  setup,
  hotkey,
  onDevice,
  live,
  voice = false,
  busy = false,
  epoch = 0,
  previous,
  escapeTime = 0,
  escapeTimer,
  idleTimer,
  clearMarks,
  stopActiveWatch;
// A custom port means someone runs their own speech server.
let whisper = null;
const packagedPrograms = (name) =>
  app.isPackaged
    ? path.join(process.resourcesPath, name)
    : path.join(
        __dirname,
        "../vendor",
        name,
        (mac ? "mac" : "win") + "-" + process.arch,
      );
const localWhisper = () => !!whisper && !whisper.incomplete;
// Bob with Astra on: Astra hears him, acts and answers in Bob's voice, with Bob's card and tools (app/bob-astra.js). Off:
// Bob's voice model talks and hands screen work to Astra. Bob's quick engine (app/bob-duo.js) comes before Astra when it's
// on. Never on by default.
const duo = () => config.duo === true;
const astraWheel = () =>
  !duo() && config.astra === true && config.astraWheel !== false;
function packagedWhisper() {
  if (linux || process.env.OPENSKY_WHISPER_PORT) return;
  const server = new WhisperServer(packagedPrograms("whisper"));
  server.incomplete = !server.available();
  // From source, people may not have built it. An installed app always has it.
  if (server.incomplete && !app.isPackaged) return;
  whisper = server;
  usePackagedWhisper(server);
}
let config = {},
  configPath,
  shortcut,
  barReady = false,
  startedAtLogin = false;
const ui = (name, data) =>
  bar && !bar.isDestroyed() && bar.webContents.send("ui", name, data);
// What the menu says while something happens.
let doingNow = "";
const status = (text) => {
  doingNow = text;
  ui("status", text);
};
// Show how a request ended: “done”, “reply”, “paused”, “missed” or “notice”.
function end(kind, data) {
  ui("end", {
    kind,
    ...(kind === "notice" ? { notice: data } : { text: data }),
  });
  // The practice in setup moves on when a request has worked.
  setup?.ended(kind);
}
// Messages reach us translated. Keep the original to tell what went wrong.
const originals = new Map();
const trace = (text, values) => {
  const out = tr(text, values);
  if (originals.size > 200) originals.clear();
  originals.set(out, text);
  return out;
};
// The request as it was typed or heard, so nobody has to repeat it.
let request = "",
  acted = false;
function problem(message) {
  const original = originals.get(message) || message;
  if (original === "Action cancelled") {
    if (!answered || answered.why === "stop") return;
    return end("notice", unanswered(answered.why, answered.effect, tr));
  }
  if (original === "Paused · You took control")
    return end("paused", tr("Paused. You took over."));
  // There is nothing to carry on, set up or switch to in local-only mode.
  if (waylandOnly)
    return end("notice", {
      title: tr(
        original.startsWith("Paused · ") ? "Paused" : "That didn’t work",
      ),
      text: original.startsWith("Paused · ")
        ? tr(message).replace(/^[^·]+· /, "")
        : tr(message),
      right: { label: tr("OK"), act: "dismiss" },
    });
  if (original.startsWith("Paused · ") || original === "Cancelled")
    return end("notice", {
      title: tr("Paused"),
      text: tr(message).replace(/^[^·]+· /, ""),
      left: { label: tr("Stop"), act: "dismiss" },
      right: { label: tr("Carry on"), act: "carry" },
    });
  end(
    "notice",
    trouble(message, {
      original,
      connection: provider(),
      platform: process.platform,
      tr,
    }),
  );
}
const primary = () => screen.getPrimaryDisplay();
// On GNOME the person picks which display to share.
const shared = () => {
  if (!driver.gnome) return primary();
  const display = portalDisplay(screen.getAllDisplays(), driver.portal.bounds);
  if (!display) throw Error("Can't verify the display selected in GNOME.");
  return display;
};
const apiKey = () => readKey(provider(), config, safeStorage, providerEnv);
// Bob's own cursor: on the Mac, with the quick engine, unless it's switched off (Preferences → Voice).
const bobCursor = new BobCursor({
  on: () =>
    (mac || !!process.env.BOB_CURSOR) &&
    config.provider === "bob" &&
    !!config.duo &&
    config.bobCursor !== false,
  // He comes out of the bar.
  start: () => {
    if (!bar || bar.isDestroyed()) return null;
    const b = bar.getBounds();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  },
  make: (file, size) => {
    const win = windowFor(file, {
      ...size,
      focusable: false,
      // It may go anywhere, also over the menu bar.
      enableLargerThanScreen: true,
      ...(mac ? { type: "panel" } : {}),
    });
    win.setAlwaysOnTop(true, "screen-saver");
    win.setIgnoreMouseEvents(true);
    return win;
  },
});
// A step's place (0 to 1000 across the main display) in points.
function onDisplay(s) {
  const b = primary().bounds;
  const at = (v, from, size) =>
    from + Math.min(size - 1, Math.round((v * size) / 1000));
  return { x: at(s.x, b.x, b.width), y: at(s.y, b.y, b.height) };
}
const guard = new Guard({
  access: platformAccess(),
  bounds: () => {
    if (
      compositor ||
      (mac && !systemPreferences.isTrustedAccessibilityClient(false))
    )
      return null;
    const display = primary();
    if (mac) return display.bounds;
    if (linux && display.scaleFactor !== 1) return null;
    return linux
      ? display.bounds
      : screen.dipToScreenRect(null, display.bounds);
  },
  showLabel: mark,
  read: () => media("frame"),
  pointer: () => {
    if (compositor) return null;
    const b = primary().bounds;
    const at = (p) => ({
      x: ((p.x - b.x) * 1000) / b.width,
      y: ((p.y - b.y) * 1000) / b.height,
    });
    return {
      ...at(screen.getCursorScreenPoint()),
      bob: bobCursor.shown ? at(bobCursor.at) : null,
    };
  },
  pointAt: async (step) => {
    await bobCursor.to(onDisplay(step));
    return bobCursor.shown;
  },
  flourish: () => bobCursor.busy(),
  front: frontApp,
  approve: async (proposal) => {
    let keyboard = false;
    const spoken = await canHearAnswer(proposal.signal);
    const allowed = await approve(proposal, tr, {
      locale,
      display: shared(),
      anchor: driver.gnome ? undefined : layout.anchor(),
      globalKeys: !driver.gnome,
      // Undefined, not false, when spoken answers can't be heard (Bob.app has no local Whisper).
      listen: spoken ? listenForAnswer : undefined,
      onEnd: (why, question) => {
        answered = { why, question, effect: proposal.kind };
      },
      onStop: () => stop(),
      onVisible: (visible) => {
        ui("review", visible);
        live?.reviewing?.(visible);
        visibility.review(visible);
      },
      onShortcut: () => {
        keyboard = true;
      },
    });
    if (allowed && keyboard && driver.waitForApprovalRelease) {
      const origin = screen.getCursorScreenPoint();
      const window = driver.active();
      await driver.waitForApprovalRelease({
        signal: proposal.signal,
        interrupted: () =>
          bar.isDestroyed() ||
          bar.isFocused() ||
          !window ||
          driver.active() !== window ||
          movedDuringAction(
            config.pointerMode,
            origin,
            screen.getCursorScreenPoint(),
          ),
      });
    }
    // The click on Allow belongs to the review. Subsequent input still pauses.
    if (allowed && driver.gnome && !proposal.signal.aborted)
      await driver.reviewed();
    return allowed;
  },
  reviewMode,
  trusted: () => config.provider === "bob" && reviewMode() === "never",
  vouch: async (what) => (await live?.vouch?.(what)) !== false,
  patchMatches,
  sameSpot,
  samePage,
  sameNear,
  recolored,
});
// People who set up an earlier version keep the questions they chose then.
function reviewMode() {
  return askMode(config);
}
// The answer to a question is always recognized on this computer. Without a
// speech server here, people click or use the keys. It never goes to an AI.
let answer, answered;
async function canHearAnswer(signal) {
  if (!voice || !whisperLanguage(config.language)) return false;
  return Promise.race([
    ready("whisper", fetch, signal).then(
      () => true,
      () => false,
    ),
    delay(600).then(() => false),
  ]);
}
function listenForAnswer({ words, answer: reply, level }) {
  const language = languageCode(config.language);
  const heard = new Answer({
    rate: live?.rate || 24000,
    words,
    level,
    answer: reply,
    transcribe: (audio, signal) =>
      transcribe(audio, fetch, signal, language, tr),
  });
  answer = heard;
  return {
    close() {
      heard.close();
      if (answer === heard) answer = null;
    },
  };
}
const numbers = new Numbers({
  guard,
  size: () => primary().bounds,
  show: (points) => mark({ action: "numbers", points }),
  hide: clearOverlay,
  click: (step) => act([step]),
  expire: () => {
    if (!busy && !voice) globalShortcut.unregister("Escape");
    if (!busy) end("note", tr("Numbers hidden."));
  },
});
let numberedEpoch;
async function navigate(command) {
  shortcuts.reset();
  if (command === "show" && voice && !live?.speech?.recognize)
    return tr("Stop live sharing before showing numbers.");
  const token = (numberedEpoch = epoch);
  try {
    if (command === "show" || Number.isInteger(command)) visibility.park();
    return tr(await numbers.run(command));
  } finally {
    if (numberedEpoch === token) numberedEpoch = undefined;
  }
}
const permissionState = () =>
  permissions(
    process.platform,
    systemPreferences,
    driver.hypr,
    undefined,
    undefined,
    driver.gnome,
  );
const login = new Login({ app });
const updates = new Updates({
  tr,
  app,
  shell,
  Notification,
  busy: () => busy || voice,
  beforeRestart: () => stop(),
  // The bar asks, so the answer is one of its two buttons.
  ask: async ({ title, text, action }) => {
    await show();
    confirmUpdate?.(false);
    return new Promise((resolve) => {
      confirmUpdate = resolve;
      end("notice", {
        title,
        text,
        ...(action && { left: { label: tr("Later"), act: "dismiss" } }),
        right: action
          ? { label: action, act: "update" }
          : { label: tr("OK"), act: "dismiss" },
      });
    });
  },
  progress: (text, percent) => {
    updateProgress = text;
    if (percent !== undefined)
      ui("update", { title: text, text: tr("You can keep working."), percent });
    refreshSettings();
  },
});
let updateProgress = "";
// Bob.app (scripts/bob-app.sh) updates himself from the folder he was built from (app/bob-update.js), never from
// Opensky's releases, which would put plain Opensky in his place.
const bobBuild = app.isPackaged
  ? readBuild(path.join(process.resourcesPath, "bob-build.json"))
  : null;
let bobUpdates = null;
function startBobUpdates() {
  bobUpdates = new BobUpdates({
    build: bobBuild,
    logFile: path.join(app.getPath("logs"), "update.log"),
    // Never while he's talking, working, asking or being set up. A connection kept warm since the bar opened isn't
    // use. In front of him, only when he asked for it.
    idle: (asked) =>
      (asked || !bar || bar.isDestroyed() || !bar.isFocused()) &&
      !busy &&
      !voice &&
      !reviewing() &&
      !setup?.active &&
      !astraSetup &&
      !pairing,
    quit: () => app.quit(),
    log: bobLog,
    failed: (message) => {
      if (Notification.isSupported())
        new Notification({
          title: tr("Bob couldn’t update"),
          body: message,
        }).show();
    },
    progress: (text) => {
      updateProgress = tr(text);
      refreshSettings();
    },
  });
  bobUpdates.schedule(config.bobUpdates !== false);
}
// How an update went, in the dashboard's log too.
function bobLog(line) {
  try {
    const token = readKey("bob", config, safeStorage, providerEnv);
    if (token) return new BobLink({ url: config.bobUrl, token }).log(line);
  } catch {
    // Not paired: the update log on the Mac has it.
  }
}
// Name GitHub before the first daily check. The bar shows this only when it
// has nothing else to say, so it comes back until someone answers.
function tellAboutUpdates() {
  if (waylandOnly || bobBuild || !config.onboarded || setup?.active) return;
  if (!updates.shouldTell(config.automaticUpdates)) return;
  ui("offer", {
    title: tr("Opensky checks for updates"),
    text: tr(
      "Once a day, it asks GitHub if there’s a new version. GitHub sees your internet address, but nothing you say or do.",
    ),
    left: { label: tr("Turn off"), act: "daily:off" },
    right: { label: tr("Keep on"), act: "daily:on" },
  });
}
async function checkForUpdates() {
  if (bobUpdates) return void (await bobUpdates.check(true));
  await updates.check();
}
function write(next) {
  fs.writeFileSync(configPath, JSON.stringify(next), { mode: 0o600 });
  config = next;
  try {
    listenForHandoffs();
  } catch {
    // No key to read: no line to the dashboard, and nothing to say about it here.
  }
}
// The text of a setting's window never decides more than that setting.
function change(name, value) {
  // Astra goes on only once ChatGPT is signed in and offers it.
  if (name === "astra" && value === true) {
    setOption(config, name, value);
    setupAstra();
    return settings();
  }
  const next = setOption(config, name, value);
  if (name === "astra" && !value) {
    astraHands?.close();
    astraHands = null;
  }
  // Sharing names is a choice for the current AI. Voice off means off.
  if (name === "voice" && !value) next.autoListen = false;
  if (name === "autoListen" && value && config.voice === false)
    throw Error("Turn on Voice first.");
  write(next);
  if (name === "automaticUpdates" && !bobBuild) updates.schedule(value);
  if (name === "bobUpdates") bobUpdates?.schedule(value);
  if (name === "show") applyPresence();
  // These shape a session, so the next request starts a new one.
  if (
    [
      "language",
      "preferences",
      "speed",
      "localVoice",
      "voice",
      "astra",
      "astraWheel",
      "duo",
    ].includes(name)
  )
    stop();
  refreshSettings();
  return settings();
}
// Astra: Bob keeps talking and hands screen work to GPT-6.3 Astra through ChatGPT. Turning it on gets ChatGPT's connector if
// it's missing and signs in once; the newest Astra and its fastest tier are picked again for each conversation
// (app/astra.js).
let astraSetup = null,
  astraSignIn = false,
  astraHands = null;
function setupAstra() {
  if (astraSetup) return astraSetup;
  // Set before show() runs, so the bar doesn't offer what's already being set up.
  astraSetup = Promise.resolve()
    .then(async () => {
      await show();
      end("notice", {
        title: tr("Setting up Astra"),
        text: tr("If your browser opens, sign in with ChatGPT there."),
        right: { label: tr("OK"), act: "dismiss" },
      });
      try {
        codex.command();
      } catch {
        await installConnector({ progress: () => {} }).catch(() => {
          throw Error(
            tr(
              "The ChatGPT connector couldn’t be downloaded. Check your internet connection.",
            ),
          );
        });
      }
      const pick = pickAstra(await account(true));
      if (!pick)
        throw Error(tr("This ChatGPT account doesn’t offer GPT-6.3 Astra."));
      astraSignIn = false;
      write({ ...config, astra: true });
      stop();
      refreshSettings();
      end("notice", {
        title: tr("Astra is ready"),
        text: tr("Bob now hands screen work to {model}.", {
          model: pick.tier ? `${pick.model} (${pick.tier})` : pick.model,
        }),
        right: { label: tr("OK"), act: "dismiss" },
      });
    })
    .catch((error) => {
      refreshSettings();
      end("notice", {
        title: tr("Astra isn’t set up"),
        text: error.message,
        right: { label: tr("OK"), act: "dismiss" },
      });
    })
    .finally(() => {
      astraSetup = null;
    });
  return astraSetup;
}
// Offered once Bob is paired, and again when ChatGPT needs signing in. The bar shows it only when it has
// nothing else to say.
function offerAstra() {
  if (waylandOnly || provider() !== "bob" || !config.bobSecret || astraSetup)
    return;
  if (config.astra === undefined)
    ui("offer", {
      title: tr("Let Astra work your screen?"),
      text: tr(
        "Bob keeps talking and hands clicks and typing to GPT-6.3 Astra, on ChatGPT’s fastest tier. It uses your ChatGPT plan; you sign in once.",
      ),
      left: { label: tr("Not now"), act: "astra:off" },
      right: { label: tr("Set up"), act: "astra:on" },
    });
  else if (config.astra === true && astraSignIn)
    ui("offer", {
      title: tr("Astra needs ChatGPT"),
      text: tr("Sign in with ChatGPT so Astra can work your screen."),
      left: { label: tr("Not now"), act: "dismiss" },
      right: { label: tr("Sign in"), act: "astra:on" },
    });
}
function settings() {
  if (waylandOnly)
    return {
      wayland: true,
      locale,
      platform: process.platform,
      language: languageCode(config.language),
      languages: languageCatalog(),
    };
  // A broken autostart path must not stop the rest of Settings from loading.
  const loginStatus = login.status();
  const connection = provider();
  return {
    version: app.getVersion(),
    packaged: app.isPackaged,
    automaticUpdates: config.automaticUpdates === true,
    // A Bob.app that updates himself: which build, and whether he does.
    bob: bobBuild
      ? {
          commit: bobBuild.commit.slice(0, 7),
          updates: config.bobUpdates !== false,
        }
      : null,
    updateProgress,
    provider: connection,
    configured: configured(),
    model: modelSettings(config, providerEnv)[connection] || chosen,
    models: modelSettings(config, providerEnv),
    locale,
    credentials: credentials(config, providerEnv),
    customBaseUrl: config.customBaseUrl || "",
    // Who turns speech into text: this computer or the AI itself.
    hears: hearsDirectly() ? "ai" : "here",
    language: languageCode(config.language),
    languages: languageCatalog(),
    preferences: config.preferences || "",
    slow: !!config.slow,
    reviewMode: reviewMode(),
    shareControls: config.shareControls === true,
    // Only these desktops can name their buttons.
    controlNames: !driver.hypr && !driver.gnome,
    pointerMode: pointerMode(config.pointerMode),
    speed: config.speed || "",
    shortcut,
    shortcutKeys: labels(shortcut),
    shortcutFixed: !!driver.gnome,
    show: config.show || "both",
    startAtLogin: loginStatus.enabled,
    startAtLoginAvailable: loginStatus.available,
    startAtLoginError: loginStatus.error,
    startedAtLogin,
    voice: config.voice !== false,
    autoListen: !!config.autoListen,
    quickTurns: !!config.quickTurns,
    astra: config.astra === true,
    astraWheel: config.astraWheel !== false,
    duo: duo() && connection === "bob",
    bobCursor: config.bobCursor !== false,
    // This Mac is Bob's, whichever AI is chosen now.
    paired: !!bobBuild || !!config.bobSecret,
    // Astra at the wheel hears him through this Mac's speech recognizer.
    localWhisper: localWhisper(),
    packagedVoice: !!whisper,
    onboarded: !!config.onboarded,
    setupStep: config.setupStep || "",
    platform: process.platform,
    hypr: !!driver.hypr,
    gnome: !!driver.gnome,
    permissions: permissionState(),
  };
}
function hearsDirectly() {
  const id = provider();
  if (id === "bob" && duo()) return true;
  if (id === "bob" && astraWheel()) return !localWhisper();
  return (
    isLive(id) ||
    (id === "openrouter" && !!config.routerAudio) ||
    (id === "chatgpt" && !config.localVoice)
  );
}
function refreshSettings() {
  if (waylandOnly) return;
  const data = settings();
  ui("prefs", data);
  setup?.send("prefs", data);
}
// Handlers answer only Opensky's own bar and setup window, never a frame
// inside them.
const ours = (event) =>
  setup?.owns(event) ||
  (bar &&
    !bar.isDestroyed() &&
    event.sender === bar.webContents &&
    event.senderFrame === bar.webContents.mainFrame);
function handle(name, fn) {
  setupHandler(name, (event, ...args) => {
    if (!ours(event)) throw Error("Unknown window.");
    return fn(...args);
  });
}
handle("set", change);
handle("account", (login) => account(login === true));
handle("checkUpdates", checkForUpdates);
handle("startAtLogin", (enabled) => {
  if (typeof enabled !== "boolean") throw Error("Choose on or off.");
  login.set(enabled);
  refreshSettings();
  return settings();
});
handle("openLink", (address) => {
  const url = URL.parse(address);
  if (url?.protocol !== "https:" || url.username || url.password)
    throw Error("Opensky only opens secure web addresses.");
  return shell.openExternal(url.href);
});
handle("openSetup", (step) => setup.open(step));
// Setup reports where it is. Once somebody reaches the practice, Opensky is
// ready to use, so closing the window there doesn't start it over next time.
const onboard = (next) => ({
  ...next,
  onboarded: true,
  // Bob's own rule (askMode) isn't written down, so it never becomes another AI's.
  reviewMode:
    next.reviewMode || (next.provider === "bob" ? "matters" : reviewMode()),
});
function remember(step) {
  const next = setOption(config, "setupStep", step);
  write(["practice", "ready"].includes(step) ? onboard(next) : next);
  presence?.refresh();
}
handle("setup", async (action, value) => {
  if (action === "begin") return setup.begin();
  if (action === "card") return setup.card;
  if (action === "helperKind") return setup.kind;
  if (action === "helper" && ["ctl", "scr"].includes(value))
    return setup.showHelper(value);
  if (action === "listen") {
    if (!whisperLanguage(config.language)) throw Error("Typing only.");
    await ready("whisper");
    // Loading takes a moment. Never listen once they've left that screen.
    if (setup.step !== "voice") return;
    setup.startTrial();
    bar.showInactive();
    return ui("listen");
  }
  if (action === "quiet") return setup.stopTrial();
  if (action === "showBar") return show();
  if (action === "finish") {
    const next = onboard(config);
    delete next.setupStep;
    write(next);
    setup.close();
    refreshSettings();
    // They’ve read enough for now. Mention update checks next time.
    updates.later = true;
    return show();
  }
});
// ChatGPT's own sign-in program. People who already have one keep it.
handle("connector", async () => {
  try {
    return void codex.command();
  } catch {
    let last = 0;
    await installConnector({
      progress: (done, total) => {
        if (done < total && Date.now() - last < 150) return;
        last = Date.now();
        setup.send("connector", { done, total });
      },
    }).catch((error) => {
      throw Error(
        {
          space: "There isn’t enough free space for the ChatGPT connector.",
          changed:
            "The ChatGPT connector didn’t arrive intact, so Opensky threw it away. Try again.",
        }[error.kind] ||
          "The ChatGPT connector couldn’t be downloaded. Check your internet connection.",
      );
    });
  }
});
handle("onDevice", (action) => {
  if (action === "download") onDevice.download();
  else if (action === "cancel") onDevice.cancel();
  return onDevice.state();
});
handle("shortcut", async (action, value) => {
  if (action === "record") hotkey.pause();
  else if (action === "cancel") hotkey.resume();
  else if (action === "change") {
    const result = await hotkey.change(value);
    if (result.value) {
      shortcut = result.value;
      write({ ...config, shortcut });
      refreshSettings();
    }
    return result.error ? { ...result, keys: labels(value) } : result;
  }
});
// Connect only after the service accepted the key. Until then, the AI that
// worked before stays in place.
// Back to Bob from any other AI; pairs first when this Mac isn't yet.
handle("useBob", () => {
  if (!config.bobSecret) {
    pairBob();
    return settings();
  }
  stop();
  write(useBob(config));
  refreshSettings();
  return settings();
});
handle("connect", async (choice) => {
  const { connection, model, key = "", address } = choice || {};
  if (typeof key !== "string" || typeof model !== "string")
    throw Error("Choose a model first.");
  const same = connection === provider() && config.provider;
  const prefs = {
    ...config,
    provider: connection,
    model,
    key: key.trim(),
    baseUrl: address ?? config.customBaseUrl,
    preferences: config.preferences || "",
    reviewMode: reviewMode(),
    // A new AI never inherits permission to listen or to read names.
    autoListen: same ? config.autoListen : false,
    shareControls: same ? config.shareControls : false,
  };
  // Check the form first, so a key is only ever sent to its own service.
  const next = saveConfig(config, prefs, safeStorage, providerEnv);
  const secret = readKey(connection, next, safeStorage, providerEnv);
  if (slots[connection] && connection !== "custom" && (key || !same))
    await checkKey(connection, model, secret).catch((error) => {
      throw error.text ? Error(tr(error.text, error.values)) : error;
    });
  // Speech stays here whenever Opensky brings its own speech server.
  next.routerAudio =
    connection === "openrouter" &&
    !whisper &&
    !!routerList?.find((m) => m.id === model)?.audio;
  next.onboarded = !!config.onboarded;
  const before = reviewMode();
  write(next);
  chosen = "";
  stop();
  refreshSettings();
  // “Never ask” was a choice for the AI they had. Say that it ended.
  if (next.reviewMode !== before)
    end("notice", {
      title: tr("Opensky asks again"),
      text: tr(
        "You switched AI, so it checks with you before anything that matters.",
      ),
      left: { label: tr("Change"), act: "settings", page: "ask" },
      right: { label: tr("OK"), act: "dismiss" },
    });
  return settings();
});
handle("forgetKey", () => {
  const slot = slots[provider()];
  if (!slot) return settings();
  const next = { ...config, autoListen: false };
  delete next[slot];
  write(next);
  stop();
  refreshSettings();
  return settings();
});
handle("inspectServer", (address, key) =>
  inspectServer(
    address,
    typeof key === "string" && key ? key.trim() : readSavedServerKey(address),
  ).catch((error) => {
    throw error.text ? Error(tr(error.text, error.values)) : error;
  }),
);
// A saved key belongs to one address and is never sent to another.
function readSavedServerKey(address) {
  const next = { ...config, customBaseUrl: normalizeBaseUrl(address) };
  return readKey("custom", next, safeStorage, providerEnv) || "";
}
let routerList;
// Everything the current service offers, for people who want another model.
handle("models", async () => {
  const id = provider();
  const list = {
    openrouter: async () => (routerList = await catalog()),
    trustedrouter: trustedRouterModels,
    vercel: gatewayModels,
    deepseek: async () =>
      deepseekModels(readKey("deepseek", config, safeStorage, providerEnv)),
    chatgpt: () => account(false),
    ollama: async () =>
      (await discover("ollama", fetch, false)).models.map((id) => ({ id })),
    custom: async () =>
      (
        await inspectServer(
          config.customBaseUrl,
          readSavedServerKey(config.customBaseUrl),
        )
      ).models.filter((m) => m.sees !== false),
  }[id];
  return list ? (await list()).map((m) => ({ id: m.id })) : [];
});
const openMicrophone = () =>
  shell.openExternal(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  );
const oldAccess =
  mac && app.isPackaged
    ? new OldAccess(path.join(process.resourcesPath, "../Info.plist"))
    : null;
handle("permissions", async (action) => {
  // Only for something that's off, and only after a press on its button.
  const off = { input: "allow", screen: "allow", mic: "settings" }[action];
  const cleared =
    off && oldAccess && permissionState()[action] === off
      ? await oldAccess.clear(action)
      : false;
  if (action === "input" && mac) {
    systemPreferences.isTrustedAccessibilityClient(true);
    if (!systemPreferences.isTrustedAccessibilityClient(false))
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
      );
  }
  if (action === "input" && driver.gnome) await testSharing();
  if (action === "screen" && mac)
    shell.openExternal(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    );
  // Ask with the system's own prompt. A “no” comes back as the new state.
  if (action === "askMic" && mac)
    await requestMicrophone(systemPreferences, null).catch(() => {});
  if (action === "mic" && mac)
    // With the old entry gone, macOS can ask again in its own window.
    await requestMicrophone(
      systemPreferences,
      cleared && permissionState().mic === "allow" ? null : openMicrophone,
    ).catch(() => {});
  if (action === "mic" && process.platform === "win32")
    shell.openExternal("ms-settings:privacy-microphone");
  if (action === "help" && linux)
    shell.openExternal(
      "https://github.com/saadkamal/opensky/blob/main/docs/linux.md",
    );
  return permissionState();
});
// One check for everything. The picture is measured here and then dropped.
handle("testAccess", async () => {
  if (driver.gnome) await testSharing();
  const frame = await media("frame");
  const image = nativeImage.createFromDataURL(frame);
  if (image.isEmpty()) throw Error("Opensky couldn’t see the screen.");
  if (!busy && !voice) ui("release");
  const state = permissionState();
  if (config.voice !== false && !hearsDirectly() && !linux)
    await ready("whisper");
  refreshSettings();
  return state;
});
const layout = new BarBounds();
function position(size) {
  const bounds = bar.getBounds();
  const next = layout.fit(screen, bounds, size);
  if (Object.keys(next).some((key) => next[key] !== bounds[key]))
    bar.setBounds(next);
  // macOS draws the shadow from the shape of the window's contents.
  if (mac) bar.invalidateShadow();
}
// The icon, the shortcut and a second launch all lead here.
function open() {
  if (waylandOnly || config.onboarded) return show();
  if (firstPairing()) return pairBob();
  if (setup.active) return setup.returnToWindow();
  return setup.open(config.setupStep || "welcome");
}
// What the menu says. Trouble comes first, with the way to fix it.
function presenceState() {
  const state = {
    tr,
    keys: labels(shortcut),
    busy: busy || reviewing(),
    listening: waylandOnly || config.voice === false ? undefined : voice,
    updates: !waylandOnly,
    settings: !waylandOnly,
    text: tr("Ready"),
  };
  if (waylandOnly) return state;
  const off = (text, label, id) =>
    Object.assign(state, { kind: "warn", text: tr(text), fix: { id, label } });
  const { mic, input, screen } = permissionState();
  if (reviewing())
    Object.assign(state, { kind: "warn", text: tr("Waiting for you") });
  else if (busy)
    Object.assign(state, { kind: "busy", text: doingNow || tr("Working") });
  else if (voice) Object.assign(state, { kind: "busy", text: tr("Listening") });
  else if (!config.onboarded)
    off("Setup isn’t finished", tr("Finish setup"), "setup");
  else if (config.voice !== false && ["settings", "restricted"].includes(mic)) {
    off("Microphone is off", tr("Turn on microphone"), "mic");
    state.listening = undefined;
  } else if (mac && (input !== "ready" || screen !== "ready"))
    off("Some access is off", tr("Turn on access"), "access");
  return state;
}
function applyPresence() {
  presence.apply(config.show || "both");
}
function choose(id) {
  if (id === "stop") return stop();
  if (id === "quit") return app.quit();
  if (id === "updates") return checkForUpdates();
  if (id === "setup") return open();
  if (id === "access") return setup.open("access");
  if (id === "mic") return openMicrophone();
  if (id === "show") return open();
  show();
  if (id === "listen") ui("listen");
  if (id === "settings") ui("open", "main");
}
async function show() {
  if (!bar || bar.isDestroyed()) return;
  if (visibility) visibility.parked = false;
  if (!bar.isFocused()) {
    if (waylandOnly) {
      if (busy) stop();
      const { signal } = guard;
      const target = await wayland.target(signal).catch((error) => ({ error }));
      if (signal.aborted || bar.isDestroyed()) return;
      previous = target;
    } else previous = driver.active?.();
  }
  bar.show();
  bar.focus();
  ui("focus");
  // Bob's next session is asked for now, so it's ready when he speaks.
  if (provider() === "bob" && config.bobSecret && (duo() || astraWheel()))
    warmUp();
  else if (provider() === "bob" && config.bobSecret) {
    try {
      BobLive.prewarm({
        token: apiKey(),
        url: config.bobUrl,
        astra: config.astra === true,
      });
    } catch {
      // No key to read: the session is asked for when he speaks.
    }
  }
  if (waylandOnly && previous?.error) problem(previous.error.message);
  tellAboutUpdates();
  offerAstra();
}
// The quick engine starts from the shortcut without taking the front: his app stays where it is, so there's no focus
// to give back before the first click. Clicking the bar still lets him type.
function listenNow() {
  if (!bar || bar.isDestroyed()) return;
  if (visibility) visibility.parked = false;
  previous = driver.active?.();
  bar.showInactive();
  ui("listen");
}
// A job Bob on the phone hands to this Mac. The dashboard says so on a line that's open as long as the app is;
// the conversation opens here by itself and starts on it. (From here to the phone: hand_to_phone in app/bob-duo.js.)
let handoffs = null;
let handoffsReady = false;
function listenForHandoffs() {
  if (!handoffsReady) return;
  const token =
    provider() === "bob" && config.bobSecret && duo() && !waylandOnly
      ? apiKey()
      : "";
  const line = token && `${config.bobUrl || ""} ${token}`;
  if (handoffs?.line === line) return;
  handoffs?.stop();
  handoffs = null;
  if (!line) return;
  const link = new BobLink({ url: config.bobUrl, token });
  const stop = link.events(() => {}, {
    on: {
      "face.handoff": ({ id, agent }) =>
        takeHandoff(link, id, agent === true).catch((error) => {
          link.log(`handoff: ${error.message}`);
          if (agent === true)
            link.jobDone(id, false, `Not started: ${error.message}.`);
        }),
    },
  });
  // His agents hand jobs only to a device he's at.
  const quiet = sayWhetherHere(link, atThisMac);
  handoffs = {
    line,
    stop() {
      stop();
      quiet();
    },
    tell: () => quiet.now(),
  };
}
const atThisMac = () => ({
  locked: powerMonitor.getSystemIdleState?.(60) === "locked",
  idle: Number(powerMonitor.getSystemIdleTime?.()) || 0,
  talking: !!(voice || busy),
});
async function takeHandoff(link, id, agent = false) {
  const not = whyNot({
    ...atThisMac(),
    agent,
    voiceOff: config.voice === false || !!setup?.trial,
  });
  if (not) return link.take(id, not);
  const job = await link.take(id);
  link.log("handoff taken");
  if (!voice && !busy) listenNow();
  // The conversation opens in a moment; the job doesn't wait for the microphone.
  for (let i = 0; i < 100 && !live?.takeOver; i++) await delay(50);
  if (!live?.takeOver) throw Error("the conversation didn’t open");
  live.takeOver({ ...job, id });
}
// The bar stays above other windows, so it would cover GNOME's dialog.
async function share() {
  if (!driver.gnome) return;
  const token = epoch;
  if (!driver.ready() && bar.isVisible()) {
    visibility.parked = true;
    bar.hide();
  }
  try {
    await driver.open();
  } finally {
    // After Stop, the bar may be hidden for the next request instead.
    if (token === epoch) visibility.restore();
  }
}
// Checking the permission isn't a reason to keep sharing.
async function testSharing() {
  const token = epoch;
  try {
    await share();
    await capture();
  } finally {
    if (token === epoch) {
      if (!busy && !voice) driver.close();
      show();
    }
  }
}
async function release() {
  await share();
  if (!bar || bar.isDestroyed()) return;
  if (!bar.isFocused()) {
    if (driver.gnome) await driver.release();
    return;
  }
  if (driver.hypr) {
    await driver.release();
    return;
  }
  if (linux) {
    bar.hide();
    bar.showInactive();
    if (driver.gnome) await driver.release();
    return;
  }
  bar.blur();
  if (previous) driver.focus?.(previous);
}
const ownEscape = new OwnEscape({
  watched: () => globalShortcut.isRegistered("Escape"),
  free: () => globalShortcut.unregister("Escape"),
  again: () => {
    if (busy || voice || numbers.active) watchEscape();
  },
});
function watchEscape() {
  // Bob's own is still on its way to the app: the shortcut comes back by itself.
  if (ownEscape.fresh) return;
  if (!globalShortcut.isRegistered("Escape"))
    globalShortcut.register("Escape", () => {
      if (ownEscape.fresh) return;
      const now = Date.now();
      if (now - escapeTime < 1000) {
        stop("", "Escape");
        bar.hide();
      } else {
        stop("", "Escape");
        watchEscape();
        clearTimeout(escapeTimer);
        escapeTimer = setTimeout(() => {
          if (!busy && !voice && !numbers.active)
            globalShortcut.unregister("Escape");
        }, 1050);
        end("note", tr("Stopped. Press Esc again to hide."));
      }
      escapeTime = now;
    });
}
function clearOverlay() {
  clearTimeout(clearMarks);
  if (overlay && !overlay.isDestroyed()) {
    overlay.hide();
    overlay.webContents.send("clear");
  }
}
function cancel() {
  leaveScreen(true);
  // Whisper interrupts at speech onset, before we know the next command.
  guard.reset(numbers.active);
  disarm();
  epoch++;
  ui("cancel");
  if (!numbers.active) clearOverlay();
}
// why: for the log, when it ends a conversation. Never the message itself.
function stop(message = "", why = message ? "trouble" : "asked") {
  const talked = voice && provider() === "bob";
  if (talked) bobLog(`conversation ended: ${why}`);
  numbers.clear();
  shortcuts.reset();
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  cancel();
  live?.close();
  live = null;
  // Ends GNOME's screen sharing. Only a new command or voice session opens it.
  driver.close?.();
  // Release the OCR pool with the session; a new one is built on demand.
  closeLabelWorker();
  voice = busy = false;
  if (talked) handoffs?.tell();
  visibility?.restore();
  presence?.setToolTip("Opensky");
  globalShortcut.unregister("Escape");
  ui("reset");
  if (message) problem(message);
}
function listeningTip() {
  return liveModels[provider()] || provider() === "minicpm"
    ? tr("Opensky · Sharing screen and microphone")
    : tr("Opensky · Listening");
}
// Bob is done on the screen, or he has taken over himself: his cursor goes, and the pointer goes back to where he had it, if it's
// still where Bob left it.
let home = null;
let borrowed = null;
let lastEnd = null;
function leaveScreen(his = false) {
  const [from, to] = [borrowed, home];
  home = borrowed = null;
  bobCursor.rest(his ? 0 : undefined);
  if (his || !from || !to || compositor) return;
  const now = screen.getCursorScreenPoint();
  if (Math.hypot(now.x - from.x, now.y - from.y) > 3) return;
  try {
    driver.move(mac ? to : screen.dipToScreenPoint(to));
  } catch {
    // It stays where it is.
  }
}
function finish(message, kind = "done") {
  // The quick engine has looked again since, and says itself what came of it.
  const looked = provider() === "bob" && duo();
  if (looked) leaveScreen();
  if (!looked && (guard.unverified || guard.unverifiedClick)) {
    kind = "notice";
    message = unsure(tr);
  }
  guard.reset(numbers.active);
  visibility?.restore();
  presence?.setToolTip(voice ? listeningTip() : "Opensky");
  disarm();
  busy = false;
  end(kind, message);
  ui("busy", false);
  if (!voice) {
    if (!numbers.active) globalShortcut.unregister("Escape");
    ui("release");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      live?.close();
      live = null;
    }, 90000);
  }
}
// Only monitor physical input while a model is deciding what to do.
const cursor = () =>
  compositor ? driver.cursor() : screen.getCursorScreenPoint();
let monitor;
function disarm() {
  clearInterval(monitor);
  monitor = null;
}
function arm() {
  disarm();
  const moved = watchMovement(config.pointerMode);
  let reading = false;
  const id = (monitor = setInterval(
    async () => {
      if (reading) return;
      reading = true;
      let current;
      try {
        current = await cursor();
      } catch (e) {
        if (id === monitor) stop(e.message);
        return;
      } finally {
        reading = false;
      }
      if (id !== monitor) return;
      if (bar.isDestroyed()) return disarm();
      // The quick engine works beside him: his pointer may go anywhere (app/beside.js). His clicks and keys it waits for.
      const beside = !!live?.nudged;
      const clicked = beside && !!driver.clicked?.(60);
      const pointer = !beside && moved(current);
      if (pointer || clicked || driver.typing() || bar.isFocused()) {
        // It yields to him and goes on afterwards. The bar in front means he has something to say.
        leaveScreen(true);
        if (beside && !bar.isFocused()) {
          live.nudged(clicked ? "he clicked" : "a key was pressed");
          return;
        }
        live?.interrupt();
        finish(tr("Paused. You took over."), "paused");
      }
    },
    driver.hypr ? 140 : 45,
  ));
}
let requestId = 0;
const requests = new Map();
ipcMain.on("result", (_, id, value, error) => requests.get(id)?.(value, error));
async function capture() {
  const output = await driver.monitor();
  const shot = await driver.screenshot(output.name);
  const img = driver.gnome
    ? nativeImage.createFromBitmap(shot.image, {
        width: shot.width,
        height: shot.height,
      })
    : nativeImage.createFromBuffer(shot);
  if (img.isEmpty()) throw Error("No screen image from the desktop.");
  return img;
}
async function media(kind, arg) {
  if (driver.gnome && kind === "record") shared();
  if (compositor && kind !== "record") {
    let img = await capture();
    const { width, height } = img.getSize();
    if (kind === "crop" || kind === "closer") {
      const x = Math.floor((width * arg.x) / 1000),
        y = Math.floor((height * arg.y) / 1000);
      return img
        .crop({
          x,
          y,
          width: Math.max(1, Math.floor((width * arg.w) / 1000)),
          height: Math.max(1, Math.floor((height * arg.h) / 1000)),
        })
        .toDataURL();
    }
    if (Math.max(width, height) > 1440)
      img = img.resize(width >= height ? { width: 1440 } : { height: 1440 });
    return "data:image/jpeg;base64," + img.toJPEG(78).toString("base64");
  }
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    const timer = setTimeout(
      () => requests.get(id)?.(null, "Screen capture timed out."),
      25000,
    );
    requests.set(id, (value, error) => {
      clearTimeout(timer);
      requests.delete(id);
      if (error) reject(Error(error));
      else resolve(value);
    });
    ui("media", { id, kind, arg, fresh: driver.gnome && kind === "record" });
  });
}
function mark(s) {
  if (!overlay || overlay.isDestroyed()) return;
  if (!overlay.isVisible()) overlay.setBounds(shared().bounds);
  overlay.showInactive();
  overlay.webContents.send("mark", s);
  clearTimeout(clearMarks);
  if (s.action !== "numbers") clearMarks = setTimeout(clearOverlay, 7000);
}
async function openProgram(name) {
  if (folders.includes(name)) {
    const error = await shell.openPath(app.getPath(name));
    if (error) throw Error("Could not open the " + name + " folder.");
    return;
  }
  if (linux) return driver.launch(name);
  if (process.platform === "win32" && windowsApps.includes(name))
    return openWindowsApp(name);
  const target = programs[name][mac ? 0 : 1];
  if (mac) await promisify(execFile)("/usr/bin/open", ["-a", target]);
  else if (target.endsWith(".exe"))
    await new Promise((resolve, reject) => {
      const child = require("node:child_process").spawn(target, [], {
        detached: true,
        stdio: "ignore",
      });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
  else await shell.openExternal(target);
}
const browser = () =>
  mac
    ? hisBrowser({
        standard: () => app.getApplicationNameForProtocol("https://"),
      })
    : "";
// The text of the page in front, or of several tabs (app/read-page.js). Only keys that select and copy, and only while the
// keyboard isn't his.
async function readWholePages(args, signal) {
  if (executing === epoch || reviewing())
    throw Error("another action is pending");
  const token = (executing = epoch);
  disarm();
  const held = () => {
    signal?.throwIfAborted();
    if (token !== epoch) throw Error("Cancelled");
    if (bar.isFocused() || driver.typing())
      throw Error("he was using the keyboard");
  };
  try {
    held();
    return await readPage(args, {
      clipboard,
      ClipboardItem,
      signal,
      press: async (keys) => {
        held();
        await driver.press(keys, signal);
      },
      settle: async () => {
        await media("glance");
        didAt = performance.now();
        await calmed({ action: "press", text: "ctrl+tab" });
      },
    });
  } finally {
    if (executing === token) executing = undefined;
  }
}
// What the bar says while something happens. Never the words being typed.
function doing({ action, text }) {
  if (action === "open")
    return tr("Opening {name}", {
      name: text.replace(/^\w/, (c) => c.toUpperCase()),
    });
  return tr(
    {
      move: "Moving the mouse",
      click: "Clicking",
      double_click: "Clicking",
      right_click: "Clicking",
      type: "Typing",
      press: "Pressing keys",
      scroll: "Scrolling",
      copy_region: "Taking a screenshot",
      record: "Recording",
    }[action] || "Working",
  );
}
// Connections report these steps in English. Anything else is a reply that
// is still being written.
const steps = {
  "Transcribing locally…": "Working",
  "Looking…": "Looking at your screen",
  "Thinking…": "Thinking",
  "Thinking locally…": "Thinking",
  "Checking…": "Checking the result",
  "Connecting to ChatGPT…": "Connecting to ChatGPT",
};
function progress(text) {
  if (text === "Listening…") return ui("listening");
  if (Object.hasOwn(steps, text)) return status(tr(steps[text]));
  ui("answering", text);
}
let executing;
// careful: the quick engine's batches. It waits for each step to show, and never clicks what has changed meanwhile. As an
// object it can also find a button that was named before it was there: {pick, log}.
async function act(steps, localOnly = false, careful = false) {
  validate(steps, careful ? { max: 14, named: true } : {});
  if (!steps.every((s) => ["label", "line", "box", "wait"].includes(s.action)))
    acted = true;
  return runBatch(steps, localOnly, undefined, careful);
}
// A workflow resolves names as the desktop changes. Keep ownership of the
// desktop and the expected pointer for the entire sequence, including waits.
async function runBatch(steps, localOnly, resolveStep, careful) {
  if (executing === epoch || reviewing())
    throw Error("Paused · Another action is pending.");
  const token = (executing = epoch);
  try {
    return await execute(steps, localOnly, resolveStep, careful);
  } finally {
    if (executing === token) executing = undefined;
  }
}
async function keyboardTarget(signal) {
  signal.throwIfAborted();
  let target;
  if (process.platform === "win32") target = driver.active();
  else if (driver.keyboardTarget) target = await driver.keyboardTarget(signal);
  else return null;
  signal.throwIfAborted();
  if (!target) throw Error(tr("Paused · The target changed. Ask again."));
  return target;
}
// After Bob does something: until the screen has reacted and is quiet again (app/calm.js). Undefined where there's no
// live video of the screen to watch.
let didLast = null;
let didAt = 0;
// Whether that was a choice from a list or a menu.
let didChoose = false;
// The control it pressed, when the app said which.
let didPress = null;
async function calmed(step, first, last) {
  if (compositor) return;
  // Nothing done yet: only whether the screen is at rest.
  step ||= didLast || { action: "move" };
  // The end of a batch: he looks next, so what a choice did had better be there.
  const closes = !!last && didChoose;
  // A tick shows at once, and it did or the step would have said so.
  if (last && ["checkbox", "radio", "switch"].includes(didPress?.role))
    first = 150;
  const r = await media("calm", {
    first: closes ? 800 : (first ?? patience(step.action, step.text)),
    ago: performance.now() - didAt,
    // A film never goes quiet; once is enough to find that out.
    max: guard.restless ? 700 : step.action === "wait" ? 3000 : 1800,
    // The place he clicked lights up at once; that isn't the answer yet.
    y: step.action.includes("click") ? step.y : undefined,
    closes,
    spot: last && didPress ? didPress : undefined,
  });
  guard.cached = null;
  if (r?.changed) guard.progressed();
  if (r?.still === false) guard.restless = true;
  return r;
}
// Words that aren't a control to the app in front (an email's subject, a file's name), read from the picture on this
// Mac. Never a word that pays, sends or deletes: the hands look at those themselves.
async function onScreen(name, signal) {
  if (costly(name)) return null;
  const read = await readWords(await media("frame"), signal, true);
  return read ? findPhrase(read.words, name, read.width, read.height) : null;
}
// These go to a tab or move the page, whatever is on it now. The page having changed meanwhile is no reason not to.
const MOVES_ON =
  /^(?:pageup|pagedown|escape|primary\+(?:[0-9tlfr=-]|\[|\]|shift\+(?:t|\[|\]))|ctrl\+(?:shift\+)?tab)$/i;
// Select all, copy, paste, undo and the like open nothing.
const EDITS = /^primary\+[acvxzbiu]$/i;
async function execute(steps, localOnly, resolveStep, careful = false) {
  const helps = careful?.pick ? careful : {};
  careful = !!careful && !localOnly && !compositor;
  if (!localOnly) didLast = null;
  disarm();
  if (!localOnly) shortcuts.reset();
  const token = epoch;
  const { signal } = guard;
  const bounds = compositor ? await driver.monitor() : primary().bounds;
  const mode = pointerMode(config.pointerMode);
  let last = await cursor(),
    result = "";
  // Bob has his pointer, from putting it somewhere to clicking there (app/beside.js).
  let borrowing = false;
  const hand = async () => {
    borrowing = false;
    last = await rested(cursor, { delay });
    home = last;
  };
  const tries = careful ? 4 : 1;
  const check = async (reviewed = false) => {
    if (token !== epoch) throw Error("Cancelled");
    const current = await cursor();
    // Beside him, his pointer is his, except while Bob has it for a click.
    if (reviewed || (careful && !borrowing)) last = current;
    if (token !== epoch) throw Error("Cancelled");
    const his = movedDuringAction(mode, last, current)
      ? "the pointer moved"
      : bar.isFocused()
        ? "the bar was in front"
        : driver.typing()
          ? "a key was pressed"
          : "";
    if (his) throw Object.assign(Error("Paused · You took control"), { his });
    return current;
  };
  // The controls there were when the last step was chosen, and the one it pressed (app/ahead.js).
  let known = [];
  if (careful && steps.some((s) => s.name != null)) {
    warmWords().catch(() => {});
    known = (await Promise.resolve(guard.chosen?.map).catch(() => [])) || [];
  }
  let pressed = null;
  // Fields he typed in during this batch.
  const typed = [];
  let into = null;
  for (const [index, step] of steps.entries()) {
    let s = step;
    if (resolveStep) {
      await check();
      s = await resolveStep(step, check);
      await check();
      if (!s) continue;
      validate([s]);
    }
    const a = s.action;
    if (token !== epoch) throw Error("Cancelled");
    const pointerInput = a.includes("click") || a === "scroll";
    let put = async () => {};
    let observed;
    if (!["label", "line", "box", "open", "record"].includes(a))
      observed = await check();
    status(doing(s));
    // Approval may move the pointer. Preserve the original destination for
    // model clicks that omitted a position. Explicit built-in commands keep
    // their existing behavior, including the local scroll shortcut.
    if (!localOnly && a.includes("click") && s.x == null) {
      const x = ((last.x - bounds.x) * 1000) / bounds.width,
        y = ((last.y - bounds.y) * 1000) / bounds.height;
      if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
        throw Error("Pointer outside the primary display.");
      s = { ...s, x, y };
    }
    let named = false;
    if (s.name != null) {
      if (!careful) throw Error("Invalid name");
      const found = await ahead.find(
        {
          name: s.name,
          before: known || [],
          opened: ahead.opens(index ? didLast : null, pressed),
          pressed,
        },
        {
          map: () => guard.map(),
          calm: (first) => calmed(didLast, first),
          pick: helps.pick && ((items) => helps.pick(s, items)),
          text: (name) => onScreen(name, signal),
          signal,
        },
      );
      await check();
      helps.log?.(
        found.item || found.at
          ? `named ${found.how} ${found.ms} ms`
          : `named ${found.why}, step ${index + 1}`,
      );
      if (!found.item && !found.at) {
        const rest = steps.length - index;
        const why =
          found.why === "same page"
            ? "the page didn't change after the step before"
            : `there's no “${s.name}” on the screen, or it isn't clear which control that is`;
        return `${result} Step ${index + 1} wasn't done: ${why}.${rest > 1 ? ` The ${rest - 1} after it weren't done either.` : ""} Choose from the new picture.`.trim();
      }
      known = found.items;
      if (found.item) await guard.select(found.item);
      else await guard.settled();
      named = true;
      const { name: _name, ...where } = s;
      const { x, y } = found.item || found.at;
      s = { ...where, x, y };
      await check();
    }
    if (careful && index && !named) {
      // Chosen from a picture taken before the earlier steps: only while what he means to click is still there.
      const earlier = steps[index - 1].action;
      // Going from field to field needs no waiting; a last click does, for suggestions under what he typed.
      const field = steps[index + 1]?.action === "type";
      const { x, y } = steps[index - 1];
      const again = Math.abs(s.x - x) < 4 && Math.abs(s.y - y) < 4;
      // A tick showed at once or the step before would have said so.
      const ticked =
        earlier.includes("click") &&
        ahead.opens(steps[index - 1], pressed) === "tick";
      if (a.includes("click") && !ticked && !(earlier === "type" && field))
        await calmed(didLast, earlier.includes("click") ? 300 : undefined);
      if (token !== epoch) throw Error("Cancelled");
      // A click that opened a tab beside this one changed nothing here; nor did waiting.
      const beside =
        earlier === "wait" ||
        (earlier.includes("click") &&
          /primary|meta|ctrl/i.test(steps[index - 1].hold || ""));
      if (
        a.includes("click") &&
        !(await guard.stillThere(s, again, typed, beside))
      ) {
        const rest = steps.length - index;
        return `${result} Step ${index + 1} wasn't done: the page changed, or something opened, since you chose it.${rest > 1 ? ` The ${rest - 1} after it weren't done either.` : ""} Choose again from the new picture.`.trim();
      }
      // A new tab or a search window opened by the keys before, a list by the click: go on once it's there.
      const opens =
        earlier === "open" ||
        (earlier.includes("click") && a === "press") ||
        // What a named button opened takes the words; a field he clicked by name is ready for them.
        (steps[index - 1].name != null && pressed?.role !== "field") ||
        (earlier === "press" &&
          /primary|enter|return/i.test(steps[index - 1].text) &&
          !EDITS.test(steps[index - 1].text.trim()));
      if (["type", "press"].includes(a) && opens) {
        await calmed(
          didLast,
          earlier === "open"
            ? undefined
            : steps[index - 1].name != null &&
                !["field", "list"].includes(pressed?.role)
              ? 900
              : 300,
        );
        await guard.settled();
      }
      await check();
    }
    // Bind each key step before review. An earlier click may legitimately
    // select a window, but approval must never transfer to another one.
    const target =
      a === "type" || a === "press" ? await keyboardTarget(signal) : null;
    const checkKeys = async (typing = false) => {
      if (
        target &&
        process.platform !== "win32" &&
        (await keyboardTarget(signal)) !== target
      )
        throw Error(tr("Paused · The target changed. Ask again."));
      // A focus lookup can itself await a helper. Check takeover again.
      // Partway through a text a nudge of the mouse changes nothing about where the words go. A click does: that's him, here
      // or by the target above.
      await check(typing !== false && careful);
      if (typing !== false && driver.clicked?.(performance.now() - typing))
        throw Object.assign(Error("Paused · You took control"), {
          his: "he clicked",
        });
      if (process.platform === "win32" && driver.active() !== target)
        throw Error(tr("Paused · The target changed. Ask again."));
    };
    if (careful && !["label", "box", "line", "wait"].includes(a))
      await media("glance");
    // Suggestions under his words, or a calendar under the field he just clicked, don't stop the next key.
    const previously = steps[index - 1]?.action;
    const suggests =
      (a === "press" &&
        previously === "type" &&
        /^(enter|return)$/i.test(s.text.trim())) ||
      (a === "type" && !!previously?.includes("click"));
    const before = localOnly
      ? {}
      : await guard.before(s, check, {
          requireReview: !!resolveStep,
          page:
            careful &&
            (suggests ||
            ["wait", "scroll", "move"].includes(a) ||
            (a === "press" && MOVES_ON.test(s.text.trim()))
              ? "skip"
              : "check"),
        });
    if (token !== epoch) throw Error("Cancelled");
    const verify = async () => {
      if (localOnly) return;
      if (token !== epoch) throw Error("Cancelled");
      const coming = steps[index + 1];
      // What comes next was named: whether this did anything shows when that's there, or isn't (app/ahead.js). A slow page
      // isn't a click that missed.
      if (careful && coming?.name != null) {
        await guard.after(s, true);
        guard.progressed();
        return;
      }
      const feedback = await guard.after(
        s,
        !!coming,
        careful && coming
          ? // In the field he's already in, a click shows nothing; the keys after it will.
            ["type", "press"].includes(coming.action)
            ? { typing: true, patience: 120 }
            : { patience: 600 }
          : {},
      );
      if (feedback) result = [result, feedback].filter(Boolean).join(" ");
    };
    if (careful && !["label", "box", "line", "wait"].includes(a)) {
      // Words went into what he clicked just before; Tab goes on to the field after it.
      if (a === "type" && into) typed.push(into);
      if (a === "press" && into && /^tab$/i.test(s.text.trim()))
        into = await guard.fieldAfter(into);
      else if (a.includes("click")) into = before.item ?? null;
      pressed = before.item ?? null;
      didPress =
        pressed && a.includes("click")
          ? (({ role, left, top, w, h }) => ({ role, left, top, w, h }))(
              pressed,
            )
          : null;
      didChoose =
        pressed?.role === "menuitem" ||
        (a === "press" &&
          into?.role === "list" &&
          /^(enter|return)$/i.test(s.text.trim()));
      didLast = s;
      didAt = performance.now();
    }
    if (before.pressed) {
      if (a.includes("click")) bobCursor.press();
      await delay(55);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (["label", "box", "line"].includes(a)) {
      mark(s);
      continue;
    }
    if (a === "copy_region") {
      const data = await media("crop", s);
      await check();
      const prefix = "data:image/png;base64,";
      if (!data.startsWith(prefix)) throw Error("Expected a PNG screenshot");
      const image = new Blob(
        [Buffer.from(data.slice(prefix.length), "base64")],
        {
          type: "image/png",
        },
      );
      await clipboard.write([new ClipboardItem({ "image/png": image })]);
      result = localOnly ? tr("Screenshot copied") : "Screenshot copied";
      continue;
    }
    if (a === "record") {
      ui("record", s.seconds);
      const data = await media("record", s.seconds);
      if (token !== epoch) return;
      const file = path.join(
        app.getPath("videos"),
        "Opensky-" + Date.now() + ".webm",
      );
      await fs.promises.writeFile(file, Buffer.from(data));
      result = localOnly
        ? tr(mac ? "Saved to Movies" : "Saved to Videos")
        : "Saved " + path.basename(file);
      continue;
    }
    if (a === "open") {
      await openProgram(s.text);
      if (!localOnly) await delay(220);
      await verify();
      if (guard.unverified) break;
      continue;
    }
    if (a === "wait") {
      // Bob asks to wait when something is loading: until it's there, not a fixed moment.
      if (careful) {
        await media("glance");
        didAt = performance.now();
        await calmed(s);
      } else await delay(400);
      continue;
    }
    if (mac && !systemPreferences.isTrustedAccessibilityClient(false))
      throw Error("Allow Accessibility in Settings to control apps.");
    if (s.x != null && (a === "move" || pointerInput)) {
      const p = {
        x:
          bounds.x +
          Math.min(bounds.width - 1, Math.round((s.x * bounds.width) / 1000)),
        y:
          bounds.y +
          Math.min(bounds.height - 1, Math.round((s.y * bounds.height) / 1000)),
      };
      if (careful && a !== "move" && !a.includes("click"))
        await bobCursor.to(p);
      if (
        careful &&
        a.includes("click") &&
        (await bringForward(p, {
          over: (place) => appOf(whoseAt(place)),
          front: frontApp,
          open: (id) => promisify(execFile)("/usr/bin/open", ["-b", id]),
          delay,
        }).catch(() => false))
      ) {
        live?.log?.("brought an app forward first");
        await guard.settled();
      }
      if (careful) {
        const now = await cursor();
        // His hand is on the mouse: not under it.
        if (near(last, now)) last = now;
        else await hand();
        // Where the pointer was before Bob took it, and it's his again since: he puts it back when he's done.
        if (!home || !borrowed || !near(last, borrowed)) home = last;
        borrowed = p;
      }
      put = async () => {
        const start = last;
        const frames = config.slow ? 16 : 1;
        for (let i = 1; i <= frames; i++) {
          await check();
          last = {
            x: Math.round(start.x + ((p.x - start.x) * i) / frames),
            y: Math.round(start.y + ((p.y - start.y) * i) / frames),
          };
          await driver.move(
            mac || compositor ? last : screen.dipToScreenPoint(last),
          );
          if (frames > 1) await delay(12);
        }
        borrowing = careful && pointerInput;
        // A Mac moves the pointer a moment after it's told to. Before it has arrived, it looks as if he had moved it. (12/27:
        // "I couldn't get the search results to scroll": every scroll away from the pointer had stopped itself.)
        if (pointerInput)
          for (let i = 0; i < 25; i++) {
            const now = await cursor();
            if (near(now, last)) break;
            await delay(6);
          }
        // For the quick engine, until the pointer is in the picture, to see a tick appear under it.
        if (a.includes("click"))
          await delay(
            careful &&
              !["button", "link", "tab", "menuitem", "field"].includes(
                before.item?.role,
              )
              ? 70
              : 15,
          );
      };
      if (
        a.includes("click") ||
        (a === "scroll" && process.platform === "win32")
      )
        observed = await borrow({ put, stayed: check, wait: hand, tries });
      else await put();
    }
    if (pointerInput) {
      if (visibility.park(last)) {
        await delay(35);
        observed = await check();
      }
      if (process.platform === "win32")
        alignWindowsPointer(last, observed, screen, driver.move, mode);
    }
    if (a.includes("click")) {
      if (!localOnly) {
        await guard.recheck(before, s);
        const current = await borrow({
          put,
          stayed: check,
          wait: hand,
          there: true,
          tries,
        });
        if (process.platform === "win32")
          alignWindowsPointer(last, current, screen, driver.move, mode);
      }
      const button = a === "right_click" ? "right" : "left";
      const count = a === "double_click" ? 2 : 1;
      // Keys held during the click (primary: a link in a new tab), where the driver can.
      if (s.hold && driver.clickWith)
        await driver.clickWith(last, button, count, s.hold);
      else await driver.click(last, button, count);
      borrowing = false;
      if (careful) bobCursor.press();
    }
    if (a === "scroll") {
      await borrow({ put, stayed: check, wait: hand, there: true, tries });
      await driver.scroll(s.dy);
      borrowing = false;
    }
    if (a === "press") {
      await checkKeys();
      // Otherwise our global stop shortcut intercepts Escape before it
      // reaches the active app (e.g. leaving a text box in Excalidraw).
      await ownEscape.around(s.text, () => driver.press(s.text, signal));
    }
    if (a === "type" && driver.gnome && !(await driver.typable(s.text)))
      // Terminals paste from the selection, other apps from the clipboard.
      await paste(s.text, {
        places: [clipboard, clipboard.selection],
        ClipboardItem,
        signal,
        beforeSend: async () => {
          await delay(60);
          await checkKeys();
        },
        send: async () => {
          await driver.paste();
          await delay(250);
        },
      });
    else if (a === "type" && process.platform === "win32")
      await typeWindowsText(
        s.text,
        driver,
        check,
        (ms) => {
          if (!localOnly && token === epoch) live?.typingPause?.(ms);
          return delay(ms);
        },
        target,
      );
    else if (a === "type") {
      let wrote = "";
      const from = performance.now();
      try {
        for (const chunk of linux && !driver.gnome
          ? [s.text]
          : s.text.match(/.{1,60}/gsu)) {
          await checkKeys(from);
          await driver.type(chunk, signal);
          wrote += chunk;
          await delay(12);
        }
      } catch (error) {
        // Whoever goes on with it types only the rest.
        if (wrote) error.wrote = wrote;
        throw error;
      }
    }
    // The screen's answer comes from here on.
    if (careful) didAt = performance.now();
    if (a === "type") guard.wrote(s.text);
    if (!localOnly) await delay(config.slow ? 250 : 55);
    await verify();
    if (guard.unverified) break;
  }
  return result;
}
// The model ChatGPT picked when nobody chose one.
let chosen = "";
function configured() {
  return Boolean(config.provider || availableKey(config, providerEnv));
}
// Pairing with his dashboard: a code in the bar, his approval page in the browser, then this Mac's own token, kept
// encrypted like a key.
let pairing = null;
function pairBob() {
  if (pairing) return pairing;
  pairing = pairDashboard({
    url: config.bobUrl,
    open: (url) => shell.openExternal(url),
    show: async (code) => {
      await show();
      end("notice", {
        title: tr("Pair Bob on the Mac"),
        text: tr(
          "Your dashboard is opening in the browser. Approve “Bob on the Mac” there with the code {code}.",
          { code },
        ),
        right: { label: tr("OK"), act: "dismiss" },
      });
    },
  })
    .then(({ token }) => {
      if (!safeStorage.isEncryptionAvailable())
        throw Error(tr("This Mac can’t keep Bob’s key safely."));
      write({
        ...config,
        provider: "bob",
        models: { ...config.models, bob: "bob" },
        bobSecret: safeStorage.encryptString(token).toString("base64"),
        bobUrl: dashboardUrl(config.bobUrl),
        onboarded: true,
        reviewMode: config.reviewMode || "matters",
      });
      end("notice", {
        title: tr("Bob is here"),
        text: tr("Press your shortcut and talk to Bob."),
        right: { label: tr("OK"), act: "dismiss" },
      });
    })
    .catch((error) =>
      end("notice", {
        title: tr("Pairing didn’t finish"),
        text: error.message,
        right: { label: tr("OK"), act: "dismiss" },
      }),
    )
    .finally(() => {
      pairing = null;
    });
  return pairing;
}
function connect() {
  if (waylandOnly) throw Error(tr(localOnlyMessage));
  if (!configured())
    throw Error(
      tr(
        "Choose a connection in Settings and save before sharing your screen.",
      ),
    );
  clearTimeout(idleTimer);
  if (live) return live;
  const mode = provider();
  const key = apiKey();
  if (mode === "bob" && !key) {
    pairBob();
    throw Error(tr("Approve Bob on the Mac on your dashboard first."));
  }
  if (slots[mode] && mode !== "custom" && !key)
    throw Error("Check your " + serviceName(mode) + " API key.");
  const Client = {
    chatgpt: Subscription,
    openai: OpenAI,
    google: Google,
    api: Live,
    bob: duo() ? BobDuo : astraWheel() ? BobAstra : BobLive,
    gemini: Gemini,
    routerlive: Gemini,
    here: LocalVision,
    ollama: LocalVision,
    studio: LocalVision,
    minicpm: MiniCPM,
    openrouter: config.routerAudio ? OpenRouter : OpenRouterText,
    trustedrouter: TrustedRouter,
    vercel: Vercel,
    deepseek: DeepSeek,
    custom: CustomGateway,
  }[mode];
  let settled;
  function prepare() {
    if (!reviewing() && visibility.park()) {
      presence?.setToolTip(voice ? listeningTip() : tr("Opensky · Working"));
      settled = delay(55);
    }
  }
  const callbacks = {
    prepare,
    tr: trace,
    provider: mode,
    model: modelSettings(config, providerEnv)[mode],
    ...(mode === "custom" ? { baseUrl: config.customBaseUrl } : {}),
    ...(mode === "here" ? { server: () => onDevice.start() } : {}),
    speed: config.speed,
    selected: (model) => {
      chosen = model;
      refreshSettings();
    },
    audioEnabled: !!config.routerAudio,
    // Bob: his dashboard, his voice out loud, and a sign-off that stops listening.
    bobUrl: config.bobUrl,
    quickTurns: !!config.quickTurns,
    // Bob.app with Opensky's local Whisper: instant commands are heard here too.
    ...(mode === "bob" && whisper && !whisper.incomplete
      ? {
          recognize: (audio, signal) =>
            transcribe(audio, fetch, signal, languageCode(config.language), tr),
        }
      : {}),
    speak: (pcm) => ui("speak", pcm),
    // Astra at the wheel: a whole reply in Bob's voice from the dashboard.
    speakFile: (audio) => ui("speakFile", audio),
    hush: () => ui("hush"),
    standBy: () => stop(),
    // The quick engine: its live connection is in the bar, where the microphone and the screen are.
    ...(mode === "bob" && duo()
      ? {
          peer: (message) => ui("peer", message),
          closer: (area) => media("closer", area),
          browser: browser(),
          macAction: (name, args) =>
            runMac(name, args, { browser: browser(), open: whatsOpen() }),
          whatsOpen: () => openNow(whatsOpen()),
          front: () => frontApp()?.name,
          readPage: (args, signal) => readWholePages(args, signal),
          calm: (first) => calmed(null, first, true),
          // What he answers from, and whether that's still what's on the screen when he's about to speak.
          seen: () => (compositor ? null : media("seen")),
          changed: async () =>
            !compositor && !guard.restless && (await media("changed")),
          // A film, or an answer being written in a chat, never goes quiet. Known before he acts, not from its page seeming
          // to turn. True when it does.
          moves: async () => {
            if (compositor || guard.restless) return guard.restless;
            const moving = await media("moves");
            if (moving) guard.restless = true;
            return moving;
          },
          // Moving or renaming a file: the same question as any other move, with the same ways to answer it.
          confirm: async (what) =>
            guard.reviewMode() === "never" ||
            guard.approve({
              step: { action: "files", text: what },
              kind: "move",
              signal: guard.signal,
              frame: "",
              app: null,
              words: "",
              hand: false,
            }),
          idle: () => {
            leaveScreen();
            guard.reset(numbers.active);
            visibility?.restore();
            disarm();
            busy = false;
            ui("busy", false);
            presence?.setToolTip(voice ? listeningTip() : "Opensky");
          },
        }
      : {}),
    // A turn that couldn't finish: while he's talking, the conversation stays and listens, so he can say what to do instead.
    paused: (message) => {
      if (!voice) return stop(message);
      finish(tr(message).replace(/^[^·]*· /, ""), "paused");
    },
    // Astra at the wheel hears him here when this Mac has the speech recognizer (Astra takes no audio itself).
    localVoice:
      (mode === "chatgpt" && !!config.localVoice) ||
      (mode === "bob" && astraWheel() && localWhisper()),
    language: languageCode(config.language),
    preferences: [languageInstructions(config.language), config.preferences]
      .filter(Boolean)
      .join("\n"),
    cancel,
    shortcuts,
    workflow: (text) => {
      request = text;
      acted = false;
      return isWorkflow(text) ? runWorkflow(text, true) : undefined;
    },
    observe: (frame, share = true, size) =>
      // The quick engine sees his screen live anyway, so it gets the names on the buttons too.
      guard.observe(
        frame,
        share && (config.shareControls === true || (mode === "bob" && duo())),
        size,
      ),
    point: (text) => guard.point(text, config.language),
    partial: (text) => ui("partial", text),
    numbers: (text) => {
      const command = numberCommand(text, numbers.active, config.language);
      if (command !== undefined) return navigate(command);
      numbers.clear();
    },
    act: (steps, localOnly, helps) =>
      act(
        steps,
        !!localOnly && !steps.some((s) => needsReview(s)),
        mode === "bob" && duo() && (helps || true),
      ),
    // After doing something, a few words are enough. An answer stays open.
    done: (message) =>
      message.startsWith("Paused · ")
        ? stop(message)
        : finish(
            tr(message),
            acted && message.length <= 48 && !/[\n?]/.test(message)
              ? "done"
              : "reply",
          ),
    missed: () => finish(tr("Didn’t catch that. Try again?"), "missed"),
    preview: () => visibility?.restore(),
    error: stop,
    status: (text) => {
      busy = true;
      ui("busy", true);
      watchEscape();
      progress(text);
    },
    frame: async (background = false) => {
      const token = epoch;
      // Keep the sharing indicator and Stop button visible between commands.
      if (background !== true) prepare();
      await settled;
      if (token !== epoch || reviewing()) return "";
      const count = reviewCount();
      const frame =
        (background !== true && guard.takeFrame()) || (await media("frame"));
      return token === epoch && count === reviewCount() && !reviewing()
        ? frame
        : "";
    },
    arm,
  };
  // Bob with Astra: one Astra for the app, kept warm between conversations, doing the screen work he hands it. app/astra.js
  // gives it a fresh thread after a quiet spell. The quick engine keeps it for the hard jobs.
  if (mode === "bob" && config.astra === true && !astraWheel()) {
    const hands = (astraHands ??= new Hands(callbacks));
    callbacks.hands = hands;
    callbacks.screenTask = (task, signal) =>
      hands.run(task, signal).catch((error) => {
        if (/Sign in with ChatGPT/.test(error.message)) astraSignIn = true;
        throw error;
      });
  }
  return (live = new Client(key, callbacks));
}
ipcMain.handle("settings", settings);
const links = {
  openai: "https://platform.openai.com/api-keys",
  google: "https://aistudio.google.com/apikey",
  openrouter: "https://openrouter.ai/settings/keys",
  vercel:
    "https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai-gateway%2Fapi-keys&title=AI+Gateway+API+Keys",
  deepseek: "https://platform.deepseek.com/api_keys",
  trustedrouter: "https://trustedrouter.com/console/api-keys",
  voiceGuide: "https://github.com/saadkamal/opensky/blob/main/docs/linux.md",
};
handle("getKey", (id) => {
  if (Object.hasOwn(links, id)) return shell.openExternal(links[id]);
});
ipcMain.on("resize", (event, width, height) => {
  if (
    !bar ||
    bar.isDestroyed() ||
    event.sender !== bar.webContents ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  )
    return;
  position({ width, height });
});
const BAR_STOPS = ["the stop button", "the main button", "the screen picture"];
ipcMain.on("stop", (event, reason) => {
  if (setup?.trial) return setup.failedTrial();
  if (event.sender === bar?.webContents && reason === "microphone")
    return stop(
      "Voice stopped. Check your microphone and try again.",
      "the microphone",
    );
  stop("", BAR_STOPS.includes(reason) ? reason : "the bar");
});
ipcMain.on("quit", (event) => {
  if (event.sender === bar?.webContents) app.quit();
});
ipcMain.on("hide", () => {
  stop();
  if (!bar.isDestroyed()) bar.hide();
});
ipcMain.on("audio", (_, bytes) => {
  if (setup?.trial) return setup.audio(bytes);
  if (!voice) return;
  // While a question is open, nothing said reaches the AI.
  if (reviewing()) answer?.audio(bytes);
  else live?.audio(bytes);
});
ipcMain.handle("voice", async (event, automatic = false) => {
  if (event.sender !== bar?.webContents) return;
  // Trying the voice in setup uses the same microphone, and nothing else.
  if (setup?.trial) {
    if (mac) {
      const { trial } = setup;
      const allowed = await requestMicrophone(systemPreferences, null).then(
        () => true,
        () => false,
      );
      if (setup.trial !== trial) return;
      if (!allowed) return setup.failedTrial("microphone");
    }
    return { capture: false, rate: 16000 };
  }
  const requested = epoch;
  try {
    return await startListening(requested, automatic === true);
  } catch (error) {
    if (requested === epoch) stop(error.message);
  }
});
async function startListening(requested, automatic) {
  if (waylandOnly) throw Error(localOnlyMessage);
  if (config.voice === false) return;
  if (!configured()) {
    setup.open("ai");
    return;
  }
  if (!hearsDirectly() && !whisperLanguage(config.language))
    throw Error(
      "Opensky can’t turn this language into text on this computer yet. Type instead, or choose another language.",
    );
  if (mac)
    await requestMicrophone(systemPreferences, null).catch((error) => {
      // Opening at login shouldn't greet anyone with a problem.
      if (automatic) return Promise.reject(Error("Cancelled"));
      throw error;
    });
  if (requested !== epoch) return;
  request = "";
  const client = connect();
  if (requested !== epoch) return;
  if (!client.speech?.recognize) numbers.clear();
  if (client.voiceReady) {
    watchEscape();
    busy = true;
    ui("busy", true);
    status(
      hearsDirectly()
        ? tr("Connecting to {service}", { service: serviceName(provider()) })
        : tr("Starting voice…"),
    );
    try {
      await client.voiceReady();
    } catch (error) {
      if (requested !== epoch) return;
      stop();
      if (!(error instanceof WhisperUnavailable)) throw error;
      end("notice", {
        title: tr("Voice couldn’t start"),
        text: tr(error.text, { url: endpoint("whisper") }),
        left: { label: tr("Type instead"), act: "dismiss" },
        right: { label: tr("Try again"), act: "listen" },
      });
      return;
    }
    busy = false;
  }
  if (requested !== epoch) return;
  const target = previous;
  try {
    await release();
  } catch (e) {
    // Stop closes the GNOME session that release() was waiting for.
    if (requested === epoch) throw e;
  }
  if (requested !== epoch) return;
  // Windows can leave the bar focused after blur and SetForegroundWindow.
  // Yield once before listening; a later refocus must still interrupt the turn.
  if (
    process.platform === "win32" &&
    !bar.isDestroyed() &&
    bar.isVisible() &&
    bar.isFocused()
  ) {
    bar.hide();
    if (requested !== epoch || bar.isDestroyed()) return;
    bar.showInactive();
    if (!target || bar.isFocused() || driver.active() !== target) {
      stop("Paused · Click the window you want to use, then try again.");
      return;
    }
  }
  voice = true;
  ui("busy", false);
  presence?.setToolTip(listeningTip());
  watchEscape();
  return {
    capture: !compositor,
    rate: client.rate || 24000,
    live: typeof client.offer === "function",
  };
}
// The quick engine's live connection: the bar's offer goes out through the dashboard, and what GPT-Live says comes in.
ipcMain.handle("offer", async (event, sdp) => {
  if (event.sender !== bar?.webContents || typeof sdp !== "string") return;
  return live?.offer?.(sdp);
});
ipcMain.on("peer", (event, kind, data) => {
  if (event.sender === bar?.webContents) live?.peerEvent?.(kind, data);
});
// Prepare the local CLI during typing (and, for Astra at the wheel, when the bar shows). No microphone, frames or
// prompt are sent.
ipcMain.on("warm", () => warmUp());
function warmUp() {
  if (
    waylandOnly ||
    !configured() ||
    !(
      provider() === "chatgpt" ||
      (provider() === "bob" && (duo() || astraWheel()))
    ) ||
    live ||
    busy ||
    voice
  )
    return;
  try {
    const candidate = connect();
    const report = candidate.error;
    candidate.error = (message) => {
      if (busy || voice) report(message);
      else if (live === candidate) {
        live = null;
      }
    };
    idleTimer = setTimeout(() => {
      if (live === candidate) {
        candidate.close();
        live = null;
      }
    }, 90000);
  } catch {
    // Reported when they send the request.
  }
}
function runWorkflow(input, voice, failed) {
  shortcuts.reset();
  numbers.clear();
  return workflow(input, {
    directory: app.getPath("userData"),
    voice,
    guard,
    run: (steps, resolveStep) => {
      // The bar can retain focus on Windows when no other window is open.
      // Pure labels use the same validated path as a direct overlay command.
      // Even one non-label step requires takeover checks from the start.
      if (steps.every((step) => step.action === "label")) return act(steps);
      return runBatch(steps, false, resolveStep);
    },
  }).catch((error) => {
    failed?.();
    return error.message;
  });
}
// Only direct bar submissions can run these commands. Never fall through
// to model requests, numbered controls or the normal desktop driver.
async function waylandCommand(event, input) {
  if (!bar?.isFocused() || event.sender !== bar.webContents) return;
  const step = shortcuts.match(input, config.language);
  if (!["scroll", "copy_region", "open", "label"].includes(step?.action))
    return end("note", tr(localOnlyMessage));
  cancel();
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    validate([step]);
    if (step.action === "open" || step.action === "label") {
      bar.hide();
      if (step.action === "open") await openProgram(step.text);
      else mark(step);
    } else {
      if (previous?.error) throw previous.error;
      if (!previous) throw Error("Focus a window before opening Opensky.");
      await wayland.send(step, previous, guard.signal, () => {
        if (!bar.isFocused() || !previous)
          throw Error("Paused · The target changed. Ask again.");
        bar.hide();
      });
    }
    if (token !== epoch) return;
    shortcuts.completed(step);
    finish(tr(step.action === "copy_region" ? "Screenshot copied" : "Done"));
  } catch (e) {
    if (token === epoch) stop(e.message);
  }
}
async function waitInputRelease(token) {
  const origin = screen.getCursorScreenPoint();
  const window = driver.active?.();
  await driver.waitForEnterRelease({
    signal: guard.signal,
    interrupted: () =>
      token !== epoch ||
      bar?.isDestroyed() ||
      bar?.isFocused() ||
      !window ||
      driver.active?.() !== window ||
      movedDuringAction(
        config.pointerMode,
        origin,
        screen.getCursorScreenPoint(),
      ),
  });
}
ipcMain.on("command", (event, input) => {
  if (event.sender !== bar?.webContents || typeof input !== "string") return;
  if (!input.trim()) return;
  if (waylandOnly) return waylandCommand(event, input);
  request = input;
  return run(input);
});
// Buttons in the bar only name a step. They never carry a request or approve.
let confirmUpdate;
ipcMain.on("next", (event, act) => {
  if (event.sender !== bar?.webContents || typeof act !== "string") return;
  const answer = confirmUpdate;
  confirmUpdate = null;
  answer?.(act === "update");
  if (waylandOnly) return;
  if (act === "daily:later") return void (updates.later = true);
  if (act === "daily:on" || act === "daily:off") {
    // An old message must not undo a choice made in Settings since.
    if (typeof config.automaticUpdates !== "boolean")
      change("automaticUpdates", act === "daily:on");
    return;
  }
  if (act.startsWith("setup:")) return setup.open(act.slice(6));
  if (act === "astra:on") return void setupAstra();
  if (act === "astra:off") return void change("astra", false);
  if (act === "listen") return ui("listen");
  if (act !== "retry" && act !== "carry") return;
  // A live conversation has no words to repeat.
  if (!request) return ui("listen");
  const local =
    shortcuts.match(request, config.language) || isWorkflow(request);
  run(
    act === "retry" || local
      ? request
      : "Carry on with this request. Part of it may already be done, so look at the screen first: " +
          request,
  );
});
async function run(input) {
  acted = false;
  const command = numberCommand(input, numbers.active, config.language);
  if (command === undefined) numbers.clear();
  const step =
    command === undefined
      ? shortcuts.match(input, config.language)
      : { action: "numbers", command };
  const target = !step && pointTarget(input, config.language);
  const saved = isWorkflow(input);
  // File operations stay local on GNOME. Replay still requests sharing.
  const localWorkflow = driver.gnome && saved && managesWorkflows(input);
  if (!saved && !step && !configured() && !target) {
    ui("draft", input);
    setup.open("ai");
    return;
  }
  if (live) live.interrupt();
  else cancel();
  watchEscape();
  clearTimeout(idleTimer);
  const token = epoch;
  busy = true;
  ui("busy", true);
  try {
    // Only grant a release window to Enter already held at submission.
    // A button submit or a later keypress must use the normal input guard.
    const enterHeld = driver.enterHeld?.();
    // Wayland has no local control map. Don't open GNOME's screen-sharing
    // dialog just to report that a number command has no matching control.
    if (!localWorkflow && (command === undefined || !compositor))
      await release();
    if (token !== epoch) return;
    if (enterHeld) {
      await waitInputRelease(token);
      if (token !== epoch) return;
    }

    if (saved) {
      await delay(35);
      if (token !== epoch) return;
      const { signal } = guard;
      let kind = "done";
      const result = await runWorkflow(input, false, () => (kind = "reply"));
      if (token !== epoch || signal.aborted) return;
      // Taking over pauses a workflow like any other request.
      if (result.startsWith("Paused · ")) stop(result);
      else finish(tr(result), kind);
    } else if (step) {
      if (!["label", "open", "record"].includes(step.action)) await delay(35);
      if (token !== epoch) return;
      const result =
        step.action === "numbers"
          ? await navigate(step.command)
          : await act([step], true);
      if (token === epoch) {
        shortcuts.completed(step);
        const done = tr("Done");
        // Advice about the numbers isn't a success. It goes in the bar.
        const note = step.action === "numbers" && result && result !== done;
        finish(result || done, note ? "note" : "done");
      }
    } else {
      if (target) {
        arm();
        status(tr("Looking at your screen"));
      }
      if (await guard.point(input, config.language)) {
        if (token === epoch) finish(tr("Marked"));
        return;
      }
      if (token !== epoch) return;
      if (!configured()) {
        finish(tr("Couldn’t find that on your screen."), "reply");
        return;
      }
      const client = connect();
      const request = client.ask(input);
      // Realtime starts its own epoch synchronously inside ask().
      const requestEpoch = epoch;
      await request.catch((e) => {
        if (requestEpoch === epoch) client.fail(e.message);
      });
    }
  } catch (e) {
    if (token === epoch) stop(e.message);
  }
}
function windowFor(file, options) {
  const win = new BrowserWindow({
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
    ...options,
  });
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, file + ".html"));
  return win;
}
function cleanup() {
  numbers.clear();
  guard.reset();
  epoch++;
  disarm();
  stopActiveWatch?.();
  stopActiveWatch = null;
  clearTimeout(idleTimer);
  clearTimeout(escapeTimer);
  clearTimeout(clearMarks);
  updates.schedule(false);
  driver.close?.();
  closeLabelWorker();
  live?.close();
  live = null;
  auth?.close();
  auth = null;
  whisper?.close();
  onDevice?.close();
  setup?.close();
}
if (relaunch) {
  app.relaunch({
    // An AppImage unmounts its own executable when it exits.
    execPath: process.env.APPIMAGE || process.execPath,
    args: [...process.argv.slice(1), "--ozone-platform=x11"],
  });
  app.exit();
} else if (
  !app.requestSingleInstanceLock({ waylandOnly }) ||
  process.argv.includes("--stop")
)
  app.quit();
else
  app.whenReady().then(() => {
    startedAtLogin = login.launchedAtLogin();
    locale = language(app.getPreferredSystemLanguages()[0] || app.getLocale());
    configPath = path.join(app.getPath("userData"), "preferences.json");
    if (driver.gnome) {
      const file = path.join(app.getPath("userData"), "gnome-session");
      driver.portal.token = {
        load: () => {
          try {
            return fs.readFileSync(file, "utf8");
          } catch {
            return null;
          }
        },
        save: (token) => fs.writeFileSync(file, token, { mode: 0o600 }),
      };
      // GNOME has its own stop button. Stop listening too, not just sharing.
      driver.portal.ended = (message) => {
        if (busy || voice) stop(message);
      };
    }
    if (fs.existsSync(configPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(configPath, "utf8"));
        if (saved && typeof saved === "object")
          config = waylandOnly ? { language: saved.language } : saved;
      } catch {
        console.warn("Could not read preferences. Using defaults.");
      }
    }
    packagedWhisper();
    useConnectorFolder(path.join(app.getPath("userData"), "connector"));
    // Voice works with every model here. Keep the choice of anyone who made one.
    if (whisper) config = { localVoice: true, ...config };
    session.defaultSession.setDisplayMediaRequestHandler(
      async (req, callback) => {
        if (waylandOnly || req.frame !== bar.webContents.mainFrame)
          return callback({});
        const token = epoch;
        const selected = driver.gnome && driver.portal.bounds;
        if (driver.gnome && !selected) return callback({});
        try {
          const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: { width: 0, height: 0 },
          });
          if (token !== epoch) return callback({});
          if (driver.gnome) {
            const source =
              selected === driver.portal.bounds &&
              portalSource(sources, screen.getAllDisplays(), selected);
            return callback(source ? { video: source } : {});
          }
          const video =
            sources.find((s) => s.display_id === String(primary().id)) ||
            (sources.length === 1 ? sources[0] : null);
          callback(video ? { video } : {});
        } catch {
          callback({});
        }
      },
    );
    // GNOME forgets skipTaskbar when a window hides, then announces that it
    // “is ready” each time it returns. A toolbar never gets that notification.
    const type = driver.gnome ? { type: "toolbar" } : {};
    overlay = windowFor("overlay", {
      focusable: false,
      ...type,
      ...primary().bounds,
    });
    overlay.setIgnoreMouseEvents(true);
    bobCursor.prepare();
    tryOnce(path.join(app.getPath("userData"), "open-windows.trying"));
    bar = windowFor("bar", {
      ...compact,
      ...(mac ? { type: "panel" } : type),
    });
    visibility = new Visibility(bar);
    if (waylandOnly)
      bar.on("blur", () => {
        previous = undefined;
      });
    bar.setBounds(layout.place(primary().workArea, null));
    if (process.platform === "win32")
      stopActiveWatch = watchActiveWindow(bar, () => {
        previous = driver.active();
      });
    if (!waylandOnly) {
      onDevice = new OnDevice({
        programs: packagedPrograms("llama"),
        folder: path.join(app.getPath("userData"), "models"),
        changed: (state) => setup?.send("onDevice", state),
      });
      setup = new Setup({
        permissions: permissionState,
        transcribe: (audio, signal) =>
          transcribe(audio, fetch, signal, languageCode(config.language), tr),
        isScroll: (text) =>
          shortcuts.match(text, config.language)?.action === "scroll",
        stopListening: () => {
          ui("reset");
          bar.hide();
        },
        showBar: show,
        remember,
      });
    }
    const toggle = () => {
      if (!bar.isVisible() && setup?.pressed()) return;
      // The quick engine: the shortcut starts him listening, and pressed again, stops him.
      const quick = provider() === "bob" && config.bobSecret && duo();
      if (bar.isVisible() && (bar.isFocused() || (quick && voice))) {
        stop("", "the shortcut");
        bar.hide();
      } else if (quick && config.voice !== false && !busy) listenNow();
      else open();
    };
    hotkey = new Hotkey(globalShortcut, toggle);
    handoffsReady = true;
    listenForHandoffs();
    // This Mac keeps its dashboard's address itself, so the app needn't have one built in.
    if (config.bobSecret && !config.bobUrl)
      try {
        write({ ...config, bobUrl: dashboardUrl() });
      } catch {
        // The built-in one is used until it can be kept.
      }
    if (bobBuild) {
      lastEnd = new LastEnd(path.join(app.getPath("userData"), "running.json"));
      bobLog(lastEnd.started());
    }
    powerMonitor.on?.("resume", () => {
      // The old line may have died while the Mac slept.
      handoffs?.stop();
      handoffs = null;
      listenForHandoffs();
    });
    // GNOME and the Wayland-only mode set their shortcut in the desktop.
    if (!driver.gnome && !waylandOnly)
      hotkey.start(config.shortcut).then((value) => {
        shortcut = value;
        refreshSettings();
        presence.refresh();
      });
    presence = new Presence({ state: presenceState, choose, open: show, tr });
    applyPresence();
    if (!waylandOnly) {
      if (bobBuild) startBobUpdates();
      else updates.schedule(config.automaticUpdates);
    }
    // macOS activates the app on its first launch. That must not reveal a
    // login start; a later Dock click still opens the bar.
    app.on("activate", (_, visible) => {
      if (setup?.active) return visible ? undefined : setup.returnToWindow();
      if (!startedAtLogin || barReady) open();
    });
    app.on("second-instance", (_, argv, _cwd, data) => {
      if (argv.includes("--stop")) {
        stop();
        if (!bar.isDestroyed()) bar.hide();
      } else if (argv.includes("--settings") && !waylandOnly)
        choose("settings");
      else if (
        !argv.includes(LOGIN_FLAG) &&
        Boolean(data?.waylandOnly) === waylandOnly
      )
        open();
    });
    function displayChanged(_event, _display, changed) {
      if (bar.isDestroyed()) return;
      // Bob, 12/17: macOS reports the work area moving when the Dock or menu bar changes. The screen itself is the same, so
      // work goes on.
      const screenMoved =
        !Array.isArray(changed) || changed.some((m) => m !== "workArea");
      if (
        screenMoved &&
        (busy || reviewing() || numbers.active || numberedEpoch === epoch)
      )
        stop(tr("Display changed. Ask again."), "the display changed");
      position();
    }
    screen.on("display-metrics-changed", displayChanged);
    screen.on("display-removed", displayChanged);
    if (waylandOnly) screen.on("display-added", displayChanged);
    // A login launch waits in the tray; the shortcut and tray menu still work.
    bar.once("ready-to-show", () => {
      barReady = true;
      if (startedAtLogin) return;
      if (!waylandOnly && !config.onboarded)
        return firstPairing()
          ? pairBob()
          : setup.open(config.setupStep || "welcome");
      if (process.argv.includes("--settings") && !waylandOnly)
        return choose("settings");
      visibility.showOnReady(show, voice);
    });
    bar.on("closed", () => {
      cleanup();
      app.quit();
    });
  });
app.on("will-quit", () => {
  lastEnd?.closed();
  bobUpdates?.quitting();
  astraHands?.close();
  cleanup();
  globalShortcut.unregisterAll();
});
