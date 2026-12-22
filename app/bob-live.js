// Bob on the Mac: Opensky's live loop (app/realtime.js), with Bob in it. The session comes from Jon's dashboard
// (Bob's persona, voice, notes and tools); Bob talks back out loud; the screen tool (desktop) runs here as in
// Opensky, and Bob's other tools (his notes, the browser, the phone, handing work to the agents) run on the
// dashboard. Work handed to the agents comes back later and Bob says it, between turns.
const { EventEmitter } = require("node:events");
const WebSocket = require("ws");
const { setTimeout: wait } = require("node:timers/promises");
const Live = require("./realtime");
const { tool: desktop, validate } = require("./commands");
const { Speech } = require("./speech");
const { screenTool } = require("./astra");
const { openTool, filesTool, runMac, MAC_TOOLS } = require("./mac-actions");
const { BobLink } = require("./bob");

// How the screen tool works, for Bob's session (the dashboard adds it after Bob's own card).
const DESKTOP_NOTE = `desktop runs here, on ${process.platform === "darwin" ? "macOS" : process.platform === "linux" ? "Linux" : "Windows"}, with the real pointer and keys. Use the latest screenshot, and ignore the app's own floating bar. Positions are 0 to 1000 on each axis, origin top left. Batch the steps you can predict, then look at the result. Shortcuts: primary+l, primary+c and so on (primary is Cmd or Ctrl), enter, tab, escape, arrows. open takes a listed app name; otherwise use the system search. Never enter passwords, run terminal commands, or change security settings. On a step that sends, buys, deletes, publishes, moves or agrees to something, set its effect: the app shows him and waits for his answer. Never say it's done without seeing it done.`;

// How long the dashboard may take to make a session (it can take seconds while it reindexes Jon's notes).
const SESSION_WAIT = 30_000;
// While it does, the microphone keeps going: the last 3 seconds of it are kept (50 pieces a second).
const HELD_AUDIO = 150;
// Instant commands (Jon, 12/17: "do number 3"): with Opensky's local Whisper in Bob.app, a short phrase that is
// one of Opensky's own commands ("scroll down", "next tab") runs here at once, and the voice model isn't asked.
// Anything else waits at most this long for that check, then goes to Bob.
const LOCAL_WAIT = 400;
// Jon, 12/17: "It keeps pausing and saying the target changed." Opensky never acts on a target that no longer
// looks as it did in the screenshot (still loading, moving, lit up under the pointer). For Bob that ends the step,
// not the conversation: he gets a fresh look and decides again, at most twice per request. Nothing is clicked twice.
const RELOOK = /^Paused · (?:The target changed|Waiting for a new screen)/;
const RELOOKS = 2;
// With Astra set up, Bob gets screen (Astra does it) in place of desktop (his own clicks).
// Jon, 12/17: "The speed is just nothing like the demos." The quickest hands first: open_on_mac and find_files run
// at once with no model; screen (Astra) does the clicking and typing. Everything happens in front of him.
const QUICK_NOTE = `open_on_mac opens apps, web pages (several at once become tabs in his browser) and folders instantly, and find_files shows files in a Finder window instantly (a folder, a kind, how recent). Use them first whenever they're all it takes, and go straight to a site's search results by URL (amazon.com/s?k=flip+flops, walmart.com/search?q=flip+flops) instead of typing into its search box.`;
const SCREEN_NOTE = `${QUICK_NOTE} screen hands everything else on his screen to GPT-6.3 Astra, a fast computer-use model working his real pointer and keys in his own apps and browser: say the whole task, including what's already open, e.g. "In Chrome, on the Amazon flip-flops results tab, open the first six products in new tabs, then do the same on the Walmart tab." It tells you what it did. Combine them: open_on_mac first, then screen for the clicking. While screen works, say a few words at most; never say it's done before it tells you.`;
const clientTools = (astra) =>
  astra
    ? [[screenTool, openTool, filesTool], SCREEN_NOTE]
    : [[desktop, openTool, filesTool], `${QUICK_NOTE} ${DESKTOP_NOTE}`];
// Tools that end the turn without a word (noise, a sign-off).
const QUIET = new Set(["wait_for_user", "stand_by"]);
// What the bar says while a tool runs on the dashboard.
const DOING = {
  search_notes: "Looking in your notes…",
  read_note: "Reading…",
  browser: "In Chrome…",
  work_on: "Handing it off…",
  phone: "On your phone…",
  look: "Looking…",
  open_on_mac: "Opening…",
  find_files: "Finding your files…",
};

