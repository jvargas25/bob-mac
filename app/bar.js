const $ = (id) => document.getElementById(id);
const input = $("prompt");
const panel = $("bar");
const wave = new Wave($("wave"));
$("gear").append(draw("gear"));
$("go").append(draw("mic"));
$("stop").append(draw("stop"));

let prefs,
  // What the bar is doing. Only the main process changes it, except for a
  // voice session that is starting here.
  mode = "idle",
  said = "",
  hint = "",
  over = false,
  voice = false,
  audioReady = false,
  busy = false,
  stream,
  context,
  audioTimer,
  doneTimer,
  recordTimer,
  recorder,
  display,
  opening,
  displayVersion = 0,
  version = 0;
const video = document.createElement("video");
video.muted = true;

// The window is transparent, so it must never be larger than what is drawn.
// Grow it before the bar grows and shrink it after, or the edges are cut off.
let size = { width: 240, height: 42 },
  shrink;
const measure = document.createElement("canvas").getContext("2d");
function wantedWidth() {
  if (!$("sheet").hidden || !$("settings").hidden) return 352;
  if (mode === "idle" && (!hint || input.value))
    return over || input.value ? 320 : 240;
  if (mode === "listening" && !said) return 190;
  const style = getComputedStyle(input);
  measure.font = style.font || style.fontSize + " sans-serif";
  const extra = { listening: 180, paused: 88 + $("carry").offsetWidth };
  return Math.min(
    400,
    Math.max(
      220,
      Math.ceil(measure.measureText(said || hint).width) + (extra[mode] || 118),
    ),
  );
}
function resize(width, height) {
  if (width === size.width && height === size.height) return;
  size = { width, height };
  sky.send("resize", width, height);
}
function fit() {
  const width = wantedWidth();
  panel.style.width = width + "px";
  const height = panel.offsetHeight;
  if (!height) return;
  resize(Math.max(width, size.width), Math.max(height, size.height));
  clearTimeout(shrink);
  shrink = setTimeout(() => resize(width, panel.offsetHeight || height), 430);
}
new ResizeObserver(fit).observe(panel);
// Long pages scroll inside the sheet, so the bar stays in reach.
function setRoom() {
  const room = Math.max(160, (screen.availHeight || 800) - 24);
  $("settings").style.maxHeight = room + "px";
  $("sheet").style.maxHeight = room - 42 + "px";
}
setRoom();

function announce(text) {
  if ($("live").textContent !== text) $("live").textContent = text;
}
function refresh() {
  const typed = !!input.value.trim();
  const idle = mode === "idle";
  const running = voice || busy || ["listening", "working"].includes(mode);
  const recording = mode === "recording";
  panel.classList.toggle("wide", idle && (over || typed));
  panel.classList.toggle("listening", mode === "listening");
  panel.classList.toggle("heard", mode === "listening" && !!said);
  input.hidden = !idle;
  input.placeholder =
    !$("sheet").hidden && $("sheet").dataset.kind === "reply"
      ? tr("Ask a follow-up…")
      : hint || tr("Ask Opensky…");
  $("words").hidden = idle || (mode === "listening" && !said);
  $("words").textContent = said;
  $("rec").hidden = !recording;
  $("wave").hidden = mode !== "listening";
  $("gear").hidden = !idle || !!prefs?.wayland;
  $("carry").hidden = mode !== "paused";
  $("mark").hidden = !["working", "done"].includes(mode);
  $("mark").className = "st " + (mode === "done" ? "ok" : "go");
  $("stop").hidden = !(running || recording);
  // Typing works without a microphone. The button then sends what's written.
  const voiceOff = prefs?.wayland || prefs?.voice === false;
  $("go").hidden =
    running || recording || ["paused", "done"].includes(mode)
      ? true
      : voiceOff && !typed;
  $("go").classList.toggle("mic", !typed);
  $("go").classList.toggle("stop", typed);
  $("go").replaceChildren(draw(typed ? "send" : "mic"));
  $("go").title = tr(typed ? "Send" : "Start listening");
  $("go").setAttribute("aria-label", $("go").title);
  if (mode === "listening") wave.start();
  else wave.stop();
  fit();
}
function show(next, text = "") {
  clearTimeout(doneTimer);
  clearInterval(recordTimer);
  mode = next;
  said = text;
  hint = "";
  if (!["idle", "listening"].includes(next)) closeSheet();
  announce(next === "listening" ? tr("Listening") : text);
  refresh();
}
function closeSheet() {
  $("sheet").hidden = true;
  $("sheet").dataset.kind = "";
  $("sheet").replaceChildren();
}
function openSheet(kind, ...nodes) {
  if (!$("settings").hidden) closeSettings();
  $("sheet").replaceChildren(...nodes.filter(Boolean));
  $("sheet").dataset.kind = kind;
  $("sheet").hidden = false;
  $("sheet").scrollTop = 0;
  refresh();
}

