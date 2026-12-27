const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { MacFiles, worked } = require("../app/mac-files");

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bob-home-"));
  for (const f of ["Downloads", "Documents", "Desktop"])
    fs.mkdirSync(path.join(dir, f));
  const put = (rel, text = "x".repeat(2000), age = 0) => {
    const full = path.join(dir, rel);
    fs.writeFileSync(full, text);
    if (age)
      fs.utimesSync(full, Date.now() / 1000 - age, Date.now() / 1000 - age);
    return full;
  };
  const asked = [];
  const ran = [];
  const files = (extra = {}) =>
    new MacFiles({
      home: dir,
      confirm: async (what) => (asked.push(what), true),
      exec: async (...a) => ran.push(a),
      ...extra,
    });
  const has = (rel) => fs.existsSync(path.join(dir, rel));
  return { dir, put, asked, ran, files, has };
}

test("Jon's PDF: downloaded, found by part of its name, moved with his OK, and checked", async () => {
  const h = home();
  h.put("Downloads/Old notes.txt", "old", 86400);
  // Still arriving, then whole.
  h.put("Downloads/Invoice-XAUMCTVN-0001.pdf.crdownload", "half");
  let turns = 0;
  const f = h.files({
    wait: async () => {
      if (++turns !== 2) return;
      fs.rmSync(
        path.join(h.dir, "Downloads/Invoice-XAUMCTVN-0001.pdf.crdownload"),
      );
      h.put("Downloads/Invoice-XAUMCTVN-0001.pdf");
    },
  });
  assert.match(
    await f.run({ action: "wait_download" }),
    /^Downloaded: Invoice-XAUMCTVN-0001\.pdf \(2 KB\) is in Downloads\./,
  );
  const said = await f.run({
    action: "move",
    file: "invoice-xaumctvn",
    to: "Documents",
  });
  assert.match(
    said,
    /^Moved, and checked: Documents\/Invoice-XAUMCTVN-0001\.pdf is there/,
  );
  assert.deepEqual(h.asked, [
    "Invoice-XAUMCTVN-0001.pdf\nDownloads → Documents",
  ]);
  assert.ok(h.has("Documents/Invoice-XAUMCTVN-0001.pdf"));
  assert.ok(!h.has("Downloads/Invoice-XAUMCTVN-0001.pdf"));
});

test("he says no, or the name is taken: nothing changes", async () => {
  const h = home();
  h.put("Downloads/a.pdf");
  assert.match(
    await h
      .files({ confirm: async () => false })
      .run({ action: "move", file: "a.pdf", to: "Documents" }),
    /didn't allow it/,
  );
  assert.ok(h.has("Downloads/a.pdf"));
  h.put("Documents/a.pdf", "his other one");
  assert.match(
    await h.files().run({ action: "move", file: "a.pdf", to: "Documents" }),
    /already there, and nothing is ever replaced/,
  );
  assert.equal(h.asked.length, 0);
  assert.equal(
    fs.readFileSync(path.join(h.dir, "Documents/a.pdf"), "utf8"),
    "his other one",
  );
  // It appears while the question is open.
  h.put("Downloads/b.pdf");
  const late = h.files({
    confirm: async () => (h.put("Documents/b.pdf", "new"), true),
  });
  assert.match(
    await late.run({ action: "move", file: "b.pdf", to: "Documents" }),
    /appeared meanwhile/,
  );
  assert.ok(h.has("Downloads/b.pdf"));
});

test("copy, rename, new folder, list, open and show", async () => {
  const h = home();
  const f = h.files();
  h.put("Downloads/scan.pdf");
  assert.match(
    await f.run({ action: "copy", file: "scan.pdf", to: "Desktop" }),
    /^Copied, and checked: Desktop\/scan\.pdf/,
  );
  assert.equal(h.asked.length, 0, "a copy changes nothing of his");
  assert.match(
    await f.run({ action: "rename", file: "scan", name: "Lease 2027" }),
    /Renamed, and checked: Downloads\/Lease 2027\.pdf/,
  );
  assert.deepEqual(h.asked, ["scan.pdf\n→ Lease 2027.pdf"]);
  assert.match(
    await f.run({ action: "new_folder", to: "~/Documents/Taxes" }),
    /Made the folder Documents\/Taxes/,
  );
  assert.match(
    await f.run({
      action: "move",
      file: "~/Downloads/Lease 2027.pdf",
      to: "~/Documents/Taxes",
    }),
    /Moved, and checked/,
  );
  assert.match(
    await f.run({ action: "list", folder: "~/Documents/Taxes" }),
    /1 in Documents\/Taxes, newest first:\nLease 2027\.pdf \(2 KB, just now\)/,
  );
  await f.run({ action: "open", file: "scan.pdf", folder: "Desktop" });
  await f.run({ action: "show", file: "~/Documents/Taxes/Lease 2027.pdf" });
  assert.deepEqual(h.ran, [
    ["/usr/bin/open", [path.join(h.dir, "Desktop/scan.pdf")]],
    [
      "/usr/bin/open",
      ["-R", path.join(h.dir, "Documents/Taxes/Lease 2027.pdf")],
    ],
  ]);
});

