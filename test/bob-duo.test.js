const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { BobDuo, STOP, ONLY_STOP, BYE, NOTE } = require("../app/bob-duo");
const { LocalCommands } = require("../app/commands");

async function until(check, what = "timed out") {
  for (let i = 0; i < 400 && !check(); i++) await wait(5);
  assert.ok(check(), what);
}
const click = (extra = {}) =>
  JSON.stringify({
    steps: [{ action: "click", x: 10, y: 20, effect: "none" }],
    ...extra,
  });
// The dashboard's side: each step is answered by the next script entry.
function setup(script = [], options = {}) {
  const out = {
    steps: [],
    acts: [],
    done: [],
    paused: [],
    errors: [],
    sent: [],
    peer: [],
    tools: [],
    logs: [],
    spoken: [],
    acks: [],
    starts: 0,
    cancelled: 0,
    idle: 0,
    stood: 0,
    frames: 0,
  };
  let answer;
  let n = 0;
  const link = {
    handsStart: async (tools, note) => {
      out.starts++;
      out.tools = tools.map((t) => t.name);
      out.note = note;
      return { name: "Jon", model: "gpt-6.1-terra" };
    },
    live: async (sdp) => ({ sdp: "answer to " + sdp }),
    hands: async (previous, input, signal, onLine) => {
      out.steps.push({ previous, input });
      const next = script.shift() ?? { text: "Done." };
      if (typeof next === "function") return next(onLine, signal);
      if (next.error) return onLine({ type: "error", code: next.error });
      const id = `resp_${++n}`;
      (next.calls || []).forEach(([name, args], i) =>
        onLine({
          type: "call",
          id,
          call_id: `call_${n}_${i}`,
          name,
          arguments: typeof args === "string" ? args : JSON.stringify(args),
        }),
      );
      onLine({ type: "done", id, text: next.text || "" });
    },
    tool: async (name, args, id) => {
      out.called = [name, args, id];
      return { output: `found ${name}` };
    },
    speak: async (text) => ({ mime: "audio/wav", b64: text }),
    events: (fn) => ((answer = fn), () => (out.eventsStopped = true)),
    ack: (id) => out.acks.push(id),
    log: (line) => out.logs.push(line),
  };
  const bot = new BobDuo("tok", {
    link,
    shortcuts: new LocalCommands(),
    arm() {},
    cancel: () => out.cancelled++,
    status() {},
    partial: (t) => (out.partial = t),
    frame: async () => `data:image/jpeg;base64,FRAME${++out.frames}`,
    closer: async (area) => ((out.area = area), "data:image/jpeg;base64,CLOSE"),
    act: async (steps, local) => {
      out.acts.push([steps, !!local]);
      return "The screen changed.";
    },
    done: (t) => out.done.push(t),
    paused: (m) => out.paused.push(m),
    error: (m) => out.errors.push(m),
    idle: () => out.idle++,
    hush() {},
    standBy: () => out.stood++,
    peer: (m) => (m.send ? out.sent.push(m.send) : out.peer.push(m)),
    speakFile: (a) => out.spoken.push(a.b64),
    macAction: async (name) => `mac ${name}`,
    ...options,
  });
  const event = (type, data = {}) =>
    bot.peerEvent("event", JSON.stringify({ type, ...data }));
  const say = (delta) => event("session.input_transcript.delta", { delta });
  const hand = (id = "d1") =>
    event("session.delegation.created", { delegation: { id } });
  return { bot, out, event, say, hand, answer: (a) => answer(a) };
}
const text = (step) =>
  step.input
    .flatMap((i) => (Array.isArray(i.content) ? i.content : []))
    .filter((c) => c.type === "input_text")
    .map((c) => c.text)
    .join("\n");
const said = (out, type) =>
  out.sent.filter((m) => m.type === `session.${type}`);