// Replies are data. Only bold, lists and web addresses get any formatting.
function inline(text) {
  return text
    .split(/(\*\*[^*\n]+\*\*|https:\/\/[^\s<>"”)\]]+[^\s<>"”)\].,;:!?])/)
    .filter(Boolean)
    .map((part) =>
      part.startsWith("**") && part.endsWith("**") && part.length > 4
        ? h("b", null, part.slice(2, -2))
        : part.startsWith("https://")
          ? h(
              "a",
              {
                role: "link",
                tabindex: "0",
                onclick: () => sky.invoke("openLink", part).catch(fail),
                onkeydown: (e) => e.key === "Enter" && e.currentTarget.click(),
              },
              part,
            )
          : part,
    );
}
function reply(text) {
  const node = h(".reply", { tabindex: "0", dir: "auto", lang: input.lang });
  let list;
  for (const line of text.split("\n")) {
    const item = /^\s*(?:([-*•])|\d+[.)])\s+(.+)/.exec(line);
    if (item) {
      const kind = item[1] ? "ul" : "ol";
      if (list?.localName !== kind) node.append((list = h(kind)));
      list.append(h("li", null, ...inline(item[2])));
      continue;
    }
    list = null;
    const plain = line.trim().replace(/^#{1,6}\s+/, "");
    if (plain) node.append(h("p", null, ...inline(plain)));
  }
  return node;
}
// Keep the scroll container and unchanged paragraphs while the answer grows.
// Replacing the sheet on each update drops keyboard focus and text selection.
function showReply(text) {
  const next = reply(text);
  const current = document.querySelector("#sheet .reply");
  if (!current) return openSheet("reply", next);
  const top = current.scrollTop;
  const focused = current.contains(document.activeElement);
  current.lang = next.lang;
  let index = 0;
  for (const child of [...next.children]) {
    const old = current.children[index++];
    if (!old) current.append(child);
    else if (!old.isEqualNode(child)) old.replaceWith(child);
  }
  while (current.children.length > index) current.lastChild.remove();
  if (focused && !current.contains(document.activeElement))
    current.focus({ preventScroll: true });
  current.scrollTop = top;
  refresh();
}
// A problem or a decision. The main process sends the words and names the
// action behind each button. Nothing here can approve anything.
function notice({ title, text, left, right, progress }) {
  mode = "idle";
  said = "";
  const button = (kind, b) =>
    btn(kind, b.label, () => {
      closeSheet();
      refresh();
      if (b.act === "settings") openSettings(b.page);
      else if (b.act === "mic") sky.invoke("permissions", "mic").catch(fail);
      else sky.send("next", b.act);
    });
  const buttons = [left && button("sec", left), right && button("pri", right)];
  openSheet(
    "notice",
    h("b.sh", null, title),
    h("p.sp2", { dir: "auto" }, text),
    progress !== undefined &&
      h(".prog", null, h("i", { style: `width:${progress}%` })),
    (left || right) && two(...buttons.filter(Boolean)),
  );
  announce(title + ". " + text);
}
// Something to say when the bar has nothing else to show. It never covers a
// reply, a problem or Settings, and never interrupts listening.
let offered,
  settled = false;
function offer(data = offered) {
  offered = data;
  if (!data || !settled) return;
  if (voice || busy || starting !== undefined || mode !== "idle") return;
  if (!$("settings").hidden || !$("sheet").hidden || input.value.trim()) return;
  offered = undefined;
  notice(data);
  $("sheet").dataset.kind = "offer";
}
function fail(e) {
  notice({
    title: tr("That didn’t work"),
    text: tr(reason(e)),
    right: { label: tr("OK"), act: "dismiss" },
  });
}
function finish({ kind, text, notice: problem }) {
  clearTimeout(startErrorTimer);
  if (kind === "notice") return notice(problem);
  if (kind === "paused") return show("paused", text);
  if (kind === "missed" || kind === "note") {
    show("idle");
    hint = text;
    announce(text);
    doneTimer = setTimeout(() => {
      show(voice ? "listening" : "idle");
    }, 5000);
    return refresh();
  }
  if (kind === "reply") {
    show(voice ? "listening" : "idle");
    showReply(text);
    return announce(text);
  }
  show("done", text);
  doneTimer = setTimeout(() => {
    if (mode === "done") show(voice ? "listening" : "idle");
  }, 2000);
}

