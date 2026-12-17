// Bob's hands on the Mac (Jon, 12/17: "Do Astra first ... fast mode with astra"). Bob keeps talking on his voice
// model; anything to do on the screen he hands to GPT-6.3 Astra through Opensky's ChatGPT connection (Jon's
// ChatGPT plan, through Codex), on its fastest service tier. Astra works with the same hands as Opensky (the same
// guard, the same questions before anything that matters) and says what it did; Bob tells Jon.
const { Subscription } = require("./codex");
const { codexModels } = require("./providers");

// Fastest first: the tiers Opensky knows (codexModels keeps only these).
const FAST = ["ultrafast", "priority"];
const SIGN_IN = "Sign in with ChatGPT so Astra can work your screen.";
// What Astra is told about who's asking (its own instructions are Opensky's, for working a screen).
// 12/17 (Jon: "The speed is just nothing like the demos"): the quick way first, many steps per look.
const SPEED = [
  "Be fast. Use the keyboard wherever it's shorter than the mouse: the open action for apps and folders (files, downloads, chrome); in a browser primary+l then an address and Enter, a site's search URL instead of its search box, primary+t for a new tab, a click with hold primary to open a link in a new tab (several in one call), primary+w to close one. Put every step you can predict into one desktop call (up to 8, waits included) and look again only when you can't predict the screen. Don't check what you can already see.",
  "If a site shows a bot check or CAPTCHA, stop and say so: the user does those himself.",
].join("\n");
const NOTE = [
  "Tasks come from Bob, the user's voice assistant, who passes on what the user asked. Do the task on the screen. Then reply in one or two short sentences: what you did, or what stopped you and what is on the screen now. Bob reads your reply to the user.",
  SPEED,
].join("\n");
// A conversation's Astra starts a fresh thread after a quiet spell or many tasks, so its history doesn't slow it.
const FRESH_FOR = 15 * 60 * 1000;
const TASKS_PER_THREAD = 25;

// The newest Astra on this account, on its fastest tier.
function pickAstra(models) {
  const astra = models
    .filter((m) => /astra/i.test(m.id))
    .sort((a, b) => b.id.localeCompare(a.id, "en", { numeric: true }));
  const model = astra[0];
  if (!model) return null;
  const speed = FAST.find((t) => model.tiers.some((x) => x.id === t)) || "";
  return {
    model: model.id,
    speed,
    tier: model.tiers.find((t) => t.id === speed)?.name || "",
  };
}

// The ChatGPT connection, held to Astra and its fastest tier.
class Astra extends Subscription {
  async start() {
    if (!(await this.server.account())) throw Error(SIGN_IN);
    // Signed in; Subscription's own start asks again, and the connection is set up only once.
    this.server.account = async () => true;
    const { data } = await this.server.request("model/list");
    const pick = pickAstra(codexModels(data));
    if (!pick) throw Error("This ChatGPT account doesn’t offer GPT-6.3 Astra.");
    this.model = pick.model;
    this.speed = pick.speed;
    return super.start();
  }
}

// One Astra kept warm for a conversation: it starts with Bob's session, so its first task doesn't wait for it.
class Hands {
  constructor(callbacks, Client = Astra, Transport) {
    this.callbacks = {
      ...callbacks,
      // Astra's model isn't the one Settings shows.
      selected: undefined,
      preferences: [NOTE, callbacks.preferences].filter(Boolean).join("\n"),
      // What Astra is doing shows in the bar, marked as Astra's (Jon: "I can't tell if Astra 6.3 is working on it").
      status: (text) => callbacks.status?.("Astra · " + text),
    };
    this.now = callbacks.now || Date.now;
    this.Client = Client;
    this.Transport = Transport;
    this.current = null;
  }
  // Throws when ChatGPT's connector isn't on this Mac.
  warm() {
    if (
      this.client &&
      !this.client.closed &&
      !this.current &&
      (this.now() - this.used > FRESH_FOR || this.tasks >= TASKS_PER_THREAD)
    )
      this.client.close();
    if (this.client && !this.client.closed) return this.client;
    this.used = this.now();
    this.tasks = 0;
    const settle = (error, reply) => {
      const task = this.current;
      this.current = null;
      if (!task) return;
      if (error) task.reject(error);
      else task.resolve(reply);
    };
    this.client = new this.Client(
      null,
      {
        ...this.callbacks,
        provider: "chatgpt",
        localVoice: false,
        done: (reply) => settle(null, reply),
        // A failure closes this Astra; the next task starts a new one.
        error: (message) => settle(Error(message)),
        // A task that couldn't finish: this Astra and its thread stay for the next one.
        paused: (message) => settle(Error(message)),
      },
      this.Transport,
    );
    this.client.ready?.catch(() => {});
    return this.client;
  }
  // One task at a time, in words; what Astra says it did comes back.
  run(task, signal) {
    if (this.current)
      return Promise.reject(Error("Astra is still on the last task."));
    let client;
    try {
      client = this.warm();
    } catch (error) {
      return Promise.reject(error);
    }
    this.used = this.now();
    this.tasks++;
    return new Promise((resolve, reject) => {
      this.current = { resolve, reject };
      const stop = () => {
        if (!this.current) return;
        this.current = null;
        client.interrupt();
        reject(Error("Stopped."));
      };
      if (signal?.aborted) return stop();
      signal?.addEventListener("abort", stop, { once: true });
      client.ask(String(task).slice(0, 4000)).catch((error) => {
        if (this.current) {
          this.current = null;
          reject(error);
        }
      });
    });
  }
  close() {
    this.current?.reject(Error("Stopped."));
    this.current = null;
    this.client?.close();
  }
}

// The tool Bob's session gets when Astra is set up (in place of driving the pointer himself).
const screenTool = {
  type: "function",
  name: "screen",
  description:
    "Get something done on his Mac screen, in any app: open, click, type, scroll, fill in, switch profiles or tabs. Say the whole task in plain words: what to do, where, and how it ends. A fast computer-use model does it with the real pointer and keys and tells you what it did, in seconds. It asks him first before anything that sends, buys, deletes or moves.",
  parameters: {
    type: "object",
    properties: {
      task: {
        type: "string",
        description:
          "The complete task, understandable on its own, e.g. “In Chrome, open the Personal profile and go to Gmail.”",
      },
    },
    required: ["task"],
  },
};

module.exports = { Astra, Hands, pickAstra, screenTool, SIGN_IN, NOTE, SPEED };
