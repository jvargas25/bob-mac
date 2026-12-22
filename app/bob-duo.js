// Bob's quick engine (Jon, 12/21, on beating OpenAI's Skydive: "Build and race it"). Two models at once, both through
// Jon's dashboard. GPT-Live 1.2 hears him, talks and watches the screen as live video (the bar holds that connection,
// app/bar.js). When he wants something done it hands over, and GPT-6.1 Terra is the hands: a sharp picture goes up, the
// clicks and keys come back, and they run here with Opensky's own hands, the same guard and the same questions before
// anything that matters. It's off unless he turns it on in Preferences → Voice.
const { BobLink } = require("./bob");
const { tool: desktop, validate } = require("./commands");
const { SPEED } = require("./astra");
const { openTool, filesTool, runMac, MAC_TOOLS } = require("./mac-actions");
const { DESKTOP_NOTE, QUICK_NOTE } = require("./bob-live");
const { MacFiles, filesTool: fileTool } = require("./mac-files");

const delay = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

// The screen tool, with a way to end on the last batch: no extra look when there's nothing left to see.
const duoDesktop = {
  ...desktop,
  parameters: {
    ...desktop.parameters,
    properties: {
      ...desktop.parameters.properties,
      finish: {
        type: "string",
        description:
          "Set this on the last steps of a simple task, when they should complete it: what to tell him, a few words. The app checks that the screen changed, and asks you again if it didn't. Leave it out when you still need to read, check or continue.",
      },
    },
  },
};
const unit = { type: "number", minimum: 0, maximum: 1000 };
const lookTool = {
  type: "function",
  name: "look_closer",
  description:
    "A sharp close-up of part of the screen, for small text or crowded controls. Positions are 0 to 1000, as for desktop.",
  parameters: {
    type: "object",
    required: ["x", "y", "w", "h"],
    properties: { x: unit, y: unit, w: unit, h: unit },
  },
};
const stopTool = {
  type: "function",
  name: "stop_listening",
  description:
    "End the conversation: he said goodbye, that's all, or to stop listening.",
  parameters: { type: "object", properties: {} },
};
// With ChatGPT connected (Preferences → Voice → Astra), the hard jobs can go to a slower, smarter worker.
const astraTool = {
  type: "function",
  name: "ask_astra",
  description:
    "Hand a screen job to a slower worker on this same screen. Only when he asks for Astra, or when you've really tried and can't get past something. It takes half a minute or more.",
  parameters: {
    type: "object",
    required: ["task"],
    properties: {
      task: {
        type: "string",
        description: "The whole task, understandable on its own.",
      },
    },
  },
};
const NOTE = [
  QUICK_NOTE,
  DESKTOP_NOTE,
  SPEED,
  "Most requests are one or two steps: do them in one desktop call with finish set. Another look costs him a second. In a longer job, finish belongs only on the very last part.",
  "Files: use files, not clicks in Finder. After a click that downloads something, call files wait_download to know it arrived and what it's called, then move or open that name.",
  "Only you can reach this Mac's screen and files: never hand those to work_on or another tool. If you can't do it here, say so plainly.",
  "If the pointer or keyboard was his for a moment, look at what's there now and carry on with the job.",
  "Opening or finding something tells you what happened, without a new picture. To go on from there, look first with a desktop wait step.",
].join("\n");
const MAC = [duoDesktop, lookTool, openTool, filesTool, fileTool, stopTool];

// What the bar says while a tool runs.
const DOING = {
  search_notes: "Looking in your notes…",
  read_note: "Reading…",
  work_on: "Handing it off…",
  phone: "On your phone…",
  open_on_mac: "Opening…",
  find_files: "Finding your files…",
  files: "On your files…",
  look_closer: "Looking…",
  ask_astra: "Astra is on it…",
};
// Said while he's working: stop now. Words that only say stop never start a task of their own.
const lead = "^\\W*(?:(?:bob|hey|no|okay|ok|oh|please)\\W+)*";
const halt =
  "(?:stop(?: (?:it|that|there))?|wait|hold on|cancel(?: (?:it|that))?|never ?mind|pause)";
