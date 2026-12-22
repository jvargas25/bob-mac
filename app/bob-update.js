// Bob updates himself (Jon, 12/17: "can you auto deploy new changes without me having to rebuild the app myself
// every time? and without having to grant permissions again and again?"). Bob.app knows the folder and branch it was
// built from (Resources/bob-build.json, written by scripts/bob-app.sh). Every 30 minutes it fetches that branch. New
// commits are pulled (fast-forward only, never over changes made in the folder), the new Bob.app is built in the
// background by the same script and signed with the same certificate (so macOS keeps his permissions), and it goes
// in the next time Bob is idle: Bob quits, the script puts the new app in place and opens it. Asked for in Preferences,
// it goes in at once; and quitting Bob with one waiting puts it in place too (12/21, Jon: "the app won't update":
// opening Bob to look for the update counted as using him, so it never went in).
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const EVERY = 30 * 60 * 1000;
const FIRST = 2 * 60 * 1000;
const IDLE_CHECK = 20 * 1000;
const BUILD_FOR = 25 * 60 * 1000;
const PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

// What bob-app.sh wrote into the app, or null (a build from before this, or not Bob).
function readBuild(file) {
  try {
    const b = JSON.parse(fs.readFileSync(file, "utf8"));
    if (
      typeof b?.source === "string" &&
      path.isAbsolute(b.source) &&
      typeof b.branch === "string" &&
      /^[\w./-]{1,100}$/.test(b.branch) &&
      typeof b.commit === "string" &&
      /^[0-9a-f]{40}$/.test(b.commit)
    )
      return {
        source: b.source,
        branch: b.branch,
        commit: b.commit,
        path: typeof b.path === "string" && b.path ? b.path : PATH,
      };
  } catch {
    // No build record: Bob doesn't update himself.
  }
  return null;
}

// A command's output; on failure, its last words.
function runCommand(file, args, { cwd, env, timeout = 120000, logFile } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { cwd, env, timeout, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (logFile)
          try {
            fs.mkdirSync(path.dirname(logFile), { recursive: true });
            fs.appendFileSync(
              logFile,
              `\n$ ${[file, ...args].join(" ")}  (${new Date().toISOString()})\n${stdout}${stderr}`,
            );
          } catch {
            // The log is a convenience.
          }
        if (!error) return resolve(String(stdout));
        const said = `${stderr}\n${stdout}`.trim().split("\n").slice(-3);
        reject(
          Error(
            (error.killed ? "It took too long. " : "") +
              (said.join(" ").slice(-300) || error.message),
          ),
        );
      },
    );
  });
}

// The install step outlives Bob: it waits for him to quit, swaps the app and opens the new one.
function launchDetached(file, args, { cwd, env, logFile }) {
  let out = "ignore";
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    out = fs.openSync(logFile, "a");
  } catch {
    // Without a log it still runs.
  }
  spawn(file, args, {
    cwd,
    env,
    detached: true,
    stdio: ["ignore", out, out],
  }).unref();
}

