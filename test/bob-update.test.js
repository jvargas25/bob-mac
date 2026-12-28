const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { BobUpdates, readBuild } = require("../app/bob-update");

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
function folder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-src-"));
  fs.mkdirSync(path.join(dir, ".git"));
  return dir;
}
// A git that answers like the folder: on the branch, clean, the remote at [remote].
function fake({
  remote = NEW,
  head = OLD,
  branch = "bob/front-door",
  dirty = "",
  ahead = false,
  buildFails = null,
} = {}) {
  const calls = [];
  const run = async (file, args, options) => {
    calls.push([file, ...args]);
    if (file === "/bin/bash") {
      assert.deepEqual(args, ["scripts/bob-app.sh", "--build"]);
      assert.equal(options.env.PATH, "/n/bin:/usr/bin");
      if (buildFails) throw Error(buildFails);
      return "built";
    }
    const cmd = args.slice(2);
    if (cmd[0] === "symbolic-ref") return branch + "\n";
    if (cmd[0] === "status") return dirty;
    if (cmd[0] === "fetch") return "";
    if (cmd[0] === "rev-parse")
      return (cmd[1] === "FETCH_HEAD" ? remote : head) + "\n";
    if (cmd[0] === "merge-base") {
      if (ahead) throw Error("not an ancestor");
      return "";
    }
    if (cmd[0] === "merge") {
      head = remote;
      return "";
    }
    throw Error("unexpected " + cmd.join(" "));
  };
  return { run, calls };
}
const noTimers = {
  setTimeout: () => ({}),
  setInterval: () => ({}),
  clearTimeout: () => {},
  clearInterval: () => {},
};
async function settled(check) {
  for (let i = 0; i < 100 && !check(); i++)
    await new Promise((r) => setTimeout(r, 5));
}
function updater(git, extra = {}) {
  const out = { logs: [], failed: [], progress: [], launched: [], quit: 0 };
  const u = new BobUpdates({
    build: {
      source: folder(),
      branch: "bob/front-door",
      commit: OLD,
      path: "/n/bin:/usr/bin",
    },
    idle: () => true,
    quit: () => out.quit++,
    log: (l) => out.logs.push(l),
    failed: (m) => out.failed.push(m),
    progress: (p) => out.progress.push(p),
    logFile: path.join(os.tmpdir(), "bob-update-test.log"),
    pid: 4242,
    run: git.run,
    launch: (file, args, { env }) => {
      out.launched.push([file, ...args]);
      out.env = env;
    },
    clock: noTimers,
    ...extra,
  });
  return { u, out };
}

test("the build record is read only when it's whole", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-build-"));
  const file = path.join(dir, "bob-build.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      source: "/Users/alex/bob-mac",
      branch: "bob/front-door",
      commit: OLD,
      path: "/n/bin",
    }),
  );
  assert.deepEqual(readBuild(file), {
    source: "/Users/alex/bob-mac",
    branch: "bob/front-door",
    commit: OLD,
    path: "/n/bin",
  });
  fs.writeFileSync(
    file,
    JSON.stringify({ source: "relative", branch: "x", commit: OLD }),
  );
  assert.equal(readBuild(file), null);
  fs.writeFileSync(
    file,
    JSON.stringify({ source: "/x", branch: "x; rm -rf /", commit: OLD }),
  );
  assert.equal(readBuild(file), null);
  assert.equal(
    readBuild(path.join(dir, "missing.json")),
    null,
    "an older Bob.app doesn't update himself",
  );
});

test("new commits are pulled, built, and put in place when Bob is idle", async () => {
  const git = fake();
  let idle = false;
  const { u, out } = updater(git, { idle: () => idle });
  assert.equal(await u.check(), "ready");
  const git_ = git.calls.filter((c) => c[0] === "git").map((c) => c[3]);
  assert.deepEqual(git_, [
    "symbolic-ref",
    "status",
    "fetch",
    "rev-parse",
    "rev-parse",
    "merge-base",
    "merge",
  ]);
  assert.deepEqual(
    git.calls.find((c) => c[3] === "merge"),
    [
      "git",
      "-C",
      u.build.source,
      "merge",
      "--ff-only",
      "--quiet",
      "FETCH_HEAD",
    ],
  );
  assert.ok(
    git.calls.some((c) => c[0] === "/bin/bash"),
    "built with the same script",
  );
  assert.equal(out.quit, 0, "not while he's busy");
  assert.deepEqual(out.launched, []);
  idle = true;
  u.waitIdle();
  await settled(() => out.quit);
  assert.deepEqual(out.launched, [
    ["/bin/bash", "scripts/bob-app.sh", "--install", "4242"],
  ]);
  assert.equal(out.quit, 1, "Bob quits so the new one can go in");
  assert.ok(out.logs.some((l) => /building bbbbbbb/.test(l)));
  assert.ok(out.logs.some((l) => /installing bbbbbbb/.test(l)));
});

test("nothing new: no build", async () => {
  const git = fake({ remote: OLD });
  const { u, out } = updater(git);
  assert.equal(await u.check(), "current");
  assert.ok(!git.calls.some((c) => c[0] === "/bin/bash"));
  assert.deepEqual(out.progress.at(-1), "Bob is up to date.");
});