test("he asks, the hands click, and Bob tells him: words and a picture up, the result spoken", async () => {
  const { bot, out, event, say, hand } = setup([
    { calls: [["desktop", click()]] },
    { text: "Your report is open." },
  ]);
  assert.equal(await bot.offer("v=0"), "answer to v=0");
  assert.deepEqual(out.tools, [
    "desktop",
    "look_closer",
    "open_on_mac",
    "find_files",
    "files",
    "stop_listening",
  ]);
  event("session.started");
  assert.deepEqual(out.peer, [{ watch: true }], "he's watching only now");
  say("Open the ");
  say("report");
  hand();
  // The last word lands just after the hand-over.
  await wait(30);
  say(" please");
  await until(() => out.done.length);
  assert.equal(out.partial, "Open the report please");
  // The voice needn't fill the gap, and it hears the result with the right hand-over.
  assert.deepEqual(
    [out.sent[0].type, out.sent[0].delegation_id, out.sent[0].content],
    ["session.thinking.append", "d1", ""],
  );
  assert.deepEqual(
    said(out, "commentary.append").map((m) => [m.delegation_id, m.content]),
    [["d1", "Your report is open."]],
  );
  assert.equal(new Set(out.sent.map((m) => m.event_id)).size, out.sent.length);
  const [first, second] = out.steps;
  assert.equal(first.previous, null);
  assert.match(text(first), /Jon, just now: Open the report please/);
  assert.equal(first.input[0].content.at(-1).type, "input_image");
  assert.equal(second.previous, "resp_1");
  assert.deepEqual(second.input[0], {
    type: "function_call_output",
    call_id: "call_1_0",
    output: "The screen changed.",
  });
  assert.match(second.input[1].content.at(-1).image_url, /FRAME2/);
  assert.equal(out.acts.length, 1);
  assert.ok(out.logs.some((l) => /first act \d+ ms, desktop/.test(l)));
  assert.doesNotMatch(out.logs.join(), /report/i, "timings, never words");
  bot.close();
  assert.deepEqual(out.peer.at(-1), { close: true });
  assert.ok(out.eventsStopped);
});

test("a last batch that finishes the job skips the extra look, and the next task still answers it", async () => {
  const { bot, out, event, say, hand } = setup([
    { calls: [["desktop", click({ finish: "Opened it." })]] },
    { text: "Two o'clock." },
  ]);
  event("session.started");
  say("Click the first one");
  hand();
  await until(() => out.done.length);
  assert.deepEqual(out.done, ["Opened it."]);
  assert.equal(out.steps.length, 1);
  await wait(10);
  event("session.output_transcript.delta", { delta: "Want the time?" });
  say(" and when is it?");
  hand("d2");
  await until(() => out.done.length === 2);
  assert.equal(out.steps[1].previous, "resp_1", "it remembers the first task");
  assert.deepEqual(out.steps[1].input[0], {
    type: "function_call_output",
    call_id: "call_1_0",
    output: "The screen changed.",
  });
  assert.match(text(out.steps[1]), /just now: and when is it\?/);
  assert.match(text(out.steps[1]), /Said since:\nBob: Want the time\?/);
  assert.doesNotMatch(text(out.steps[1]), /first one/, "not told twice");
  bot.close();
});

test("finish isn't believed when nothing visibly happened", async () => {
  const { bot, out, event, say, hand } = setup(
    [
      { calls: [["desktop", click({ finish: "Done!" })]] },
      { text: "It didn't open." },
    ],
    {
      act: async () =>
        "No visible change near the click. Inspect the new image.",
    },
  );
  event("session.started");
  say("Open it");
  hand();
  await until(() => out.done.length);
  assert.deepEqual(out.done, ["It didn't open."]);
  bot.close();
});

