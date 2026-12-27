const test = require("node:test");
const assert = require("node:assert/strict");
const { find, exact, opens } = require("../app/ahead");
const { findPhrase } = require("../app/pointing");
const { validate } = require("../app/commands");

const item = (name, role = "button", x = 500, y = 500) => ({
  name,
  role,
  x,
  y,
});
// The screen over time: [from ms, controls]. quiet: when it has answered, and whether the page changed.
function screen(plan, { quiet = 600, changed = true, pick, text } = {}) {
  let t = 0;
  const asked = [];
  const waiting = [];
  const clock = {
    now: () => t,
    wait: async (ms) => {
      t += ms;
      for (const w of waiting) if (t >= quiet) w();
      await new Promise(setImmediate);
    },
  };
  const helps = {
    map: async () => plan.filter(([at]) => at <= t).at(-1)[1],
    calm: (first) => {
      asked.push(first);
      return new Promise((resolve) => waiting.push(() => resolve({ changed })));
    },
    pick,
    text,
  };
  return { helps, clock, asked };
}
const old = [item("Next"), item("Cancel")];

test("exact words only, and only when one control has them", () => {
  const items = [item("Save draft"), item("Save"), item("The Inbox", "link")];
  assert.equal(exact(items, "save"), items[1]);
  assert.equal(exact(items, "the Save button"), items[1]);
  assert.equal(exact(items, "Inbox"), items[2]);
  assert.equal(exact(items, "Sav"), null);
  assert.equal(exact([item("Buy"), item("Buy")], "Buy"), null);
  assert.equal(exact(items, "…"), null);
});

test("a button on the next page is pressed as soon as it's there and stands still", async () => {
  const { helps, clock } = screen(
    [
      [0, old],
      [280, [item("Save", "button", 500, 480)]],
      [320, [item("Save")]],
    ],
    { quiet: 900 },
  );
  const r = await find(
    { name: "Save", before: old, opened: "page" },
    helps,
    clock,
  );
  assert.deepEqual([r.how, r.item.y], ["name", 500]);
  assert.ok(r.ms >= 320 && r.ms <= 440, `${r.ms} ms, before the page is quiet`);
});

test("Next, then Next: the one on the old page is never pressed again", async () => {
  const go = { name: "Next", before: old, opened: "page", pressed: old[0] };
  const page = screen([
    [0, old],
    [560, [item("Next", "button", 500, 700)]],
  ]);
  const r = await find(go, page.helps, page.clock);
  assert.equal(r.item.y, 700);
  assert.deepEqual(page.asked, [1500], "a page gets its time");
  // It never turned.
  const stuck = screen([[0, old]], { changed: false });
  assert.deepEqual(await find(go, stuck.helps, stuck.clock), {
    why: "same page",
  });
  // Something else that was there already only waits for the screen to be at rest.
  const other = screen([[0, old]], { changed: false, quiet: 200 });
  const cancel = await find(
    { ...go, name: "Cancel" },
    other.helps,
    other.clock,
  );
  assert.equal(cancel.item.name, "Cancel");
  assert.deepEqual(other.asked, [600]);
});

test("other words for it: the picker chooses, or the words are read off the screen, or nothing is pressed", async () => {
  const now = [item("Download PDF"), item("Share")];
  const want = { name: "Download the invoice", before: [], opened: "page" };
  const picked = screen([[0, now]], {
    pick: async (items) => items[0],
    text: () => new Promise(() => {}),
  });
  const a = await find(want, picked.helps, picked.clock);
  assert.deepEqual([a.how, a.item.name], ["pick", "Download PDF"]);
  const read = screen([[0, now]], {
    pick: async () => null,
    text: async () => ({ x: 300, y: 200 }),
  });
  const b = await find(want, read.helps, read.clock);
  assert.deepEqual([b.how, b.at], ["text", { x: 300, y: 200 }]);
  const none = screen([[0, now]], {
    pick: async () => null,
    text: async () => {
      throw Error("no reader");
    },
  });
  assert.deepEqual(await find(want, none.helps, none.clock), {
    why: "missing",
  });
  const blind = screen([[0, []]]);
  assert.deepEqual(await find(want, blind.helps, blind.clock), {
    why: "no names",
  });
  // A screen that never comes to rest isn't waited for all day.
  const film = screen([[0, now]], { quiet: Infinity });
  assert.deepEqual(await find(want, film.helps, film.clock), {
    why: "missing",
  });
});

