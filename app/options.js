const { languageCode } = require("./languages");
const { pointerMode } = require("./input-guard");

// Settings apply one at a time, as soon as someone changes them. Each has its
// own check, so a window can't store anything else.
const flag = (value) => typeof value === "boolean";
const options = {
  voice: flag,
  autoListen: flag,
  localVoice: flag,
  slow: flag,
  shareControls: flag,
  automaticUpdates: flag,
  // Bob on the Mac: answer after a short pause instead of waiting for the end of a thought.
  quickTurns: flag,
  // Bob on the Mac: GPT-6.3 Astra does the screen work (app/astra.js).
  astra: flag,
  // With Astra on: Astra at the wheel (hears, acts, answers in Bob's voice), or Bob's voice model with Astra's hands.
  astraWheel: flag,
  // Bob's quick engine (app/bob-duo.js): GPT-Live sees and talks, GPT-6.1 Terra is the hands. Off unless he turns it on.
  duo: flag,
  // Bob's own cursor on the screen while he works (app/bob-cursor.js). On unless it's turned off.
  bobCursor: flag,
  // Bob.app updates himself from his folder (app/bob-update.js).
  bobUpdates: flag,
  reviewMode: (value) => ["matters", "all", "never"].includes(value),
  speed: (value) => ["", "priority", "ultrafast"].includes(value),
  pointerMode: (value) => value === pointerMode(value),
  language: (value) =>
    typeof value === "string" && languageCode(value) === value,
  preferences: (value) => typeof value === "string" && value.length <= 3000,
  show: (value) => ["bar", "dock", "both"].includes(value),
  setupStep: (value) =>
    typeof value === "string" && /^[a-z]{1,20}$/.test(value),
};
// The quick engine is Bob's: turning it on makes Bob the AI, and turning it off goes back to the one there was.
// (12/21, Jon: "voice doesnt have the new option". His app was on ChatGPT, which hid it, with no way back to Bob.)
function quickEngine(config, on) {
  const { duoBefore, ...rest } = config;
  if (on)
    return config.provider === "bob"
      ? { ...config, duo: true }
      : {
          ...useBob(rest),
          duo: true,
          duoBefore: config.provider || "",
        };
  const next = { ...rest, duo: false };
  if (duoBefore === undefined || config.provider !== "bob") return next;
  if (duoBefore) next.provider = duoBefore;
  else delete next.provider;
  return next;
}
// Bob as the AI, on a Mac that's paired with the dashboard.
function useBob(config) {
  if (!config.bobSecret) throw Error("Pair Bob with your dashboard first.");
  return {
    ...config,
    provider: "bob",
    models: { ...config.models, bob: "bob" },
  };
}
// When to ask before a step. Bob doesn't (Jon, 12/27: "I don't like the permission dialogues. I don't want to have to
// allow or deny anything. Completely unnecessary."), whatever was set before, until someone chooses otherwise in
// Preferences from then on. The other AIs keep Opensky's own rule: people who set up an earlier version keep the
// questions they chose then.
function askMode(config) {
  if (config.provider === "bob")
    return config.askChosen ? config.reviewMode || "never" : "never";
  return config.reviewMode || (config.onboarded ? "all" : "matters");
}
function setOption(config, name, value) {
  if (!Object.hasOwn(options, name) || !options[name](value))
    throw Error("That setting couldn’t be changed.");
  if (name === "duo") return quickEngine(config, value);
  if (name === "reviewMode")
    return { ...config, reviewMode: value, askChosen: true };
  return { ...config, [name]: value };
}
module.exports = { setOption, useBob, askMode };