test("what he adds while Bob works goes with the next picture; stop stops at once", async () => {
  let release;
  const slow = (onLine, signal) =>
    new Promise((resolve) => {
      release = () => {
        onLine({ type: "done", id: "resp_9", text: "Done." });
        resolve();
      };
      signal.addEventListener("abort", resolve);
    });
  const { bot, out, event, say, hand } = setup([
    { calls: [["desktop", click()]] },
    slow,
    slow,
  ]);
  bot.act = async (steps) => {
    say(" the blue one");
    hand("d2");
    out.acts.push([steps]);
    return "Done.";
  };
  event("session.started");
  say("Pick a shirt");
  hand();
  await until(() => out.steps.length === 2);
  assert.match(text(out.steps[1]), /still talking: the blue one/);
  say(" Stop.");
  await wait(20);
  assert.equal(bot.task, null);
  assert.equal(out.cancelled, 1, "Opensky's hands are let go");
  assert.match(said(out, "thinking.append").at(-1).content, /told you to stop/);
  hand("d3");
  await wait(1700);
  assert.equal(out.steps.length, 2, "“stop” alone starts nothing");
  release?.();
  assert.deepEqual(out.done, []);
  bot.close();
});

test("a stop mid-click: the next task answers the cut-short call and doesn't take the old result", async () => {
  let clicked;
  const { bot, out, event, say, hand } = setup([
    { calls: [["desktop", click()]] },
    { text: "Opened Calendar." },
  ]);
  bot.act = () => new Promise((_, reject) => (clicked = reject));
  event("session.started");
  say("Open the mail from Megan");
  hand();
  await until(() => clicked);
  say(". Wait");
  say(", no, Calendar");
  clicked(Error("Cancelled"));
  hand("d2");
  await until(() => out.done.length);
  assert.deepEqual(out.done, ["Opened Calendar."]);
  assert.deepEqual(out.paused, []);
  assert.equal(out.steps[1].previous, "resp_1");
  assert.equal(
    out.steps[1].input[0].output,
    "He stopped you before this finished.",
  );
  assert.match(text(out.steps[1]), /just now: , no, Calendar/);
  bot.close();
});

test("only Opensky's own words for stop", () => {
  for (const s of [
    "Stop",
    " stop it",
    "No, wait",
    "Hey Bob, cancel that",
    "never mind",
    "ok hold on",
  ])
    assert.match(s, STOP, s);
  for (const s of [
    "stop please",
    "No, stop.",
    "wait a minute",
    "never mind, Bob",
  ])
    assert.match(s, ONLY_STOP, s);
  for (const s of [
    "Stop the music and open Notes",
    "wait for the page, then click",
    "cancel my order",
  ])
    assert.doesNotMatch(s, ONLY_STOP, s);
  assert.doesNotMatch("open the stop sign picture", STOP);
});

test("instant commands need no model, and aren't done twice", async () => {
  const { bot, out, event, say, hand } = setup();
  event("session.started");
  say("Scroll down.");
  hand();
  await until(() => out.done.length);
  assert.equal(out.steps.length, 0);
  assert.deepEqual(
    [out.acts[0][0][0].action, out.acts[0][1]],
    ["scroll", true],
  );
  hand("d2");
  await wait(1700);
  assert.equal(out.acts.length, 1);
  bot.close();
});

