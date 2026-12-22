const test = require("node:test");
const assert = require("node:assert/strict");
const { samePatch, sameShapes, sameAgain } = require("../app/controls/patch");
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

test("Next that became Finish in the same place is another button; a lit-up Next isn't", () => {
  const next = button("Next", [53, 88, 212]).b;
  const finish = button("Finish", [53, 88, 212]).b;
  const lit = button("Next", [80, 120, 235]).b;
  assert.ok(!sameShapes(next, finish, W, at));
  assert.ok(!sameShapes(finish, next, W, at));
  assert.ok(sameShapes(next, lit, W, at));
  assert.ok(!sameShapes(next, finish, W, at, [], { nearby: true }));
});

test("the plus button clicked again: the number next to it went up, and that's all right", () => {
  const seats = (n, on = 0) =>
    canvas()
      .text(82, 49, n)
      .box(104 + on, 38, 32, 30, [200, 200, 200])
      .box(106 + on, 40, 28, 26, [255, 255, 255])
      .box(114 + on, 52, 12, 2, [20, 20, 20])
      .box(119 + on, 47, 2, 12, [20, 20, 20]).b;
  assert.ok(sameAgain(seats("1"), seats("2"), W, at));
  assert.ok(sameAgain(seats("1"), seats("2", 3), W, at), "a little further on");
  assert.ok(!sameAgain(seats("1"), canvas().text(82, 49, "Sold out").b, W, at));
  const next = button("Next", [53, 88, 212]).b;
  const finish = button("Finish", [53, 88, 212]).b;
  assert.ok(!sameAgain(next, finish, W, at));
});

test("words typed in the field above don't change the button below, for a later step of the same batch", () => {
  const form = (typed) => {
    const c = button("Next").box(20, 4, 200, 24, [255, 255, 255]);
    c.box(20, 4, 200, 1, [90, 90, 90]).box(20, 27, 200, 1, [90, 90, 90]);
    return (typed ? c.text(26, 10, typed) : c.text(26, 10, "Nickname here")).b;
  };
  const [empty, full] = [form(""), form("Bills")];
  assert.ok(sameShapes(empty, full, W, at, [], { nearby: true }));
});

test("a tick under the pointer: only the pixels around the click, and a handful is enough", () => {
  const box = () =>
    canvas()
      .box(112, 46, 16, 16, [120, 120, 120])
      .box(113, 47, 14, 14, [255, 255, 255]);
  const off = box().b;
  const on = box().box(116, 50, 6, 6, [53, 88, 212]).b;
  const far = box().box(20, 20, 30, 30, [0, 0, 0]).b;
  assert.ok(samePatch(off, on, W), "too little to notice in the whole patch");
  assert.ok(!samePatch(off, on, W, [], { at, side: 22 }));
  assert.ok(samePatch(off, far, W, [], { at, side: 22 }));
});
