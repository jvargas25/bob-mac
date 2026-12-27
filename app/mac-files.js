// Files, directly (Jon, 12/21: "I told it to download a PDF and then move it from Downloads to Documents, and it
// completely failed and could not recover"). Clicking through Finder is slow and can't say whether it worked. This
// does it with the file system: he's asked first, nothing is ever replaced or deleted, and the answer is what's really
// there afterwards.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { place } = require("./mac-actions");

const filesTool = {
  type: "function",
  name: "files",
  description:
    "Work with files in his home folder directly, without clicking in Finder. Use it for anything about files. list: what's in a folder, newest first. wait_download: until the file being downloaded is really there (its name comes back); with to or name it's moved or renamed as soon as it is, in this one call. move, copy, rename, new_folder: done and checked; the app asks him first where it matters, so just call it. open: in its usual app. show: in Finder. It never deletes or replaces anything.",
  parameters: {
    type: "object",
    required: ["action"],
    properties: {
      action: {
        type: "string",
        enum: [
          "list",
          "wait_download",
          "move",
          "copy",
          "rename",
          "new_folder",
          "open",
          "show",
        ],
      },
      file: {
        type: "string",
        description:
          "The file: its name (or a clear part of it), or a path like ~/Downloads/Invoice.pdf.",
      },
      folder: {
        type: "string",
        description:
          "Where it is now, or the folder to list: Downloads (the default), Desktop, Documents, or a path like ~/Documents/Taxes.",
      },
      to: {
        type: "string",
        description:
          "move, copy, wait_download: the folder it goes to. new_folder: its path.",
      },
      name: {
        type: "string",
        description:
          "rename: the new name. move, copy, wait_download: a new name as well, if he wants one.",
      },
      make_folder: {
        type: "boolean",
        description:
          "Make the folder in to if it isn't there yet. Only when he asked for a new one.",
      },
      finish: {
        type: "string",
        description:
          "On the last step of the job: what to tell him when this has worked, a few words. If it doesn't work you hear why instead.",
      },
    },
  },
};

const SHARED =
  /\/(?:Public|Dropbox[^/]*|Google Drive|OneDrive[^/]*|Library\/CloudStorage)\//i;
// A file still being written by a browser.
const PARTIAL = /\.(?:crdownload|download|part|partial|opdownload|tmp)$/i;
const size = (n) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;
const ago = (ms) =>
  ms < 90_000
    ? "just now"
    : ms < 5_400_000
      ? `${Math.round(ms / 60_000)} minutes ago`
      : ms < 129_600_000
        ? `${Math.round(ms / 3_600_000)} hours ago`
        : `${Math.round(ms / 86_400_000)} days ago`;

// What to say when the Mac itself says no.
function refused(error, where) {
  if (["EPERM", "EACCES"].includes(error?.code))
    return `macOS isn't letting Bob into ${where}. He can allow it in System Settings, Privacy & Security, Files and Folders, Bob. Nothing was changed.`;
  return `That didn't work: ${error?.message || error}. Nothing was changed.`;
}

