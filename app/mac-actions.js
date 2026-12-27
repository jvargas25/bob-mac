// Instant hands on the Mac (Jon, 12/17: "The speed is just nothing like the demos"): what macOS does at once, with no
// model in the loop. Opening apps, web pages (several become tabs) and folders, and showing files in a Finder search
// window. Everything else on his screen goes to Astra (app/astra.js).
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { appFor } = require("./open-windows");

// "My browser" (Jon, 12/27: Bob opened Chrome; "he had to correct me and ask me to close Chrome"). Comet when it's on this
// Mac, that's the one he uses; else the one macOS opens links with.
function hisBrowser({ exists = fs.existsSync, standard = () => "" } = {}) {
  if (exists("/Applications/Comet.app")) return "Comet";
  const name = String(standard() || "").replace(/\.app$/, "");
  return /^[\p{L}\p{N}][\p{L}\p{N} .&'+-]{0,59}$/u.test(name) ? name : "";
}
const BROWSER = /^(?:(?:my|his|the|a|your|web|default|internet) )*browser$/i;

const openTool = {
  type: "function",
  name: "open_on_mac",
  description:
    "Open things on his Mac instantly, in front of him, or bring an app that's already open to the front: apps by name, web pages in his own browser (several at once become tabs), and folders in Finder. Use it whenever opening is all it takes, before anything slower. Go straight to a site's search results by URL, e.g. amazon.com/s?k=flip+flops, walmart.com/search?q=flip+flops, google.com/search?q=…",
  parameters: {
    type: "object",
    properties: {
      apps: {
        type: "array",
        items: { type: "string" },
        description:
          'App names, e.g. Finder, Notes. "browser" is the one he uses; name another only when he does.',
      },
      urls: {
        type: "array",
        items: { type: "string" },
        description: "Web addresses, 12 at most; each opens as a tab.",
      },
      in_browser: {
        type: "boolean",
        description:
          "true: open the page in the browser although the app of that site is open on his Mac. Only when he asked for the browser, or the app can't get there.",
      },
      folders: {
        type: "array",
        items: { type: "string" },
        description:
          "Folders in his home folder: Downloads, Desktop, Documents, Pictures, or a path like ~/Documents/Taxes.",
      },
    },
  },
};

const filesTool = {
  type: "function",
  name: "find_files",
  description:
    "Show him files in a Finder window, instantly: in a folder (Downloads unless he says), of a kind, from the last so many hours, or with a name. Answers how many and the newest ones.",
  parameters: {
    type: "object",
    properties: {
      folder: {
        type: "string",
        description:
          "Downloads, Desktop, Documents, Pictures, home, or a path like ~/Documents/Taxes.",
      },
      kind: {
        type: "string",
        enum: ["any", "images", "videos", "audio", "pdfs", "documents"],
      },
      within_hours: {
        type: "number",
        description:
          "Only files added or made in the last this many hours (24 for a day).",
      },
      name: { type: "string", description: "Only names containing this." },
    },
  },
};

const run = (file, args, timeout = 15000) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { timeout }, (error, stdout, stderr) =>
      error
        ? reject(
            Error(
              String(stderr || error.message)
                .trim()
                .split("\n")
                .pop(),
            ),
          )
        : resolve(String(stdout)),
    ),
  );

const list = (v, max) =>
  (Array.isArray(v) ? v : typeof v === "string" && v ? [v] : [])
    .map((x) => String(x).trim())
    .filter(Boolean)
    .slice(0, max);

const PLACES = {
  home: "",
  desktop: "Desktop",
  documents: "Documents",
  downloads: "Downloads",
  pictures: "Pictures",
  photos: "Pictures",
  movies: "Movies",
  music: "Music",
  applications: "/Applications",
};
// A folder he named: a usual place, or a path inside his home folder (or Applications), nothing else.
function place(name, home = os.homedir()) {
  const raw = String(name || "downloads").trim();
  const key = raw.toLowerCase().replace(/^~\/?/, "").replace(/\/$/, "");
  if (Object.hasOwn(PLACES, key)) {
    const p = PLACES[key];
    return p.startsWith("/") ? p : path.join(home, p);
  }
  const full = path.resolve(home, raw.replace(/^~\/?/, ""));
  if (
    full !== home &&
    !full.startsWith(home + path.sep) &&
    full !== "/Applications"
  )
    throw Error("only folders in his home folder");
  return full;
}

