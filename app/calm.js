// Has the screen reacted to what Bob just did, and has it finished changing? (Jon, 12/21: "with multi-turn complex tasks,
// it fails pretty hardcore. Sometimes it clicks the wrong thing." He looked again 0.2 s after a click, when a real page
// is still the old one.) The bar watches its live screen video in small gray squares, so this costs next to nothing.
const Calm = (() => {
  const SIZE = { w: 480, h: 300 };
  // How different a square must be to count, and how much of the screen that has to be.
  const LEVEL = 12;
  const SHOWS = 0.012;
  const LATE = 0.001;
  // A small "Saved" beside the button; a blinking cursor is less.
  const LITTLE = 0.0002;
  const STIRS = 0.002;
  const EMPTY = 0.97;
  const EVERY = 40;
  // At once, a button lights up and the field he was in loses its outline. That isn't the page's answer yet: he once took
  // it for one, clicked Next again, and by then it said Finish. What comes later than this is.
  const AT_ONCE = 200;
  const ROW = 0.035;

  function gray(rgba) {
    const out = new Uint8Array(rgba.length / 4);
    for (let i = 0; i < out.length; i++)
      out[i] = (rgba[i * 4] + rgba[i * 4 + 1] * 2 + rgba[i * 4 + 2]) >> 2;
    return out;
  }
  // The part of the screen that's different, leaving out the row he clicked in (y: 0 to 1000 down).
  function share(a, b, y) {
    if (!a || a.length !== b.length) return 1;
    const { w, h } = SIZE;
    const middle = Number.isFinite(y) ? (y * h) / 1000 : -h;
    let n = 0;
    for (let j = 0; j < h; j++) {
      if (Math.abs(j - middle) <= ROW * h) continue;
      for (let i = j * w; i < (j + 1) * w; i++)
        if (Math.abs(a[i] - b[i]) > LEVEL) n++;
    }
    return n / a.length;
  }
  // From 35 pairs of real pictures: menus, suggestions and dialogs filled 12 to 16 of the 16 squares this much; words
  // typed, outlines and a number that went up at most 9.
  const FILLED = 9;
  const BLOCKS = 10;
  // A menu, a dialog or a panel: most of a block about 100 points wide and high is different. An outline isn't.
  function opened(a, b, y) {
    if (!a || a.length !== b.length) return true;
    const { w, h } = SIZE;
    const [across, down, side] = [w >> 3, Math.floor(h / 8), 4];
    const middle = Number.isFinite(y) ? (y * h) / 1000 : -h;
    const hit = new Uint8Array(across * down);
    for (let j = 0; j < down * 8; j++) {
      if (Math.abs(j - middle) <= ROW * h) continue;
      for (let i = 0; i < across * 8; i++)
        if (Math.abs(a[j * w + i] - b[j * w + i]) > LEVEL)
          hit[(j >> 3) * across + (i >> 3)]++;
    }
    for (let j = 0; j + side <= down; j++)
      for (let i = 0; i + side <= across; i++) {
        let n = 0;
        for (let v = 0; v < side; v++)
          for (let u = 0; u < side; u++)
            if (hit[(j + v) * across + i + u] >= FILLED) n++;
        if (n >= BLOCKS) return true;
      }
    return false;
  }
  // The same, but for these places (0 to 1000): a field he just typed in, whose words and outline aren't a page turning.
  function without(a, b, places = []) {
    if (!places.length || !a || a.length !== b.length) return b;
    const { w, h } = SIZE;
    const out = b.slice();
    for (const p of places) {
      const [x0, x1] = [p.left, p.left + p.w].map((n) => (n * w) / 1000);
      const [y0, y1] = [p.top, p.top + p.h].map((n) => (n * h) / 1000);
      const [from, to] = [Math.floor(x0) - 3, Math.ceil(x1) + 3];
      for (let j = Math.floor(y0) - 3; j <= Math.ceil(y1) + 3; j++)
        for (let i = from; i <= to; i++)
          if (i >= 0 && j >= 0 && i < w && j < h) out[j * w + i] = a[j * w + i];
    }
    return out;
  }
  // Something opened right under a field he typed in: suggestions, a calendar. It can lie over the next field he typed in
  // too, so what changed between them counts, however little (12/26: a trip saved without its city).
  const UNDER = 26;
  const SOME = 20;
  function under(a, b, places = []) {
    if (!a || a.length !== b.length) return false;
    const { w, h } = SIZE;
    const rest = without(a, b, places);
    return places.some((p) => {
      // A drop-down list is closed again once he has chosen.
      if (p.role === "list") return false;
      const from = Math.ceil(((p.top + p.h) * h) / 1000);
      const to = Math.min(h, from + UNDER);
      let n = 0;
      for (let j = from; j < to; j++)
        for (
          let i = Math.max(0, Math.floor((p.left * w) / 1000));
          i < Math.min(w, ((p.left + p.w) * w) / 1000);
          i++
        )
          if (Math.abs(a[j * w + i] - rest[j * w + i]) > LEVEL) n++;
      return n >= SOME;
    });
  }
  const turned = (a, b, y) => share(a, b, y) >= SHOWS || opened(a, b, y);
  // Nearly all one color: a page between the old one and the new one.
  function empty(g) {
    const counts = new Uint32Array(32);
    for (const v of g) counts[v >> 3]++;
    return Math.max(...counts) > g.length * EMPTY;
  }
  // How long something may take to show, by what was done. Then a page counts as unmoved.
  function patience(action, text = "") {
    if (action === "open" || action === "wait") return 1500;
    if (action === "scroll" || action === "move") return 120;
    if (action === "type") return 350;
    if (action === "press")
      return /enter|return|space|primary/i.test(text) ? 800 : 250;
    return 600;
  }
  // closes: he chose from a list or a menu. It closing isn't the answer; what the choice does comes after, or in [first] ms
  // it did nothing more.
  // spot: the button he pressed, as a place on the screen (0 to 1000). Something little that came late anywhere else ends
  // the wait too, as little: true; whoever asked finds out what it says.
  // look() gives the screen now; before is how it was, [ago] ms before this. Resolves when the change has come and gone quiet, when nothing
  // came in [first] ms, or after [max] ms for a screen that never rests (a video).
  async function calm(
    look,
    before,
    {
      first = 600,
      quiet = 140,
      max = 1800,
      y,
      ago = 0,
      closes = false,
      spot,
    } = {},
    { now = () => performance.now(), wait } = {},
  ) {
    const pause = wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const start = now();
    let last = look();
    let since = start;
    let settled = null;
    let answered = false;
    let small = null;
    before ||= last;
    for (;;) {
      const at = now();
      if (!settled && at - start + ago >= AT_ONCE) settled = last;
      const late = !!settled && share(settled, last) >= LATE;
      // The first sign of it, however small: the rest may follow.
      if (late && !answered) since = at;
      answered ||= late;
      const changed = late || turned(before, last, y);
      const little =
        !!spot &&
        !!settled &&
        !changed &&
        share(settled, without(settled, last, [spot])) >= LITTLE;
      if (little) small ??= at;
      const still = at - since >= quiet;
      if (
        at - start >= max ||
        (still && (closes ? late : changed) && !empty(last)) ||
        (still &&
          (closes || !changed) &&
          at - start + (closes ? ago : 0) >= first)
      )
        return { changed, still, ms: Math.round(at - start) };
      if (little && at - small >= quiet)
        return { changed, still, little, ms: Math.round(at - start) };
      await pause(EVERY);
      const next = look();
      if (share(last, next) >= STIRS) since = now();
      last = next;
    }
  }
  // Does something on the screen keep moving on its own: a film, an answer being written? Four looks, a quarter of a second
  // apart, while nothing is being done. A page that turns once isn't that, nor a blinking cursor.
  const MOVES = 0.0005;
  async function moves(
    look,
    wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    let last = look();
    let n = 0;
    for (let i = 0; i < 4; i++) {
      await wait(230);
      const next = look();
      if (share(last, next) >= MOVES) n++;
      last = next;
    }
    return n >= 3;
  }
  return {
    SIZE,
    gray,
    share,
    opened,
    turned,
    without,
    under,
    empty,
    patience,
    calm,
    moves,
  };
})();
if (typeof module !== "undefined") module.exports = Calm;
