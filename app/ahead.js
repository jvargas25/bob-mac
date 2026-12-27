// Steps said ahead (Jon, 12/26, on Skydive being much faster: "Build the speed changes"). Every look by the hands costs
// about a second, so they say the whole rest of a job at once and name the buttons that aren't on the screen yet. This
// finds each one when its turn comes: pressed the moment it's there, by the exact words on it, or by the quick picker's
// choice from what's on the screen (the dashboard's POST /api/face/pick) when the words differ. Not found, or not sure,
// and the rest isn't done: the hands get the new picture, as they always did.

// How long the screen gets to answer, by what was done before. A page or a menu can take a while; a tick shows at once.
const PAGE = 1500;
const OTHER = 600;
const TICK = 200;
// Longer than this and it isn't coming.
const GIVE_UP = 3000;
const EVERY = 40;

const plain = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[“”"'‘’]/g, "")
    .replace(/[\s.…:]+/g, " ")
    .replace(/^\s*(?:the|a) /, "")
    .trim();
// The one control with exactly these words, with or without what it is ("Next", "the Next button").
function exact(items, name) {
  const wanted = plain(name);
  if (!wanted) return null;
  const found = items.filter((c) => {
    const n = plain(c.name);
    return n === wanted || `${n} ${c.role}` === wanted;
  });
  return found.length === 1 ? found[0] : null;
}
const near = (a, b) => Math.abs(a.x - b.x) < 3 && Math.abs(a.y - b.y) < 3;

// What the step before may have opened. item: the control it pressed, when that's known.
function opens(step, item) {
  if (!step) return null;
  const { action, text = "" } = step;
  if (action === "open") return "page";
  if (action.includes("click")) {
    if (["checkbox", "radio", "switch"].includes(item?.role)) return "tick";
    return item ? "page" : "other";
  }
  if (action === "press")
    return /enter|return|primary/i.test(text) ? "page" : "tick";
  return "tick";
}

// text(): the words on the screen, read here: for what isn't a control to the app, like an email's subject.
// name: what's wanted. before: the controls there were when the step before was done. opened: what that may have opened
// (opens, above). pressed: the control it pressed. map() lists the controls now; calm(first) resolves when the screen has answered and is quiet; pick(items)
// chooses one or none. Resolves to {item, how} or {why}.
async function find(
  { name, before = [], opened = null, pressed = null },
  { map, calm, pick, text, signal },
  {
    now = () => performance.now(),
    wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {},
) {
  const start = now();
  // "Next" on this page and on the next one: only the new page's counts, when it was the last thing pressed. Something
  // else that was there already is fine once the page has had its moment to turn.
  const was = opened ? exact(before, name) : null;
  const twin = !!was;
  const again = twin && !!pressed && plain(pressed.name) === plain(was.name);
  // A tick opens no page: what's there now counts at once, and once more in a moment for a field it brought up.
  const tick = opened === "tick";
  let second = tick;
  let quiet = !opened || tick;
  let turned = true;
  if (!quiet)
    Promise.resolve(
      calm(opened === "page" && (again || !twin) ? PAGE : OTHER),
    ).then(
      (r) => {
        turned = r?.changed !== false;
        quiet = true;
      },
      () => (quiet = true),
    );
  // Captions: off became Captions: on, and everything else is where it was: that was the whole answer, no page comes.
  const inPlace = (items) =>
    twin &&
    !again &&
    !!pressed &&
    !items.some((c) => c.name === pressed.name && near(c, pressed)) &&
    items.some((c) => near(c, pressed)) &&
    before.filter((b) => items.some((c) => c.name === b.name && near(c, b)))
      .length >=
      (before.length - 1) * 0.8;
  let last = null;
  for (;;) {
    const items = await map();
    const done = quiet || inPlace(items);
    signal?.throwIfAborted();
    const item = exact(items, name);
    if (item && (!twin || done)) {
      if (again && !turned) return { why: "same page" };
      // Still sliding into place: once more.
      if (done || (last && near(last, item)))
        return { item, items, how: "name", ms: Math.round(now() - start) };
      last = item;
    } else if (done) {
      // Reading the words takes longer than the picker: both at once, and the picker's answer counts first.
      const words = Promise.resolve(text?.(name)).catch(() => null);
      const chosen = items.length && pick ? await pick(items) : null;
      signal?.throwIfAborted();
      const took = () => Math.round(now() - start);
      if (chosen) return { item: chosen, items, how: "pick", ms: took() };
      const at = await words;
      signal?.throwIfAborted();
      if (at) return { at, items, how: "text", ms: took() };
      if (second) {
        second = false;
        await wait(TICK);
        continue;
      }
      return { why: items.length ? "missing" : "no names" };
    }
    if (now() - start > GIVE_UP) return { why: "missing" };
    await wait(EVERY);
  }
}
module.exports = { find, exact, opens };
