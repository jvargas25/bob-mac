const test = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("../app/commands");
const { Guard, needsReview } = require("../app/controls/guard");
const { controlMap, hints, hit, cleanName } = require("../app/controls/map");
const { Access } = require("../app/controls/platform");
const { saveConfig, reviewModes } = require("../app/providers");
const bounds = { x: 0, y: 0, width: 1200, height: 800 };
const click = { action: "click", x: 500, y: 500 };
const button = {
  id: "local-only-id",
  role: "button",
  name: "Search",
  x: 550,
  y: 380,
  width: 100,
  height: 40,
};
const view = (...controls) => ({ window: "private-window", controls });
const noop = async () => {};
function setup({
  snapshot = () => view(button),
  screen = [],
  allow = true,
  press = () => true,
  matches = () => true,
  reviewMode,
  ...more
} = {}) {
  const events = [];
  const guard = new Guard({
    bounds: () => bounds,
    access: new Access(
      {
        snapshot,
        press: (arg) => {
          events.push("press");
          return press(arg);
        },
        matches: (arg) => {
          events.push("matches");
          return matches(arg);
        },
      },
      120,
    ),
    read: async () => screen.shift() ?? "before",
    patchMatches: (a, b) => a === b,
    approve: async (proposal) => {
      events.push("ask");
      return typeof allow === "function" ? allow(proposal) : allow;
    },
    showLabel: (s) => events.push(s),
    delay: noop,
    reviewMode,
    ...more,
  });
  return { guard, events };
}

