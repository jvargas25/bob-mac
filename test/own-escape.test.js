const test = require("node:test");
const assert = require("node:assert/strict");
const { OwnEscape, THROUGH } = require("../app/own-escape");

// The shortcut, a clock, and a Mac that hands the key on a moment later.
function mac(on = true) {
  const s = { on, now: 0, log: [], timers: [] };
  s.escape = new OwnEscape({
    watched: () => s.on,
    free: () => ((s.on = false), s.log.push("free")),
    again: () => ((s.on = true), s.log.push("again")),
    now: () => s.now,
    after: (fn, ms) => {
      const t = { fn, at: s.now + ms };
      s.timers.push(t);
      return t;
    },
    forget: (t) => (s.timers = s.timers.filter((x) => x !== t)),
  });
  s.pass = (ms) => {
    s.now += ms;
    const due = s.timers.filter((t) => t.at <= s.now);
    s.timers = s.timers.filter((t) => t.at > s.now);
    due.forEach((t) => t.fn());
  };
  return s;
}

test("Bob's own Escape reaches the app and never his own stop shortcut", async () => {
  const s = mac();
  await s.escape.around("Escape", () => s.log.push("sent"));
  assert.deepEqual(s.log, ["free", "sent"]);
  // macOS hands the key on now: the shortcut isn't there, and one that slips in is known as his own.
  s.pass(30);
  assert.equal(s.on, false);
  assert.equal(s.escape.fresh, true);
  // Then Jon's Escape stops him again.
  s.pass(THROUGH);
  assert.equal(s.on, true);
  assert.equal(s.escape.fresh, false);
});

test("two in a row wait for the last one, other keys change nothing, and without the shortcut nothing is taken", async () => {
  const s = mac();
  await s.escape.around("escape", () => {});
  s.pass(300);
  await s.escape.around(" escape ", () => {});
  s.pass(300);
  assert.equal(s.on, false);
  s.pass(THROUGH);
  assert.equal(s.on, true);
  assert.equal(s.log.filter((l) => l === "again").length, 1);
  s.log = [];
  assert.equal(await s.escape.around("primary+w", () => "sent"), "sent");
  assert.deepEqual(s.log, []);
  const off = mac(false);
  await off.escape.around("escape", () => off.log.push("sent"));
  off.pass(1000);
  assert.deepEqual(off.log, ["sent"]);
});

test("a press that fails gives the shortcut back too", async () => {
  const s = mac();
  await assert.rejects(
    s.escape.around("escape", async () => {
      throw Error("Cancelled");
    }),
  );
  s.pass(THROUGH + 20);
  assert.equal(s.on, true);
});