panel.onmouseenter = () => {
  over = true;
  refresh();
};
panel.onmouseleave = () => {
  over = false;
  refresh();
};
input.oninput = () => {
  refresh();
  if (!prefs?.wayland && input.value.length === 1) sky.send("warm");
};
$("gear").onfocus = () => {
  over = true;
  refresh();
};
$("gear").onblur = () => {
  over = panel.matches(":hover");
  refresh();
};
function release() {
  version++;
  releaseDisplay();
}
function releaseDisplay() {
  displayVersion++;
  if (recorder?.state === "recording") recorder.stop();
  display?.getTracks().forEach((t) => t.stop());
  display = null;
  video.srcObject = null;
  frameCanvas.width = 0;
  opening = null;
}
function reset() {
  closePeer();
  release();
  clearTimeout(audioTimer);
  context?.close();
  context = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  voice = audioReady = busy = false;
  if (!["idle", "done", "paused"].includes(mode)) show("idle");
  refresh();
}
async function startVoice(automatic) {
  const v = version;
  const session = await sky.invoke("voice", automatic);
  if (v !== version || !session) return;
  voice = true;
  show("listening");
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  if (v !== version) {
    mic.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = mic;
  function audioFailed() {
    if (v !== version) return;
    sky.send("stop", "microphone");
    // Drop queued audio and release capture before the main process replies.
    reset();
  }
  const track = mic.getAudioTracks()[0];
  if (!track || track.readyState === "ended") return audioFailed();
  track.onended = audioFailed;
  // Even complete silence produces a block every 20 ms. Start the deadline
  // after permission is granted, and avoid scheduling a timer per block.
  let lastBlock = performance.now();
  function checkAudio() {
    if (v !== version) return;
    const remaining = 5000 - (performance.now() - lastBlock);
    if (remaining <= 0) return audioFailed();
    audioTimer = setTimeout(checkAudio, remaining);
  }
  checkAudio();
  const rate = session.rate || 24000;
  context = new AudioContext({ sampleRate: rate });
  await context.audioWorklet.addModule("audio.js");
  if (v !== version) return;
  const processor = new AudioWorkletNode(context, "pcm");
  processor.onprocessorerror = audioFailed;
  processor.port.onmessage = ({ data }) => {
    if (!voice || v !== version) return;
    if (data?.byteLength !== rate / 25) return audioFailed();
    lastBlock = performance.now();
    if (!audioReady) {
      audioReady = true;
      refresh();
    }
    const level = loudness(data);
    wave.set(level);
    if (peer && level > TALKING) peer.spoke ??= context.currentTime - 0.3;
    sky.send("audio", data);
  };
  const source = context.createMediaStreamSource(stream);
  source.connect(processor).connect(context.destination);
  await context.resume();
  if (v !== version) return;
  // The quick engine: his voice (and then his screen) go straight to GPT-Live from here.
  const joined = session.live && openPeer(source, v);
  if (session.capture) await capture();
  await joined;
}
$("command").onsubmit = async (e) => {
  e.preventDefault();
  if (input.value.trim()) {
    clearTimeout(startErrorTimer);
    closeSheet();
    sky.send("command", input.value);
    input.value = "";
    refresh();
  } else if (prefs?.wayland || prefs?.voice === false) return;
  else if (voice) sky.send("stop", "the main button");
  else await beginVoice();
};
// A second press while voice is still connecting would open another
// microphone that Stop never releases.
let starting;
// Stop clears the bar before a startup error shows. Only a new message or
// request may replace that error.
let startErrorTimer;
async function beginVoice(automatic = false) {
  if (starting === version) return;
  clearTimeout(startErrorTimer);
  if ($("sheet").dataset.kind === "offer") closeSheet();
  const requested = (starting = version);
  try {
    await startVoice(automatic);
  } catch (e) {
    // Stop can close the AudioContext while addModule is still loading.
    // A cancelled start must never shut down the next recording.
    if (requested !== version) return;
    sky.send("stop");
    startErrorTimer = setTimeout(() => fail(e), 60);
  } finally {
    if (starting === requested) starting = undefined;
  }
}
$("stop").onclick = () => sky.send("stop", "the stop button");
$("carry").onclick = () => sky.send("next", "carry");
document.onkeydown = (e) => {
  if (e.isComposing || e.key !== "Escape") return;
  if (!$("settings").hidden) settingsBack();
  else if (!$("sheet").hidden) {
    const { kind } = $("sheet").dataset;
    if (kind === "notice") sky.send("next", "dismiss");
    if (kind === "offer") sky.send("next", "daily:later");
    closeSheet();
    refresh();
  } else sky.send("hide");
};
function capture() {
  if (opening) return opening;
  const v = displayVersion;
  opening = (async () => {
    const s = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 24 },
      audio: false,
    });
    if (v !== displayVersion) {
      s.getTracks().forEach((t) => t.stop());
      throw Error("Cancelled");
    }
    display = s;
    s.getVideoTracks()[0].onended = () => {
      if (s === display) sky.send("stop", "the screen picture");
    };
    video.srcObject = s;
    await video.play();
  })();
  return opening;
}
// Bob's quick engine (app/bob-duo.js): one WebRTC connection to GPT-Live. His microphone and, once it has started,
// his screen as video go up; Bob's voice comes down; events travel on its data channel, to and from the main process.
let peer = null;
// Connecting takes a moment, and he's already talking. His words wait here and go out a little fast until caught up.
const HELD = 10;
const CATCH_UP = 0.6;
// Above a quiet room (app/wave.js loudness): he's started talking.
const TALKING = 0.2;
// GPT-Live looks at a few pictures a second, resized: enough to follow along. Small text is read from a sharp picture.
const WATCH = { side: 1600, frames: 5, bits: 3_000_000 };
function openMic(p, held) {
  const t = p.context.currentTime;
  p.gain.gain.cancelScheduledValues(t);
  p.delay.delayTime.cancelScheduledValues(t);
  p.delay.delayTime.setValueAtTime(held, t);
  p.delay.delayTime.linearRampToValueAtTime(0, t + held / CATCH_UP);
  p.gain.gain.setValueAtTime(1, t);
}
function gathered(pc) {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 1000);
    pc.addEventListener("icegatheringstatechange", () => {
      if (pc.iceGatheringState !== "complete") return;
      clearTimeout(timer);
      resolve();
    });
  });
}
async function openPeer(source, v) {
  const pc = new RTCPeerConnection();
  const p = (peer = { pc, context, screen: null });
  p.gain = new GainNode(context, { gain: 0 });
  p.delay = new DelayNode(context, { maxDelayTime: HELD });
  const out = context.createMediaStreamDestination();
  source.connect(p.delay).connect(p.gain).connect(out);
  pc.addTrack(out.stream.getAudioTracks()[0], out.stream);
  // Agreed on now, empty until GPT-Live has started. It takes H.264.
  p.video = pc.addTransceiver("video", { direction: "sendonly" });
  const codecs = RTCRtpSender.getCapabilities("video")?.codecs || [];
  const h264 = codecs.filter((c) => /h264/i.test(c.mimeType));
  if (h264.length)
    p.video.setCodecPreferences([
      ...h264,
      ...codecs.filter((c) => !h264.includes(c)),
    ]);
  p.audio = new Audio();
  pc.ontrack = ({ track, streams }) => {
    p.audio.srcObject = streams[0] || new MediaStream([track]);
    p.audio.play().catch(() => {});
  };
  p.channel = pc.createDataChannel("oai-events");
  p.channel.onmessage = ({ data }) => {
    if (p !== peer || typeof data !== "string") return;
    if (!p.started && data.includes('"session.started"')) {
      p.started = true;
      // Only from his first word on, so there's nothing to catch up on when he waited.
      const from = p.context.currentTime - (p.spoke ?? p.context.currentTime);
      if (!p.muted) openMic(p, Math.min(HELD, from));
    }
    sky.send("peer", "event", data);
  };
  const lost = () => p === peer && sky.send("peer", "lost");
  p.channel.onclose = lost;
  pc.onconnectionstatechange = () => pc.connectionState === "failed" && lost();
  await pc.setLocalDescription(await pc.createOffer());
  await gathered(pc);
  if (p !== peer) return;
  const sdp = await sky.invoke("offer", pc.localDescription.sdp);
  if (p !== peer || v !== version) return;
  if (!sdp) throw Error("Bob’s voice didn’t start. Try again.");
  await pc.setRemoteDescription({ type: "answer", sdp });
}
// His screen as video, only while GPT-Live is listening.
async function watch(p, on) {
  if (!on) {
    p.screen?.stop();
    p.screen = null;
    return p.video.sender.replaceTrack(null);
  }
  if (p.screen) return;
  await capture();
  if (p !== peer || !display || p.screen) return;
  const track = (p.screen = display.getVideoTracks()[0].clone());
  track.contentHint = "detail";
  await p.video.sender.replaceTrack(track);
  const params = p.video.sender.getParameters();
  const side = Math.max(video.videoWidth, video.videoHeight);
  for (const encoding of params.encodings || [])
    Object.assign(encoding, {
      maxFramerate: WATCH.frames,
      maxBitrate: WATCH.bits,
      scaleResolutionDownBy: Math.max(1, side / WATCH.side),
    });
  await p.video.sender.setParameters(params);
}
function peerCommand(message) {
  const p = peer;
  if (!p || !message) return;
  if (message.send && p.channel.readyState === "open")
    p.channel.send(JSON.stringify(message.send));
  if (typeof message.watch === "boolean")
    watch(p, message.watch).catch(() => {});
  // A question is on his screen: what he says to it stays on this Mac.
  if (typeof message.mic === "boolean") {
    p.muted = !message.mic;
    if (p.muted) p.gain.gain.value = 0;
    else if (p.started) openMic(p, 0);
  }
  if (message.close) closePeer();
}
function closePeer() {
  const p = peer;
  peer = null;
  if (!p) return;
  p.screen?.stop();
  p.audio?.pause();
  if (p.audio) p.audio.srcObject = null;
  p.pc.close();
}
const frameCanvas = document.createElement("canvas");
// The screen in small gray squares, to tell when it has changed and when it's quiet again (app/calm.js).
const glanceCanvas = document.createElement("canvas");
let glanced = null;
let seen = null;
function glance() {
  const { w, h } = Calm.SIZE;
  const c = glanceCanvas;
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(video, 0, 0, w, h);
  return Calm.gray(g.getImageData(0, 0, w, h).data);
}
async function media(kind, arg, fresh = false) {
  if (fresh) {
    // Bind every GNOME recording to a new verified source. Leave the voice
    // session and any newer recording alone on failure or cancellation.
    releaseDisplay();
    const current = displayVersion;
    try {
      return await media(kind, arg);
    } finally {
      if (current === displayVersion) releaseDisplay();
    }
  }
  await capture();
  // glance: how it looks before Bob does something. calm: wait for that to show, and for the page to finish changing.
  if (kind === "glance") {
    glanced = glance();
    return true;
  }
  // seen: the screen as Bob just got it. changed: is it another page by now?
  if (kind === "seen") {
    seen = glance();
    return true;
  }
  if (kind === "changed") return !!seen && Calm.turned(seen, glance());
  if (kind === "calm") return Calm.calm(glance, glanced, arg);
  if (kind === "moves") return Calm.moves(glance);
  if (kind === "record") {
    const parts = [];
    const blob = await new Promise((resolve, reject) => {
      recorder = new MediaRecorder(display, { mimeType: "video/webm" });
      const current = recorder;
      current.ondataavailable = (e) => parts.push(e.data);
      current.onerror = () => reject(Error("Recording failed"));
      current.onstop = () => resolve(new Blob(parts));
      current.start();
      setTimeout(() => {
        if (current.state === "recording") current.stop();
      }, arg * 1000);
    });
    return blob.arrayBuffer();
  }
  const { videoWidth: w, videoHeight: h } = video;
  // closer: part of the screen at full sharpness for the quick engine, smaller than a saved screenshot (crop).
  const part = kind === "crop" || kind === "closer";
  const c = part ? document.createElement("canvas") : frameCanvas;
  const r = part ? arg : { x: 0, y: 0, w: 1000, h: 1000 };
  const scale = part ? 1 : Math.min(1, 1440 / Math.max(w, h));
  const width = Math.max(1, Math.round(((w * r.w) / 1000) * scale));
  const height = Math.max(1, Math.round(((h * r.h) / 1000) * scale));
  if (c.width !== width) c.width = width;
  if (c.height !== height) c.height = height;
  c.getContext("2d").drawImage(
    video,
    (w * r.x) / 1000,
    (h * r.y) / 1000,
    (w * r.w) / 1000,
    (h * r.h) / 1000,
    0,
    0,
    c.width,
    c.height,
  );
  return kind === "crop"
    ? c.toDataURL()
    : c.toDataURL("image/jpeg", part ? 0.85 : 0.78);
}
function record(seconds) {
  const started = performance.now();
  const clock = (s) =>
    Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  const tick = () => {
    said = tr("Recording, {now} of {total}", {
      now: clock(
        Math.min(seconds, Math.floor((performance.now() - started) / 1000)),
      ),
      total: clock(seconds),
    });
    refresh();
  };
  show("recording");
  tick();
  announce(said);
  recordTimer = setInterval(tick, 500);
}
// Bob on the Mac: Bob's voice, 24 kHz 16-bit pieces from the session, played in order; hush stops it at once.
let voiceOut = null;
let voiceAt = 0;
const playing = new Set();
function speakPiece(b64) {
  voiceOut ||= new AudioContext({ sampleRate: 24000 });
  const bin = atob(b64);
  const n = bin.length >> 1;
  if (!n) return;
  const buffer = voiceOut.createBuffer(1, n, 24000);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < n; i++) {
    const v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
    samples[i] = (v > 32767 ? v - 65536 : v) / 32768;
  }
  const source = voiceOut.createBufferSource();
  source.buffer = buffer;
  source.connect(voiceOut.destination);
  const at = Math.max(voiceOut.currentTime + 0.02, voiceAt);
  source.start(at);
  voiceAt = at + buffer.duration;
  playing.add(source);
  source.onended = () => playing.delete(source);
}
// Astra at the wheel: a whole reply in Bob's voice (WAV or MP3 from the dashboard), through the same player, so
// hush stops it too.
async function speakFile(audio) {
  if (!audio || typeof audio.b64 !== "string") return;
  voiceOut ||= new AudioContext({ sampleRate: 24000 });
  const bytes = Uint8Array.from(atob(audio.b64), (c) => c.charCodeAt(0));
  let buffer;
  try {
    buffer = await voiceOut.decodeAudioData(bytes.buffer);
  } catch {
    return;
  }
  const source = voiceOut.createBufferSource();
  source.buffer = buffer;
  source.connect(voiceOut.destination);
  const at = Math.max(voiceOut.currentTime + 0.02, voiceAt);
  source.start(at);
  voiceAt = at + buffer.duration;
  playing.add(source);
  source.onended = () => playing.delete(source);
}
function hush() {
  for (const source of playing) {
    try {
      source.stop();
    } catch {
      // Already finished.
    }
  }
  playing.clear();
  voiceAt = 0;
}
sky.on("ui", async (name, data) => {
  switch (name) {
    case "speak":
      if (typeof data === "string") speakPiece(data);
      break;
    case "speakFile":
      speakFile(data);
      break;
    case "hush":
      hush();
      break;
    case "peer":
      peerCommand(data);
      break;
    case "prefs":
      applyPrefs(data);
      break;
    case "open":
      openSettings(data);
      break;
    case "focus":
      if ($("settings").hidden) input.focus();
      break;
    case "draft":
      input.value = data;
      refresh();
      break;
    case "listen":
      if (!voice) beginVoice();
      break;
    case "review":
      // The question has its own window, right on top of the bar.
      if (data) show("waiting", tr("Waiting for you"));
      else if (mode === "waiting") show(voice ? "listening" : "working");
      break;
    case "status":
      clearTimeout(startErrorTimer);
      if (mode === "waiting" || mode === "recording") break;
      show("working", data);
      break;
    case "listening":
      if (voice) show("listening");
      break;
    case "answering": {
      clearTimeout(startErrorTimer);
      // A reply that is still being written.
      mode = "working";
      said = tr("Answering");
      showReply(data);
      break;
    }
    case "partial":
      if (mode === "listening") {
        said = data;
        refresh();
      }
      break;
    case "record":
      record(data);
      break;
    case "end":
      finish(data);
      break;
    case "busy":
      busy = data;
      if (!busy && ["working", "recording", "waiting"].includes(mode))
        show(voice ? "listening" : "idle");
      refresh();
      break;
    case "offer":
      offer(data);
      break;
    case "update":
      // Progress stays where it is. Closing it doesn't stop the download.
      if ($("sheet").dataset.kind === "update")
        $("sheet").querySelector(".prog i").style.width = data.percent + "%";
      else if (!data.percent) {
        notice({ ...data, progress: 0 });
        $("sheet").dataset.kind = "update";
      }
      break;
    case "reset":
      reset();
      break;
    case "release":
      release();
      break;
    case "cancel":
      if (recorder?.state === "recording") recorder.stop();
      break;
    case "media":
      try {
        sky.send(
          "result",
          data.id,
          await media(data.kind, data.arg, data.fresh),
        );
      } catch (e) {
        sky.send("result", data.id, null, e.message);
      }
  }
});