test("only named, in-bounds controls are eligible and native identities stay private", () => {
  const list = controlMap(
    view(
      button,
      { ...button, role: "input" },
      { ...button, x: -2 },
      { ...button, height: Infinity },
      { ...button, name: "hello@example.net" },
    ),
    bounds,
  );
  assert.equal(list.length, 1);
  assert.equal(hit(list, 500, 500).target.control, button);
  assert.equal(hit([...list, ...list], 500, 500), null);
  assert.match(hints(list), /\["button","Search",500,500\]/);
  assert.doesNotMatch(hints(list), /private-window|local-only-id|example/);
  for (const s of [
    "user@test.org",
    "secret",
    "sk-private",
    "Bearer abc",
    "otp code",
    "a\nDelete",
    "123 456 789",
    "https://example.org",
    "\u202Etxt",
    "x".repeat(97),
  ])
    assert.equal(cleanName(s), "");
  assert.equal(cleanName("  검색  "), "검색");
});
test("sharing is explicit, and changing a custom destination revokes it", () => {
  const prefs = {
    provider: "custom",
    model: "vision",
    baseUrl: "https://one.example/v1",
    key: "",
    preferences: "",
  };
  const initial = saveConfig({}, prefs, {}, {});
  assert.equal(initial.shareControls, false);
  const consent = saveConfig(
    initial,
    { ...prefs, shareControls: true },
    {},
    {},
  );
  assert.equal(consent.shareControls, true);
  assert.equal(
    saveConfig(
      consent,
      { ...prefs, baseUrl: "https://two.example/v1", shareControls: true },
      {},
      {},
    ).shareControls,
    false,
  );
  assert.equal(
    saveConfig(
      consent,
      { ...prefs, provider: "chatgpt", model: "vision" },
      {},
      {},
    ).shareControls,
    false,
  );
});
test("local detection starts with no wait for the helper, labels are optional", async () => {
  let release;
  const { guard } = setup({
    snapshot: () => new Promise((resolve) => (release = resolve)),
  });
  assert.equal(await guard.observe("before"), "");
  release(view(button));
  const hint = guard.observe("before", true);
  release(view(button));
  assert.match(await hint, /Search/);
  const stale = guard.observe("before", true);
  guard.reset();
  release(view(button));
  assert.equal(await stale, "");
});
test("exact local pointing rechecks identity and never presses a button", async () => {
  const { guard, events } = setup();
  assert.equal(await guard.point("Point to the search button."), true);
  assert.deepEqual(events, [
    "matches",
    { action: "label", x: 500, y: 500, text: "search button" },
  ]);
  for (const args of [
    { snapshot: () => view(button, button) },
    { matches: () => false },
    { snapshot: () => null },
  ]) {
    const { guard, events } = setup(args);
    assert.equal(await guard.point("Highlight search"), false);
    assert(!events.includes("press"));
  }
});
test("Chinese pointing marks a unique button locally and checks its identity", async () => {
  for (const [language, input, name, label] of [
    ["auto", "指出静音按钮", "静音", "静音按钮"],
    ["zh", "請指出靜音按鈕。", "靜音", "靜音按鈕"],
    ["zh-Hans", "指出搜尋按鈕", "搜尋", "搜尋按鈕"],
    ["zh-Hant", "请指出 Search 按钮！", "Search", "Search按钮"],
  ]) {
    const { guard, events } = setup({
      snapshot: () => view({ ...button, name }),
    });
    assert.equal(await guard.point(input, language), true);
    assert.deepEqual(events, [
      "matches",
      { action: "label", x: 500, y: 500, text: label },
    ]);
  }
});
test("Chinese pointing leaves ambiguous, stale and compound requests alone", async () => {
  const mute = { ...button, name: "静音" };
  for (const args of [
    { snapshot: () => view(mute, { ...mute, id: "other" }) },
    { snapshot: () => view(mute, { ...button, name: "静音按钮" }) },
    { snapshot: () => view({ ...mute, role: "link" }) },
    { snapshot: () => view({ ...mute, name: "取消静音" }) },
    { snapshot: () => view(mute), matches: () => false },
  ]) {
    const { guard, events } = setup(args);
    assert.equal(await guard.point("指出静音按钮"), false);
    assert(events.every((event) => event === "matches"));
  }
  let reads = 0;
  const { guard } = setup({
    snapshot: () => {
      reads++;
      return view(mute);
    },
  });
  for (const input of [
    "指出按钮",
    "指出静音按钮，然后点击",
    "指出静音按钮再指出取消按钮",
    "指出靜音然後點擊退出按鈕",
    "指出" + "名".repeat(95) + "按钮",
    "点击静音按钮",
  ])
    assert.equal(await guard.point(input), false);
  assert.equal(await guard.point("指出静音按钮", "fr"), false);
  assert.equal(reads, 0);
});
test("centered navigation buttons require approval before native activation", async () => {
  const { guard, events } = setup({ screen: ["before", "after"] });
  await guard.observe("before");
  const before = await guard.before(click, noop);
  assert.equal(before.pressed, true);
  assert.equal(before.item.name, "Search");
  assert.deepEqual(events, ["ask", "press"]);
  assert.match(await guard.after(click, false), /screen changed/);
  assert.equal(guard.takeFrame(), "after");
  assert.equal(guard.takeFrame(), null);
  for (const step of [
    click,
    { ...click, x: 509 },
    { ...click, action: "double_click" },
  ]) {
    const { guard, events } = setup({ allow: false });
    await guard.observe("before");
    await assert.rejects(guard.before(step, noop), /cancelled/);
    assert.deepEqual(events, ["ask"]);
  }
});
test("an approval applies once to the original target and cannot come from model text", async () => {
  const { guard, events } = setup({
    snapshot: () => view({ ...button, name: "Send" }),
    allow: false,
  });
  await guard.observe("before");
  await assert.rejects(
    guard.before({ ...click, confirmed: true, text: "approved" }, noop),
    /cancelled/,
  );
  assert.deepEqual(events, ["ask"]);
  for (const name of ["Send", "Buy now", "Delete", "Confirm", "Post", "전송"])
    assert(needsReview(click, { ...button, name, x: 500, y: 500 }));
  for (const step of [
    { action: "press", text: "enter" },
    { action: "press", text: "primary+shift+enter" },
    { action: "type", text: "text" },
    { action: "copy_region" },
    { action: "record" },
    click,
  ])
    assert(needsReview(step));
  assert(!needsReview({ action: "scroll", dy: 100 }));
});
test("action approval level is saved and never loosens by itself", () => {
  const prefs = { provider: "chatgpt", model: "vision", preferences: "" };
  assert.equal(saveConfig({}, prefs, {}, {}).reviewMode, "matters");
  // Someone who set up an earlier version keeps being asked every time.
  assert.equal(
    saveConfig({ onboarded: true }, prefs, {}, {}).reviewMode,
    "all",
  );
  for (const mode of reviewModes)
    assert.equal(
      saveConfig({}, { ...prefs, reviewMode: mode }, {}, {}).reviewMode,
      mode,
    );
  const clicks = saveConfig({}, { ...prefs, reviewMode: "clicks" }, {}, {});
  for (const value of [undefined, "bogus", 1, null])
    assert.equal(
      saveConfig(clicks, { ...prefs, reviewMode: value }, {}, {}).reviewMode,
      "clicks",
    );
});
test("a new connection or custom API root resets action approval", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text),
    decryptString: (secret) => secret.toString(),
  };
  const chatgpt = {
    provider: "chatgpt",
    model: "mock",
    preferences: "",
    reviewMode: "never",
  };
  let saved = saveConfig({}, chatgpt, storage, {});
  assert.equal(saved.reviewMode, "never");
  assert.equal(
    saveConfig(saved, { ...chatgpt, slow: true }, storage, {}).reviewMode,
    "never",
  );
  const custom = {
    provider: "custom",
    baseUrl: "https://gateway.example.com/v1/",
    key: "key",
    model: "vision/model",
    preferences: "",
    reviewMode: "never",
  };
  saved = saveConfig(saved, custom, storage, {});
  assert.equal(saved.reviewMode, "matters");
  saved = saveConfig(saved, { ...custom, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "never");
  assert.equal(
    saveConfig(saved, { ...custom, slow: true }, storage, {}).reviewMode,
    "never",
  );
  saved = saveConfig(
    saved,
    { ...custom, baseUrl: "https://gateway.example.com/team/v1/" },
    storage,
    {},
  );
  assert.equal(saved.reviewMode, "matters");
  saved = saveConfig(saved, { ...chatgpt, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "matters");
  saved = saveConfig(saved, { ...chatgpt, reviewMode: "never" }, storage, {});
  assert.equal(saved.reviewMode, "never");
  saved = saveConfig(saved, custom, storage, {});
  assert.equal(saved.reviewMode, "matters");
  // Moving to another AI never turns off questions someone asked for.
  saved = saveConfig(saved, { ...chatgpt, reviewMode: "all" }, storage, {});
  assert.equal(saved.reviewMode, "all");
});
test("action approval levels ask for the selected subset of actions", async () => {
  const others = [
    { action: "press", text: "enter" },
    { action: "type", text: "text" },
    { action: "copy_region" },
    { action: "record" },
  ];
  for (const [mode, askClicks, askOthers] of [
    ["all", true, true],
    ["clicks", true, false],
    ["never", false, false],
  ]) {
    const first = setup({ reviewMode: () => mode });
    await first.guard.observe("before");
    await first.guard.before(click, noop);
    assert.equal(first.events.includes("ask"), askClicks, mode);
    for (const step of others) {
      const { guard, events } = setup({ reviewMode: () => mode });
      await guard.observe("before");
      await guard.before(step, noop);
      assert.equal(events.includes("ask"), askOthers, mode);
    }
  }
  for (const reviewMode of [undefined, () => "bogus"]) {
    const { guard, events } = setup({ reviewMode });
    await guard.observe("before");
    await guard.before(click, noop);
    assert(events.includes("ask"));
  }
});
test("reducing model prompts never waives sensitive workflow approvals", async () => {
  for (const step of [
    click,
    { action: "press", text: "enter" },
    { action: "type", text: "test" },
    { action: "record", seconds: 1 },
    { action: "copy_region" },
  ]) {
    const { guard, events } = setup({
      reviewMode: () => "never",
      allow: false,
    });
    await guard.observe("before");
    await assert.rejects(
      guard.before(step, noop, { requireReview: true }),
      /cancelled/,
    );
    assert(events.includes("ask"));
    assert(!events.includes("press"));
  }
});