test("what the step before may have opened", () => {
  const click = { action: "click" };
  assert.equal(opens(click, item("Dark mode", "switch")), "tick");
  assert.equal(opens(click, item("Next")), "page");
  assert.equal(opens(click, null), "other");
  assert.equal(opens({ action: "press", text: "Enter" }), "page");
  assert.equal(opens({ action: "press", text: "tab" }), "tick");
  assert.equal(opens({ action: "open", text: "Mail" }), "page");
  assert.equal(opens({ action: "type", text: "hi" }), "tick");
  assert.equal(opens(null), null);
});

test("only the quick engine names a button, and only to click it", () => {
  const named = { action: "click", name: "Save" };
  assert.throws(() => validate([named]), /Invalid name/);
  validate([named], { named: true });
  for (const bad of [
    { action: "type", text: "x", name: "Save" },
    { action: "click", name: "  " },
    { action: "click", name: "x".repeat(121) },
    { action: "click", name: 3 },
  ])
    assert.throws(() => validate([bad], { named: true }), /Invalid name/);
  // Both: the place in the picture counts.
  const both = { action: "click", name: "Save", x: 1, y: 2 };
  validate([both], { named: true });
  assert.equal(both.name, undefined);
  assert.throws(() => validate(Array(9).fill({ action: "press", text: "a" })));
  validate(
    Array.from({ length: 14 }, () => ({ action: "press", text: "a" })),
    { max: 14 },
  );
});

test("words on the screen: one place, one line, or none", () => {
  const word = (text, left, top, confidence = 0.95) => ({
    text,
    confidence,
    rect: { left, top, right: left + text.length * 8, bottom: top + 14 },
  });
  const line = (y, ...words) => {
    let x = 100;
    return words.map((w) => {
      const r = word(w, x, y);
      x = r.rect.right + 6;
      return r;
    });
  };
  const words = [
    ...line(100, "Your", "trip", "to", "Denver"),
    ...line(140, "Lunch", "on", "Friday?"),
  ];
  assert.deepEqual(findPhrase(words, "your trip to Denver", 1000, 1000), {
    x: Math.round((100 + words[3].rect.right) / 2),
    y: 107,
  });
  assert.ok(findPhrase(words, "Lunch on Friday", 1000, 1000));
  assert.equal(
    findPhrase(words, "Denver Lunch", 1000, 1000),
    null,
    "two lines",
  );
  assert.equal(findPhrase(words, "trip", 1000, 1000), null, "too short");
  assert.equal(findPhrase([...words, ...words], "Denver", 1000, 1000), null);
  assert.equal(
    findPhrase([word("Denver", 10, 10, 0.3)], "Denver", 1000, 1000),
    null,
    "not sure of the word",
  );
});

test("after a tick he goes on at once, and gives what it brings up a moment", async () => {
  const box = item("Low balance", "checkbox");
  const before = [box, item("Next")];
  const go = { name: "Next", before, opened: "tick", pressed: box };
  const a = screen([[0, before]]);
  const r = await find(go, a.helps, a.clock);
  assert.deepEqual([r.item.name, r.ms, a.asked], ["Next", 0, []]);
  const field = item("Amount", "field");
  const b = screen([
    [0, before],
    [120, [...before, field]],
  ]);
  const late = await find({ ...go, name: "Amount" }, b.helps, b.clock);
  assert.equal(late.item, field);
  const c = screen([[0, before]]);
  assert.deepEqual(await find({ ...go, name: "Other" }, c.helps, c.clock), {
    why: "missing",
  });
});

test("a button that changed in place answered already: no waiting for a page", async () => {
  const rest = [1, 2, 3, 4, 5].map((n) =>
    item(`Item ${n}`, "button", n * 90, 40),
  );
  const off = item("Captions: off", "button", 300, 700);
  const speed = item("1x", "button", 400, 700);
  const before = [...rest, off, speed];
  const go = { name: "1x", before, opened: "page", pressed: off };
  const after = [...rest, item("Captions: on", "button", 300, 700), speed];
  const a = screen([
    [0, before],
    [80, after],
  ]);
  const r = await find(go, a.helps, a.clock);
  assert.ok(r.item === speed && r.ms < 200, `${r.ms} ms`);
  // Most of the page is another: that one is waited for.
  const page = [item("Captions: on", "button", 300, 700), speed];
  const b = screen([
    [0, before],
    [80, page],
  ]);
  assert.ok((await find(go, b.helps, b.clock)).ms >= 600);
});
