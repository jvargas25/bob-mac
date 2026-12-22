const test = require("node:test");
const assert = require("node:assert/strict");
const { samePatch, sameShapes } = require("../app/controls/patch");
const { Guard } = require("../app/controls/guard");
const { Access } = require("../app/controls/platform");

const W = 240;
const H = 108;
// A little screen: fill boxes, write "letters" (each a small pattern of its own), draw the pointer.
const canvas = (color = [255, 255, 255]) => {
  const b = new Uint8Array(W * H * 4);
  const box = (x, y, w, h, c) => {
    for (let j = Math.max(0, y); j < Math.min(H, y + h); j++)
      for (let i = Math.max(0, x); i < Math.min(W, x + w); i++)
        b.set([...c, 255], (j * W + i) * 4);
  };
  box(0, 0, W, H, color);
  const api = {
    b,
    box: (...a) => (box(...a), api),
    text: (x, y, word, c = [20, 20, 20]) => {
      [...word].forEach((ch, n) => {
        const code = ch.charCodeAt(0) * 2654435761;
        for (let r = 0; r < 5; r++)
          for (let k = 0; k < 3; k++)
            if ((code >> (r * 3 + k)) & 1)
              box(x + n * 8 + k * 2, y + r * 2, 2, 2, c);
      });
      return api;
    },
    arrow: (x, y) => {
      for (let j = 0; j < 20; j++)
        box(x, y + j, Math.max(1, 13 - Math.abs(12 - j)), 1, [0, 0, 0]);
      return api;
    },
  };
  return api;
};
const at = { x: 120, y: 54 };
const button = (label, fill = [235, 235, 235], page) =>
  canvas(page)
    .text(12, 10, "Quarterly report")
    .box(70, 38, 100, 32, fill)
    .box(
      72,
      40,
      96,
      28,
      fill.map((v) => v - 12),
    )
    .text(94, 49, label);

test("the pointer in the picture isn't a new button", () => {
  const old = button("Search").b;
  const now = button("Search").arrow(at.x, at.y).b;
  assert.ok(!samePatch(old, now, W), "which is what used to stop him");
  assert.ok(samePatch(old, now, W, [{ x: 400, y: 300 }, at]));
});

test("a button that lights up under the pointer is still that button", () => {
  const old = button("Search", [235, 235, 235]).b;
  const lit = button("Search", [90, 150, 230]).arrow(at.x, at.y).b;
  const spots = [{ x: 400, y: 300 }, at];
  assert.ok(!samePatch(old, lit, W, spots));
  assert.ok(sameShapes(old, lit, W, at, spots));
});

test("another label, a moved button, or something on top of it isn't", () => {
  const old = button("Archive").b;
  const fails = {
    label: button("Delete!").b,
    moved: canvas()
      .text(12, 10, "Quarterly report")
      .box(70, 68, 100, 32, [235, 235, 235])
      .text(94, 79, "Archive").b,
    covered: button("Archive").box(40, 30, 160, 60, [250, 250, 250]).b,
    gone: canvas().b,
  };
  for (const [why, now] of Object.entries(fails)) {
    assert.ok(!samePatch(old, now, W), why);
    assert.ok(!sameShapes(old, now, W, at), why);
  }
  assert.ok(!sameShapes(canvas().b, canvas([20, 20, 20]).b, W, at), "blank");
  assert.ok(!samePatch(old, old.slice(4), W), "another size");
});

test("the guard says where the pointer was and is, and asks for the exact look after a question", async () => {
  const seen = [];
  let pointer = { x: 100, y: 100 };
  let asks = false;
  const guard = new Guard({
    bounds: () => null,
    access: new Access({ snapshot: () => null }, 50),
    read: async () => "now",
    patchMatches: (a, b, step, how) => (seen.push(how), true),
    approve: async () => true,
    pointer: () => pointer,
    reviewMode: () => (asks ? "all" : "never"),
    delay: async () => {},
  });
  const click = { action: "click", x: 500, y: 500 };
  await guard.observe("frame");
  const before = await guard.before(click, async () => {});
  assert.deepEqual(seen.pop(), { pointers: [], shapes: true });
  pointer = { x: 500, y: 500 };
  await guard.recheck(before, click);
  assert.deepEqual(seen.pop(), {
    pointers: [{ x: 100, y: 100 }, pointer],
    shapes: true,
  });
  asks = true;
  await guard.before(click, async () => {});
  assert.equal(seen.pop().shapes, false);
  // Whether the click did anything: the pointer arriving isn't an effect, a new color is.
  await guard.after(click);
  assert.deepEqual(seen.pop(), {
    pointers: [{ x: 100, y: 100 }, pointer],
  });
});