// Warm start (Jon, 12/17: "do number 1"): the bar showing asks the dashboard for the next session, so it's ready
// when he speaks. A session may be opened for 10 minutes after it's made; a warm one is used within WARM_FOR.
const WARM_FOR = 8 * 60_000;
let warm = null;
function prewarm({ token, url, fetch, astra = false } = {}) {
  if (!token) return;
  if (
    warm &&
    warm.token === token &&
    warm.astra === astra &&
    Date.now() - warm.at < WARM_FOR
  )
    return;
  const link = new BobLink({ url, token, fetch });
  const [tools, note] = clientTools(astra);
  warm = {
    token,
    astra,
    at: Date.now(),
    session: link
      .secret(tools, note, AbortSignal.timeout(SESSION_WAIT))
      .catch(() => null),
  };
}
// The warm session, once: a stale or failed one, or one with other tools, means asking again.
function takeWarm(token, astra = false) {
  const w = warm;
  warm = null;
  return w &&
    w.token === token &&
    w.astra === astra &&
    Date.now() - w.at < WARM_FOR
    ? w.session
    : null;
}

// A socket Live can use at once: it opens when the dashboard has made the session (Live queues until then).
function sessionSocket(link, box, Socket = WebSocket) {
  return class DashboardSession extends EventEmitter {
    readyState = 0;
    constructor() {
      super();
      Promise.resolve(takeWarm(box.token, box.astra))
        .then(
          (ready) =>
            ready ||
            link.secret(
              ...clientTools(box.astra),
              AbortSignal.timeout(SESSION_WAIT),
            ),
        )
        .then(
          (session) => {
            if (this.closed) return;
            const url = String(session?.urls?.ws || "");
            if (!session?.value || !url.startsWith("wss://"))
              return box.live?.fail(
                "Bob’s dashboard didn’t start a voice session.",
              );
            const ws = (this.ws = new Socket(url, {
              headers: { Authorization: "Bearer " + session.value },
              perMessageDeflate: false,
              handshakeTimeout: 10000,
            }));
            for (const name of [
              "message",
              "error",
              "close",
              "unexpected-response",
            ])
              ws.on(name, (...args) => this.emit(name, ...args));
            // What OpenAI's side said, for the dashboard's log (Opensky's messages keep only a summary).
            ws.on("error", (e) =>
              link.log?.(`realtime error ${e?.code || e?.message || ""}`),
            );
            ws.on("unexpected-response", (_, res) =>
              link.log?.(`realtime refused ${res?.statusCode}`),
            );
            ws.on("close", (code, reason) =>
              link.log?.(
                `realtime closed ${code} ${String(reason || "").slice(0, 120)}`,
              ),
            );
            ws.on("open", () => {
              this.readyState = 1;
              this.emit("open");
            });
          },
          (error) =>
            box.live?.fail(
              error?.name === "TimeoutError"
                ? "Bob’s dashboard took too long to start the conversation. Try again."
                : error.message,
            ),
        );
    }
    send(json) {
      this.ws?.send(json);
    }
    close() {
      this.closed = true;
      this.readyState = 3;
      this.ws?.close();
    }
  };
}