const STOP = new RegExp(`${lead}${halt}\\b`, "i");
const ONLY_STOP = new RegExp(
  `${lead}${halt}(?:\\W+(?:please|bob|now|a (?:second|minute|sec)))*\\W*$`,
  "i",
);
// A goodbye ends the listening by itself, after a moment for Bob to answer it.
const BYE = new RegExp(
  "^\\W*(?:(?:okay|ok|alright|great|perfect|cool|thanks|thank you|no|bob)\\W+)*" +
    "(?:that\\W?s (?:all|it for (?:now|today|tonight))(?: for (?:now|today|tonight))?|that\\W?ll be all|(?:good\\W?)?bye|good ?night|stop listening|we\\W?re done)" +
    "(?:\\W+(?:bob|thanks|thank you|now|for now))*\\W*$",
  "i",
);
const BYE_AFTER = 3500;
// Opensky never acts on a target that changed since the picture. That ends the step, not the task: he looks again.
const RELOOK = /^Paused · (?:The target changed|Waiting for a new screen)/;
const UNSURE = /No visible change/;
// He used the mouse himself. Bob yields, waits until it's still, looks again and goes on, this many times a job. (12/21:
// a nudge of the mouse while Bob was thinking ended the whole job.)
const HANDS_ON = /^Paused · You took control/;
const TAKEOVERS = 4;
const STILL = 900;
const STILL_MAX = 12_000;

const MAX_STEPS = 40;
// Terra remembers earlier tasks, pictures and all, for a few steps; every one makes the next answer slower (0.5 s at the
// start, 1.1 s after 25). Then it starts afresh with the talk and a list of what was done.
const FRESH_FOR = 5 * 60_000;
const FRESH_STEPS = 8;
const LONG_JOB = 14;
// The names and places of the controls help it click the right one, if they're there in time.
const NAMES_WAIT = 220;
// The words can trail the hand-over by a moment: wait for a short gap in them, but never long.
const SETTLE_GAP = 120;
const SETTLE_MAX = 350;
const FIRST_WORDS = 1500;
// Nothing said and nothing to do for this long: Bob stops listening and watching.
const QUIET_FOR = 60_000;

// Handed over before he'd finished: a first step waits for the rest of his words, at most this many times, so a long
// explanation doesn't keep Bob from starting.
const HOLDS = 2;
const spoken = (text) => /[\p{L}\p{N}]/u.test(text);

const runFile = (file, args) =>
  new Promise((resolve, reject) =>
    require("node:child_process").execFile(
      file,
      args,
      { timeout: 10_000 },
      (error, stdout) => (error ? reject(error) : resolve(String(stdout))),
    ),
  );

const image = (url) => ({ type: "input_image", image_url: url });
const words = (text) => ({ type: "input_text", text });

class BobDuo {
  constructor(token, callbacks) {
    Object.assign(this, callbacks);
    this.link =
      callbacks.link ||
      new BobLink({ url: callbacks.bobUrl, token, fetch: callbacks.fetch });
    this.now = callbacks.now || Date.now;
    this.rate = 24000;
    // The talk, both sides. seen: how much of a line the hands have been given.
    this.lines = [];
    this.thread = { id: null, at: 0, steps: 0, owed: [] };
    // Bigger jobs this conversation started, and their answers waiting for a quiet moment.
    this.mine = new Set();
    this.waiting = [];
    this.news = [];
    // What was done so far, for a fresh start: [{said, result}].
    this.past = [];
    this.handsOn = 0;
    this.stillFor = callbacks.stillFor ?? STILL;
    this.stillMax = callbacks.stillMax ?? STILL_MAX;
    this.files =
      callbacks.files ||
      new MacFiles({
        confirm: (what) => this.confirm?.(what) ?? false,
        exec: (file, args) => runFile(file, args),
      });
    this.counter = 0;
    this.user = "Jon";
    this.warm();
    this.stopEvents = this.link.events((answer) => this.answer(answer));
  }
  // Bob's card and tools, loaded on the dashboard before he asks for anything.
  warm() {
    this.ready = this.link
      .handsStart(
        this.screenTask ? [...MAC, astraTool] : MAC,
        [NOTE, this.preferences].filter(Boolean).join("\n").slice(0, 6000),
        AbortSignal.timeout(20000),
      )
      .then((r) => {
        if (typeof r?.name === "string" && r.name) this.user = r.name;
        return r;
      });
    this.ready.catch((error) => this.link.log?.(`duo hands: ${error.message}`));
    return this.ready;
  }

