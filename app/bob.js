// Bob on the Mac: the link to Jon's Hermes Dashboard (its K86). The dashboard holds the keys, Bob's persona and
// memory, and his notes; this app is Bob's body at the desk. It pairs once (Jon approves it on the dashboard),
// then asks the dashboard for each voice session, hands it Bob's own tool calls, and hears back when work it
// handed to the agents is done.
const DEFAULT_URL = "https://hermes-dash-production.up.railway.app";

// Only an https dashboard (http on this computer, for development).
function dashboardUrl(raw) {
  let url;
  try {
    url = new URL(raw || DEFAULT_URL);
  } catch {
    throw Error("Bob’s dashboard address isn’t a web address.");
  }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
    throw Error("Bob’s dashboard address must start with https://.");
  return url.origin;
}

const delay = (ms, signal) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });

// The dashboard's own words when it refuses, never a raw response.
async function reply(res) {
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;
  if (res.status === 401)
    throw Error("Bob on the Mac isn’t paired any more. Pair it again.");
  throw Error(
    typeof data?.error === "string" && data.error
      ? data.error.slice(0, 300)
      : `Bob’s dashboard answered ${res.status}.`,
  );
}

// Asks again when the first takes longer than ms; whichever answers first counts. Only for questions, never for something
// that acts.
const PICK_AGAIN = 1000;
function sooner(ask, ms) {
  return new Promise((resolve, reject) => {
    let waiting = 0;
    let timer;
    const go = () => {
      waiting++;
      ask().then(
        (answer) => {
          clearTimeout(timer);
          resolve(answer);
        },
        (error) => {
          if (--waiting) return;
          clearTimeout(timer);
          reject(error);
        },
      );
    };
    go();
    timer = setTimeout(go, ms);
  });
}

