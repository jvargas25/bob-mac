const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: tick } = require("node:timers/promises");
const { Hands, pickAstra, SIGN_IN, NOTE } = require("../app/astra");

const tiers = [
  { id: "priority", name: "Fast" },
  { id: "ultrafast", name: "Ultrafast" },
];
const catalog = [
  { model: "gpt-6", inputModalities: ["audio", "image"], isDefault: true },
  {
    model: "gpt-6.2-astra",
    inputModalities: ["image"],
    serviceTiers: tiers,
  },
  {
    model: "gpt-6.3-astra",
    inputModalities: ["image"],
    serviceTiers: tiers,
  },
];
// ChatGPT's connector, as Subscription sees it.
function transport({ signedIn = true, models = catalog } = {}) {
  const made = [];
  class Mock {
    messages = [];
    accounts = 0;
    constructor() {
      made.push(this);
    }
    async account() {
      this.accounts++;
      return signedIn;
    }
    async request(method, p) {
      this.messages.push({ method, p });
      if (method === "model/list") return { data: models };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
      return {};
    }
    send(msg) {
      this.messages.push(msg);
    }
    close() {
      this.closed = true;
    }
  }
  return { Mock, made };
}
const callbacks = (out = {}) => ({
  arm() {},
  cancel() {},
  status() {},
  preferences: "Answer in English.",
  frame: async () => "data:image/jpeg;base64,AA==",
  act: async () => "Executed",
  selected: () => (out.selected = true),
});
async function until(check) {
  for (let i = 0; i < 50 && !check(); i++) await tick();
  assert.ok(check(), "timed out");
}
const turnStarted = (server) =>
  server.messages.find((m) => m.method === "turn/start");
const finish = (server, text) => {
  server.onEvent({
    method: "item/completed",
    params: {
      threadId: "t1",
      turnId: "turn1",
      item: { type: "agentMessage", text },
    },
  });
  server.onEvent({
    method: "turn/completed",
    params: { threadId: "t1", turn: { id: "turn1", status: "completed" } },
  });
};

test("the newest Astra, on the fastest tier the account has", () => {
  const { codexModels } = require("../app/providers");
  assert.deepEqual(pickAstra(codexModels(catalog)), {
    model: "gpt-6.3-astra",
    speed: "ultrafast",
    tier: "Ultrafast",
  });
  const priorityOnly = catalog.map((m) => ({
    ...m,
    serviceTiers: m.serviceTiers && [tiers[0]],
  }));
  assert.equal(pickAstra(codexModels(priorityOnly)).speed, "priority");
  assert.equal(pickAstra(codexModels(catalog.slice(0, 1))), null);
});

test("a screen task goes to Astra in words, fast, and its reply comes back", async () => {
  const { Mock, made } = transport();
  const out = {};
  const hands = new Hands(callbacks(out), undefined, Mock);
  const reply = hands.run("In Chrome, open the Personal profile.");
  const server = made[0];
  await until(() => turnStarted(server));
  const thread = server.messages.find((m) => m.method === "thread/start").p;
  assert.equal(thread.model, "gpt-6.3-astra");
  assert.match(thread.developerInstructions, /Tasks come from Bob/);
  assert.match(thread.developerInstructions, /Answer in English\./);
  assert.equal(server.accounts, 1, "the connection is set up once");
  assert.equal(out.selected, undefined, "Settings keeps showing Bob");
  const turn = turnStarted(server).p;
  assert.equal(turn.serviceTierForTurn, "ultrafast");
  assert.equal(turn.effort, "low");
  assert.equal(
    turn.input.find((i) => i.type === "text").text,
    "In Chrome, open the Personal profile.",
  );
  assert.ok(
    turn.input.some((i) => i.type === "image"),
    "with the screen",
  );
  finish(server, "Opened the Personal profile.");
  assert.equal(await reply, "Opened the Personal profile.");
  // The same Astra takes the next task.
  const next = hands.run("Scroll down.");
  await tick();
  assert.equal(made.length, 1);
  hands.close();
  await assert.rejects(next, /Stopped/, "closing stops the task in hand");
  assert.ok(server.closed);
});

test("stopping a task interrupts Astra's turn", async () => {
  const { Mock, made } = transport();
  const hands = new Hands(callbacks(), undefined, Mock);
  const stop = new AbortController();
  const reply = hands.run("Open Notes.", stop.signal);
  await until(() => made[0] && turnStarted(made[0]));
  stop.abort();
  await assert.rejects(reply, /Stopped/);
  assert.ok(
    made[0].messages.some((m) => m.method === "turn/interrupt"),
    "the turn is interrupted",
  );
});