  // ---------- the live connection (the bar holds it; its events come here) ----------

  // The bar's offer (microphone and screen) → GPT-Live's answer, through the dashboard.
  async offer(sdp) {
    this.offeredAt = this.now();
    const r = await this.link.live(sdp, AbortSignal.timeout(30000));
    if (this.closed) return null;
    if (!r?.sdp) throw Error("Bob’s dashboard didn’t start the conversation.");
    this.link.log?.(`duo answer ${this.now() - this.offeredAt} ms`);
    return r.sdp;
  }
  send(type, data) {
    if (this.live)
      this.peer?.({
        send: { type, event_id: `mac_${++this.counter}`, ...data },
      });
  }
  peerEvent(kind, data) {
    if (this.closed) return;
    if (kind === "lost") return this.lost();
    let e;
    try {
      e = JSON.parse(data);
    } catch {
      return;
    }
    switch (e?.type) {
      case "session.started":
        this.live = true;
        this.link.log?.(
          `duo live after ${this.now() - (this.offeredAt || this.now())} ms`,
        );
        this.peer?.({ watch: true });
        this.rest();
        this.flush();
        break;
      // Quiet for a while: OpenAI stopped until he speaks. It stops seeing his screen, too.
      case "session.paused":
        this.peer?.({ watch: false });
        break;
      case "session.resumed":
        this.peer?.({ watch: true });
        break;
      case "session.input_transcript.delta":
        if (typeof e.delta === "string") this.hear(e.delta);
        break;
      case "session.output_transcript.delta":
        if (typeof e.delta === "string") this.add("bob", e.delta);
        break;
      case "session.delegation.created":
        if (e.delegation?.id) this.handed(String(e.delegation.id));
        break;
      case "session.closed":
        this.lost();
        break;
      case "error": {
        const what = `${e.error?.code || "error"}: ${String(e.error?.message || "").slice(0, 160)}`;
        this.link.log?.(`duo live ${what}`);
        if (!this.live) this.fail("Bob’s voice didn’t start. Try again.");
        break;
      }
    }
  }
  lost() {
    this.link.log?.("duo live connection closed");
    this.fail("The conversation dropped. Start again.");
  }
  add(who, delta) {
    this.rest();
    const last = this.lines.at(-1);
    const at = this.now();
    if (last?.who === who && at - last.at < 4000) {
      last.text += delta;
      last.at = at;
      return last;
    }
    const line = { who, text: delta.trimStart(), at, seen: 0 };
    this.lines.push(line);
    if (this.lines.length > 60) this.lines.shift();
    return line;
  }
  hear(delta) {
    const line = this.add("him", delta);
    this.heardAt = this.now();
    this.partial?.(line.text.trim());
    if (this.task && STOP.test(line.text.slice(line.seen))) {
      this.halt("He told you to stop, so you stopped.");
      line.seen = line.text.length;
    }
    clearTimeout(this.leaving);
    const last = line.text.split(/[.!?]\s*(?=[^\s.!?])/).at(-1);
    if (!this.task && BYE.test(last)) {
      this.leaving = setTimeout(() => {
        if (this.closed || this.task) return;
        this.log("goodbye");
        this.standBy?.();
      }, BYE_AFTER);
      this.leaving.unref?.();
    }
  }
  // What he's said that the hands haven't been given yet.
  fresh() {
    const out = [];
    for (const line of this.lines) {
      line.now = line.who === "him" && spoken(line.text.slice(line.seen));
      if (!line.now) continue;
      out.push(line.text.slice(line.seen).trim());
      line.seen = line.text.length;
    }
    return out.filter(Boolean).join(" ");
  }
  unheard() {
    return this.lines.some(
      (l) => l.who === "him" && spoken(l.text.slice(l.seen)),
    );
  }