test("the dashboard forgot the task: told again once, with what's already done", async () => {
  const { bot, out, event, say, hand } = setup([
    { calls: [["open_on_mac", { apps: ["Notes"] }]] },
    { error: "restart" },
    { text: "Notes is open." },
  ]);
  event("session.started");
  say("Open my notes list");
  hand();
  await until(() => out.done.length);
  assert.equal(out.starts, 2, "the hands were started again");
  assert.equal(out.steps[2].previous, null);
  assert.match(text(out.steps[2]), /don't repeat what worked\):\nopen_on_mac/);
  assert.equal(
    out.steps[1].input.length,
    1,
    "no new picture for opening an app",
  );
  bot.close();
  const twice = setup([{ error: "lost" }, { error: "lost" }]);
  twice.event("session.started");
  twice.say("Open my notes list");
  twice.hand();
  await until(() => twice.out.paused.length);
  assert.match(twice.out.paused[0], /lost the connection/);
  assert.match(
    said(twice.out, "commentary.append")[0].content,
    /couldn't finish/,
  );
  twice.bot.close();
});

test("a changed screen or his own hand on the mouse: Bob looks again and goes on", async () => {
  const errors = [
    "Paused · The target changed. Ask again.",
    "Paused · You took control",
  ];
  const { bot, out, event, say, hand } = setup(
    [
      { calls: [["desktop", click()]] },
      { calls: [["desktop", click()]] },
      { calls: [["desktop", click()]] },
      { text: "It's open." },
    ],
    { stillFor: 40 },
  );
  bot.act = async (steps) => {
    out.acts.push([steps]);
    const error = errors.shift();
    if (error) throw Error(error);
    return "The screen changed.";
  };
  event("session.started");
  say("Click it");
  hand();
  await until(() => out.done.length);
  assert.match(out.steps[1].input[0].output, /Look at it again/);
  assert.match(out.steps[2].input[0].output, /used the mouse.*carry on/);
  assert.deepEqual(out.done, ["It's open."]);
  assert.deepEqual(out.paused, []);
  bot.close();
});

test("he keeps using the mouse: Bob waits, then stops the job, not the talk", async () => {
  const { bot, out, event, say, hand } = setup(
    [{ calls: [["desktop", click()]] }, { text: "Going on." }],
    { stillFor: 40, stillMax: 120 },
  );
  event("session.started");
  say("Click it");
  const busy = setInterval(() => bot.nudged(), 10);
  hand();
  await until(() => out.paused.length);
  clearInterval(busy);
  assert.equal(out.acts.length, 0, "nothing clicked under his hand");
  assert.match(out.paused[0], /using the mouse/);
  assert.ok(!bot.closed);
  // A nudge while Bob was thinking is nothing: he waits a moment and clicks.
  bot.nudged();
  say(" Go on");
  hand("d2");
  await until(() => out.done.length);
  assert.match(text(out.steps.at(-1)), /Said since|just now: Go on/);
  bot.close();
});

test("a file job uses the file tool, and a tool that fails isn't the end of it", async () => {
  const ran = [];
  const { bot, out, event, say, hand } = setup(
    [
      { calls: [["find_files", { name: "invoice" }]] },
      { calls: [["files", { action: "wait_download" }]] },
      {
        calls: [
          ["files", { action: "move", file: "Invoice.pdf", to: "Documents" }],
        ],
      },
      { text: "It's in Documents." },
    ],
    {
      macAction: async () => {
        throw Error("Command failed: mdfind");
      },
      files: { run: async (args) => (ran.push(args), `ok ${args.action}`) },
    },
  );
  event("session.started");
  say("Download the PDF, then move it to Documents");
  hand();
  await until(() => out.done.length);
  assert.match(
    out.steps[1].input[0].output,
    /That didn’t work: Command failed/,
  );
  assert.deepEqual(
    ran.map((a) => a.action),
    ["wait_download", "move"],
  );
  assert.equal(out.steps[3].input[0].output, "ok move");
  assert.deepEqual(out.done, ["It's in Documents."]);
  assert.match(out.note, /never hand those to work_on/);
  bot.close();
});

test("a long job starts afresh on the way, with what's done; so does a new one after a few", async () => {
  const many = Array.from({ length: 17 }, () => ({
    calls: [["desktop", click()]],
  }));
  const { bot, out, event, say, hand } = setup([
    ...many,
    { text: "All done." },
    { text: "Yes." },
  ]);
  event("session.started");
  say("Do a long thing");
  hand();
  await until(() => out.done.length);
  const fresh = out.steps.findIndex((s, i) => i > 0 && s.previous === null);
  assert.equal(fresh, 14);
  assert.match(
    text(out.steps[fresh]),
    /in the middle of this[\s\S]*desktop[\s\S]*just now: |just now: Do a long thing[\s\S]*in the middle of this/,
  );
  assert.equal(
    out.steps[fresh].input.length,
    1,
    "nothing owed to a thread that's gone",
  );
  assert.ok(
    said(out, "thinking.append").some((m) =>
      /Still working on it, step 5/.test(m.content),
    ),
  );
  // Few enough steps since: the next task keeps the thread; after more it wouldn't.
  say(" Did it work?");
  hand("d2");
  await until(() => out.done.length === 2);
  assert.ok(out.steps.at(-1).previous);
  bot.thread.steps = 50;
  say(" And now?");
  hand("d3");
  await until(() => out.done.length === 3);
  assert.equal(out.steps.at(-1).previous, null);
  assert.match(
    text(out.steps.at(-1)),
    /What you did for him before this:\n- “Do a long thing” → All done\./,
  );
  bot.close();
});

test("Bob's own tools and close-ups; unreadable steps go back to the hands", async () => {
  const { bot, out, event, say, hand } = setup([
    { calls: [["search_notes", { query: "wifi" }]] },
    { calls: [["look_closer", { x: 900, y: 0, w: 400, h: 100 }]] },
    { calls: [["desktop", { steps: [{ action: "fly" }] }]] },
    { text: "It's bluebird." },
  ]);
  event("session.started");
  say("What's the wifi password?");
  hand();
  await until(() => out.done.length);
  assert.deepEqual(out.called.slice(0, 2), ["search_notes", { query: "wifi" }]);
  assert.equal(out.steps[1].input.length, 1, "no picture needed after notes");
  assert.deepEqual(out.area, { x: 900, y: 0, w: 100, h: 100 });
  assert.equal(out.steps[2].input[0].output[1].type, "input_image");
  assert.match(out.steps[3].input[0].output, /Nothing happened/);
  assert.equal(out.acts.length, 0);
  bot.close();
});

test("typed, without the live voice: the reply shows and the dashboard reads it", async () => {
  const { bot, out } = setup([{ text: "It's at three." }]);
  await bot.ask("When's my call?");
  assert.deepEqual(out.done, ["It's at three."]);
  await until(() => out.spoken.length);
  assert.deepEqual(out.spoken, ["It's at three."]);
  assert.equal(out.sent.length, 0);
  bot.close();
});

test("nothing to do says nothing; a question mutes the microphone; quiet stops the picture", async () => {
  const { bot, out, event, say, hand } = setup([{ text: "NOTHING" }]);
  event("session.started");
  say("Hm, interesting");
  hand();
  await until(() => out.idle);
  assert.equal(said(out, "commentary.append").length, 0);
  assert.deepEqual(out.done, []);
  bot.reviewing(true);
  bot.reviewing(false);
  assert.deepEqual(out.peer.slice(1), [{ mic: false }, { mic: true }]);
  assert.match(
    said(out, "thinking.append").at(-1).content,
    /waiting for his OK/,
  );
  event("session.paused");
  assert.deepEqual(out.peer.at(-1), { watch: false });
  event("session.resumed");
  assert.deepEqual(out.peer.at(-1), { watch: true });
  bot.close();
});

test("a bigger job's answer waits for a quiet moment, and only this Mac's own are said", async () => {
  const { bot, out, event, say, hand, answer } = setup([
    { calls: [["work_on", { request: "x" }]] },
    { text: "I'm on it." },
    { text: "Yes." },
  ]);
  event("session.started");
  say("Research flights");
  hand();
  await until(() => out.done.length);
  answer({ id: "a0", call_id: "someone-else", text: "no" });
  answer({ id: "a1", call_id: out.called[2], text: "Delta is cheapest." });
  assert.deepEqual(out.acks, ["a1"]);
  const last = said(out, "commentary.append").at(-1);
  assert.equal(last.delegation_id, null);
  assert.match(last.content, /Delta is cheapest/);
  say("Is that nonstop?");
  hand("d2");
  await until(() => out.done.length === 3);
  assert.match(text(out.steps.at(-1)), /\[Background result\] Delta/);
  bot.close();
});

test("the connection drops, or never starts: he's told, and nothing keeps listening", async () => {
  const a = setup();
  a.event("session.started");
  a.bot.peerEvent("lost");
  assert.deepEqual(a.out.errors, ["The conversation dropped. Start again."]);
  assert.ok(a.bot.closed);
  a.bot.peerEvent("lost");
  assert.equal(a.out.errors.length, 1);
  const b = setup();
  b.event("error", { error: { code: "bad", message: "no" } });
  assert.match(b.out.errors[0], /didn’t start/);
  b.event("session.input_transcript.delta", { delta: "ghost" });
  assert.equal(b.bot.lines.length, 0);
});

test("after a quiet minute he stops listening and watching", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { bot, out, event } = setup();
  t.mock.timers.tick(61_000);
  assert.equal(out.stood, 0, "nothing's live yet");
  event("session.started");
  t.mock.timers.tick(59_000);
  assert.equal(out.stood, 0);
  event("session.output_transcript.delta", { delta: "Hi" });
  t.mock.timers.tick(59_000);
  assert.equal(out.stood, 0);
  t.mock.timers.tick(2_000);
  assert.equal(out.stood, 1);
  bot.close();
});