async function openOnMac(
  args = {},
  { exec = run, exists = fs.existsSync, home, browser = "", open = [] } = {},
) {
  const apps = list(args.apps, 6).map((a) =>
    BROWSER.test(a) ? browser || "Safari" : a,
  );
  const urls = list(args.urls, 12);
  const folders = list(args.folders, 4);
  if (!apps.length && !urls.length && !folders.length)
    return "Nothing to open: give apps, urls or folders.";
  const done = [];
  const failed = [];
  // The site has its own app here and it's open: that's where he is, not a new page of it.
  if (!args.in_browser && urls.length && open.length)
    for (const u of [...urls]) {
      const app = appFor(
        /^[a-z][a-z0-9+.-]*:/i.test(u) ? u : "https://" + u,
        open,
      );
      if (!app) continue;
      urls.splice(urls.indexOf(u), 1);
      if (!apps.includes(app)) apps.push(app);
      failed.push(
        `${u} (the ${app} app is already open, so it's in front now: go there in the app; if it really can't, call this again with in_browser true)`,
      );
    }
  for (const app of apps) {
    if (!/^[\p{L}\p{N}][\p{L}\p{N} .&'+-]{0,59}$/u.test(app)) {
      failed.push(`${app} (not an app name)`);
      continue;
    }
    try {
      await exec("/usr/bin/open", ["-a", app]);
      done.push(
        open.some((a) => a.app.toLowerCase() === app.toLowerCase())
          ? `${app} (it was open already; it's in front now)`
          : app,
      );
    } catch (error) {
      failed.push(`${app} (${error.message})`);
    }
  }
  const pages = [];
  for (const u of urls) {
    let url = null;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : "https://" + u);
    } catch {
      // Not an address.
    }
    if (url && /^https?:$/.test(url.protocol)) pages.push(url.href);
    else failed.push(`${u} (not a web address)`);
  }
  if (pages.length)
    try {
      // In the browser he uses, or the one he just named; macOS may have another for links.
      const named = apps.find((a) =>
        /^(?:google chrome|chrome|safari|firefox|arc|brave(?: browser)?|microsoft edge|edge|comet|opera|vivaldi|dia|orion)$/i.test(
          a,
        ),
      );
      const where = named || browser;
      await exec("/usr/bin/open", where ? ["-a", where, ...pages] : pages);
      done.push(
        pages.length === 1 ? "1 page" : `${pages.length} pages as tabs`,
      );
    } catch (error) {
      failed.push(`the pages (${error.message})`);
    }
  for (const f of folders) {
    try {
      const p = place(f, home);
      if (!exists(p)) throw Error("not found");
      await exec("/usr/bin/open", [p]);
      done.push(path.basename(p) || p);
    } catch (error) {
      failed.push(`${f} (${error.message})`);
    }
  }
  return [
    done.length ? `Opened ${done.join(", ")}.` : "",
    failed.length ? `Didn't open ${failed.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const KINDS = {
  images: 'kMDItemContentTypeTree == "public.image"',
  videos: 'kMDItemContentTypeTree == "public.movie"',
  audio: 'kMDItemContentTypeTree == "public.audio"',
  pdfs: 'kMDItemContentTypeTree == "com.adobe.pdf"',
  documents:
    '(kMDItemContentTypeTree == "public.text" || kMDItemContentTypeTree == "public.composite-content" || kMDItemContentTypeTree == "com.adobe.pdf")',
};
// A Spotlight query for what he asked: never folders, then kind, time and name.
function fileQuery({ kind, within_hours, name } = {}) {
  const parts = ['kMDItemContentTypeTree != "public.folder"'];
  if (KINDS[kind]) parts.push(KINDS[kind]);
  const hours = Number(within_hours);
  if (Number.isFinite(hours) && hours > 0) {
    const s = Math.round(Math.min(hours, 24 * 366) * 3600);
    parts.push(
      `(kMDItemDateAdded >= $time.now(-${s}) || kMDItemFSCreationDate >= $time.now(-${s}))`,
    );
  }
  const clean = String(name || "")
    .replace(/["\\*]/g, "")
    .trim()
    .slice(0, 60);
  if (clean) parts.push(`kMDItemFSName == "*${clean}*"cd`);
  return parts.join(" && ");
}
function describe({ kind, within_hours, name }, folder) {
  const what =
    {
      images: "Images",
      videos: "Videos",
      audio: "Audio",
      pdfs: "PDFs",
      documents: "Documents",
    }[kind] || "Files";
  const hours = Number(within_hours);
  const when =
    Number.isFinite(hours) && hours > 0
      ? hours === 24
        ? ", last day"
        : hours % 24 === 0
          ? `, last ${hours / 24} days`
          : `, last ${hours} hours`
      : "";
  const clean = String(name || "")
    .replace(/[\\/:"*]/g, "")
    .trim()
    .slice(0, 30);
  return `${what}${clean ? ` named ${clean}` : ""} in ${path.basename(folder) || folder}${when}`;
}
// A Finder saved search (what File ▸ Find saves): Finder opens it as a search window over that folder.
function savedSearch(query, folder) {
  const x = (t) =>
    t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CompatibleVersion</key>
	<integer>1</integer>
	<key>RawQuery</key>
	<string>${x(query)}</string>
	<key>RawQueryDict</key>
	<dict>
		<key>FinderFilesOnly</key>
		<true/>
		<key>RawQuery</key>
		<string>${x(query)}</string>
		<key>SearchScopes</key>
		<array>
			<string>${x(folder)}</string>
		</array>
		<key>UserFilesOnly</key>
		<true/>
	</dict>
	<key>SearchCriteria</key>
	<dict>
		<key>CurrentFolderPath</key>
		<array>
			<string>${x(folder)}</string>
		</array>
		<key>FXScopeArrayOfPaths</key>
		<array>
			<string>${x(folder)}</string>
		</array>
	</dict>
</dict>
</plist>
`;
}

