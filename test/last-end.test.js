const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LastEnd, crashReport } = require("../app/last-end");

const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "last-end-"));

test("closed is closed, and what never closed went down", () => {
  const file = path.join(folder(), "running.json");
  let now = 1_000_000;
  const at = () =>
    new LastEnd(file, { now: () => now, report: () => "SIGSEGV in f" });
  assert.equal(
    at().started(),
    "started; went down in the last two days: SIGSEGV in f",
  );
  now += 5 * 60_000;
  at().closed();
  now += 10 * 60_000;
  assert.equal(at().started(), "started; closed 10 min ago");
  now += 3 * 60_000;
  assert.equal(
    at().started(),
    "started; went down last time, begun 3 min ago: SIGSEGV in f",
  );
  fs.writeFileSync(file, "not json");
  assert.match(at().started(), /^started; went down in the last two days/);
  // A place it can't write to is no trouble.
  assert.equal(
    new LastEnd("/nowhere/at/all.json", { report: () => "" }).started(),
    "started",
  );
});

test("macOS's report: the fault and its functions, nothing else in it", () => {
  const dir = folder();
  const report = {
    faultingThread: 1,
    exception: { type: "EXC_BAD_ACCESS", signal: "SIGSEGV" },
    asi: { x: ["a window called Secret plans"] },
    usedImages: [{ name: "Electron Framework", path: "/Users/someone/x" }],
    threads: [
      { frames: [{ symbol: "wrong thread" }] },
      {
        frames: [
          { symbol: "objc_msgSend" },
          { symbol: "-[NSWindow close]" },
          { imageIndex: 0 },
        ],
      },
    ],
  };
  fs.writeFileSync(
    path.join(dir, "Bob-2026-12-27-162455.ips"),
    '{"app_name":"Bob"}\n' + JSON.stringify(report),
  );
  fs.writeFileSync(path.join(dir, "Notes-2026-12-27.ips"), "{}\n{}");
  const now = Date.now();
  const line = crashReport(now - 60_000, now, { dir });
  assert.equal(
    line,
    "EXC_BAD_ACCESS SIGSEGV in objc_msgSend < -NSWindow close < Electron Framework",
  );
  // An old one isn't this one's, and one that can't be read is none.
  assert.equal(crashReport(now + 120_000, now + 180_000, { dir }), "");
  fs.writeFileSync(path.join(dir, "Bob-2026-12-27-170000.ips"), "broken");
  assert.equal(crashReport(now - 60_000, now + 1000, { dir }), "");
  assert.equal(crashReport(0, now, { dir: "/nowhere" }), "");
});