test("a goodbye ends the listening after a moment, unless he goes on", async (t) => {
  for (const s of [
    " Thanks, Bob . That's all for now .",
    "That’ll be all",
    "okay bye",
    "Goodnight, Bob",
    "stop listening",
  ])
    assert.match(s, BYE, s);
  for (const s of [
    "That's it!",
    "Thanks Bob",
    "that's all the emails I need",
    "say goodbye to Megan for me",
  ])
    assert.doesNotMatch(s, BYE, s);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { bot, out, event, say } = setup();
  event("session.started");
  say(" That's all");
  t.mock.timers.tick(2000);
  say(" the flights, now hotels");
  t.mock.timers.tick(5000);
  assert.equal(out.stood, 0);
  t.mock.timers.tick(4000);
  say(" Great . Okay, bye .");
  t.mock.timers.tick(3400);
  assert.equal(out.stood, 0);
  t.mock.timers.tick(200);
  assert.equal(out.stood, 1);
  bot.close();
});

test("the note to the hands fits what the dashboard takes", () => {
  assert.ok(NOTE.length < 5500, String(NOTE.length));
});

test("handed over mid-sentence: the first step waits for the rest of his words, then acts once", async () => {
  const partial = (onLine) => {
    // The answer to half a sentence arrives together with the other half.
    say(" about Denver .");
    onLine({
      type: "call",
      call_id: "c1",
      name: "desktop",
      arguments: click({ finish: "Opened it." }),
    });
    onLine({ type: "done", id: "resp_half", text: "" });
  };
  const { bot, out, event, say, hand } = setup([
    partial,
    { calls: [["desktop", click({ finish: "The Denver one is open." })]] },
  ]);
  event("session.started");
  say("Open the email");
  hand();
  await until(() => out.done.length);
  assert.equal(out.acts.length, 1, "nothing clicked on half a sentence");
  assert.match(out.steps[1].input[0].output, /still talking/);
  assert.match(text(out.steps[1]), /still talking: about Denver/);
  assert.deepEqual(out.done, ["The Denver one is open."]);
  bot.close();
});