  // ---------- a task ----------

  // GPT-Live handed something over. The event has no words; they're in the talk.
  handed(id) {
    this.rest();
    this.delegation = id;
    // Bob's voice doesn't need to fill the gap: this cancels its automatic "one moment".
    this.send("session.thinking.append", { delegation_id: id, content: "" });
    // Already working: what he added comes with the next picture.
    if (this.task) {
      this.task.again = true;
      return;
    }
    this.begin();
  }
  // Typed in the bar.
  ask(text) {
    this.stopTask();
    this.rest();
    this.lines.push({
      who: "him",
      text: String(text),
      at: this.now(),
      seen: 0,
      typed: true,
    });
    if (this.live)
      this.send("session.thinking.append", {
        delegation_id: null,
        content: `He typed: ${String(text).slice(0, 1200)}`,
      });
    return this.begin(true);
  }
  async begin(typed = false) {
    const controller = new AbortController();
    const { signal } = controller;
    const task = (this.task = { controller, at: this.now(), relooks: 0 });
    let result;
    try {
      // The picture is taken while the last words arrive.
      const look = this.look();
      look.catch(() => {});
      if (!typed) await this.settle(signal);
      if (signal.aborted) return;
      const said = this.fresh();
      if (!said || (!typed && ONLY_STOP.test(said))) return this.nothing(task);
      task.said = said;
      result = (await this.instant(said, signal)) ?? null;
      if (signal.aborted) return;
      if (result === null) result = await this.work(task, said, look);
      if (signal.aborted) return;
      this.report(task, result);
    } catch (error) {
      if (signal.aborted || this.closed) return;
      this.trouble(task, error);
    } finally {
      if (this.task === task) {
        this.task = null;
        this.rest();
        // He said more, and it was handed over, as this was ending.
        if (!this.closed && task.again && this.unheard()) this.begin();
        else this.flush();
      }
    }
  }
  // The words can arrive just after the hand-over.
  async settle(signal) {
    const start = this.now();
    while (!signal.aborted) {
      const waited = this.now() - start;
      if (!this.unheard()) {
        if (waited >= FIRST_WORDS) return;
      } else if (
        waited >= SETTLE_MAX ||
        this.now() - (this.heardAt || 0) >= SETTLE_GAP
      )
        return;
      await delay(20, signal);
    }
  }
  // One of Opensky's own commands ("scroll down", "next tab"): done at once, no model.
  async instant(said, signal) {
    const saved = this.workflow?.(said);
    if (saved) return (await saved) || "Done";
    const numbered = this.numbers?.(said);
    if (numbered) return (await numbered) || "Done";
    const step = this.shortcuts?.match(said, this.language);
    if (!step) return null;
    const result = await this.act(validate([step]), true);
    if (signal.aborted) return "";
    this.shortcuts.completed?.(step);
    this.log("instant");
    return result || "Done";
  }
  // The screen as it is now, with Opensky's list of its controls when he shares those.
  async look() {
    const url = await this.frame();
    if (!url) throw Error("Cancelled");
    const names = this.observe
      ? Promise.resolve(this.observe(url)).catch(() => "")
      : "";
    const hint = await Promise.race([names, delay(NAMES_WAIT).then(() => "")]);
    return [...(hint ? [words(hint)] : []), image(url)];
  }
  // What the hands are told for a new task: the talk they haven't had yet (all of it when they start afresh), so
  // "yes" and "the other one" make sense.
  brief(said) {
    const { thread } = this;
    const untold = (l) => l.told !== thread || l.length !== l.text.length;
    const lines = this.lines.filter((l) => l.text.trim() && untold(l));
    for (const l of this.lines) {
      l.told = thread;
      l.length = l.text.length;
    }
    const past = lines
      .filter((l) => !l.now)
      .slice(-14)
      .map((l) => `${l.who === "bob" ? "Bob" : this.user}: ${l.text.trim()}`)
      .join("\n")
      .slice(-4000);
    const news = this.news.splice(0).join("\n");
    const done = thread.id
      ? ""
      : this.past
          .slice(-6)
          .map((p) => `- “${p.said}” → ${p.result}`)
          .join("\n");
    return [
      done && `What you did for him before this:\n${done}`,
      past &&
        `${thread.id ? "Said since" : "The conversation so far"}:\n${past}`,
      news,
      `${this.user}, just now: ${said}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  async work(task, said, look) {
    const { signal } = task.controller;
    const thread = this.thread;
    if (
      thread.id &&
      (this.now() - thread.at > FRESH_FOR || thread.steps > FRESH_STEPS)
    )
      this.forget();
    // Calls the last task ended on still need an answer before the talk goes on.
    const owed = this.thread.owed.map((call) => ({
      type: "function_call_output",
      call_id: call.id,
      output: call.output || "He stopped you before this finished.",
    }));
    this.arm();
    this.status("Looking…");
    let input = [
      ...owed,
      {
        type: "message",
        role: "user",
        content: [words(this.brief(said)), ...(await look)],
      },
    ];
    let lostOnce = false;
    let since = 0;
    const done = [];
    for (let step = 1; step <= MAX_STEPS; step++) {
      if (signal.aborted) return "";
      this.arm();
      if (step > 1) this.progress(task, step, done);
      const turn = await this.step(task, input);
      if (signal.aborted) return "";
      const long = ++since >= LONG_JOB && turn.calls?.length;
      if (long)
        for (const call of turn.calls)
          done.push(
            `${call.name} ${call.args} → ${String(call.output).slice(0, 200)}`,
          );
      if (long && turn.calls.some((c) => c.finish) && !this.unheard())
        return turn.calls.find((c) => c.finish).finish;
      if (turn.lost || long) {
        // The model's memory of this task is gone (the connection or the dashboard restarted): tell it again, once. Or
        // it has grown long enough to slow it down: the same, on purpose.
        if (turn.lost) {
          if (lostOnce)
            throw Error("Bob lost the connection to his hands. Try again.");
          lostOnce = true;
        }
        since = 0;
        const add = this.fresh();
        if (add) task.said = said = `${said} ${add}`;
        this.forget();
        if (turn.lost === "restart") await this.warm();
        input = [
          {
            type: "message",
            role: "user",
            content: [
              words(
                [
                  this.brief(said),
                  done.length
                    ? `You're in the middle of this. You already did, in order (don't repeat what worked):\n${done.slice(-16).join("\n")}\nCarry on from what the screen shows now.`
                    : "",
                ]
                  .filter(Boolean)
                  .join("\n\n"),
              ),
              ...(await this.look()),
            ],
          },
        ];
        continue;
      }
      if (!turn.calls.length) {
        // He added something while this was being finished: carry on with it.
        const more = this.fresh();
        if (!more || ONLY_STOP.test(more)) return turn.text;
        task.again = false;
        input = [
          {
            type: "message",
            role: "user",
            content: [
              words(`${this.user}, just now: ${more}`),
              ...(await this.look()),
            ],
          },
        ];
        continue;
      }
      input = [];
      let looked = false;
      for (const call of turn.calls) {
        done.push(
          `${call.name} ${call.args} → ${String(call.output).slice(0, 200)}`,
        );
        // Finished, unless he's added something since.
        if (call.finish && (call.last || !this.unheard())) return call.finish;
        if (call.look) looked = true;
        input.push({
          type: "function_call_output",
          call_id: call.id,
          output: call.picture
            ? [words(call.output), image(call.picture)]
            : call.output,
        });
      }
      const more = this.fresh();
      if (more) task.again = false;
      const content = [
        ...(more ? [words(`${this.user}, still talking: ${more}`)] : []),
        ...(looked ? await this.look() : []),
      ];
      if (content.length)
        input.push({ type: "message", role: "user", content });
    }
    throw Error(`Paused after ${MAX_STEPS} steps.`);
  }
  // One round with the hands. A call runs the moment it's complete, while the rest of the answer arrives.
  async step(task, input) {
    const { signal } = task.controller;
    const calls = [];
    let running = Promise.resolve();
    let end = null;
    this.status("Thinking…");
    await this.ready.catch(() => {});
    await this.link.hands(this.thread.id, input, signal, (line) => {
      if (signal.aborted) return;
      if (line.type === "call") {
        const call = {
          id: String(line.call_id),
          name: String(line.name),
          args: String(line.arguments || "{}"),
          output: "",
        };
        calls.push(call);
        running = running.then(() => this.run(task, call));
        running.catch(() => {});
      } else if (line.type === "done" || line.type === "error") end = line;
    });
    if (end?.type === "done" && end.id) {
      this.thread.id = end.id;
      this.thread.at = this.now();
      this.thread.steps++;
      // Answered with the next step, whichever task that is.
      this.thread.owed = calls;
    }
    await running;
    if (signal.aborted) return {};
    if (end?.type === "done")
      return { calls, text: String(end.text || "").trim() };
    if (!end || ["lost", "restart"].includes(end.code))
      return { lost: end?.code || "lost" };
    throw Error(
      String(end.message || "Bob’s hands stopped partway. Try again."),
    );
  }
  forget() {
    this.thread = { id: null, at: 0, steps: 0, owed: [] };
  }
  // One call: on the Mac at once, or on the dashboard. What went wrong goes back to the hands when they can fix it.
  async run(task, call) {
    const { signal } = task.controller;
    if (signal.aborted) return;
    let args;
    try {
      args = JSON.parse(call.args);
    } catch {
      call.output = "Those arguments weren't readable. Try again.";
      return;
    }
    if (!task.actedAt && (task.held || 0) < HOLDS && this.unheard()) {
      task.held = (task.held || 0) + 1;
      call.look = true;
      call.output =
        "Not done yet: he was still talking. Read what he added, then act on all of it.";
      return;
    }
    if (!task.actedAt) {
      task.actedAt = this.now();
      this.log(`first act ${task.actedAt - task.at} ms, ${call.name}`);
    }
    if (call.name !== duoDesktop.name)
      this.status(
        this.tr?.(DOING[call.name] || "Working…") ??
          DOING[call.name] ??
          "Working…",
      );
    if (call.name === duoDesktop.name) {
      if (!(await this.stillness(signal))) {
        if (signal.aborted) return;
        throw Error("Paused · You’re using the mouse");
      }
      // The guard compares the screen with the picture it chose from, so his own clicking meanwhile is noticed.
      return this.drive(task, call, args);
    }
    if (call.name === fileTool.name) {
      call.output = await this.files.run(args || {}, signal);
      // Finder may be showing it, but the answer says it all.
      return;
    }
    if (call.name === lookTool.name) {
      const [x, y] = [args.x, args.y].map((n) =>
        Math.max(0, Math.min(960, Number(n) || 0)),
      );
      const [w, h] = [
        [args.w, x],
        [args.h, y],
      ].map(([n, from]) =>
        Math.max(40, Math.min(500, 1000 - from, Number(n) || 300)),
      );
      call.picture = await this.closer({ x, y, w, h });
      call.output = `Close-up of ${x}–${x + w} across, ${y}–${y + h} down.`;
      return;
    }
    if (call.name === astraTool.name && this.screenTask) {
      call.look = true;
      try {
        const said = await this.screenTask(String(args.task || ""), signal);
        call.output = String(said || "Done").slice(0, 4000);
      } catch (error) {
        call.output = `That didn’t work: ${error.message}`;
      }
      return;
    }
    if (call.name === stopTool.name) {
      call.output = "Stopped listening.";
      call.finish = "NOTHING";
      call.last = true;
      // Long enough for a goodbye.
      setTimeout(() => !this.closed && this.standBy?.(), 2500);
      return;
    }
    if (Object.hasOwn(MAC_TOOLS, call.name)) {
      // What went wrong goes back to the hands, who can go another way; it isn't the end of the job.
      call.output = await (this.macAction || runMac)(
        call.name,
        args || {},
      ).catch((error) => `That didn’t work: ${error.message}`);
      return;
    }
    const id = `duo:${++this.counter}:${call.id}`;
    if (call.name === "work_on") this.mine.add(id);
    try {
      const r = await this.link.tool(call.name, args ?? {}, id);
      call.output = (
        typeof r?.output === "string" ? r.output : JSON.stringify(r ?? {})
      ).slice(0, 20000);
      if (r?.image?.b64)
        call.picture = `data:${r.image.mime || "image/jpeg"};base64,${r.image.b64}`;
    } catch (error) {
      call.output = `That didn’t work: ${error.message}`;
    }
  }
  async drive(task, call, args) {
    let steps;
    call.look = true;
    try {
      steps = validate(args?.steps);
    } catch (error) {
      call.output = `Not done: ${error.message}. Nothing happened. Try again.`;
      return;
    }
    try {
      const result = await this.act(steps);
      call.output = result || "Done.";
      if (
        typeof args.finish === "string" &&
        args.finish.trim() &&
        !UNSURE.test(call.output)
      )
        call.finish = args.finish.trim();
    } catch (error) {
      if (task.controller.signal.aborted) return;
      if (HANDS_ON.test(error.message)) {
        this.handsOn = this.now();
        if (!(await this.stillness(task.controller.signal))) throw error;
        if (this.yielded(task, call)) return;
        throw error;
      }
      if (!RELOOK.test(error.message) || ++task.relooks > 3) throw error;
      call.output =
        "The screen had changed, so the rest of those steps weren't done. Look at it again.";
    }
  }

  // ---------- his hands and Bob's ----------

  // From the watch on the pointer while Bob thinks (app/main.js arm).
  nudged() {
    this.handsOn = this.now();
  }
  // True once he has left the mouse alone for a moment; false if he keeps using it.
  async stillness(signal) {
    const start = this.now();
    while (!signal.aborted && this.now() - this.handsOn < this.stillFor) {
      if (this.now() - start > this.stillMax) return false;
      await delay(60, signal);
    }
    return !signal.aborted;
  }
  // Nothing more is done on the old picture. True while the job may go on.
  yielded(task, call) {
    task.takeovers = (task.takeovers || 0) + 1;
    if (task.takeovers > TAKEOVERS) return false;
    call.output =
      "He used the mouse or keyboard himself just now, so the rest of those steps weren't done. Look at what's there now and carry on.";
    return true;
  }
  // Quiet word to Bob's voice about where a longer job is, so it can answer “how's it going?”.
  progress(task, step, done) {
    if (step < 3 || step % 2 === 0) return;
    this.send("session.thinking.append", {
      delegation_id: this.delegation ?? null,
      content:
        `Still working on it, step ${step}; not finished. Last: ${done.at(-1) || ""}`.slice(
          0,
          400,
        ),
    });
  }

  // ---------- how a task ends ----------

  // For the bar, and for Bob's voice to say.
  report(task, text) {
    const result = String(text || "").trim();
    this.log(`task ${this.now() - task.at} ms`);
    this.remember(task, result);
    if (!result || /^nothing\W*$/i.test(result)) return this.nothing(task);
    this.tell(result);
    this.done(result);
  }
  remember(task, result) {
    if (!task.said) return;
    this.past.push({
      said: task.said.slice(0, 300),
      result: String(result || "done").slice(0, 300),
    });
    if (this.past.length > 12) this.past.shift();
  }
  tell(text, delegation = this.delegation) {
    if (this.live)
      this.send("session.commentary.append", {
        delegation_id: delegation ?? null,
        content: text.slice(0, 1600),
      });
    else this.say(text);
  }
  nothing() {
    this.idle?.();
  }
  trouble(task, error) {
    const message = String(error.message || "Something went wrong.");
    this.log(`task stopped: ${message.slice(0, 120)}`);
    const plain = message.replace(/^[^·]*· /, "");
    this.remember(task, `not finished: ${plain}`);
    // In a conversation he can say what to do instead.
    this.tell(`You couldn't finish: ${plain}`);
    if (this.paused) this.paused(message);
    else this.done(plain);
  }
  // Without the live voice (he typed): the dashboard reads it out, as with Astra.
  say(text) {
    if (!this.speakFile || this.closed) return;
    const turn = this.task;
    this.link
      .speak(text.slice(0, 600))
      .then((audio) => {
        if (!this.closed && (!this.task || this.task === turn))
          this.speakFile(audio);
      })
      .catch((error) => this.link.log?.(`voice: ${error.message}`));
  }
  stopTask() {
    const { task } = this;
    if (!task) return false;
    this.task = null;
    this.remember(task, "stopped partway, because he said so");
    task.controller.abort();
    this.cancel();
    return true;
  }
  halt(why) {
    if (!this.stopTask()) return;
    this.send("session.thinking.append", {
      delegation_id: this.delegation ?? null,
      content: why,
    });
    this.idle?.();
  }
  // He took the mouse, or typed something new.
  interrupt() {
    this.hush?.();
    if (this.stopTask())
      this.send("session.thinking.append", {
        delegation_id: this.delegation ?? null,
        content:
          "He took over the mouse or keyboard, so you stopped partway. Say nothing about it unless he asks.",
      });
    else this.cancel();
  }
  // A question is on his screen (or answered). Nothing he says then reaches OpenAI.
  reviewing(on) {
    this.rest();
    this.peer?.({ mic: !on });
    if (on)
      this.send("session.thinking.append", {
        delegation_id: this.delegation ?? null,
        content: "It's waiting for his OK in a question on his screen.",
      });
  }

