// How Bob ended the last time: closed, or gone down. (12/27: his app went away six seconds after a conversation was stopped, and
// nothing said whether Jon had quit it.) A small file says he's running; closing him changes it. Found saying "running" at the
// next start, he went down, and macOS's own report of that is read for the kind of fault and the functions it was in. Only
// those: never a file's name, a window's title or anything said.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const FRAMES = 6;
const REPORT_MAX = 4_000_000;
const plain = (s) =>
  String(s ?? "")
    .replace(/[^\w:.+~<>() -]/g, "")
    .slice(0, 60);

// The newest report of this app between two times: "EXC_BAD_ACCESS SIGSEGV in objc_msgSend < -[NSWindow close] < …", or "".
function crashReport(
  from,
  to,
  {
    dir = path.join(os.homedir(), "Library/Logs/DiagnosticReports"),
    app = /^(?:bob|opensky|electron)\b/i,
  } = {},
) {
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".ips") && app.test(f))
      .map((f) => ({ f, s: fs.statSync(path.join(dir, f)) }))
      .filter(
        ({ s }) =>
          s.mtimeMs >= from && s.mtimeMs <= to + 60_000 && s.size < REPORT_MAX,
      )
      .sort((a, b) => b.s.mtimeMs - a.s.mtimeMs);
    if (!files.length) return "";
    const text = fs.readFileSync(path.join(dir, files[0].f), "utf8");
    // Its first line is a heading of its own.
    const report = JSON.parse(text.slice(text.indexOf("\n") + 1));
    const frames = report.threads?.[report.faultingThread]?.frames ?? [];
    const names = frames
      .slice(0, FRAMES)
      .map((f) =>
        plain(f.symbol || report.usedImages?.[f.imageIndex]?.name || "?"),
      );
    return [
      plain(report.exception?.type),
      plain(report.exception?.signal),
      names.length ? `in ${names.join(" < ")}` : "",
    ]
      .filter(Boolean)
      .join(" ");
  } catch {
    return "";
  }
}

class LastEnd {
  constructor(file, { now = Date.now, report = crashReport } = {}) {
    Object.assign(this, { file, now, report });
  }
  // At a start: how it ended before, in one line for the log.
  started() {
    let was = null;
    try {
      was = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      // The first time, or not readable.
    }
    const at = this.now();
    this.write({ running: true, at });
    if (!was) {
      // The first time with this: whatever happened in the last two days.
      const why = this.report(at - 2 * 24 * 3600_000, at);
      return `started${why ? `; went down in the last two days: ${why}` : ""}`;
    }
    const ago = `${Math.round((at - was.at) / 60_000)} min ago`;
    if (!was.running) return `started; closed ${ago}`;
    const why = this.report(was.at, at);
    return `started; went down last time, begun ${ago}${why ? `: ${why}` : ", no report of it"}`;
  }
  closed() {
    this.write({ running: false, at: this.now() });
  }
  write(what) {
    try {
      fs.writeFileSync(this.file, JSON.stringify(what));
    } catch {
      // Then the next start doesn't know.
    }
  }
}
module.exports = { LastEnd, crashReport };