test("if an approved target changes, or a native press fails, never retry with the pointer", async () => {
  for (const options of [
    { screen: ["changed"] },
    { press: () => false },
    {
      press: () => {
        throw Error("unavailable");
      },
    },
  ]) {
    const { guard, events } = setup({
      ...options,
      snapshot: () => view({ ...button, name: "Delete" }),
    });
    await guard.observe("before");
    await assert.rejects(guard.before(click, noop), /Paused/);
    assert.deepEqual(events, options.screen ? ["ask"] : ["ask", "press"]);
  }
});
test("a fresh patch is checked at the raw click even if the app lacks controls", async () => {
  const { guard, events } = setup({
    snapshot: () => null,
    screen: ["before", "moved"],
  });
  await guard.observe("before");
  const result = await guard.before(click, noop);
  await assert.rejects(guard.recheck(result, click), /changed/);
  assert.deepEqual(events, ["ask"]);
});
test("no progress stops a dependent batch and blocks even a slightly shifted repeat of a native press", async () => {
  const { guard, events } = setup();
  await guard.observe("before");
  await guard.before(click, noop);
  assert.match(
    await guard.after(click, true),
    /Remaining actions were skipped/,
  );
  assert(guard.unverified);
  await assert.rejects(
    guard.before({ action: "press", text: "enter" }, noop),
    /Waiting/,
  );
  await guard.observe("before");
  await assert.rejects(
    guard.before({ ...click, x: 501 }, noop),
    /no visible effect/,
  );
  assert.deepEqual(events, ["ask", "press"]);
  guard.reset();
  assert.equal(guard.unverified, false);
});
test("an unverified coordinate click cannot cross a rounding boundary to retry", async () => {
  const { guard, events } = setup({ snapshot: () => view() });
  const first = { ...click, x: 502, y: 502 };
  await guard.observe("before");
  await guard.before(first, noop);
  await guard.after(first, false);
  await guard.observe("before");
  for (const point of [
    { x: 503, y: 502 },
    { x: 502, y: 503 },
    { x: 498, y: 498 },
  ]) {
    await assert.rejects(
      guard.before({ ...click, ...point }, noop),
      /no visible effect/,
    );
  }
  assert.deepEqual(events, ["ask"]);
  await guard.before({ ...first, x: 507 }, noop);
  assert.deepEqual(events, ["ask", "ask"]);
});
test("coordinate retry protection respects the gesture and ends with the command", async () => {
  const { guard, events } = setup({ snapshot: () => view() });
  await guard.observe("before");
  await guard.before(click, noop);
  await guard.after(click, false);
  await guard.observe("before");
  await guard.before({ ...click, action: "right_click" }, noop);
  guard.reset();
  await guard.observe("before");
  await guard.before(click, noop);
  assert.deepEqual(events, ["ask", "ask", "ask"]);
});
test("an unverified positionless click cannot repeat while the screen is unchanged", async () => {
  const { guard, events } = setup({ snapshot: () => view() });
  const bare = { action: "click" };
  await guard.observe("before");
  await guard.before(bare, noop);
  await guard.after(bare, false);
  await guard.observe("before");
  await assert.rejects(guard.before(bare, noop), /no visible effect/);
  assert.deepEqual(events, ["ask"]);
  // A different gesture or a positioned click is still allowed.
  await guard.before({ action: "right_click" }, noop);
  assert.deepEqual(events, ["ask", "ask"]);
});
test("aborted or empty reads in before() never overwrite observation", async () => {
  const { guard } = setup();
  let release;
  guard.read = () => new Promise((resolve) => (release = resolve));
  const pending = guard.before({ action: "type", text: "hi" }, noop);
  guard.reset();
  await guard.observe("fresh-turn-2");
  const turn2 = guard.observation;
  release("stale-turn-1");
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(guard.observation, turn2);

  const empty = setup().guard;
  empty.read = async () => null;
  await assert.rejects(
    empty.before({ action: "type", text: "hi" }, noop),
    /target changed/,
  );
  assert.equal(empty.observation, null);
});
test("a late screen update is sampled once without sending more input", async () => {
  const { guard, events } = setup({
    screen: ["before", "before", "after", "after", "next"],
  });
  await guard.observe("before");
  await guard.before(click, noop);
  assert.match(await guard.after(click, false), /screen changed/);
  await guard.before(click, noop);
  assert.match(await guard.after(click, false), /screen changed/);
  assert.deepEqual(events, ["ask", "press", "ask", "press"]);
});
test("unrelated motion cannot confirm a click or unlock dependent input", async () => {
  const { guard } = setup({ screen: ["before", "clock1", "clock2"] });
  await guard.observe("before");
  await guard.before(click, noop);
  const samples = [];
  guard.patchMatches = (baseline, current, step) => {
    assert.equal(baseline, "before");
    assert.equal(step, click);
    samples.push(current);
    return true;
  };
  assert.match(
    await guard.after(click, true),
    /near the click.*Remaining actions were skipped/,
  );
  assert.deepEqual(samples, ["clock1", "clock2"]);
  assert.equal(guard.takeFrame(), "clock2");
  assert.equal(guard.unverifiedClick, true);
  await assert.rejects(
    guard.before({ action: "press", text: "enter" }, noop),
    /Waiting/,
  );
  guard.reset();
  assert.equal(guard.unverifiedClick, false);
});
test("delayed local feedback counts and unrelated actions keep whole-frame checks", async () => {
  const { guard } = setup({ screen: ["clock", "local", "scrolled"] });
  guard.patchMatches = (baseline, current, step) => {
    assert.equal(step, click);
    return current === "clock";
  };
  await guard.observe("before");
  assert.match(await guard.after(click, false), /screen changed/);
  assert.equal(guard.takeFrame(), "local");
  assert.equal(guard.unverified, false);
  assert.match(
    await guard.after({ action: "scroll", dy: 3 }, false),
    /screen changed/,
  );
  assert.equal(guard.takeFrame(), "scrolled");
});
test("cancellation discards pending approval and verification", async () => {
  const { guard, events } = setup({
    snapshot: () => view({ ...button, name: "Pay" }),
    allow: () => {
      guard.reset();
      return true;
    },
  });
  await guard.observe("before");
  await assert.rejects(guard.before(click, noop), { name: "AbortError" });
  assert.deepEqual(events, ["ask"]);
  await guard.observe("before");
  guard.read = () => {
    guard.reset();
    return "after";
  };
  await assert.rejects(guard.after(click, false), { name: "AbortError" });
  assert.equal(guard.takeFrame(), null);
});
test("timeouts cancel a slow native request and discard its late result", async () => {
  const access = new Access(
    {
      snapshot: ({ signal }) =>
        new Promise((resolve) =>
          signal.addEventListener("abort", () => resolve(view(button))),
        ),
    },
    10,
  );
  assert.equal(await access.run("snapshot"), null);
});

