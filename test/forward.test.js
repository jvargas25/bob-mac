const test = require("node:test");
const assert = require("node:assert/strict");
const { bringForward } = require("../app/forward");
const { ownerAt } = require("../app/open-windows");

function desk(front, over, slow = 2) {
  const s = { front, opened: [], waited: 0 };
  s.go = () =>
    bringForward(
      { x: 5, y: 5 },
      {
        over: () => over && { id: over },
        front: () => s.front && { id: s.front },
        open: async (id) => s.opened.push(id),
        delay: async (ms) => {
          s.waited += ms;
          if (--slow <= 0 && s.opened.length) s.front = s.opened.at(-1);
        },
      },
    );
  return s;
}

test("an app that isn't in front comes there before Bob clicks in it", async () => {
  const s = desk("comet", "claude");
  assert.equal(await s.go(), true);
  assert.deepEqual(s.opened, ["claude"]);
  assert.equal(s.front, "claude");
  // One that never comes isn't waited for long.
  const never = desk("comet", "claude", Infinity);
  await never.go();
  assert.ok(never.waited < 800);
});

test("in the app in front, over a menu, or when it isn't known, he just clicks", async () => {
  for (const s of [
    desk("claude", "claude"),
    desk("claude", null),
    desk("", "claude"),
  ]) {
    assert.equal(await s.go(), false);
    assert.deepEqual(s.opened, []);
  }
});

test("whose window is at a place: the one on top, never Bob's own, and nobody's under an open menu", () => {
  const at = (pid, app, x, y, width, height, layer = 0) => ({
    pid,
    app,
    x,
    y,
    width,
    height,
    layer,
    onScreen: true,
  });
  const windows = [
    at(1, "Bob", 100, 100, 25, 30, 1000),
    at(9, "Dock", 0, 0, 1440, 900, 20),
    at(2, "Claude", 400, 60, 800, 600),
    at(3, "Comet", 0, 40, 700, 600),
    { ...at(4, "Notes", 0, 0, 1440, 900), onScreen: false },
  ];
  assert.equal(ownerAt(windows, { x: 500, y: 200 }, 1), 2);
  assert.equal(ownerAt(windows, { x: 110, y: 110 }, 1), 3);
  assert.equal(ownerAt(windows, { x: 1300, y: 850 }, 1), 0);
  const menu = at(3, "Comet", 480, 180, 200, 300, 101);
  assert.equal(ownerAt([menu, ...windows], { x: 500, y: 200 }, 1), 0);
});