async function findFiles(
  args = {},
  {
    exec = run,
    exists = fs.existsSync,
    home,
    dir = path.join(os.tmpdir(), "Bob searches"),
    write = fs.writeFileSync,
    stat = fs.statSync,
  } = {},
) {
  let folder;
  try {
    folder = place(args.folder, home);
  } catch (error) {
    return `That folder isn't one I can search: ${error.message}.`;
  }
  if (!exists(folder))
    return `There's no ${args.folder || "Downloads"} folder.`;
  const query = fileQuery(args);
  const title = describe(args, folder);
  const found = (await exec("/usr/bin/mdfind", ["-onlyin", folder, query]))
    .split("\n")
    .filter(Boolean);
  if (!found.length)
    return `None: no ${title.charAt(0).toLowerCase() + title.slice(1)}.`;
  const when = (f) => {
    try {
      const s = stat(f);
      return Number(s.birthtimeMs || s.mtimeMs) || 0;
    } catch {
      return 0;
    }
  };
  const newest = found
    .map((f) => [f, when(f)])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([f]) => path.basename(f));
  let shown = "in Finder";
  try {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, title.replace(/[/:]/g, " ") + ".savedSearch");
    write(file, savedSearch(query, folder));
    await exec("/usr/bin/open", [file]);
  } catch {
    // Finder didn't take the search: show the newest in its folder instead.
    await exec("/usr/bin/open", ["-R", found[0]]).catch(() => {});
    shown = "in Finder (the newest selected)";
  }
  return `Showing ${found.length} ${found.length === 1 ? "file" : "files"} ${shown}: ${title}. Newest: ${newest.join(", ")}.`;
}

const MAC_TOOLS = { open_on_mac: openOnMac, find_files: findFiles };
async function runMac(name, args, options) {
  const fn = MAC_TOOLS[name];
  if (!fn) throw Error("Unknown tool");
  return fn(args || {}, options);
}

module.exports = {
  hisBrowser,
  openTool,
  filesTool,
  openOnMac,
  findFiles,
  fileQuery,
  savedSearch,
  place,
  runMac,
  MAC_TOOLS,
};