test("what can't be done is said plainly: no such file or folder, outside home, no access, nothing downloading", async () => {
  const h = home();
  const f = h.files();
  h.put("Downloads/x.pdf");
  assert.match(
    await f.run({ action: "move", file: "nope.pdf", to: "Documents" }),
    /no file called “nope\.pdf” in Downloads, Desktop, Documents/,
  );
  assert.match(
    await f.run({ action: "move", file: "x.pdf", to: "~/Documents/Missing" }),
    /no folder Documents\/Missing/,
  );
  assert.match(
    await f.run({ action: "move", file: "/etc/passwd", to: "Documents" }),
    /only folders in his home folder/,
  );
  assert.match(
    await f.run({ action: "move", file: "x.pdf", to: "/etc" }),
    /only folders in his home folder/,
  );
  assert.match(
    await f.run({ action: "erase", file: "x.pdf" }),
    /files does list/,
  );
  let t = 0;
  const later = h.files({
    now: () => Date.now() + 3_600_000 + (t += 9_000),
    wait: async () => {},
  });
  assert.match(
    await later.run({ action: "wait_download" }),
    /the download didn't start/,
  );
  // macOS holding Downloads back from the app.
  const real = fs.promises.readdir;
  fs.promises.readdir = async () => {
    throw Object.assign(Error("EPERM: operation not permitted"), {
      code: "EPERM",
    });
  };
  try {
    assert.match(
      await f.run({ action: "move", file: "x.pdf", to: "Documents" }),
      /macOS isn't letting Bob into Downloads.*Files and Folders/,
    );
  } finally {
    fs.promises.readdir = real;
  }
  assert.ok(h.has("Downloads/x.pdf"));
});

test("several with the same name: the newest, and the others are named", async () => {
  const h = home();
  h.put("Downloads/Invoice 1.pdf");
  await new Promise((r) => setTimeout(r, 30));
  h.put("Downloads/Invoice 2.pdf");
  const said = await h
    .files()
    .run({ action: "move", file: "invoice", to: "Documents" });
  assert.match(
    said,
    /Documents\/Invoice 2\.pdf is there.*Others with a similar name: Invoice 1\.pdf/,
  );
});

test("downloaded, put away and renamed in one call: only the file this job downloaded, with his OK first", async () => {
  const h = home();
  h.put("Downloads/Other.pdf", "x".repeat(900));
  await new Promise((r) => setTimeout(r, 30));
  const f = h.files({ wait: async () => {} });
  const args = {
    action: "wait_download",
    to: "Documents/Taxes",
    name: "June",
  };
  const job = { since: Date.now() - 10 };
  h.put("Downloads/Savings-2025-Jun.pdf");
  assert.match(
    await f.run(args, null, job),
    /no folder Documents\/Taxes.*make_folder/,
  );
  // His no leaves nothing behind, not even the folder.
  const no = h.files({ wait: async () => {}, confirm: async () => false });
  assert.match(
    await no.run({ ...args, make_folder: true }, null, job),
    /didn't allow it/,
  );
  assert.ok(!h.has("Documents/Taxes"));
  const said = await f.run({ ...args, make_folder: true }, null, job);
  assert.match(said, /^Moved, and checked: Documents\/Taxes\/June\.pdf/);
  assert.equal(worked(args, said), true);
  assert.deepEqual(h.asked, [
    "Savings-2025-Jun.pdf\nDownloads → Documents/Taxes\nas June.pdf",
  ]);
  assert.ok(h.has("Downloads/Other.pdf"), "the older one stays");
  // Two arrived: it says so instead of guessing.
  h.put("Downloads/a.pdf");
  h.put("Downloads/b.pdf");
  const both = { action: "wait_download", to: "Documents" };
  const told = await f.run(both, null, job);
  assert.match(told, /^Downloaded: .*Nothing was moved: several arrived/);
  assert.equal(worked(both, told), false, "so he can't say it's done");
  assert.equal(worked({ action: "wait_download" }, told), true);
  assert.ok(h.has("Downloads/a.pdf") && h.has("Downloads/b.pdf"));
});
