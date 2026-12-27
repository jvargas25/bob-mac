const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { pair, BobLink, dashboardUrl, sooner } = require("../app/bob");
const BobLive = require("../app/bob-live");

// ---------- the dashboard link ----------

const json = (status, body) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
});

test("only an https dashboard (http only on this computer)", () => {
  assert.equal(
    dashboardUrl("https://dash.example.com/x?y=1"),
    "https://dash.example.com",
  );
  assert.equal(dashboardUrl("http://localhost:8787"), "http://localhost:8787");
  assert.throws(
    () => dashboardUrl("http://dash.example.com"),
    /must start with https/,
  );
  assert.throws(() => dashboardUrl("not a url"), /isn’t a web address/);
  assert.match(dashboardUrl(), /^https:\/\//);
});

test("pairing shows the code, opens the approval page, and returns this Mac's token", async () => {
  const calls = [];
  let polls = 0;
  const fetch = async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    if (url.endsWith("/face/pair/start"))
      return json(200, {
        code: "ABCD-EFGH",
        poll: "p1",
        approve_url: "https://dash.example.com/add-device?code=ABCD-EFGH",
        expires_at: Date.now() + 60_000,
      });
    return ++polls < 3
      ? json(200, { pending: true })
      : json(200, { token: "tok-mac", user: "Jon" });
  };
  const shown = [],
    opened = [];
  const r = await pair({
    url: "https://dash.example.com",
    fetch,
    show: (c) => shown.push(c),
    open: (u) => opened.push(u),
    wait: 1,
  });
  assert.deepEqual(r, { token: "tok-mac", user: "Jon" });
  assert.deepEqual(shown, ["ABCD-EFGH"]);
  assert.deepEqual(opened, [
    "https://dash.example.com/add-device?code=ABCD-EFGH",
  ]);
  assert.deepEqual(calls[0], [
    "https://dash.example.com/face/pair/start",
    { surface: "mac" },
  ]);
  assert.deepEqual(calls[1], [
    "https://dash.example.com/face/pair/poll",
    { poll: "p1" },
  ]);
});

test("pairing stops on a denial or an expired code, in the dashboard's words", async () => {
  const fetch = async (url) =>
    url.endsWith("/start")
      ? json(200, { code: "C", poll: "p", expires_at: Date.now() + 60_000 })
      : json(410, { error: "That pairing was denied." });
  await assert.rejects(
    pair({ url: "https://d.example.com", fetch, wait: 1 }),
    /That pairing was denied/,
  );
  const slow = async (url) =>
    url.endsWith("/start")
      ? json(200, { code: "C", poll: "p", expires_at: Date.now() + 5 })
      : json(200, { pending: true });
  await assert.rejects(
    pair({ url: "https://d.example.com", fetch: slow, wait: 10 }),
    /expired/,
  );
});

test("the link asks for a Mac session with this app's tools, and says when it's no longer paired", async () => {
  const sent = [];
  const fetch = async (url, init) => {
    sent.push([url, init.headers.authorization, JSON.parse(init.body)]);
    return url.endsWith("/secret")
      ? json(200, { value: "ek_1" })
      : json(401, { error: "x" });
  };
  const link = new BobLink({
    url: "https://d.example.com",
    token: "tok",
    fetch,
  });
  await link.secret([{ name: "desktop" }], "note");
  assert.deepEqual(sent[0], [
    "https://d.example.com/api/face/secret",
    "Bearer tok",
    {
      surface: "mac",
      client_tools: [{ name: "desktop" }],
      client_instructions: "note",
    },
  ]);
  await assert.rejects(
    link.tool("search_notes", "{}", "c1"),
    /isn’t paired any more/,
  );
});

test("the answer stream hands each face.answer over and skips the rest", async () => {
  const stream = new ReadableStream({
    start(c) {
      const enc = new TextEncoder();
      c.enqueue(
        enc.encode(
          'event: hello\ndata: {"user":"Jon"}\n\nevent: face.answer\ndata: {"id":"a1","call_id":"c1","te',
        ),
      );
      c.enqueue(
        enc.encode(
          'xt":"Done"}\n\n: ping\n\nevent: face.answer\ndata: not json\n\n',
        ),
      );
      c.close();
    },
  });
  let served = false;
  const fetch = async () =>
    served
      ? new Promise(() => {})
      : ((served = true), { ok: true, status: 200, body: stream });
  const got = [];
  const stop = new BobLink({
    url: "https://d.example.com",
    token: "t",
    fetch,
  }).events((a) => got.push(a), { wait: 1 });
  await new Promise((r) => setTimeout(r, 30));
  stop();
  assert.deepEqual(got, [{ id: "a1", call_id: "c1", text: "Done" }]);
});

