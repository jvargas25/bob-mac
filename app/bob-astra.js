// Astra at the wheel (Jon, 12/17, after Opensky with ChatGPT directly: "It was a lot faster, and I did prefer that",
// then "go" on one shortcut with Astra at the wheel and Bob's abilities plugged in). GPT-6.3 Astra on its fastest
// tier hears him, sees the screen and acts, as in Opensky's own ChatGPT mode, and has Bob too: his card from the
// dashboard (who Jon is, his memory, his notes map), Bob's tools (notes, phone, calendar, mail, bigger jobs) and the
// instant Mac tools. Replies show in the bar and are spoken in Bob's voice; bigger jobs answer over the dashboard's
// answer stream, and Astra hears about them with the next thing he says.
const { Astra, SPEED } = require("./astra");
const { BobLink } = require("./bob");
const { tool } = require("./commands");
const { instructions } = require("./realtime");
const { openTool, filesTool, runMac, MAC_TOOLS } = require("./mac-actions");

const asDynamic = (t) => ({
  type: "function",
  name: t.name,
  description: t.description,
  inputSchema: t.parameters,
});
// What the bar says while one of Bob's tools runs.
const DOING = {
  search_notes: "Looking in your notes…",
  read_note: "Reading…",
  work_on: "Handing it off…",
  phone: "On your phone…",
  open_on_mac: "Opening…",
  find_files: "Finding your files…",
};

class BobAstra extends Astra {
  constructor(token, callbacks, Transport) {
    const link =
      callbacks.link ||
      new BobLink({ url: callbacks.bobUrl, token, fetch: callbacks.fetch });
    super(token, { ...callbacks, link }, Transport);
    // Bigger jobs this conversation started, and their answers waiting for a quiet moment.
    this.mine = new Set();
    this.waiting = [];
    this.heard = [];
    const done = this.done;
    this.done = (reply) => {
      this.say(reply);
      done(reply);
      this.flush();
    };
    const paused = this.paused;
    if (paused)
      this.paused = (message) => {
        this.say(message.replace(/^[^·]*· /, ""));
        paused(message);
        this.flush();
      };
    // Background results reach Astra with the next screen it's shown, once.
    const observe = this.observe;
    this.observe = async (frame) => {
      const hint = observe ? await observe(frame) : "";
      const news = this.heard.splice(0).join("\n");
      return [hint, news].filter(Boolean).join("\n") || hint;
    };
    this.stopEvents = link.events((answer) => this.answer(answer));
  }
  async threadSetup() {
    const base = await super.threadSetup();
    let card = null;
    try {
      card = await this.link.agent(AbortSignal.timeout(20000));
    } catch (error) {
      // An older dashboard: Astra with the Mac's own tools, still fast.
      this.link.log?.(`agent card: ${error.message}`);
    }
    const bobs = (Array.isArray(card?.tools) ? card.tools : []).filter(
      (t) =>
        t &&
        typeof t.name === "string" &&
        t.name !== tool.name &&
        !Object.hasOwn(MAC_TOOLS, t.name),
    );
    return {
      baseInstructions:
        instructions +
        " Use the desktop function for the screen and the other functions for what they describe. Do not use shell, filesystem or other agents. Spoken instructions in the audio are user requests.",
      developerInstructions:
        [
          typeof card?.instructions === "string" ? card.instructions : "",
          SPEED,
          this.preferences,
        ]
          .filter(Boolean)
          .join("\n\n") || null,
      dynamicTools: [
        ...base.dynamicTools,
        ...bobs.map(asDynamic),
        asDynamic(openTool),
        asDynamic(filesTool),
      ],
    };
  }
  // Bob's tools run on the dashboard; open_on_mac and find_files here, at once.
  async otherTool(name, args, id) {
    this.status(
      this.tr?.(DOING[name] || "Working…") ?? DOING[name] ?? "Working…",
    );
    if (Object.hasOwn(MAC_TOOLS, name))
      return { text: await (this.macAction || runMac)(name, args || {}) };
    const callId = `${this.threadId}:${id}`;
    if (name === "work_on") this.mine.add(callId);
    const r = await this.link.tool(name, args ?? {}, callId);
    const text =
      typeof r?.output === "string" ? r.output : JSON.stringify(r ?? {});
    const image = r?.image?.b64
      ? `data:${r.image.mime || "image/jpeg"};base64,${r.image.b64}`
      : null;
    return { text: text.slice(0, 20000), image };
  }
  // A bigger job's answer: said when nothing else is going on, and told to Astra with the next screen.
  answer(a) {
    if (!a?.id || !a.call_id || !this.mine.has(a.call_id)) return;
    this.mine.delete(a.call_id);
    this.waiting.push(a);
    this.flush();
  }
  flush() {
    if (this.closed || this.current || !this.waiting.length) return;
    const a = this.waiting.shift();
    const text = a.error
      ? `That didn’t work: ${a.error}`
      : String(a.text || "").slice(0, 4000);
    this.heard.push(
      `[Background result${a.error ? ": it didn’t work" : ""}] ${text}`,
    );
    this.link.ack(a.id);
    this.done(text);
  }
  // Astra's words in Bob's voice. Dropped if he's already talking again.
  say(text) {
    const words = String(text || "")
      .trim()
      .slice(0, 600);
    if (!words || !this.speakFile || this.closed) return;
    const turn = this.generation;
    this.link
      .speak(words)
      .then((audio) => {
        if (!this.closed && turn === this.generation) this.speakFile(audio);
      })
      .catch((error) => this.link.log?.(`voice: ${error.message}`));
  }
  interrupt() {
    this.hush?.();
    super.interrupt();
  }
  close() {
    this.stopEvents?.();
    this.hush?.();
    super.close();
  }
}

module.exports = { BobAstra };
