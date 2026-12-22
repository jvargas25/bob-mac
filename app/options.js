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
function setOption(config, name, value) {
  if (!Object.hasOwn(options, name) || !options[name](value))
    throw Error("That setting couldn’t be changed.");
  return { ...config, [name]: value };
}
module.exports = { setOption };