class BobLink {
  constructor({ url, token, fetch = globalThis.fetch }) {
    this.base = dashboardUrl(url);
    this.token = token;
    this.fetch = fetch;
  }
  async call(method, path, body, signal) {
    const res = await this.fetch(this.base + path, {
      method,
      headers: {
        authorization: "Bearer " + this.token,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    return reply(res);
  }
  // A voice session the dashboard makes: Bob's card, voice and tools, plus this app's own (run here).
  secret(tools, instructions, signal) {
    return this.call(
      "POST",
      "/api/face/secret",
      {
        surface: "mac",
        client_tools: tools,
        client_instructions: instructions,
      },
      signal,
    );
  }
  // Astra at the wheel: Bob's card and tools for it (the dashboard's POST /api/face/agent).
  agent(signal) {
    return this.call("POST", "/api/face/agent", {}, signal);
  }
  // The quick engine (app/bob-duo.js): the microphone's and screen's WebRTC offer, answered by GPT-Live through the
  // dashboard.
  live(sdp, signal) {
    return this.call("POST", "/api/face/live", { sdp }, signal);
  }
  // The quick engine's hands: Bob's card and tools loaded on the dashboard's open connection to the fast model.
  handsStart(tools, instructions, signal) {
    return this.call(
      "POST",
      "/api/face/hands/start",
      { client_tools: tools, client_instructions: instructions },
      signal,
    );
  }
  // Which of the controls on this screen is the one a step named, and is the job done? {pick, sure, done, ms}.
  // Usually a third of a second. One that takes much longer is asked again beside it, and the first answer counts.
  pick(question, signal) {
    return sooner(
      () => this.call("POST", "/api/face/pick", question, signal),
      PICK_AGAIN,
    );
  }
  // A job goes on with Bob on his phone: answers once the conversation there has opened, or says why it didn't.
  handoff(job, brief, said, signal) {
    return this.call("POST", "/api/face/handoff", { job, brief, said }, signal);
  }
  // One the phone handed to this Mac: {job, brief, said}. refuse: why it can't be taken now.
  take(id, refuse) {
    return this.call(
      "POST",
      `/api/face/handoff/${encodeURIComponent(id)}/take`,
      refuse ? { refuse } : {},
    );
  }
  // An agent's job this Mac took: how it went.
  jobDone(id, ok, text) {
    return this.call(
      "POST",
      `/api/face/handoff/${encodeURIComponent(id)}/done`,
      { ok, text: String(text).slice(0, 4000) },
    ).catch(() => {});
  }
  // The hands ask the Bob at the dashboard. The answer comes on the event line, with call_id.
  askHome(question, doing, callId, signal) {
    return this.call(
      "POST",
      "/api/face/ask",
      { question, doing, call_id: callId },
      signal,
    );
  }
  // Whether he's at this Mac: how long the keyboard and mouse have rested, and nothing of what he does.
  presence(state) {
    return this.call("POST", "/api/face/presence", state).catch(() => {});
  }
  // One step of the hands. Its lines (text, call, then done or error) go to onLine as they come.
  async hands(previous, input, signal, onLine, effort) {
    const res = await this.fetch(this.base + "/api/face/hands", {
      method: "POST",
      headers: {
        authorization: "Bearer " + this.token,
        "content-type": "application/json",
      },
      body: JSON.stringify({ previous, input, effort }),
      signal,
    });
    // The dashboard restarted since the hands were started: same as a lost thread.
    if (res.status === 409) return onLine({ type: "error", code: "restart" });
    if (!res.ok || !res.body) await reply(res);
    let buffer = "";
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (line) onLine(JSON.parse(line));
      }
    }
  }
  // A reply in Bob's voice: the dashboard's audio (WAV or MP3), as base64 for the bar to play.
  async speak(text) {
    const res = await this.fetch(this.base + "/api/face/speak", {
      method: "POST",
      headers: {
        authorization: "Bearer " + this.token,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: String(text).slice(0, 600) }),
    });
    if (!res.ok) throw Error(`Bob’s voice didn’t come (HTTP ${res.status}).`);
    return {
      mime: res.headers.get("content-type") || "audio/wav",
      b64: Buffer.from(await res.arrayBuffer()).toString("base64"),
    };
  }
  tool(name, args, callId) {
    return this.call("POST", "/api/face/tool", {
      name,
      arguments: args,
      call_id: callId,
    });
  }
  // A line for the dashboard's server log, so a failure here leaves a trace there (events, never words said).
  log(line) {
    return this.call("POST", "/api/face/log", {
      line: "mac: " + String(line).slice(0, 280),
    }).catch(() => {});
  }
  ack(id) {
    return this.call(
      "POST",
      `/api/face/answers/${encodeURIComponent(id)}/ack`,
    ).catch(() => {});
  }
  // The dashboard's event stream: each "face.answer" (work handed to the agents, finished) goes to onAnswer.
  // Reconnects until closed.
  // on: what else to listen for, by event name (a job handed over from the phone). The dashboard sends something every 25 s;
  // silence much longer than that is a connection that died while the Mac slept.
  events(onAnswer, { wait = 2000, on = {}, silent = 70_000 } = {}) {
    const stop = new AbortController();
    (async () => {
      let pause = wait;
      while (!stop.signal.aborted) {
        const line = new AbortController();
        let watch;
        const alive = () => {
          clearTimeout(watch);
          watch = setTimeout(() => line.abort(), silent);
          watch.unref?.();
        };
        try {
          alive();
          const res = await this.fetch(this.base + "/api/face/events", {
            headers: {
              authorization: "Bearer " + this.token,
              accept: "text/event-stream",
            },
            signal: AbortSignal.any([stop.signal, line.signal]),
          });
          if (!res.ok || !res.body) throw Error(String(res.status));
          pause = wait;
          let buffer = "";
          const decoder = new TextDecoder();
          for await (const chunk of res.body) {
            alive();
            buffer += decoder.decode(chunk, { stream: true });
            let end;
            while ((end = buffer.indexOf("\n\n")) >= 0) {
              const block = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const event = /^event: (.*)$/m.exec(block)?.[1];
              const data = /^data: (.*)$/m.exec(block)?.[1];
              const heard =
                event === "face.answer"
                  ? onAnswer
                  : Object.hasOwn(on, event ?? "")
                    ? on[event]
                    : null;
              if (!heard || !data) continue;
              try {
                heard(JSON.parse(data));
              } catch {
                // A broken event is skipped, not fatal.
              }
            }
          }
        } catch {
          // Offline, asleep or the dashboard restarting: try again, slower each time.
        }
        clearTimeout(watch);
        if (stop.signal.aborted) break;
        await delay(pause, stop.signal);
        pause = Math.min(pause * 2, 30_000);
      }
    })();
    return () => stop.abort();
  }
}

// Pairing: a code shown here, typed by Jon on the dashboard's approval page, then this app's own token.
async function pair({
  url,
  fetch = globalThis.fetch,
  open,
  show,
  signal,
  wait = 2000,
}) {
  const base = dashboardUrl(url);
  const post = async (path, body) =>
    fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  const start = await reply(await post("/face/pair/start", { surface: "mac" }));
  if (!start?.code || !start?.poll)
    throw Error("Bob’s dashboard didn’t give a pairing code.");
  show?.(start.code);
  await open?.(start.approve_url || base + "/add-device");
  const until = Number(start.expires_at) || Date.now() + 10 * 60_000;
  while (!signal?.aborted && Date.now() < until) {
    await delay(wait, signal);
    if (signal?.aborted) break;
    const res = await post("/face/pair/poll", { poll: start.poll });
    if (res.status === 410) await reply(res);
    const data = await reply(res);
    if (data?.token) return { token: data.token, user: data.user };
  }
  throw Error(
    signal?.aborted
      ? "Pairing stopped."
      : "The pairing code expired. Start again.",
  );
}

module.exports = { BobLink, pair, dashboardUrl, sooner, DEFAULT_URL };