test("the folder's own changes, commits or branch are never overwritten", async () => {
  for (const [git, reason] of [
    [fake({ dirty: " M app/main.js\n" }), /changed by hand/],
    [fake({ ahead: true }), /commits of its own/],
    [fake({ branch: "main" }), /isn’t on bob\/front-door/],
  ]) {
    const { u, out } = updater(git);
    assert.equal(await u.check(), "skipped");
    assert.ok(!git.calls.some((c) => c[3] === "merge"), "no merge");
    assert.ok(!git.calls.some((c) => c[0] === "/bin/bash"), "no build");
    assert.match(out.logs[0], reason);
    // Said once, not every half hour.
    await u.check();
    assert.equal(out.logs.length, 1);
  }
});

test("a build that fails is said, and that commit isn't built again", async () => {
  const git = fake({
    buildFails: "electron-builder: code signing failed",
  });
  const { u, out } = updater(git);
  assert.equal(await u.check(), "failed");
  assert.deepEqual(out.failed, ["electron-builder: code signing failed"]);
  assert.ok(out.logs.some((l) => /update failed: electron-builder/.test(l)));
  assert.equal(await u.check(), "skipped");
  assert.equal(
    git.calls.filter((c) => c[0] === "/bin/bash").length,
    1,
    "built once",
  );
  assert.equal(out.quit, 0);
});

test("offline: tried again next time", async () => {
  const git = fake();
  const run = git.run;
  let offline = true;
  git.run = async (file, args, o) => {
    if (offline && args[2] === "fetch")
      throw Error(
        "fatal: unable to access 'https://github.com/…': Could not resolve host",
      );
    return run(file, args, o);
  };
  const { u } = updater(git);
  assert.equal(await u.check(), "failed");
  offline = false;
  assert.equal(await u.check(), "ready");
});

test("turned off, nothing is scheduled", () => {
  const scheduled = [];
  const { u } = updater(fake(), {
    clock: {
      ...noTimers,
      setTimeout: (f, ms) => (scheduled.push(ms), {}),
      setInterval: (f, ms) => (scheduled.push(ms), {}),
    },
  });
  u.schedule(false);
  assert.deepEqual(scheduled, []);
  u.schedule(true);
  assert.deepEqual(scheduled, [2 * 60 * 1000, 30 * 60 * 1000]);
});

test("pressing the button puts a waiting update in at once; opening Bob alone doesn't", async () => {
  const asks = [];
  const { u, out } = updater(fake(), {
    // Bob is open in front of him: only an update he asked for goes in.
    idle: (asked) => (asks.push(asked), asked),
  });
  await u.check();
  assert.equal(out.quit, 0);
  assert.equal(await u.check(true), "ready");
  await settled(() => out.quit);
  assert.deepEqual(asks, [false, true]);
  assert.equal(out.launched.length, 1);
  assert.equal(out.env.BOB_OPEN, undefined, "and he opens again");
  u.quitting();
  assert.equal(out.launched.length, 1, "not twice when he then quits for it");
});

test("quitting Bob with an update waiting puts it in, and Bob stays closed", async () => {
  const { u, out } = updater(fake(), { idle: () => false });
  u.quitting();
  assert.deepEqual(out.launched, [], "nothing waiting");
  await u.check();
  u.quitting();
  assert.deepEqual(out.launched, [
    ["/bin/bash", "scripts/bob-app.sh", "--install", "4242"],
  ]);
  assert.equal(out.env.BOB_OPEN, "0");
  assert.equal(out.quit, 0);
});

test(
  "the install step swaps in a whole new app, and opens it unless he quit",
  { skip: process.platform === "win32" },
  () => {
    const { execFileSync } = require("node:child_process");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-install-"));
    const make = (rel, text, mode) => {
      const file = path.join(dir, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text, { mode });
    };
    make(
      "src/scripts/bob-app.sh",
      fs.readFileSync(path.join(__dirname, "../scripts/bob-app.sh")),
    );
    make("src/dist-bob/mac/Bob.app/version", "new");
    make("home/Applications/Bob.app/version", "old");
    make("home/Applications/Bob.app/left-over", "x");
    // The Mac's own commands, for a test on any computer.
    make("bin/ditto", '#!/bin/sh\ncp -R "$1" "$2"\n', 0o755);
    make("bin/open", '#!/bin/sh\necho "$1" >> "$HOME/opened"\n', 0o755);
    make("bin/codesign", "#!/bin/sh\necho Authority=Bob\n", 0o755);
    const install = (env) =>
      execFileSync(
        "/bin/bash",
        [path.join(dir, "src/scripts/bob-app.sh"), "--install", "99999999"],
        {
          env: {
            ...process.env,
            HOME: path.join(dir, "home"),
            PATH: path.join(dir, "bin") + ":" + process.env.PATH,
            BOB_APPLICATIONS: path.join(dir, "home/Applications"),
            ...env,
          },
        },
      );
    install({ BOB_OPEN: "0" });
    const place = path.join(dir, "home/Applications");
    assert.equal(
      fs.readFileSync(path.join(place, "Bob.app/version"), "utf8"),
      "new",
    );
    assert.deepEqual(fs.readdirSync(place), ["Bob.app"], "nothing left over");
    assert.ok(!fs.existsSync(path.join(place, "Bob.app/left-over")));
    assert.ok(!fs.existsSync(path.join(dir, "home/opened")));
    install({});
    assert.match(
      fs.readFileSync(path.join(dir, "home/opened"), "utf8"),
      /Applications\/Bob\.app/,
    );
    fs.rmSync(dir, { recursive: true, force: true });
  },
);
