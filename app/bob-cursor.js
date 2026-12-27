// Bob's own cursor, so his work on the screen can be followed. Many of Bob's clicks go through macOS's own list of controls and
// never move the pointer, and the rest make it jump, so there was nothing to see. Now a blue arrow glides to each place first, and
// a ring shows the click.
//
// Bob compares pictures of the screen before and after each click, and this is in them. So the arrow is no bigger than what's
// left out around a pointer there (app/controls/patch.js REACH), it rests without moving, and the ring is gone in RING_MS.
// Both windows are tiny, let every click through, and the arrow's stands beside the spot, not on it: asking the app what's at
// that spot finds the app's own button.
const ARROW = { width: 25, height: 30 };
const RING = 32;
const RING_MS = 140;
// How long a glide takes, by its length: seen, but never waited for.
const glideMs = (far) =>
  far < 4 ? 0 : Math.round(Math.min(120, 45 + far * 0.07));
const GONE_AFTER = 1200;
const ease = (t) => 1 - (1 - t) ** 3;
// Along the way, a little bend: a straight line at constant speed looks like a machine, and is harder to follow.
function along(from, to, t) {
  const far = Math.hypot(to.x - from.x, to.y - from.y);
  if (t >= 1 || !far) return { x: to.x, y: to.y };
  const bend = Math.sin(Math.PI * t) * Math.min(26, far * 0.06);
  return {
    x: from.x + (to.x - from.x) * ease(t) - ((to.y - from.y) / far) * bend,
    y: from.y + (to.y - from.y) * ease(t) + ((to.x - from.x) / far) * bend,
  };
}

class BobCursor {
  // make(file, size): a small click-through window. start(): where he comes from the first time (the bar).
  constructor({
    make,
    start,
    on = () => true,
    now = () => performance.now(),
    wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  }) {
    Object.assign(this, { make, start, on, now, wait });
    this.at = null;
    this.pressed = -Infinity;
    this.turn = 0;
  }
  // Trouble with it is never trouble for the job: he just isn't seen.
  safe(fn) {
    try {
      return fn();
    } catch {
      this.broken = true;
    }
  }
  get shown() {
    return !this.broken && !!this.at && this.on();
  }
  // Made ahead, when the app starts: a new window in the middle of a job could take the front for a moment.
  prepare() {
    if (this.on()) this.safe(() => this.windows());
  }
  windows() {
    this.arrow ??= this.make("cursor", ARROW);
    this.ring ??= this.make("ring", { width: RING, height: RING });
    return !this.arrow.isDestroyed() && !this.ring.isDestroyed();
  }
  place(p) {
    this.at = p;
    this.arrow.setBounds({
      x: Math.round(p.x) + 1,
      y: Math.round(p.y) + 1,
      ...ARROW,
    });
  }
  // To this place on the screen; resolves once he's there.
  async to(p) {
    if (this.broken || !this.on()) return;
    const turn = ++this.turn;
    clearTimeout(this.leaving);
    this.safe(() => {
      if (!this.windows()) throw Error("gone");
      if (!this.at) this.place(this.start?.() ?? p);
      this.arrow.showInactive();
    });
    if (this.broken) return;
    const from = this.at;
    const ms = glideMs(Math.hypot(p.x - from.x, p.y - from.y));
    const began = this.now();
    for (;;) {
      const t = ms ? (this.now() - began) / ms : 1;
      if (turn !== this.turn || this.broken) return;
      this.safe(() => this.place(along(from, p, Math.min(1, t))));
      if (t >= 1) return;
      await this.wait(8);
    }
  }
  // He clicked where he is.
  press() {
    if (!this.shown) return;
    this.pressed = this.now();
    this.safe(() => {
      const { x, y } = this.at;
      this.ring.setBounds({
        x: Math.round(x - RING / 2),
        y: Math.round(y - RING / 2),
        width: RING,
        height: RING,
      });
      this.ring.showInactive();
      this.ring.webContents.send("press", RING_MS);
      this.arrow.webContents.send("press", RING_MS);
      clearTimeout(this.ringing);
      this.ringing = setTimeout(
        () => this.safe(() => this.ring.isDestroyed() || this.ring.hide()),
        RING_MS,
      );
    });
  }
  // Until the ring is out of the pictures (ms).
  busy() {
    return Math.max(0, this.pressed + RING_MS + 30 - this.now());
  }
  // The job is over: he stays a moment, so the last click is seen, and goes.
  rest(after = GONE_AFTER) {
    this.turn++;
    clearTimeout(this.leaving);
    if (!this.at) return;
    this.leaving = setTimeout(() => {
      this.at = null;
      this.safe(() => this.arrow?.isDestroyed() || this.arrow?.hide());
    }, after);
    this.leaving.unref?.();
  }
}
module.exports = { BobCursor, along, glideMs, ARROW, RING, RING_MS };
