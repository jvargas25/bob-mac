const test = require("node:test");
const assert = require("node:assert/strict");
const { setOption, useBob } = require("../app/options");

const paired = { bobSecret: "s", models: { chatgpt: "m" }, voice: true };
test("the new engine turns on from any AI, makes Bob the AI, and turning it off goes back", () => {
  const on = setOption({ ...paired, provider: "chatgpt" }, "duo", true);
  assert.equal(on.provider, "bob");
  assert.equal(on.duo, true);
  assert.deepEqual(on.models, { chatgpt: "m", bob: "bob" });
  const off = setOption(on, "duo", false);
  assert.equal(off.provider, "chatgpt");
  assert.equal(off.duo, false);
  assert.ok(!Object.hasOwn(off, "duoBefore"));
  // Never chosen (Opensky's own default): back to exactly that.
  const none = setOption(setOption(paired, "duo", true), "duo", false);
  assert.ok(!Object.hasOwn(none, "provider"));
});
test("already on Bob, he stays; another AI picked meanwhile is kept", () => {
  const on = setOption({ ...paired, provider: "bob" }, "duo", true);
  assert.equal(setOption(on, "duo", false).provider, "bob");
  const moved = {
    ...setOption({ ...paired, provider: "chatgpt" }, "duo", true),
    provider: "openai",
  };
  assert.equal(setOption(moved, "duo", false).provider, "openai");
  assert.equal(setOption(moved, "duo", true).duoBefore, "openai");
});
test("without a pairing it says so instead of choosing a Bob that can't answer", () => {
  assert.throws(() => useBob({}), /Pair Bob/);
  assert.throws(
    () => setOption({ provider: "chatgpt" }, "duo", true),
    /Pair Bob/,
  );
});
