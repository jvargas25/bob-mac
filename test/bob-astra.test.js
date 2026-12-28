const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: tick } = require("node:timers/promises");
const { BobAstra } = require("../app/bob-astra");
const { Subscription } = require("../app/codex");

const tiers = [{ id: "ultrafast", name: "Ultrafast" }];
const catalog = [
  { model: "gpt-6.1-terra", inputModalities: ["audio", "image"] },
  { model: "gpt-6.3-astra", inputModalities: ["image"], serviceTiers: tiers },
];
function transport() {
  const made = [];
  class Mock {
    messages = [];
    constructor() {
      made.push(this);
    }
    async account() {
      return true;
    }
    async request(method, p) {
      this.messages.push({ method, p });
      if (method === "model/list") return { data: catalog };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start")
        return {
          turn: {
            id:
              "turn" +
              this.messages.filter((m) => m.method === "turn/start").length,
          },
        };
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
async function until(check) {
  for (let i = 0; i < 80 && !check(); i++) await tick();
  assert.ok(check(), "timed out");
}
const card = {
  instructions: "You are Bob, Alex's assistant, at his Mac.",
  tools: [
    {
      name: "search_notes",
      description: "Search his notes.",
      parameters: { type: "object", properties: { query: { type: "string" } } },
    },
    {
      name: "work_on",
      description: "A bigger job.",
      parameters: {
        type: "object",
        properties: { request: { type: "string" } },
      },
    },
    {
      name: "desktop",
      description: "not this one",
      parameters: { type: "object" },
    },
  ],
};
function setup({
  agent = async () => card,
  act = async () => "Executed",
  paused = true,
} = {}) {
  const { Mock, made } = transport();
  const out = {
    done: [],
    paused: [],
    spoken: [],
    tools: [],
    acks: [],
    logs: [],
    statuses: [],
    hushed: 0,
  };
  let answer;
  const link = {
    agent,
    tool: async (name, args, id) => (
      out.tools.push([name, args, id]),
      { output: `found ${name}` }
    ),
    speak: async (text) => ({
      mime: "audio/wav",
      b64: Buffer.from(text).toString("base64"),
    }),
    events: (fn) => ((answer = fn), () => {}),
    ack: (id) => out.acks.push(id),
    log: (l) => out.logs.push(l),
  };
  const bot = new BobAstra(
    "tok",
    {
      link,
      arm() {},
      cancel() {},
      status: (s) => out.statuses.push(s),
      preferences: "Answer in English.",
      frame: async () => "data:image/jpeg;base64,AA==",
      act,
      done: (s) => out.done.push(s),
      error: (e) => out.done.push("ERROR " + e),
      ...(paused ? { paused: (m) => out.paused.push(m) } : {}),
      speakFile: (a) =>
        out.spoken.push(Buffer.from(a.b64, "base64").toString()),
      hush: () => out.hushed++,
      macAction: async (name, args) => `mac ${name} ${JSON.stringify(args)}`,
    },
    Mock,
  );
  return { bot, made, out, answer: (a) => answer(a) };
}
const server = (made) => made[0];
const turnId = (s) =>
  s.messages.filter((m) => m.method === "turn/start").length &&
  "turn" + s.messages.filter((m) => m.method === "turn/start").length;
const toolCall = (s, id, tool, args) =>
  s.onEvent({
    id,
    method: "item/tool/call",
    params: { threadId: "t1", turnId: turnId(s), tool, arguments: args },
  });
const finish = (s, text) => {
  s.onEvent({
    method: "item/completed",
    params: {
      threadId: "t1",
      turnId: turnId(s),
      item: { type: "agentMessage", text },
    },
  });
  s.onEvent({
    method: "turn/completed",
    params: { threadId: "t1", turn: { id: turnId(s), status: "completed" } },
  });
};
const reply = (s, id) => s.messages.find((m) => m.id === id && m.result);

test("Astra at the wheel: Bob's card and tools, the instant Mac tools, on the newest Astra's fastest tier", async () => {
  const { bot, made } = setup();
  await bot.ready;
  const start = server(made).messages.find(
    (m) => m.method === "thread/start",
  ).p;
  assert.equal(start.model, "gpt-6.3-astra");
  assert.deepEqual(
    start.dynamicTools.map((t) => t.name),
    ["desktop", "search_notes", "work_on", "open_on_mac", "find_files"],
  );
  assert.ok(
    start.dynamicTools.every((t) => t.inputSchema),
    "each with its schema",
  );
  assert.match(start.developerInstructions, /^You are Bob, Alex's assistant/);
  assert.match(start.developerInstructions, /Be fast\./);
  assert.match(start.developerInstructions, /Answer in English\./);
  assert.match(
    start.baseInstructions,
    /other functions for what they describe/,
  );
  bot.close();
});

test("without the dashboard's card it's still Astra with the Mac's own tools", async () => {
  const { bot, made, out } = setup({
    agent: async () => {
      throw Error("HTTP 404");
    },
  });
  await bot.ready;
  const start = server(made).messages.find(
    (m) => m.method === "thread/start",
  ).p;
  assert.deepEqual(
    start.dynamicTools.map((t) => t.name),
    ["desktop", "open_on_mac", "find_files"],
  );
  assert.ok(out.logs.some((l) => /agent card: HTTP 404/.test(l)));
  bot.close();
});

test("Bob's tools run on the dashboard, the Mac's here; the reply is said in Bob's voice", async () => {
  const { bot, made, out } = setup();
  await bot.ask("What's Robin's birthday, and open my Downloads");
  const s = server(made);
  toolCall(s, 7, "search_notes", { query: "Robin birthday" });
  await until(() => reply(s, 7));
  assert.deepEqual(out.tools, [
    ["search_notes", { query: "Robin birthday" }, "t1:7"],
  ]);
  assert.deepEqual(reply(s, 7).result, {
    success: true,
    contentItems: [{ type: "inputText", text: "found search_notes" }],
  });
  toolCall(s, 8, "open_on_mac", { folders: ["Downloads"] });
  await until(() => reply(s, 8));
  assert.equal(
    reply(s, 8).result.contentItems[0].text,
    'mac open_on_mac {"folders":["Downloads"]}',
  );
  assert.ok(
    out.statuses.includes("Looking in your notes…") &&
      out.statuses.includes("Opening…"),
  );
  finish(s, "Robin's birthday is May 3rd. Downloads is open.");
  await until(() => out.spoken.length);
  assert.deepEqual(out.done, [
    "Robin's birthday is May 3rd. Downloads is open.",
  ]);
  assert.deepEqual(out.spoken, [
    "Robin's birthday is May 3rd. Downloads is open.",
  ]);
  bot.close();
});

test("a bigger job's answer is said when it's quiet, and Astra hears it with the next screen", async () => {
  const { bot, made, out, answer } = setup();
  await bot.ask("Draft a reply to Dana");
  const s = server(made);
  toolCall(s, 3, "work_on", { request: "Draft a reply to Dana" });
  await until(() => reply(s, 3));
  answer({ id: "a1", call_id: "t1:3", text: "The draft is in Gmail." });
  assert.deepEqual(out.done, [], "not while the turn runs");
  finish(s, "On it.");
  await until(() => out.done.length === 2);
  assert.deepEqual(out.done, ["On it.", "The draft is in Gmail."]);
  assert.deepEqual(out.acks, ["a1"]);
  answer({ id: "a2", call_id: "someone-else", text: "not ours" });
  assert.equal(out.done.length, 2, "only this conversation's jobs");
  await bot.ask("Thanks");
  const input = s.messages.filter((m) => m.method === "turn/start").at(-1)
    .p.input;
  assert.ok(
    input.some(
      (i) =>
        i.type === "text" &&
        /\[Background result\] The draft is in Gmail\./.test(i.text),
    ),
    JSON.stringify(input),
  );
  bot.close();
});

test("a pause ends only the turn: the conversation stays for a follow-up", async () => {
  let fail = true;
  const { bot, made, out } = setup({
    act: async () => {
      if (fail) throw Error("Paused · You took control");
      return "Executed";
    },
  });
  await bot.ask("Open the first image");
  const s = server(made);
  toolCall(s, 1, "desktop", {
    steps: [{ action: "click", x: 10, y: 10, effect: "none" }],
  });
  await until(() => out.paused.length);
  assert.deepEqual(out.paused, ["Paused · You took control"]);
  assert.ok(
    s.messages.some((m) => m.method === "turn/interrupt"),
    "that turn is stopped",
  );
  assert.equal(bot.closed, undefined, "the conversation stays");
  fail = false;
  await bot.ask("No, the image, not the audio file");
  const turns = s.messages.filter((m) => m.method === "turn/start");
  assert.equal(turns.length, 2);
  assert.equal(turns[1].p.threadId, "t1", "the same thread: it remembers");
  bot.close();
});

test("a window that changed under a step gets a fresh look, twice in a turn, then a pause", async () => {
  const { bot, made, out } = setup({
    act: async () => {
      throw Error("Paused · The target changed. Ask again.");
    },
  });
  await bot.ask("Open two Comet windows side by side");
  const s = server(made);
  const step = {
    steps: [{ action: "press", text: "primary+n", effect: "none" }],
  };
  toolCall(s, 1, "desktop", step);
  await until(() => reply(s, 1));
  const r1 = reply(s, 1).result;
  assert.equal(r1.success, false);
  assert.match(r1.contentItems[0].text, /changed under it.*decide again/);
  assert.equal(
    r1.contentItems[1].type,
    "inputImage",
    "with a fresh screenshot",
  );
  toolCall(s, 2, "desktop", step);
  await until(() => reply(s, 2));
  assert.deepEqual(out.paused, []);
  toolCall(s, 3, "desktop", step);
  await until(() => out.paused.length);
  assert.match(out.paused[0], /The target changed/);
  bot.close();
});

test("Opensky's own ChatGPT mode keeps its old ways: one tool, a failure ends the session", async () => {
  const { Mock, made } = transport();
  const done = [];
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      preferences: "",
      frame: async () => "f",
      act: async () => {
        throw Error("Paused · You took control");
      },
      done: (s) => done.push(s),
      error: (e) => done.push("ERROR " + e),
    },
    Mock,
  );
  await bot.ready;
  assert.deepEqual(
    made[0].messages
      .find((m) => m.method === "thread/start")
      .p.dynamicTools.map((t) => t.name),
    ["desktop"],
  );
  await bot.ask("go");
  made[0].onEvent({
    id: 1,
    method: "item/tool/call",
    params: {
      threadId: "t1",
      turnId: "turn1",
      tool: "search_notes",
      arguments: {},
    },
  });
  await until(() => done.length);
  assert.deepEqual(done, ["ERROR Paused. Ask to continue."]);
  assert.equal(bot.closed, true);
});
