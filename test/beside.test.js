const test = require("node:test");
const assert = require("node:assert/strict");
const { rested, borrow } = require("../app/beside");

const moved = () =>
  Object.assign(Error("Paused · You took control"), {
    his: "the pointer moved",
  });

test("waits until his hand has left the mouse alone, but not forever", async () => {
  // Three moves, then still.
  const at = [0, 40, 90, 130, 130, 130, 130, 130, 130, 130];
  let i = 0;
  let waited = 0;
  const delay = async (ms) => (waited += ms);
  const cursor = async () => ({ x: at[Math.min(i++, at.length - 1)], y: 5 });
  assert.deepEqual(await rested(cursor, { delay }), { x: 130, y: 5 });
  assert.equal(waited, 240);
  // He never stops: at most 1.5 seconds.
  waited = 0;
  await rested(async () => ({ x: (i += 50), y: 0 }), { delay });
  assert.equal(waited, 1520);
});

test("a nudge while Bob has the pointer: he waits, puts it back on the spot and clicks once", async () => {
  const log = [];
  const run = (nudges, more = {}) =>
    borrow({
      put: async () => log.push("put"),
      stayed: async () => {
        if (nudges-- > 0) throw moved();
        return "there";
      },
      wait: async () => log.push("wait"),
      ...more,
    });
  assert.equal(await run(0), "there");
  assert.deepEqual(log.splice(0), ["put"]);
  assert.equal(await run(2), "there");
  assert.deepEqual(log.splice(0), ["put", "wait", "put", "wait", "put"]);
  // It's on the spot already, and stayed there.
  assert.equal(await run(0, { there: true }), "there");
  assert.deepEqual(log.splice(0), []);
  // He really wants the mouse.
  await assert.rejects(run(9), /You took control/);
  assert.deepEqual(log.splice(0).filter((l) => l === "put").length, 4);
  // The other engines stop at the first nudge, as before.
  await assert.rejects(run(1, { tries: 1 }), /You took control/);
});

test("his typing, or a stop, is never waited out", async () => {
  for (const error of [
    Object.assign(Error("Paused · You took control"), {
      his: "a key was pressed",
    }),
    Error("Cancelled"),
  ]) {
    let waits = 0;
    await assert.rejects(
      borrow({
        put: async () => {},
        stayed: async () => {
          throw error;
        },
        wait: async () => waits++,
      }),
      error,
    );
    assert.equal(waits, 0);
  }
});
