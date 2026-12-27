const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SIZE,
  calm,
  gray,
  opened,
  turned,
  share,
  empty,
  patience,
  without,
  under,
  moves,
} = require("../app/calm");

// A page in the small gray size: boxes are in those squares.
const page = (...boxes) => {
  const g = new Uint8Array(SIZE.w * SIZE.h).fill(250);
  for (const [x, y, w, h, v] of boxes)
    for (let j = y; j < y + h; j++)
      g.fill(v, j * SIZE.w + x, j * SIZE.w + x + w);
  return g;
};
const text = [];
for (let i = 0; i < 12; i++) text.push([40, 60 + i * 14, 160, 5, 60]);
const old = page(...text);
const ring = page(...text, [40, 230, 110, 1, 0], [40, 241, 110, 1, 0]);
const fresh = page([40, 40, 300, 30, 90], [40, 90, 300, 120, 120]);
const menu = page(...text, [300, 80, 60, 40, 150]);

// The screen over time: [from ms, picture], with a clock of its own.
function screen(...plan) {
  let t = 0;
  const clock = { now: () => t, wait: async (ms) => void (t += ms) };
  const look = () => plan.filter(([at]) => at <= t).at(-1)[1];
  return { look, clock };
}

test("a page that comes late is waited for, and he looks when it's there", async () => {
  const { look, clock } = screen([0, old], [560, fresh]);
  const r = await calm(look, old, { first: 600 }, clock);
  assert.equal(r.changed, true);
  assert.ok(r.ms >= 560 && r.ms <= 800, `${r.ms} ms`);
  assert.equal(look(), fresh);
});

test("a menu at once is enough; no waiting for more", async () => {
  const { look, clock } = screen([0, menu]);
  const r = await calm(look, old, { first: 600 }, clock);
  assert.deepEqual([r.changed, r.ms <= 200], [true, true]);
});

test("a field that lost its outline isn't the page's answer; what comes after it is", async () => {
  assert.equal(opened(old, ring), false);
  const only = screen([0, old]);
  const nothing = await calm(only.look, ring, { first: 600 }, only.clock);
  assert.deepEqual([nothing.changed, nothing.ms >= 600], [false, true]);
  // The same, and then one new line of words.
  const later = page(...text, [40, 260, 60, 4, 40]);
  const { look, clock } = screen([0, old], [480, later]);
  const r = await calm(look, ring, { first: 600 }, clock);
  assert.deepEqual([r.changed, r.ms > 600 && r.ms < 760], [true, true]);
});

test("the row under the pointer lighting up doesn't count", async () => {
  const lit = page(...text, [20, 140, 440, 14, 200]);
  assert.equal(turned(old, lit), true);
  assert.equal(turned(old, lit, 490), false);
});

test("still changing: until it's quiet, past an empty page, but never for good", async () => {
  const blank = page();
  const { look, clock } = screen([0, old], [100, blank], [700, fresh]);
  assert.equal(empty(blank), true);
  const r = await calm(look, old, { first: 600 }, clock);
  assert.ok(r.ms >= 700, `${r.ms} ms`);
  let n = 0;
  const film = () => (++n % 2 ? old : fresh);
  const t = screen([0, old]).clock;
  const v = await calm(film, old, { first: 600, max: 1800 }, t);
  assert.deepEqual([v.still, v.ms >= 1800 && v.ms < 1900], [false, true]);
});

test("patience by what was done, and the picture in gray", () => {
  assert.ok(patience("press", "enter") > patience("press", "tab"));
  assert.ok(patience("click") > patience("type"));
  assert.deepEqual([...gray([255, 255, 255, 255, 0, 0, 0, 255])], [255, 0]);
  assert.equal(share(old, old), 0);
  assert.equal(share(null, old), 1);
});