test("without a ChatGPT sign-in or connector, the task says what's needed", async () => {
  const { Mock } = transport({ signedIn: false });
  await assert.rejects(
    new Hands(callbacks(), undefined, Mock).run("Open Notes."),
    (e) => e.message === SIGN_IN,
  );
  class Missing {
    constructor() {
      throw Error("Sign in with ChatGPT in Settings first.");
    }
  }
  await assert.rejects(
    new Hands(callbacks(), undefined, Missing).run("Open Notes."),
    /Sign in with ChatGPT/,
  );
  const { Mock: NoAstra } = transport({ models: catalog.slice(0, 1) });
  await assert.rejects(
    new Hands(callbacks(), undefined, NoAstra).run("Open Notes."),
    /doesn’t offer GPT-6.3 Astra/,
  );
});

test("a failed Astra is replaced for the next task", async () => {
  const { Mock, made } = transport();
  const hands = new Hands(callbacks(), undefined, Mock);
  const first = hands.run("Open Notes.");
  await until(() => made[0] && turnStarted(made[0]));
  made[0].onError("Codex disconnected.");
  await assert.rejects(first, /Codex disconnected/);
  hands.run("Open Notes.").catch(() => {});
  assert.equal(made.length, 2, "a new connection");
  hands.close();
});

test("Astra is told who's asking", () => {
  assert.match(NOTE, /Bob/);
  assert.match(NOTE, /one or two short sentences/);
});

test("Astra's progress shows in the bar as Astra's, and a quiet Astra starts a fresh thread", async () => {
  const { Mock, made } = transport();
  const statuses = [];
  let now = 0;
  const hands = new Hands(
    { ...callbacks(), status: (s) => statuses.push(s), now: () => now },
    undefined,
    Mock,
  );
  const reply = hands.run("Open Finder.");
  await until(() => made[0] && turnStarted(made[0]));
  assert.ok(
    statuses.length && statuses.every((s) => s.startsWith("Astra · ")),
    JSON.stringify(statuses),
  );
  finish(made[0], "Opened Finder.");
  await reply;
  hands.warm();
  assert.equal(made.length, 1, "warm within a few minutes: the same thread");
  now += 16 * 60 * 1000;
  hands.warm();
  assert.equal(made.length, 2, "after a quiet spell: a fresh thread");
  assert.ok(made[0].closed);
  hands.close();
});

test("a click can hold keys: primary opens a link in a new tab", () => {
  const { validate } = require("../app/commands");
  assert.equal(
    validate([{ action: "click", x: 5, y: 5, hold: "Cmd", effect: "none" }])[0]
      .hold,
    "primary",
  );
  assert.throws(
    () =>
      validate([
        { action: "press", text: "enter", hold: "primary", effect: "none" },
      ]),
    /Invalid hold/,
  );
  assert.throws(
    () =>
      validate([
        { action: "click", x: 5, y: 5, hold: "primary+q", effect: "none" },
      ]),
    /Invalid hold/,
  );
  assert.equal(
    "hold" in
      validate([{ action: "click", x: 5, y: 5, hold: "", effect: "none" }])[0],
    false,
  );
  assert.match(NOTE, /hold primary to open a link in a new tab/);
  assert.match(NOTE, /bot check or CAPTCHA, stop/);
});

test("a task Astra couldn't finish fails alone: the same Astra takes the next one", async () => {
  const { Mock, made } = transport();
  let fail = true;
  const hands = new Hands(
    {
      ...callbacks(),
      act: async () => {
        if (fail) throw Error("Paused · You took control");
        return "Executed";
      },
    },
    undefined,
    Mock,
  );
  const first = hands.run("Open Notes.");
  await until(() => made[0] && turnStarted(made[0]));
  made[0].onEvent({
    id: 1,
    method: "item/tool/call",
    params: {
      threadId: "t1",
      turnId: "turn1",
      tool: "desktop",
      arguments: { steps: [{ action: "click", x: 5, y: 5, effect: "none" }] },
    },
  });
  await assert.rejects(first, /You took control/);
  fail = false;
  hands.run("Open Notes.").catch(() => {});
  await tick();
  assert.equal(made.length, 1, "no new connection");
  assert.ok(!made[0].closed);
  hands.close();
});
