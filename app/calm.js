// Has the screen reacted to what Bob just did, and has it finished changing? (Jon, 12/21: "with multi-turn complex tasks,
// it fails pretty hardcore. Sometimes it clicks the wrong thing." He looked again 0.2 s after a click, when a real page
// is still the old one.) The bar watches its live screen video in small gray squares, so this costs next to nothing.
const Calm = (() => {
  const SIZE = { w: 480, h: 300 };
  // How different a square must be to count, and how much of the screen that has to be.
  const LEVEL = 12;
  const SHOWS = 0.012;
  const LATE = 0.001;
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
  // look() gives the screen now; before is how it was, [ago] ms before this. Resolves when the change has come and gone quiet, when nothing
  // came in [first] ms, or after [max] ms for a screen that never rests (a video).
  async function calm(
    look,
    before,
    { first = 600, quiet = 140, max = 1800, y, ago = 0 } = {},
    { now = () => performance.now(), wait } = {},
  ) {
    const pause = wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const start = now();
    let last = look();
    let since = start;
    let settled = null;
    let answered = false;
    before ||= last;
    for (;;) {
      const at = now();
      if (!settled && at - start + ago >= AT_ONCE) settled = last;
      const late = !!settled && share(settled, last) >= LATE;
      // The first sign of it, however small: the rest may follow.
      if (late && !answered) since = at;
      answered ||= late;
      const changed = late || turned(before, last, y);
      const still = at - since >= quiet;
      if (
        at - start >= max ||
        (still && (changed ? !empty(last) : at - start >= first))
      )
        return { changed, still, ms: Math.round(at - start) };
      await pause(EVERY);
      const next = look();
      if (share(last, next) >= STIRS) since = now();
      last = next;
    }
  }
  return { SIZE, gray, share, opened, turned, empty, patience, calm };
})();
if (typeof module !== "undefined") module.exports = Calm;