test("a job from the phone is heard on the same line, and a line that went quiet is opened again", async () => {
  const enc = new TextEncoder();
  let opened = 0;
  const fetch = async (_url, { signal }) => {
    opened++;
    return {
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(c) {
          signal.addEventListener("abort", () => c.error(signal.reason));
          c.enqueue(
            enc.encode(
              `event: face.handoff\ndata: {"id":"h${opened}"}\n\nevent: constructor\ndata: {}\n\n`,
            ),
          );
        },
      }),
    };
  };
  const got = [];
  const answers = [];
  const keep = setInterval(() => {}, 5);
  const stop = new BobLink({
    url: "https://d.example.com",
    token: "t",
    fetch,
  }).events((a) => answers.push(a), {
    wait: 1,
    silent: 20,
    on: { "face.handoff": (h) => got.push(h.id) },
  });
  while (got.length < 2) await new Promise((r) => setTimeout(r, 5));
  stop();
  clearInterval(keep);
  assert.deepEqual(got.slice(0, 2), ["h1", "h2"]);
  assert.deepEqual(answers, []);
});

test("handing a job over and taking one", async () => {
  const calls = [];
  const link = new BobLink({
    url: "https://d.example.com",
    token: "t",
    fetch: async (url, { method, body }) => {
      calls.push([method, new URL(url).pathname, JSON.parse(body)]);
      return calls.length < 4
        ? { ok: true, status: 200, json: async () => ({ job: "Book it" }) }
        : {
            ok: false,
            status: 409,
            json: async () => ({ error: "His phone isn’t reachable." }),
          };
    },
  });
  await link.handoff("Book it", "He wants 7 PM.", ["Book the 7 PM"]);
  assert.deepEqual(await link.take("a/b"), { job: "Book it" });
  await link.take("h2", "his Mac is locked");
  await assert.rejects(link.handoff("Book it", ""), /isn’t reachable/);
  assert.deepEqual(calls.slice(0, 3), [
    [
      "POST",
      "/api/face/handoff",
      { job: "Book it", brief: "He wants 7 PM.", said: ["Book the 7 PM"] },
    ],
    ["POST", "/api/face/handoff/a%2Fb/take", {}],
    ["POST", "/api/face/handoff/h2/take", { refuse: "his Mac is locked" }],
  ]);
});

// ---------- Bob's session ----------

class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  close() {
    this.readyState = 3;
  }
  send(str) {
    this.sent.push(JSON.parse(str));
  }
}

