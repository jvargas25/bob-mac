const test = require("node:test");
const assert = require("node:assert/strict");
const { BobCursor, along, glideMs, ARROW, RING } = require("../app/bob-cursor");
const { Guard } = require("../app/controls/guard");

function stage(options = {}) {
  let clock = 0;
  const log = [];
  const win = (name) => ({
    isDestroyed: () => false,
    showInactive: () => log.push(`${name} shows`),
    hide: () => log.push(`${name} hides`),
    setBounds: (b) => log.push([name, b.x, b.y, b.width, b.height]),
    webContents: { send: (what) => log.push(`${name} ${what}`) },
  });
  const cursor = new BobCursor({
    make: win,
    start: () => ({ x: 700, y: 20 }),
    now: () => clock,
    wait: async (ms) => void (clock += ms),
    ...options,
  });
  return { cursor, log, tick: (ms) => (clock += ms), now: () => clock };
}
const places = (log, name) =>
  log.filter((l) => Array.isArray(l) && l[0] === name);

test("he glides from the bar to the place, quickly, and stands beside the spot, never on it", async () => {
  const { cursor, log, now } = stage();
  await cursor.to({ x: 300, y: 400 });
  const path = places(log, "cursor");
  assert.deepEqual(path[0].slice(1, 3), [701, 21]);
  assert.deepEqual(path.at(-1).slice(1), [301, 401, ARROW.width, ARROW.height]);
  assert.ok(path.length > 5, "seen on the way");
  assert.ok(now() <= 130, `${now()} ms`);
  assert.equal(glideMs(2), 0);
  assert.deepEqual(along({ x: 0, y: 0 }, { x: 10, y: 0 }, 1), { x: 10, y: 0 });
});

test("the ring is where he clicked, small enough to be left out of the pictures, and gone soon", async () => {
  const { cursor, log, tick } = stage();
  assert.equal(cursor.busy(), 0);
  cursor.press();
  assert.deepEqual(log, [], "not before he's anywhere");
  await cursor.to({ x: 300, y: 400 });
  cursor.press();
  assert.deepEqual(places(log, "ring"), [["ring", 284, 384, RING, RING]]);
  assert.ok(cursor.busy() > 100 && cursor.busy() < 200);
  tick(200);
  assert.equal(cursor.busy(), 0);
  // What's ignored around a pointer in the pictures (app/controls/patch.js): 16 left and up, 26 right, 32 down.
  assert.ok(RING / 2 <= 16 && ARROW.width + 1 <= 26 && ARROW.height + 1 <= 32);
});

test("made ahead, so nothing opens in the middle of a job", async () => {
  let made = 0;
  const { cursor } = stage();
  const { make } = cursor;
  cursor.make = (...a) => (made++, make(...a));
  cursor.prepare();
  assert.equal(made, 2);
  await cursor.to({ x: 5, y: 5 });
  cursor.press();
  assert.equal(made, 2);
});

test("switched off, or in trouble, he isn't seen and nothing waits for him", async () => {
  const off = stage({ on: () => false });
  await off.cursor.to({ x: 1, y: 1 });
  assert.deepEqual(off.log, []);
  const broken = stage({
    make: () => {
      throw Error("no windows here");
    },
  });
  await broken.cursor.to({ x: 1, y: 1 });
  broken.cursor.press();
  broken.cursor.rest();
  assert.equal(broken.cursor.shown, false);
});

test("a new place on the way there: he turns to that one", async () => {
  const { cursor, log } = stage();
  const first = cursor.to({ x: 10, y: 700 });
  await cursor.to({ x: 300, y: 400 });
  await first;
  assert.deepEqual(places(log, "cursor").at(-1).slice(1, 3), [301, 401]);
});

test("in the pictures, his own cursor counts as a pointer wherever it is", () => {
  let at = { x: 100, y: 100, bob: { x: 500, y: 500 } };
  const guard = new Guard({
    access: { close() {} },
    bounds: () => null,
    read: async () => "",
    pointer: () => at,
  });
  const was = at;
  assert.deepEqual(guard.pointers(was), []);
  at = { x: 100, y: 100, bob: { x: 700, y: 500 } };
  assert.deepEqual(guard.pointers(was), [
    { x: 500, y: 500 },
    { x: 700, y: 500 },
  ]);
  at = { x: 300, y: 100, bob: null };
  assert.equal(guard.pointers(was).length, 3);
});