class BobUpdates {
  constructor({
    build,
    idle,
    quit,
    log = () => {},
    failed = () => {},
    progress = () => {},
    logFile,
    pid = process.pid,
    run = runCommand,
    launch = launchDetached,
    clock = { setTimeout, setInterval, clearTimeout, clearInterval },
  }) {
    Object.assign(this, {
      build,
      idle,
      quit,
      log,
      failed,
      progress,
      logFile,
      pid,
      run,
      launch,
      clock,
    });
    this.env = { ...process.env, PATH: build.path, BOB_UPDATE: "1" };
  }
  schedule(on) {
    this.clock.clearTimeout(this.first);
    this.clock.clearInterval(this.timer);
    if (!on) return;
    this.first = this.clock.setTimeout(() => this.check(), FIRST);
    this.timer = this.clock.setInterval(() => this.check(), EVERY);
    this.first.unref?.();
    this.timer.unref?.();
  }
  git(...args) {
    return this.run("git", ["-C", this.build.source, ...args], {
      env: this.env,
      timeout: 60000,
    }).then((out) => out.trim());
  }
  // Said once per reason, not every half hour.
  skip(reason) {
    if (this.skipped !== reason) this.log(`update skipped: ${reason}`);
    this.skipped = reason;
    this.progress(reason);
    return "skipped";
  }
  // [asked]: he pressed the button, so an update that's ready goes in now.
  async check(asked = false) {
    this.asked = asked || this.asked;
    if (this.ready) {
      if (this.asked) this.waitIdle();
      return "ready";
    }
    if (this.working) return "working";
    this.working = true;
    try {
      this.progress("Checking for a new Bob…");
      if (!fs.existsSync(path.join(this.build.source, ".git")))
        return this.skip(`${this.build.source} isn’t there anymore`);
      if (
        (await this.git("symbolic-ref", "--short", "HEAD")) !==
        this.build.branch
      )
        return this.skip(`the folder isn’t on ${this.build.branch}`);
      if (await this.git("status", "--porcelain", "--untracked-files=no"))
        return this.skip("files in the folder were changed by hand");
      await this.git("fetch", "--quiet", "origin", this.build.branch);
      const remote = await this.git("rev-parse", "FETCH_HEAD");
      if (remote === this.build.commit) {
        this.skipped = null;
        this.progress("Bob is up to date.");
        return "current";
      }
      if (remote === this.broken)
        return this.skip(
          `${remote.slice(0, 7)} didn’t build; waiting for a fix`,
        );
      const head = await this.git("rev-parse", "HEAD");
      if (head !== remote) {
        try {
          await this.git("merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD");
        } catch {
          return this.skip("the folder has commits of its own");
        }
        await this.git("merge", "--ff-only", "--quiet", "FETCH_HEAD");
      }
      this.progress("Building the new Bob…");
      this.log(`update: building ${remote.slice(0, 7)}`);
      await this.run("/bin/bash", ["scripts/bob-app.sh", "--build"], {
        cwd: this.build.source,
        env: this.env,
        timeout: BUILD_FOR,
        logFile: this.logFile,
      });
      this.ready = remote;
      this.skipped = null;
      this.progress("A new Bob is ready. It goes in the next time he’s idle.");
      this.log(`update: ${remote.slice(0, 7)} built, waiting until idle`);
      this.waitIdle();
      return "ready";
    } catch (error) {
      const message = String(error?.message || error).slice(0, 300);
      if (this.building(message))
        this.broken = await this.git("rev-parse", "HEAD").catch(() => null);
      this.log(`update failed: ${message}`);
      this.progress("Bob couldn’t update: " + message);
      this.failed(message);
      return "failed";
    } finally {
      this.working = false;
    }
  }
  // A fetch that failed (offline) is tried again next time; a build that failed waits for a new commit.
  building(message) {
    return !/fetch|resolve host|network|unable to access/i.test(message);
  }
  waitIdle() {
    this.clock.clearInterval(this.idleTimer);
    const tryNow = () => {
      if (!this.ready || this.installing || !this.idle(!!this.asked)) return;
      this.install().catch((error) => {
        this.installing = false;
        this.progress("Bob couldn’t update: " + error.message);
      });
    };
    this.idleTimer = this.clock.setInterval(tryNow, IDLE_CHECK);
    this.idleTimer.unref?.();
    tryNow();
  }
  async install() {
    this.installing = true;
    this.clock.clearInterval(this.idleTimer);
    // The line gets a moment to leave before Bob does.
    await Promise.race([
      this.log(`update: installing ${this.ready.slice(0, 7)}`),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
    this.place();
    this.quit();
  }
  // He quit Bob himself: a waiting update goes in now, and Bob stays closed.
  quitting() {
    if (!this.ready || this.installing) return;
    this.installing = true;
    this.place({ BOB_OPEN: "0" });
  }
  place(env = {}) {
    this.launch(
      "/bin/bash",
      ["scripts/bob-app.sh", "--install", String(this.pid)],
      {
        cwd: this.build.source,
        env: { ...this.env, ...env },
        logFile: this.logFile,
      },
    );
  }
}

module.exports = { BobUpdates, readBuild };