  // ---------- bigger jobs' answers, and going quiet ----------

  answer(a) {
    if (!a?.id || !a.call_id || !this.mine.has(a.call_id)) return;
    this.mine.delete(a.call_id);
    this.waiting.push(a);
    this.flush();
  }
  flush() {
    if (this.closed || this.task || !this.waiting.length) return;
    const a = this.waiting.shift();
    const text = a.error
      ? `That didn’t work: ${a.error}`
      : String(a.text || "").slice(0, 4000);
    this.news.push(`[Background result] ${text}`);
    this.link.ack(a.id);
    this.tell(`The bigger job you handed off is done. Tell him: ${text}`, null);
    this.done(text);
  }
  rest() {
    clearTimeout(this.quiet);
    if (this.closed) return;
    this.quiet = setTimeout(() => {
      if (this.closed || !this.live) return;
      if (this.task) return this.rest();
      this.link.log?.("duo quiet: stopped listening and watching");
      this.standBy?.();
    }, QUIET_FOR);
    this.quiet.unref?.();
  }
  // Timings for the dashboard's log, never words.
  log(line) {
    this.link.log?.(`duo ${line}`);
  }
  // The microphone goes straight to GPT-Live from the bar; the copy that comes here is only for spoken approvals.
  audio() {}
  close() {
    if (this.closed) return;
    this.stopTask();
    this.send("session.close", {});
    this.closed = true;
    this.live = false;
    clearTimeout(this.quiet);
    clearTimeout(this.leaving);
    this.peer?.({ close: true });
    this.stopEvents?.();
    this.hush?.();
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}

module.exports = { BobDuo, duoDesktop, NOTE, STOP, ONLY_STOP, BYE };