test("a choice from a list: it closing isn't the answer, what the choice does is", async () => {
  // The list closes at once; the results come in half a second later.
  const { look, clock } = screen([0, old], [560, fresh]);
  const quick = await calm(look, menu, { first: 800 }, clock);
  assert.ok(quick.ms < 300, "without closes he'd look at the old results");
  const again = screen([0, old], [560, fresh]);
  const r = await calm(
    again.look,
    menu,
    { first: 800, closes: true },
    again.clock,
  );
  assert.deepEqual([r.changed, r.ms >= 560 && r.ms <= 900], [true, true]);
  // Nothing more comes of it: not longer than a slow page.
  const only = screen([0, old]);
  const n = await calm(
    only.look,
    menu,
    { first: 800, closes: true },
    only.clock,
  );
  assert.ok(n.ms >= 760 && n.ms <= 860, `${n.ms} ms`);
});

test("his own words in a field aren't a page turning, but suggestions under it are", () => {
  // In thousandths of the screen, as the app names places. In squares: 40 to 200 across, 230 to 244 down.
  const [w, h] = [SIZE.w / 1000, SIZE.h / 1000];
  const field = { left: 40 / w, top: 230 / h, w: 160 / w, h: 14 / h };
  const next = { ...field, top: 262 / h };
  const typed = page(
    ...text,
    [40, 230, 160, 2, 0],
    [40, 242, 160, 2, 0],
    [46, 234, 90, 6, 40],
  );
  assert.equal(turned(old, without(old, typed, [field])), false);
  assert.equal(under(old, typed, [field]), false);
  // The list lies over the next field, which he typed in too (12/26: a trip saved without its city).
  const label = [40, 252, 60, 5, 60];
  const form = page(...text, label);
  const list = page(...text, [40, 247, 160, 1, 200], [46, 262, 60, 6, 40]);
  assert.equal(turned(form, without(form, list, [field, next])), false);
  assert.equal(under(form, list, [field, next]), true);
  // A drop-down list has closed again.
  assert.equal(under(form, list, [{ ...field, role: "list" }]), false);
  assert.equal(without(old, typed), typed);
});

test("a small Saved beside the button ends the wait, as something little; a blinking cursor doesn't", async () => {
  // The button he pressed, in thousandths; in squares 40 to 90 across, 250 to 262 down.
  const spot = {
    left: 40 / 0.48,
    top: 250 / 0.3,
    w: 50 / 0.48,
    h: 12 / 0.3,
  };
  const y = 256 / 0.3;
  const saved = page(...text, [100, 254, 30, 4, 60]);
  const go = async (picture, options = {}) => {
    const { look, clock } = screen([0, old], [440, picture]);
    return calm(look, old, { first: 1200, y, spot, ...options }, clock);
  };
  const r = await go(saved);
  assert.deepEqual([r.changed, r.little], [false, true]);
  assert.ok(r.ms >= 560 && r.ms <= 700, `${r.ms} ms`);
  const cursor = await go(page(...text, [100, 254, 1, 6, 0]));
  assert.deepEqual([cursor.little, cursor.ms >= 1200], [undefined, true]);
  // Nor is the button's own outline.
  const lit = await go(page(...text, [40, 249, 50, 1, 0], [40, 262, 50, 1, 0]));
  assert.deepEqual([lit.little, lit.ms >= 1200], [undefined, true]);
  const before = await go(saved, { spot: undefined });
  assert.ok(before.ms >= 1200, "only where the app said which button");
});

test("an answer being written keeps moving by itself; a page that turned once, or a cursor, doesn't", async () => {
  const run = (pictures) => {
    let i = 0;
    return moves(
      () => pictures[Math.min(i++, pictures.length - 1)],
      async () => {},
    );
  };
  const lines = (n) =>
    page(
      ...text,
      ...Array.from({ length: n }, (_, k) => [260 + k * 30, 200, 26, 5, 60]),
    );
  assert.equal(await run([0, 1, 2, 3, 4].map(lines)), true);
  assert.equal(await run([old, fresh, fresh, fresh, fresh]), false);
  const cursor = page(...text, [100, 254, 1, 6, 0]);
  assert.equal(await run([old, cursor, old, cursor, old]), false);
});