test("a question about half a sentence isn't asked once the rest arrives; a trailing period changes nothing", async () => {
  const { bot, out, event, say, hand } = setup([
    (onLine) => {
      say(" about Denver");
      onLine({ type: "done", id: "resp_q", text: "Which email?" });
    },
    (onLine) => {
      say(" .");
      onLine({ type: "done", id: "resp_a", text: "It's open." });
    },
  ]);
  event("session.started");
  say("Open the email");
  hand();
  await until(() => out.done.length);
  assert.deepEqual(out.done, ["It's open."]);
  assert.equal(out.steps.length, 2);
  bot.close();
});

test("someone who keeps talking doesn't keep Bob from starting", async () => {
  const more = (n) => (onLine) => {
    say(` and then number ${n}`);
    onLine({
      type: "call",
      call_id: `c${n}`,
      name: "desktop",
      arguments: click(),
    });
    onLine({ type: "done", id: `resp_m${n}`, text: "" });
  };
  const { bot, out, event, say, hand } = setup([
    more(1),
    more(2),
    more(3),
    { text: "Done." },
  ]);
  event("session.started");
  say("Do number zero");
  hand();
  await until(() => out.done.length);
  assert.equal(out.acts.length, 1, "held twice, then started");
  assert.match(text(out.steps[3]), /number 3/);
  bot.close();
});
