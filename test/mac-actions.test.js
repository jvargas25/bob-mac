const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  hisBrowser,
  openOnMac,
  findFiles,
  fileQuery,
  place,
  savedSearch,
} = require("../app/mac-actions");

const HOME = "/Users/alex";
const recorder = (answers = {}) => {
  const ran = [];
  const exec = async (file, args) => {
    ran.push([file, ...args]);
    const a = answers[path.basename(file)];
    if (a instanceof Error) throw a;
    return a ?? "";
  };
  return { ran, exec };
};

test("apps, pages as tabs and folders open at once; anything else is refused", async () => {
  const { ran, exec } = recorder();
  const said = await openOnMac(
    {
      apps: ["Finder", "-rf /"],
      urls: [
        "amazon.com/s?k=flip+flops",
        "https://www.walmart.com/search?q=flip+flops",
        "file:///etc/passwd",
        "javascript:alert(1)",
      ],
      folders: ["Downloads", "~/Documents/Taxes", "/etc", "../../etc"],
    },
    { exec, exists: () => true, home: HOME },
  );
  assert.deepEqual(ran, [
    ["/usr/bin/open", "-a", "Finder"],
    [
      "/usr/bin/open",
      "https://amazon.com/s?k=flip+flops",
      "https://www.walmart.com/search?q=flip+flops",
    ],
    ["/usr/bin/open", "/Users/alex/Downloads"],
    ["/usr/bin/open", "/Users/alex/Documents/Taxes"],
  ]);
  assert.match(said, /^Opened Finder, 2 pages as tabs, Downloads, Taxes\./);
  assert.match(
    said,
    /Didn't open -rf \/ \(not an app name\); file:\/\/\/etc\/passwd \(not a web address\); javascript:alert\(1\) \(not a web address\); \/etc \(only folders in his home folder\); \.\.\/\.\.\/etc/,
  );
  assert.match(await openOnMac({}, { exec }), /Nothing to open/);
});

test("places are his usual folders or paths inside his home folder", () => {
  assert.equal(place("downloads", HOME), "/Users/alex/Downloads");
  assert.equal(place("~/Desktop/", HOME), "/Users/alex/Desktop");
  assert.equal(place(undefined, HOME), "/Users/alex/Downloads");
  assert.equal(place("home", HOME), "/Users/alex");
  assert.equal(place("Applications", HOME), "/Applications");
  assert.throws(() => place("/Users/robin", HOME), /home folder/);
  assert.throws(() => place("~/../robin", HOME), /home folder/);
});

test("a Spotlight query for what he asked", () => {
  assert.equal(
    fileQuery({ kind: "images", within_hours: 24 }),
    'kMDItemContentTypeTree != "public.folder" && kMDItemContentTypeTree == "public.image" && (kMDItemDateAdded >= $time.now(-86400) || kMDItemFSCreationDate >= $time.now(-86400))',
  );
  assert.equal(
    fileQuery({ name: 'tax"*\\\\ return' }),
    'kMDItemContentTypeTree != "public.folder" && kMDItemFSName == "*tax return*"cd',
  );
  assert.equal(
    fileQuery({ kind: "nonsense", within_hours: -3 }),
    'kMDItemContentTypeTree != "public.folder"',
  );
  const xml = savedSearch("a && b < c", "/Users/alex/Downloads");
  assert.match(xml, /<string>a &amp;&amp; b &lt; c<\/string>/);
  assert.match(
    xml,
    /<key>FXScopeArrayOfPaths<\/key>\s*<array>\s*<string>\/Users\/alex\/Downloads<\/string>/,
  );
});

test("photos from the last day in Downloads: a Finder search window, and what's there", async () => {
  const found =
    [
      "/Users/alex/Downloads/a.jpg",
      "/Users/alex/Downloads/b.png",
      "/Users/alex/Downloads/sub/c.heic",
    ].join("\n") + "\n";
  const { ran, exec } = recorder({ mdfind: found });
  const written = [];
  const times = { "a.jpg": 1, "b.png": 3, "c.heic": 2 };
  const said = await findFiles(
    { folder: "Downloads", kind: "images", within_hours: 24 },
    {
      exec,
      exists: () => true,
      home: HOME,
      dir: "/tmp/bob-test-searches",
      write: (file, xml) => written.push([file, xml]),
      stat: (f) => ({ birthtimeMs: times[path.basename(f)] }),
    },
  );
  assert.deepEqual(ran[0], [
    "/usr/bin/mdfind",
    "-onlyin",
    "/Users/alex/Downloads",
    fileQuery({ kind: "images", within_hours: 24 }),
  ]);
  assert.equal(
    written[0][0],
    "/tmp/bob-test-searches/Images in Downloads, last day.savedSearch",
  );
  assert.deepEqual(ran[1], ["/usr/bin/open", written[0][0]]);
  assert.equal(
    said,
    "Showing 3 files in Finder: Images in Downloads, last day. Newest: b.png, c.heic, a.jpg.",
  );
  const none = await findFiles(
    { kind: "videos", within_hours: 48 },
    { ...recorder({ mdfind: "" }), exists: () => true, home: HOME },
  );
  assert.equal(none, "None: no videos in Downloads, last 2 days.");
  assert.match(
    await findFiles({ folder: "/etc" }, { exec, home: HOME }),
    /isn't one I can search/,
  );
});

test("his browser is Comet when he has it, and pages go there; another only when he names it", async () => {
  assert.equal(hisBrowser({ exists: () => true }), "Comet");
  const standard = () => "Google Chrome.app";
  assert.equal(
    hisBrowser({ exists: () => false, standard }),
    "Google Chrome",
    "else the one macOS uses",
  );
  assert.equal(
    hisBrowser({ exists: () => false, standard: () => "-x; rm" }),
    "",
  );
  const open = async (args) => {
    const { ran, exec } = recorder();
    await openOnMac(args, { exec, browser: "Comet" });
    return ran.map((r) => r.slice(1));
  };
  assert.deepEqual(await open({ apps: ["my browser"] }), [["-a", "Comet"]]);
  assert.deepEqual(await open({ urls: ["amazon.com/s?k=socks"] }), [
    ["-a", "Comet", "https://amazon.com/s?k=socks"],
  ]);
  assert.deepEqual(
    await open({ apps: ["Google Chrome"], urls: ["example.com"] }),
    [
      ["-a", "Google Chrome"],
      ["-a", "Google Chrome", "https://example.com/"],
    ],
  );
});