async function look(folder, files = fs.promises) {
  const out = [];
  for (const e of await files.readdir(folder, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(folder, e.name);
    const s = await files.stat(full).catch(() => null);
    if (!s) continue;
    out.push({
      name: e.name,
      full,
      folder: s.isDirectory(),
      size: s.size,
      // When it arrived: a download keeps the time its author made it.
      at: Math.max(s.birthtimeMs || 0, s.ctimeMs || 0, s.mtimeMs || 0),
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

class MacFiles {
  // [confirm] asks him (true: yes); [exec] runs macOS's own open.
  constructor({
    confirm,
    exec,
    home = os.homedir(),
    now = Date.now,
    wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  }) {
    Object.assign(this, { confirm, exec, home, now, wait });
  }
  short(full) {
    return full === this.home
      ? "his home folder"
      : full.startsWith(this.home + path.sep)
        ? path.relative(this.home, full)
        : full;
  }
  // A path he gave, or a name looked up where it probably is.
  async find(args) {
    const said = String(args.file || "").trim();
    if (!said) throw Error("say which file");
    if (/[/\\]/.test(said)) {
      const full = place(said, this.home);
      await fs.promises.stat(full).catch(() => {
        throw Error(`there's no ${this.short(full)}`);
      });
      return { full };
    }
    const want = said.toLowerCase();
    const first = place(args.folder, this.home);
    const places = [
      ...new Set([
        first,
        ...(args.folder
          ? []
          : ["Desktop", "Documents"].map((f) => path.join(this.home, f))),
      ]),
    ];
    let denied;
    for (const folder of places) {
      const all = await look(folder).catch((error) => {
        if (folder === first) denied = error;
        return [];
      });
      const here = all.filter((f) => !PARTIAL.test(f.name));
      const exact = here.filter((f) => f.name.toLowerCase() === want);
      const near = here.filter((f) => f.name.toLowerCase().includes(want));
      const hit = exact[0] || near[0];
      if (hit)
        return {
          full: hit.full,
          // Several could be it: the newest, and said.
          others: exact.length ? [] : near.slice(1, 4).map((f) => f.name),
        };
    }
    if (denied) throw denied;
    throw Error(
      `there's no file called “${said}” in ${places.map((p) => path.basename(p)).join(", ")}`,
    );
  }
  // since: when the job began, so the file it downloaded isn't mixed up with one from before.
  async run(args = {}, signal, { since } = {}) {
    const where = String(args.folder || "Downloads");
    try {
      switch (args.action) {
        case "list":
          return await this.list(args);
        case "wait_download":
          return await this.download(args, signal, since);
        case "move":
        case "copy":
        case "rename":
          return await this.carry(args, signal);
        case "new_folder": {
          const full = place(args.to || args.file, this.home);
          await fs.promises.mkdir(full);
          return `Made the folder ${this.short(full)}.`;
        }
        case "open":
        case "show": {
          const { full, others } = await this.find(args);
          await this.exec(
            "/usr/bin/open",
            args.action === "show" ? ["-R", full] : [full],
          );
          return `${args.action === "show" ? "Showing" : "Opened"} ${this.short(full)}.${also(others)}`;
        }
        default:
          return "files does list, wait_download, move, copy, rename, new_folder, open or show.";
      }
    } catch (error) {
      if (error?.code) return refused(error, where);
      return `Not done: ${error?.message || error}.`;
    }
  }
  async list(args) {
    const folder = place(args.folder, this.home);
    const all = await look(folder);
    if (!all.length) return `${this.short(folder)} is empty.`;
    const now = this.now();
    return (
      `${all.length} in ${this.short(folder)}, newest first:\n` +
      all
        .slice(0, 25)
        .map((f) =>
          f.folder
            ? `${f.name}/ (folder)`
            : `${f.name} (${size(f.size)}, ${ago(now - f.at)}${PARTIAL.test(f.name) ? ", still downloading" : ""})`,
        )
        .join("\n")
    );
  }
  // The newest file that arrived in the last minutes, once it has stopped growing.
  async download(args, signal, began) {
    const folder = place(args.folder, this.home);
    const until = this.now() + 25_000;
    const since = this.now() - 3 * 60_000;
    let last = "";
    while (!signal?.aborted) {
      const all = await look(folder);
      const fresh = all.filter((f) => !f.folder && f.at >= since);
      const busy = fresh.some((f) => PARTIAL.test(f.name));
      const done = fresh.filter((f) => !PARTIAL.test(f.name) && f.size > 0);
      const mark = done[0] ? `${done[0].name}:${done[0].size}` : "";
      if (mark && !busy && mark === last && (args.to || args.name)) {
        // Only the one that came during this job, never a guess between several.
        const mine = done.filter((f) => f.at >= (began ?? since));
        if (mine.length === 1)
          return await this.carry(
            {
              action: args.to ? "move" : "rename",
              file: mine[0].full,
              to: args.to,
              name: args.name,
              make_folder: args.make_folder,
            },
            signal,
            mine[0].full,
          );
      }
      if (mark && !busy && mark === last)
        return `Downloaded: ${done[0].name} (${size(done[0].size)}) is in ${this.short(folder)}.${
          args.to || args.name
            ? " Nothing was moved: several arrived. Say which with move."
            : ""
        }${
          done.length > 1
            ? ` Also from the last minutes: ${done
                .slice(1, 4)
                .map((f) => f.name)
                .join(", ")}.`
            : ""
        }`;
      last = mark;
      if (this.now() >= until)
        return busy
          ? "It's still downloading. Wait again."
          : `Nothing new has arrived in ${this.short(folder)} in the last few minutes, so the download didn't start. Look at the page.`;
      await this.wait(150);
    }
    return "Stopped.";
  }
  async carry(args, signal, known) {
    const { full: from, others } = known
      ? { full: known }
      : await this.find(args);
    const base = path.basename(from);
    let to;
    let named = base;
    let make = null;
    if (args.action === "rename" || args.name) {
      const name = String(args.name || "").trim();
      if (!name || /[/\\:]/.test(name) || name.startsWith("."))
        return "Not done: give the new name, without slashes.";
      // Keep the kind of file it is when he only says the name.
      const ext = path.extname(base);
      named = path.extname(name) || !ext ? name : name + ext;
    }
    if (args.action === "rename") to = path.join(path.dirname(from), named);
    else {
      if (!args.to) return "Not done: say which folder it goes to.";
      const folder = place(args.to, this.home);
      const s = await fs.promises.stat(folder).catch(() => null);
      if (!s && args.make_folder === true) make = folder;
      else if (!s?.isDirectory())
        return `Not done: there's no folder ${this.short(folder)}. Use make_folder if he wants a new one.`;
      to = path.join(folder, named);
    }
    if (to === from) return `It's already there: ${this.short(from)}.`;
    if (await fs.promises.stat(to).catch(() => null))
      return `Not done: ${this.short(to)} is already there, and nothing is ever replaced. Ask him what to do.`;
    const before = await fs.promises.stat(from);
    // A copy changes nothing of his, unless it goes where others may see it.
    if (args.action !== "copy" || SHARED.test(to)) {
      const yes = await this.confirm(
        args.action === "rename"
          ? `${base}\n→ ${path.basename(to)}`
          : `${base}\n${this.short(path.dirname(from))} → ${this.short(path.dirname(to))}${named === base ? "" : `\nas ${named}`}`,
      );
      if (signal?.aborted) return "Stopped before anything was changed.";
      if (!yes)
        return "He didn't allow it, so nothing was changed. Don't ask again unless he says so.";
      // While the question was open, something else may have put a file there.
      if (await fs.promises.stat(to).catch(() => null))
        return `Not done: ${this.short(to)} appeared meanwhile, and nothing is ever replaced.`;
    }
    if (make) await fs.promises.mkdir(make);
    const copy = () =>
      fs.promises.cp(from, to, {
        recursive: true,
        errorOnExist: true,
        force: false,
        preserveTimestamps: true,
      });
    if (args.action === "copy") await copy();
    else
      try {
        await fs.promises.rename(from, to);
      } catch (error) {
        // Another disk: copy, check, then take the old one away.
        if (error.code !== "EXDEV") throw error;
        await copy();
        const made = await fs.promises.stat(to);
        if (!made.isDirectory() && made.size !== before.size)
          throw Error("the copy came out different, so the original stays");
        await fs.promises.rm(from, { recursive: true });
      }
    // What's really there now, not what should be.
    const after = await fs.promises.stat(to).catch(() => null);
    const left = await fs.promises.stat(from).catch(() => null);
    const whole = after && (after.isDirectory() || after.size === before.size);
    if (!whole || (args.action !== "copy" && left))
      return `It didn't come out right: ${this.short(to)} ${after ? "is there but different" : "isn't there"}, and the original is ${left ? "still in its place" : "gone"}. Tell him.`;
    return `${{ move: "Moved", copy: "Copied", rename: "Renamed" }[args.action]}, and checked: ${this.short(to)} is there (${size(after.size)}).${also(others)}`;
  }
}
const also = (others) =>
  others?.length ? ` Others with a similar name: ${others.join(", ")}.` : "";

// Did all of it work? A download that was to be put away too is only done when it was.
const WORKED =
  /^(?:Moved|Copied|Renamed), and checked|^(?:Downloaded: |Made the folder |Opened |Showing )/;
const worked = (args, said) =>
  WORKED.test(said) &&
  !((args?.to || args?.name) && said.startsWith("Downloaded: "));

module.exports = { MacFiles, filesTool, worked };
