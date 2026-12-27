const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  tidy,
  openNow,
  appFor,
  whatsOpen,
  tryOnce,
} = require("../app/open-windows");
const { openOnMac } = require("../app/mac-actions");

const big = { layer: 0, width: 900, height: 700 };
const raw = [
  { app: "Window Server", title: "Menubar", layer: 24, onScreen: true },
  { app: "Bob", title: "Opensky Bar", ...big, onScreen: true },
  {
    id: 5,
    app: "Comet",
    title: "Blue mugs | Kiln & Table",
    ...big,
    onScreen: true,
  },
  {
    id: 5,
    app: "Comet",
    title: "Blue mugs | Kiln & Table",
    ...big,
    onScreen: true,
  },
  { app: "Comet", title: "Inbox (3)", ...big, onScreen: false },
  { app: "Comet", title: "", layer: 0, width: 1, height: 1, onScreen: false },
  { app: "Claude", title: "Claude", ...big, onScreen: false },
  { app: "Finder", title: "", layer: 0, width: 5, height: 5, onScreen: false },
];

test("the open apps and windows, front first, without macOS's own parts and hidden helpers", () => {
  const list = tidy(raw);
  assert.deepEqual(
    list.map((a) => [a.app, a.titles, a.onScreen]),
    [
      ["Comet", ["Blue mugs | Kiln & Table", "Inbox (3)"], true],
      ["Claude", [], false],
    ],
  );
  assert.equal(
    openNow(list),
    "Open on his Mac now, front first: Comet (in front): “Blue mugs | Kiln & Table”, “Inbox (3)”; Claude (out of sight).",
  );
  assert.equal(openNow([]), "");
  // Never more than fits in a glance.
  const many = tidy(
    Array.from({ length: 40 }, (_, i) => ({
      app: `App ${i}`,
      title: "x".repeat(300),
      ...big,
      onScreen: true,
    })),
  );
  assert.equal(many.length, 14);
  assert.ok(openNow(many).length < 2000);
});

test("two windows of one app are told apart, also when both have its name", () => {
  const two = [
    { id: 7, app: "Claude", title: "Claude", ...big, onScreen: true },
    { id: 9, app: "Claude", title: "Claude", ...big, onScreen: true },
    { id: 3, app: "Comet", title: "Inbox", ...big, onScreen: true },
  ];
  // The list holds what's on the screen twice.
  const list = tidy([...two, ...two]);
  assert.deepEqual(
    list.map((a) => a.windows),
    [2, 1],
  );
  assert.equal(
    openNow(list),
    "Open on his Mac now, front first: Claude (in front, 2 windows here); Comet: “Inbox”.",
  );
});

test("a site whose app is open means that app", () => {
  const open = [{ app: "Claude" }, { app: "Slack" }, { app: "Comet" }];
  assert.equal(appFor("https://claude.ai/new", open), "Claude");
  assert.equal(appFor("https://app.slack.com/client/T1", open), "Slack");
  assert.equal(appFor("https://chatgpt.com/", open), "");
  assert.equal(appFor("https://chatgpt.com/", [{ app: "ChatGPT" }]), "ChatGPT");
  assert.equal(appFor("https://claude.ai.evil.example/", open), "");
  assert.equal(appFor("https://amazon.com/s?k=claude", open), "");
  assert.equal(appFor("not an address", open), "");
});

test("opening claude.ai with the Claude app open brings the app to the front instead", async () => {
  const run = async (args, open) => {
    const did = [];
    const out = await openOnMac(args, {
      exec: async (_, a) => void did.push(a.join(" ")),
      browser: "Comet",
      open,
    });
    return { did, out };
  };
  const open = [{ app: "Claude" }, { app: "Comet" }];
  let r = await run({ urls: ["claude.ai"] }, open);
  assert.deepEqual(r.did, ["-a Claude"]);
  assert.match(r.out, /Claude \(it was open already; it's in front now\)/);
  assert.match(r.out, /in_browser true/);
  // The rest still opens, and so does the site when he wants the browser, or the app isn't open.
  r = await run({ urls: ["https://claude.ai/new", "amazon.com"] }, open);
  assert.deepEqual(r.did, ["-a Claude", "-a Comet https://amazon.com/"]);
  r = await run({ urls: ["claude.ai"], in_browser: true }, open);
  assert.deepEqual(r.did, ["-a Comet https://claude.ai/"]);
  r = await run({ urls: ["claude.ai"] }, [{ app: "Comet" }]);
  assert.deepEqual(r.did, ["-a Comet https://claude.ai/"]);
});

test("if asking macOS once took the app down, it isn't asked again", () => {
  const file = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "open-")),
    "trying",
  );
  let asked = 0;
  const make = () => () => {
    asked++;
    assert.ok(asked > 1 || fs.existsSync(file), "marked while it's tried");
    return raw;
  };
  tryOnce(file);
  assert.equal(whatsOpen("darwin", make).length, 2);
  assert.ok(!fs.existsSync(file), "it worked");
  assert.equal(whatsOpen("darwin", make).length, 2);
  // The mark is still there from the last time.
  fs.writeFileSync(file, "");
  tryOnce(file);
  assert.deepEqual(whatsOpen("darwin", make), []);
  assert.deepEqual(whatsOpen("darwin", make), []);
  assert.equal(asked, 2);
});

test("on this computer, asking never throws", () => {
  assert.ok(Array.isArray(whatsOpen()));
});