function setup(tools = {}, extra = {}) {
  const out = {
    done: [],
    errors: [],
    acted: [],
    spoken: [],
    hushed: 0,
    standBy: 0,
    statuses: [],
    toolCalls: [],
    acks: [],
    logged: [],
  };
  let answer;
  const link = {
    secret: async () => ({}),
    tool: async (name, args, id) => {
      out.toolCalls.push([name, JSON.parse(args), id]);
      return tools[name] ? tools[name](JSON.parse(args)) : { output: "ok" };
    },
    events: (fn) => {
      answer = fn;
      return () => {};
    },
    ack: async (id) => out.acks.push(id),
    log: (line) => out.logged.push(line),
  };
  const client = new BobLive(
    "tok",
    {
      link,
      preferences: "",
      status: (s) => out.statuses.push(s),
      done: (s) => out.done.push(s),
      error: (s) => out.errors.push(s),
      cancel: () => {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async (steps) => out.acted.push(steps),
      speak: (pcm) => out.spoken.push(pcm),
      hush: () => out.hushed++,
      standBy: () => out.standBy++,
      ...extra,
    },
    Socket,
  );
  return { client, ws: client.ws, out, answer: (a) => answer(a) };
}
const turn = async (client, id, output, extra = []) => {
  await client.receive({
    type: "response.created",
    response: { id, metadata: { turn: String(client.generation) } },
  });
  for (const e of extra) await client.receive({ ...e, response_id: id });
  await client.receive({
    type: "response.done",
    response: {
      id,
      metadata: { turn: String(client.generation) },
      status: "completed",
      output,
    },
  });
};
const call = (name, args, id) => ({
  type: "function_call",
  name,
  arguments: JSON.stringify(args),
  call_id: id,
  status: "completed",
});
const types = (ws) => ws.sent.map((m) => m.type);

test("Bob keeps the dashboard's session and only sets how turns work: out loud, Opensky starting each answer", () => {
  const { ws } = setup();
  ws.open();
  const update = ws.sent.find((m) => m.type === "session.update");
  assert.deepEqual(update.session.output_modalities, ["audio"]);
  assert.equal(update.session.instructions, undefined, "Bob's own card stays");
  assert.equal(update.session.tools, undefined, "Bob's own tools stay");
  assert.equal(
    update.session.audio.input.turn_detection.create_response,
    false,
  );
});

test("Bob's notes come from the dashboard, then he answers without a new screenshot", async () => {
  const { client, ws, out } = setup({
    search_notes: () => ({ output: '[{"path":"People/Megan.md"}]' }),
  });
  ws.open();
  await client.ask("What's Megan's birthday?");
  ws.sent.length = 0;
  await turn(client, "r1", [
    call("search_notes", { query: "Megan birthday" }, "c1"),
  ]);
  assert.deepEqual(out.toolCalls, [
    ["search_notes", { query: "Megan birthday" }, "c1"],
  ]);
  const output = ws.sent.find((m) => m.item?.type === "function_call_output");
  assert.deepEqual(
    [output.item.call_id, output.item.output],
    ["c1", '[{"path":"People/Megan.md"}]'],
  );
  assert.deepEqual(
    types(ws),
    ["conversation.item.create", "response.create"],
    "no screenshot for a notes lookup",
  );
  assert.ok(out.statuses.includes("Looking in your notes…"));
  assert.deepEqual(out.acted, []);
});

test("the screen tool runs here, then Bob looks again", async () => {
  const { client, ws, out } = setup();
  ws.open();
  await client.ask("Open Notes");
  ws.sent.length = 0;
  await turn(client, "r1", [
    call(
      "desktop",
      { steps: [{ action: "open", text: "Notes", effect: "none" }] },
      "c1",
    ),
  ]);
  assert.equal(out.acted.length, 1, "run here");
  assert.deepEqual(out.toolCalls, [], "never sent to the dashboard");
  assert.ok(
    ws.sent.some((m) => m.item?.content?.some((c) => c.type === "input_image")),
    "a fresh screenshot",
  );
});

test("Bob's voice plays, his words show, and he stops the moment Jon talks", async () => {
  const { client, ws, out } = setup();
  ws.open();
  await client.ask("Hi");
  await turn(
    client,
    "r1",
    [{ type: "message", role: "assistant" }],
    [
      { type: "response.output_audio.delta", delta: "AAAA" },
      { type: "response.output_audio_transcript.delta", delta: "Hey Jon." },
    ],
  );
  assert.deepEqual(out.spoken, ["AAAA"]);
  assert.deepEqual(out.done, ["Hey Jon."]);
  await client.receive({ type: "input_audio_buffer.speech_started" });
  assert.equal(out.hushed, 1);
});

test("noise ends the turn quietly; a sign-off stops listening", async () => {
  const { client, ws, out } = setup();
  ws.open();
  await client.ask("(tv noise)");
  ws.sent.length = 0;
  await turn(client, "r1", [call("wait_for_user", {}, "c1")]);
  assert.deepEqual(
    types(ws),
    ["conversation.item.create"],
    "no new answer asked for",
  );
  assert.equal(out.toolCalls.length, 0, "answered here");
  await client.ask("Thanks, that's all");
  await turn(client, "r2", [call("stand_by", {}, "c2")]);
  assert.equal(out.standBy, 1);
});

test("an answer to work this Mac handed off is spoken once the turn is over; others are left to the glasses", async () => {
  const { client, ws, out, answer } = setup({
    work_on: () => ({ output: "Started." }),
  });
  ws.open();
  await client.ask("Ask the Health admin what's left on the claim");
  await turn(client, "r1", [
    call("work_on", { request: "What's left on the claim?" }, "w1"),
  ]);
  // Bob is answering ("I'm on it") when the answer lands: it waits.
  answer({ id: "a1", call_id: "w1", text: "Two forms left." });
  answer({ id: "a2", call_id: "glasses-call", text: "Not ours." });
  assert.ok(
    !ws.sent.some((m) => m.item?.content?.[0]?.text?.includes("Two forms")),
    "not while Bob is mid-answer",
  );
  ws.sent.length = 0;
  await turn(client, "r2", [{ type: "message", role: "assistant" }]);
  const said = ws.sent.find((m) =>
    m.item?.content?.[0]?.text?.startsWith("[Background result]"),
  );
  assert.equal(
    said.item.content[0].text,
    "[Background result] Two forms left.",
  );
  assert.equal(ws.sent.at(-1).type, "response.create");
  assert.deepEqual(out.acks, ["a1"]);
  assert.ok(!JSON.stringify(ws.sent).includes("Not ours"));
});

test("a refusal from the dashboard becomes words for Bob, not a stop", async () => {
  const { client, ws, out } = setup({
    browser: () => {
      throw Error("click needs a ref (from read) or x and y.");
    },
  });
  ws.open();
  await client.ask("Click it");
  await turn(client, "r1", [
    call("browser", { action: "click", tab: 1 }, "b1"),
  ]);
  const output = ws.sent.find((m) => m.item?.type === "function_call_output");
  assert.equal(
    output.item.output,
    "That didn’t work: click needs a ref (from read) or x and y.",
  );
  assert.deepEqual(out.errors, []);
});

test("a session the dashboard won't start says why", async () => {
  const errors = [];
  const link = {
    secret: async () => {
      throw Error("Add an OpenAI API key in Settings → Bob Face first.");
    },
    events: () => () => {},
    ack: async () => {},
  };
  new BobLive("tok", {
    link,
    preferences: "",
    status: () => {},
    error: (s) => errors.push(s),
    cancel: () => {},
    done: () => {},
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(errors, [
    "Add an OpenAI API key in Settings → Bob Face first.",
  ]);
});

test("a slow dashboard isn't a lost connection: only the last 3 seconds of microphone wait for the session", () => {
  const { client, ws, out } = setup();
  for (let i = 0; i < 1000; i++) client.audio(new Uint8Array([i % 256, 0]));
  assert.deepEqual(
    out.errors,
    [],
    "20 seconds of audio before the session: no “Connection timed out”",
  );
  const held = client.queue.filter(
    (q) => q.type === "input_audio_buffer.append",
  );
  assert.equal(held.length, 150);
  assert.equal(
    JSON.parse(held.at(-1).json).audio,
    Buffer.from([999 % 256, 0]).toString("base64"),
    "the latest kept",
  );
  ws.open();
  assert.equal(
    ws.sent.filter((m) => m.type === "input_audio_buffer.append").length,
    150,
  );
});

test("a dashboard that never makes the session says so plainly", async () => {
  const errors = [];
  const link = {
    secret: async (_t, _n, signal) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
    events: () => () => {},
    ack: async () => {},
  };
  const { setTimeout: wait } = require("node:timers/promises");
  const realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = () => realTimeout.call(AbortSignal, 5);
  try {
    new BobLive("tok", {
      link,
      preferences: "",
      status: () => {},
      error: (s) => errors.push(s),
      cancel: () => {},
      done: () => {},
    });
    await wait(40);
  } finally {
    AbortSignal.timeout = realTimeout;
  }
  assert.deepEqual(errors, [
    "Bob’s dashboard took too long to start the conversation. Try again.",
  ]);
});

test("a session that stops tells the dashboard's log why", () => {
  const { client, out } = setup();
  client.fail("Disconnected. Try again.");
  assert.deepEqual(out.logged, ["session stopped: Disconnected. Try again."]);
  assert.deepEqual(out.errors, ["Disconnected. Try again."]);
});

test("warm start: the session asked for when the bar shows is the one used, once", async () => {
  const minted = [];
  const fetch = async (url) => {
    minted.push(url);
    return json(200, {
      value: "ek_warm",
      urls: { ws: "wss://realtime.example/v1" },
    });
  };
  BobLive.prewarm({ token: "tok", url: "https://d.example.com", fetch });
  BobLive.prewarm({ token: "tok", url: "https://d.example.com", fetch });
  assert.equal(minted.length, 1, "one warm session at a time");
  const opened = [];
  class WS extends EventEmitter {
    constructor(url, options) {
      super();
      opened.push([url, options.headers.Authorization]);
    }
    send() {}
    close() {}
  }
  const link = {
    secret: async () => {
      throw Error("not asked again");
    },
    events: () => () => {},
    ack: async () => {},
    log: () => {},
  };
  const errors = [];
  new BobLive("tok", {
    link,
    WebSocket: WS,
    preferences: "",
    status: () => {},
    error: (s) => errors.push(s),
    cancel: () => {},
    done: () => {},
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(opened, [["wss://realtime.example/v1", "Bearer ek_warm"]]);
  assert.deepEqual(errors, []);
  // Used once: the next session asks the dashboard.
  const again = [];
  const link2 = {
    ...link,
    secret: async () => (
      again.push(1),
      { value: "ek_2", urls: { ws: "wss://realtime.example/v1" } }
    ),
  };
  new BobLive("tok", {
    link: link2,
    WebSocket: WS,
    preferences: "",
    status: () => {},
    error: () => {},
    cancel: () => {},
    done: () => {},
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(again.length, 1);
});

test("quick turns use a 270 ms pause; the default waits for the thought", () => {
  const config = (quickTurns) => {
    const { client } = setup();
    client.quickTurns = quickTurns;
    return client.sessionConfig().audio.input.turn_detection;
  };
  assert.deepEqual(
    [config(true).type, config(true).silence_duration_ms],
    ["server_vad", 270],
  );
  assert.equal(config(false).type, "semantic_vad");
  assert.equal(
    config(true).create_response,
    false,
    "Opensky still starts each answer, with the screen",
  );
});

// ---------- instant commands with Opensky's local Whisper ----------

const { LocalCommands } = require("../app/commands");
const block = (amplitude) => {
  const b = Buffer.alloc(960);
  for (let i = 0; i < 480; i++)
    b.writeInt16LE(i % 2 ? amplitude : -amplitude, i * 2);
  return b;
};
function instantSetup(heard) {
  const out = { acted: [], done: [], transcribed: 0 };
  const link = {
    secret: async () => ({}),
    events: () => () => {},
    ack: async () => {},
    log: () => {},
  };
  const client = new BobLive(
    "tok",
    {
      link,
      preferences: "",
      language: "en",
      shortcuts: new LocalCommands(),
      recognize: async () => (out.transcribed++, heard),
      status: () => {},
      error: (e) => assert.fail(e),
      cancel: () => {},
      done: (s) => out.done.push(s),
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async (steps) => (out.acted.push(steps), ""),
    },
    Socket,
  );
  return { client, out };
}
async function say(client) {
  client.ws.open();
  await client.receive({ type: "input_audio_buffer.speech_started" });
  for (let i = 0; i < 20; i++) client.audio(block(4000));
  for (let i = 0; i < 14; i++) client.audio(block(0));
  await new Promise((r) => setImmediate(r));
  client.ws.sent.length = 0;
  await client.receive({ type: "input_audio_buffer.committed" });
}

test("“scroll down” runs here at once, and the voice model isn't asked", async () => {
  const { client, out } = instantSetup("Scroll down.");
  await say(client);
  assert.equal(out.transcribed, 1, "transcribed while he paused");
  assert.equal(out.acted.length, 1);
  assert.equal(out.acted[0][0].action, "scroll");
  assert.ok(
    !client.ws.sent.some((m) => m.type === "response.create"),
    "no answer asked of the model",
  );
  assert.equal(out.done.length, 1);
});

test("anything else goes on to Bob", async () => {
  const { client, out } = instantSetup("What's on my calendar today?");
  await say(client);
  assert.deepEqual(out.acted, []);
  assert.ok(
    client.ws.sent.some((m) => m.type === "response.create"),
    "Bob answers it",
  );
});

test("a target that changed gets a fresh look, twice at most, instead of stopping", async () => {
  const { client, ws, out } = setup();
  let tries = 0;
  client.act = async () => {
    tries++;
    throw Error("Paused · The target changed. Ask again.");
  };
  ws.open();
  await client.ask("Click my second profile");
  const click = (id) =>
    call(
      "desktop",
      { steps: [{ action: "click", x: 600, y: 500, effect: "none" }] },
      id,
    );
  ws.sent.length = 0;
  await turn(client, "r1", [click("c1")]);
  assert.deepEqual(out.errors, [], "not stopped");
  assert.match(
    ws.sent.find((m) => m.item?.call_id === "c1").item.output,
    /screen changed/,
  );
  assert.ok(
    ws.sent.some((m) => m.item?.content?.some((c) => c.type === "input_image")),
    "a fresh screenshot",
  );
  await turn(client, "r2", [click("c2")]);
  assert.deepEqual(out.errors, []);
  await assert.rejects(
    turn(client, "r3", [click("c3")]),
    /target changed/,
    "the third time it stops, as Opensky does",
  );
  assert.equal(
    tries,
    3,
    "each try was a new decision on a new screenshot, never a repeat of the same click",
  );
});

// ---------- Astra on the screen ----------

test("with Astra, Bob's session gets the screen tool in place of his own clicks", async () => {
  const asked = [];
  class WS extends EventEmitter {
    send() {}
    close() {}
  }
  const link = {
    secret: async (tools, note) => {
      asked.push([tools.map((t) => t.name), note]);
      return { value: "ek_1", urls: { ws: "wss://realtime.example/v1" } };
    },
    events: () => () => {},
    ack: async () => {},
    log: () => {},
  };
  const base = {
    link,
    WebSocket: WS,
    preferences: "",
    status: () => {},
    error: () => {},
    cancel: () => {},
    done: () => {},
  };
  new BobLive("tok-astra", { ...base, screenTask: async () => "" });
  new BobLive("tok-astra", base);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(
    asked.map(([names]) => names),
    [
      ["screen", "open_on_mac", "find_files"],
      ["desktop", "open_on_mac", "find_files"],
    ],
    "the instant tools either way",
  );
  assert.equal(asked[0][1], BobLive.SCREEN_NOTE);
  assert.match(asked[0][1], /open_on_mac first, then screen for the clicking/);
  assert.match(asked[0][1], /amazon\.com\/s\?k=flip\+flops/);
  assert.doesNotMatch(asked[0][1], /browser instead/, "no background browser");
  assert.ok(asked[1][1].endsWith(BobLive.DESKTOP_NOTE));
  // A warm session made for the other set of tools isn't used.
  const fetch = async () =>
    json(200, { value: "ek_warm", urls: { ws: "wss://realtime.example/v1" } });
  BobLive.prewarm({ token: "tok-astra", url: "https://d.example.com", fetch });
  new BobLive("tok-astra", { ...base, screenTask: async () => "" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(asked.length, 3, "asked again, with the screen tool");
});

test("a screen task goes to Astra; its reply goes back to Bob, who looks again", async () => {
  const tasks = [];
  let warmed = 0;
  const { client, ws, out } = setup(
    {},
    {
      screenTask: async (task) => (tasks.push(task), "Opened Gmail."),
      hands: { warm: () => warmed++, close: () => {} },
    },
  );
  assert.equal(warmed, 1, "Astra starts with the session");
  ws.open();
  await client.ask("Open Gmail in my personal profile");
  ws.sent.length = 0;
  await turn(client, "r1", [
    call(
      "screen",
      { task: "In Chrome, open the Personal profile and Gmail." },
      "c1",
    ),
  ]);
  assert.deepEqual(tasks, ["In Chrome, open the Personal profile and Gmail."]);
  assert.deepEqual(out.acted, [], "Bob didn't click himself");
  assert.deepEqual(out.toolCalls, [], "nothing went to the dashboard");
  const output = ws.sent.find((m) => m.item?.type === "function_call_output");
  assert.deepEqual(
    [output.item.call_id, output.item.output],
    ["c1", "Opened Gmail."],
  );
  assert.ok(
    ws.sent.some((m) => m.item?.content?.some((c) => c.type === "input_image")),
    "a fresh screenshot",
  );
  assert.equal(types(ws).at(-1), "response.create");
});

test("Astra's trouble becomes words for Bob, not a stop", async () => {
  const { client, ws, out } = setup(
    {},
    {
      screenTask: async () => {
        throw Error("Sign in with ChatGPT so Astra can work your screen.");
      },
    },
  );
  ws.open();
  await client.ask("Open Notes");
  await turn(client, "r1", [call("screen", { task: "Open Notes." }, "c1")]);
  const output = ws.sent.find((m) => m.item?.type === "function_call_output");
  assert.equal(
    output.item.output,
    "That didn’t work: Sign in with ChatGPT so Astra can work your screen.",
  );
  assert.deepEqual(out.errors, []);
});

test("Jon talking stops Astra's task, and its late reply is dropped", async () => {
  let signal;
  const { client, ws } = setup(
    {},
    {
      screenTask: (task, s) =>
        new Promise((_, reject) => {
          signal = s;
          s.addEventListener("abort", () => reject(Error("Stopped.")));
        }),
    },
  );
  ws.open();
  await client.ask("Open Notes");
  ws.sent.length = 0;
  const working = turn(client, "r1", [
    call("screen", { task: "Open Notes." }, "c1"),
  ]);
  for (let i = 0; i < 5 && !signal; i++) await new Promise(setImmediate);
  assert.equal(signal.aborted, false);
  await client.receive({ type: "input_audio_buffer.speech_started" });
  assert.equal(signal.aborted, true);
  await working;
  assert.ok(
    !ws.sent.some((m) => m.item?.type === "function_call_output"),
    "no answer for a turn that's over",
  );
  client.close();
});

// ---------- the instant hands (Jon, 12/17: "The speed is just nothing like the demos") ----------

test("open_on_mac runs here at once, and Bob answers without a new screenshot", async () => {
  const ran = [];
  const { client, ws, out } = setup(
    {},
    {
      screenTask: async () => "",
      macAction: async (name, args) => (
        ran.push([name, args]),
        "Opened 2 pages as tabs."
      ),
    },
  );
  ws.open();
  await client.ask("Open Amazon and Walmart and search for flip flops");
  ws.sent.length = 0;
  const urls = ["amazon.com/s?k=flip+flops", "walmart.com/search?q=flip+flops"];
  await turn(client, "r1", [call("open_on_mac", { urls }, "c1")]);
  assert.deepEqual(ran, [["open_on_mac", { urls }]]);
  const output = ws.sent.find((m) => m.item?.type === "function_call_output");
  assert.equal(output.item.output, "Opened 2 pages as tabs.");
  assert.deepEqual(types(ws), ["conversation.item.create", "response.create"]);
  assert.ok(out.statuses.includes("Opening…"));
  assert.deepEqual(out.toolCalls, [], "nothing went to the dashboard");
});

test("Astra's time on each task goes to the dashboard's log", async () => {
  const { client, ws, out } = setup(
    {},
    { screenTask: async () => "Opened six tabs." },
  );
  ws.open();
  await client.ask("Open six results");
  await turn(client, "r1", [call("screen", { task: "Open six." }, "c1")]);
  assert.ok(
    out.logged.some((l) => /^screen \d+\.\ds done$/.test(l)),
    JSON.stringify(out.logged),
  );
});

test("the quick picker is asked again when it's slow, and the first answer counts", async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let n = 0;
  const slow = () => (++n === 1 ? wait(500).then(() => "late") : wait(5));
  assert.equal(await sooner(slow, 20), undefined);
  assert.equal(n, 2);
  n = 0;
  assert.equal(await sooner(async () => `answer ${++n}`, 20), "answer 1");
  await wait(40);
  assert.equal(n, 1, "not asked twice when it answers");
  await assert.rejects(
    sooner(async () => {
      throw Error("no");
    }, 20),
    /no/,
  );
  const link = new BobLink({
    url: "https://dash.example.com",
    token: "t",
    fetch: async (url, init) => json(200, { url, sent: JSON.parse(init.body) }),
  });
  const r = await link.pick({ want: "Save" });
  assert.deepEqual(r, {
    url: "https://dash.example.com/api/face/pick",
    sent: { want: "Save" },
  });
});
