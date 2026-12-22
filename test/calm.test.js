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
