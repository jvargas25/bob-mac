const test = require("node:test");
const assert = require("node:assert/strict");
const { whyNot, sayWhetherHere } = require("../app/handoffs");

test("his own hand-over opens unless the Mac is locked or voice is off; an agent's only in front of him", () => {
  const here = { locked: false, voiceOff: false, talking: false, idle: 3 };
  assert.equal(whyNot(here), "");
  assert.equal(whyNot({ ...here, idle: 9000, talking: true }), "");
  assert.match(whyNot({ ...here, locked: true }), /locked/);
  assert.match(whyNot({ ...here, voiceOff: true }), /voice is off/);
  assert.equal(whyNot({ ...here, agent: true }), "");
  assert.match(whyNot({ ...here, agent: true, talking: true }), /talking/);
  assert.match(whyNot({ ...here, agent: true, idle: 301 }), /isn’t at his Mac/);
  assert.match(whyNot({ ...here, agent: true, locked: true }), /locked/);
});

test("a long talk without touching the Mac is still being there", async () => {
  const sent = [];
  const stop = sayWhetherHere(
    { presence: (s) => sent.push(s) },
    () => ({ locked: false, idle: 1500, talking: true }),
    { every: 5 },
  );
  await new Promise((r) => setTimeout(r, 40));
  stop();
  assert.ok(sent.length > 2);
});

test("it says whether he's at the Mac, once more when he leaves, and then nothing until he's back", async () => {
  const sent = [];
  let now = { locked: false, idle: 4.4, talking: false };
  const stop = sayWhetherHere({ presence: (s) => sent.push(s) }, () => now, {
    every: 5,
  });
  assert.deepEqual(sent, [{ idle_s: 4, locked: false, talking: false }]);
  now = { locked: true, idle: 10, talking: false };
  await new Promise((r) => setTimeout(r, 60));
  const gone = sent.filter((s) => s.locked).length;
  assert.equal(gone, 1);
  now = { locked: false, idle: 0, talking: true };
  await new Promise((r) => setTimeout(r, 40));
  stop();
  assert.deepEqual(sent.at(-1), { idle_s: 0, locked: false, talking: true });
  // The talk is over: said at once, not at the next minute.
  now = { locked: false, idle: 1, talking: false };
  stop.now();
  assert.deepEqual(sent.at(-1), { idle_s: 1, locked: false, talking: false });
  const n = sent.length;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.length, n);
});