test("open aliases resolve to listed programs and still run without review", () => {
  for (const text of ["Safari", "Google Chrome", "Finder", "System Settings"]) {
    const [step] = validate([{ action: "open", text }]);
    assert.equal(needsReview(step), false, text);
  }
});

// The quick engine's batches (12/21: "with multi-turn complex tasks, it fails pretty hardcore").
const quick = { reviewMode: () => "never" };
test("a click into a field that already had the cursor: the words decide whether it worked", async () => {
  const type = { action: "type", text: "blue mug" };
  const { guard } = setup({ ...quick, snapshot: () => view() });
  await guard.observe("before");
  await guard.before(click, noop, { page: "check" });
  assert.equal(await guard.after(click, true, { typing: true }), "");
  assert.equal(guard.unverified, false);
  await guard.before(type, noop, { page: "check" });
  // They came out somewhere else on the screen: nothing follows, above all no Enter.
  guard.read = async () => "elsewhere";
  guard.patchMatches = () => true;
  assert.match(
    await guard.after(type, true),
    /didn't show up where you clicked/,
  );
  assert(guard.unverified);
  // And where he clicked: on he goes.
  const good = setup({ ...quick, snapshot: () => view() }).guard;
  await good.observe("before");
  await good.before(click, noop);
  await good.after(click, true, { typing: true });
  await good.before(type, noop);
  good.read = async () => "typed";
  assert.match(await good.after(type, true), /The screen changed/);
  assert.equal(good.unverified, false);
});
test("a slow page: more patience when steps depend on it, and what came late counts", async () => {
  const slow = setup({
    ...quick,
    snapshot: () => view(),
    screen: ["before", "before", "before", "before", "after"],
  }).guard;
  await slow.observe("before");
  await slow.before(click, noop);
  assert.match(
    await slow.after(click, true, { patience: 600 }),
    /The screen changed/,
  );
  const { guard } = setup({ ...quick, snapshot: () => view() });
  await guard.observe("before");
  await guard.before(click, noop);
  await guard.after(click, false);
  guard.progressed();
  await guard.observe("before");
  await guard.before(click, noop);
});
test("a later step is only done while what he chose is still there", async () => {
  const { guard } = setup({ screen: ["before", "after"] });
  await guard.observe("before");
  assert.equal(await guard.stillThere(click), true);
  assert.equal(await guard.stillThere(click), false);
  assert.equal(await guard.stillThere({ action: "click" }), true);
  // Save looks the same, but a list of suggestions opened under what he typed.
  const { guard: list } = setup({
    patchMatches: () => true,
    samePage: (a, b) => a === b,
    screen: ["before", "suggestions"],
  });
  await list.observe("before");
  assert.equal(await list.stillThere(click), true);
  assert.equal(await list.stillThere(click), false);
});
test("the page turned while he was choosing: he looks again, but a film doesn't stop him for good", async () => {
  const same = { patchMatches: () => true, samePage: (a, b) => a === b };
  const { guard, events } = setup({
    ...quick,
    ...same,
    snapshot: () => view(),
    screen: ["p1", "p2", "p3"],
  });
  for (const key of ["tab", "enter"]) {
    const { guard: keys } = setup({ ...quick, ...same, screen: ["other"] });
    await keys.observe("before");
    await assert.rejects(
      keys.before({ action: "press", text: key }, noop, { page: "check" }),
      /changed/,
    );
  }
  const typed = setup({ ...quick, ...same, screen: ["suggestions"] }).guard;
  await typed.observe("before");
  await typed.before({ action: "press", text: "enter" }, noop, {
    page: "skip",
  });
  // A page that keeps loading is looked at twice more at most.
  for (const n of [0, 1]) {
    await guard.observe(`p${n}`);
    await assert.rejects(
      guard.before(click, noop, { page: "check" }),
      /changed/,
    );
  }
  await guard.observe("p2");
  await guard.before(click, noop, { page: "check" });
  // A film: keys and clicks go on at once.
  const film = setup({
    ...quick,
    ...same,
    snapshot: () => view(),
    screen: ["f1", "f2", "f3"],
  }).guard;
  await film.observe("f0");
  film.restless = true;
  const space = { action: "press", text: "space" };
  await film.before(space, noop, { page: "check" });
  await film.before(click, noop, { page: "check" });
  assert.equal(await film.stillThere(click), true);
  film.reset();
  assert.equal(film.restless, false, "only for this command");
  assert.deepEqual(events, []);
});
test("a tick the pointer half covers is a change", async () => {
  const { guard } = setup({
    ...quick,
    snapshot: () => view(),
    patchMatches: () => true,
    sameSpot: (a, b) => a === b,
    pointer: () => ({ x: 500, y: 500 }),
    screen: ["before", "hovering", "ticked"],
  });
  await guard.observe("before");
  const before = await guard.before(click, noop);
  await guard.recheck(before, click);
  assert.match(await guard.after(click, true), /The screen changed/);
});
test("a page that keeps changing somewhere else doesn't cost him the click", async () => {
  // An ad turns over, pictures come in: never the same page twice.
  const restless = {
    ...quick,
    patchMatches: () => true,
    samePage: () => false,
    snapshot: () => view(),
    screen: Array(12).fill("moving"),
  };
  const press = async (more, snapshot) => {
    const { guard } = setup({
      ...restless,
      ...more,
      ...(snapshot ? { snapshot } : {}),
    });
    await guard.observe("before");
    return guard.before({ ...click, x: 120 }, noop, { page: "check" });
  };
  await assert.rejects(
    press({ sameNear: () => false }, () => view({ ...button, x: 900 })),
    /changed/,
  );
  await press({ sameNear: () => true }, () => view({ ...button, x: 900 }));
  // It moves right there too, but the app says it's the very same button, the only one of that name.
  const on = async (controls) => {
    const { guard } = setup({
      ...restless,
      sameNear: () => false,
      snapshot: () => view(...controls),
    });
    await guard.observe("before");
    return guard.before(click, noop, { page: "check" });
  };
  await on([button]);
  await assert.rejects(
    on([button, { ...button, id: "b2", y: 700 }]),
    /changed/,
  );
  // Links opened one after the other in tabs beside this page.
  const { guard } = setup(restless);
  await guard.observe("before");
  assert.equal(await guard.stillThere(click, false, [], true), true);
  assert.equal(await guard.stillThere(click), false);
});
test("the names on the controls come in the picture's pixels when he aims in those", async () => {
  const { guard } = setup();
  assert.match(
    await guard.observe("before", true, { w: 1440, h: 900 }),
    /\["button","Search",720,450\]/,
  );
});
test("the picture differs there, but the app says it's the same control: he goes on; never on another page", async () => {
  const save = { ...button, id: "save", name: "Save" };
  const other = { ...save, id: "other", name: "Cancel", y: 480 };
  const make = (snapshot, more = {}) =>
    setup({
      ...quick,
      // It looks different where he clicks: words he typed beside it.
      patchMatches: () => false,
      samePage: () => true,
      snapshot,
      screen: Array(9).fill("typed"),
      ...more,
    }).guard;
  const try_ = async (guard, typed) => {
    await guard.observe("before");
    return guard.stillThere(click, false, typed);
  };
  assert.equal(await try_(make(() => view(save, other))), true);
  // The same words, but another control now, or in another place, or twice.
  let n = 0;
  const swapped = () => view(n++ ? { ...save, id: "new" } : save);
  assert.equal(await try_(make(swapped)), false);
  n = 0;
  const moved = () => view(n++ ? { ...save, y: 372 } : save);
  assert.equal(await try_(make(moved)), false);
  const twice = () => view(save, { ...other, name: "Save" });
  assert.equal(await try_(make(twice)), false);
  // The page turned: never, unless it only went dark.
  const page = { samePage: () => false };
  assert.equal(
    await try_(
      make(() => view(save), page),
      [],
    ),
    false,
  );
  const dark = { samePage: () => false, recolored: () => true };
  assert.equal(await try_(make(() => view(save), dark)), true);
  // The fields he typed in go along, so his own words don't count.
  let told;
  const typed = [{ left: 1, top: 2, w: 3, h: 4 }];
  await try_(
    make(() => view(save), { samePage: (a, b, t) => ((told = t), true) }),
    typed,
  );
  assert.equal(told, typed);
});
test("Tab goes to the field after it, when the app lists one there", async () => {
  const field = (id, y) => ({ ...button, id, role: "field", name: id, y });
  const controls = [
    field("First", 300),
    field("Last", 380),
    { ...button, y: 460 },
  ];
  const { guard } = setup({ ...quick, snapshot: () => view(...controls) });
  await guard.observe("before");
  const map = await guard.chosen.map;
  assert.equal(await guard.fieldAfter(map[0]), map[1]);
  assert.equal(await guard.fieldAfter(map[1]), null, "a button isn't one");
  assert.equal(await guard.fieldAfter(map[2]), null);
});
test("the quick engine gets places to use, not one click at a time", () => {
  const list = controlMap(view(button), bounds);
  assert.match(hints(list, { w: 1440, h: 900 }), /Use these places for clicks/);
  assert.doesNotMatch(hints(list, { w: 1440, h: 900 }), /once, then check/);
  assert.match(hints(list), /once, then check/);
});

test("Bob's own rule: nothing asks, not a number or a saved routine either, but his words must lead to what it costs", async () => {
  const send = { ...button, name: "Send" };
  const vouched = [];
  const make = (yes) =>
    setup({
      ...quick,
      trusted: () => true,
      vouch: async ({ kind, item }) => (vouched.push([kind, item?.name]), yes),
      snapshot: () => view(send),
    });
  const { guard, events } = make(true);
  await guard.observe("before");
  await guard.before(click, noop, { requireReview: true });
  assert.ok(!events.includes("ask"));
  assert.equal(guard.asks(click, { number: 3, name: "Send" }, "send"), false);
  const no = make(false);
  await no.guard.observe("before");
  await assert.rejects(no.guard.before(click, noop), /didn’t ask for that/);
  assert.deepEqual(
    no.events.filter((e) => e === "press" || e === "ask"),
    [],
  );
  assert.deepEqual(vouched, [
    ["send", "Send"],
    ["send", "Send"],
  ]);
  // Nothing at stake: not even that.
  const plain = setup({
    ...quick,
    trusted: () => true,
    vouch: async () => assert.fail("asked about nothing"),
  });
  await plain.guard.observe("before");
  await plain.guard.before(click, noop);
});