class BobLive extends Live {
  constructor(token, callbacks, Socket) {
    const link =
      callbacks.link ||
      new BobLink({ url: callbacks.bobUrl, token, fetch: callbacks.fetch });
    // With Astra set up (main.js passes screenTask), Bob hands screen work to it.
    const box = { token, astra: typeof callbacks.screenTask === "function" };
    super(
      token,
      callbacks,
      Socket || sessionSocket(link, box, callbacks.WebSocket),
    );
    box.live = this;
    this.link = link;
    // The work this session handed off, so only its own answers are spoken here (the glasses hear theirs).
    this.mine = new Set();
    this.waiting = [];
    this.stopEvents = link.events((answer) => this.answer(answer));
    // Astra starts alongside Bob's session, so the first screen task doesn't wait for it.
    try {
      this.hands?.warm();
    } catch {
      // No ChatGPT connector yet: the first screen task says so.
    }
    // The same microphone, heard here too: only short phrases are transcribed, while he pauses.
    if (callbacks.recognize && this.shortcuts?.match) {
      this.heard = new Speech(
        () => {
          let resolve;
          const promise = new Promise((r) => (resolve = r));
          this.local = { promise, resolve };
        },
        (_audio, pending) => this.heardLocally(pending),
        undefined,
        24000,
      );
      this.heard.useLocalTranscription(callbacks.recognize);
    }
  }
  audio(bytes) {
    super.audio(bytes);
    this.heard?.push(bytes);
  }
  // What Whisper made of a short phrase (it starts while he pauses), or nothing for a longer one.
  async heardLocally(pending) {
    const local = this.local;
    if (!local) return;
    const text = pending ? await pending.result.catch(() => null) : null;
    local.resolve(typeof text === "string" ? text.trim() : null);
  }
  // At the end of his turn: one of Opensky's own commands runs here; anything else goes on to Bob.
  async instant() {
    const local = this.local;
    this.local = null;
    if (!local) return false;
    const g = this.generation;
    const text = await Promise.race([
      local.promise,
      wait(LOCAL_WAIT).then(() => null),
    ]);
    const step = text ? this.shortcuts.match(text, this.language) : null;
    if (!step || this.closed || g !== this.generation) return false;
    this.stopPreview();
    const result = await this.act(validate([step]), true);
    if (this.closed || g !== this.generation) return true;
    this.shortcuts.completed?.(step);
    this.done(result || "Done · " + text);
    return true;
  }
  // The dashboard made the session (Bob's instructions, tools and voice). Only how turns work changes here:
  // Opensky starts each answer itself, with the screen attached, and Bob answers out loud.
  sessionConfig() {
    return {
      type: "realtime",
      output_modalities: ["audio"],
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24000 },
          // Jon's choice in Preferences → Voice: wait for the end of a thought, or answer after Opensky's
          // short pause.
          turn_detection: this.quickTurns
            ? {
                type: "server_vad",
                silence_duration_ms: 270,
                prefix_padding_ms: 300,
                create_response: false,
                interrupt_response: false,
              }
            : {
                type: "semantic_vad",
                eagerness: "medium",
                create_response: false,
                interrupt_response: false,
              },
        },
      },
    };
  }
  // Live gives up after 500 queued messages (10 seconds of microphone) and calls it a lost connection. Until
  // the session opens, only the latest audio is kept, so a slow dashboard isn't mistaken for no connection.
  send(type, data = {}) {
    if (
      type === "input_audio_buffer.append" &&
      !this.closed &&
      this.ws.readyState !== 1
    ) {
      let held = 0;
      for (const item of this.queue) if (item.type === type) held++;
      if (held >= HELD_AUDIO)
        this.queue.splice(
          this.queue.findIndex((item) => item.type === type),
          1,
        );
    }
    return super.send(type, data);
  }
  handles(name) {
    return typeof name === "string" && /^[a-z][a-z0-9_]{1,39}$/.test(name);
  }
  async ask(text) {
    this.relooks = 0;
    return super.ask(text);
  }
  // Jon stopping Bob (by talking or typing) stops Astra too.
  interrupt() {
    this.handing?.abort();
    this.handing = null;
    super.interrupt();
  }
  // A screen task in words for Astra; what it says it did goes back to Bob, who then looks at the screen.
  async handOff(call, g) {
    if (
      typeof call.call_id !== "string" ||
      !call.call_id ||
      this.seen.has(call.call_id)
    )
      throw Error("Paused · Duplicate or missing tool ID.");
    this.seen.add(call.call_id);
    let task = "";
    try {
      task = String(JSON.parse(call.arguments || "{}").task || "").trim();
    } catch {
      // Unreadable arguments: Bob is asked to say the task again.
    }
    let output = "No task given. Say the whole task in words.";
    if (task) {
      const hold = (this.handing = new AbortController());
      const started = Date.now();
      let how = "done";
      try {
        output = String((await this.screenTask(task, hold.signal)) || "Done");
      } catch (error) {
        output = "That didn’t work: " + error.message;
        how = "failed: " + String(error.message).slice(0, 100);
      } finally {
        if (this.handing === hold) this.handing = null;
      }
      // How long Astra took, in the dashboard's log, so Bob's builder can see where the time goes.
      this.link.log?.(
        `screen ${((Date.now() - started) / 1000).toFixed(1)}s ${how}`,
      );
    }
    if (this.closed || g !== this.generation) return;
    this.send("conversation.item.create", {
      item: {
        type: "function_call_output",
        call_id: call.call_id,
        output: output.slice(0, 4000),
      },
    });
  }
  // open_on_mac and find_files: macOS does them here at once (app/mac-actions.js).
  async onMac(call, g) {
    if (
      typeof call.call_id !== "string" ||
      !call.call_id ||
      this.seen.has(call.call_id)
    )
      throw Error("Paused · Duplicate or missing tool ID.");
    this.seen.add(call.call_id);
    this.status(this.say(DOING[call.name]));
    let output;
    try {
      const args = JSON.parse(call.arguments || "{}");
      output = String(await (this.macAction || runMac)(call.name, args));
    } catch (error) {
      output = "That didn’t work: " + error.message;
      this.link.log?.(
        `${call.name} failed: ${String(error.message).slice(0, 100)}`,
      );
    }
    if (this.closed || g !== this.generation) return;
    this.send("conversation.item.create", {
      item: {
        type: "function_call_output",
        call_id: call.call_id,
        output: output.slice(0, 4000),
      },
    });
  }
  async perform(call, g) {
    if (call.name === "screen" && this.screenTask) return this.handOff(call, g);
    if (Object.hasOwn(MAC_TOOLS, call.name)) return this.onMac(call, g);
    if (call.name === "desktop") {
      try {
        return await super.perform(call, g);
      } catch (error) {
        if (
          !RELOOK.test(String(error?.message)) ||
          (this.relooks || 0) >= RELOOKS ||
          this.closed ||
          g !== this.generation
        )
          throw error;
        this.relooks = (this.relooks || 0) + 1;
        this.send("conversation.item.create", {
          item: {
            type: "function_call_output",
            call_id: call.call_id,
            output:
              "Not done: the screen changed before that step (it was still loading or moving). Look at the new screenshot and decide again.",
          },
        });
        return;
      }
    }
    if (
      typeof call.call_id !== "string" ||
      !call.call_id ||
      this.seen.has(call.call_id)
    )
      throw Error("Paused · Duplicate or missing tool ID.");
    this.seen.add(call.call_id);
    let output = '{"ok":true}';
    let image = null;
    if (QUIET.has(call.name)) {
      if (call.name === "stand_by") this.standing = true;
    } else {
      if (call.name === "work_on") this.mine.add(call.call_id);
      this.status(this.say(DOING[call.name] || "Working…"));
      try {
        const r = await this.link.tool(call.name, call.arguments, call.call_id);
        output =
          typeof r?.output === "string" ? r.output : JSON.stringify(r ?? {});
        image = r?.image?.b64 ? r.image : null;
      } catch (error) {
        output = "That didn’t work: " + error.message;
      }
    }
    if (this.closed || g !== this.generation) return;
    this.send("conversation.item.create", {
      item: { type: "function_call_output", call_id: call.call_id, output },
    });
    if (image)
      this.sendImage(`data:${image.mime || "image/jpeg"};base64,${image.b64}`);
  }
  async next(calls, g) {
    // Noise or a sign-off: the turn ends quietly.
    if (calls.every((c) => QUIET.has(c.name))) {
      this.done(this.reply || "");
      if (this.standing) {
        this.standing = false;
        this.standBy?.();
      }
      return;
    }
    // After acting on the screen, look again; after Bob's other tools, just go on.
    if (calls.some((c) => c.name === "desktop" || c.name === "screen"))
      return this.respond(g);
    this.requestResponse(g);
  }
  async receive(e) {
    switch (e.type) {
      case "response.output_audio.delta":
        if (this.pending && this.id === e.response_id) this.speak?.(e.delta);
        return;
      case "response.output_audio_transcript.delta":
        if (this.pending && this.id === e.response_id)
          this.status((this.reply += e.delta));
        return;
      case "input_audio_buffer.speech_started":
        // He's talking: Bob stops at once.
        this.hush?.();
        break;
      case "input_audio_buffer.committed":
        this.relooks = 0;
        if (this.speaking === this.generation && (await this.instant())) return;
        break;
      case "response.done":
        // Live runs the turn's tools inside its response.done; an answer waits until they're done.
        this.finishing = true;
        try {
          await super.receive(e);
        } finally {
          this.finishing = false;
        }
        this.flush();
        return;
    }
    return super.receive(e);
  }
  // An answer from the dashboard: spoken when this session asked for it, once nothing else is being said.
  answer(a) {
    if (!a?.id || !a.call_id || !this.mine.has(a.call_id)) return;
    this.mine.delete(a.call_id);
    this.waiting.push(a);
    this.flush();
  }
  flush() {
    if (this.closed || this.pending || this.finishing || !this.waiting.length)
      return;
    const a = this.waiting.shift();
    const text = a.error
      ? `[Background result: it didn’t work] ${a.error}`
      : `[Background result] ${a.text}`;
    this.send("conversation.item.create", {
      item: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: String(text).slice(0, 8000) }],
      },
    });
    this.rounds = 0;
    this.requestResponse(this.generation);
    this.link.ack(a.id);
  }
  fail(message) {
    if (!this.closed) this.link?.log?.(`session stopped: ${message}`);
    super.fail(message);
  }
  close() {
    this.stopEvents?.();
    // Astra stays warm for the next conversation (main.js keeps one); only its task in hand stops.
    this.handing?.abort();
    super.close();
  }
}

module.exports = BobLive;
module.exports.prewarm = prewarm;
module.exports.DESKTOP_NOTE = DESKTOP_NOTE;
module.exports.SCREEN_NOTE = SCREEN_NOTE;
module.exports.QUICK_NOTE = QUICK_NOTE;
