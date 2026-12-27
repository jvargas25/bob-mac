const { setTimeout: wait } = require("node:timers/promises");
const { controlMap, hints, hit, pointTarget, findLabel } = require("./map");
const { cost, needsHand } = require("./cost");

const uncertain =
  "No visible change. Inspect the next image. Do not repeat this input or assume it worked.";
const uncertainClick =
  "No visible change near the click. Inspect the new image for effects elsewhere. Do not repeat the click or assume it worked.";
const changed =
  "The screen changed. Check the result in the new image before continuing.";
const elsewhere =
  "The words didn't show up where you clicked. Look at where they went before doing anything else.";
const safeKey =
  /^(?:tab|shift\+tab|escape|left|right|up|down|home|end|pageup|pagedown|primary\+[lfta=\-1-9]|ctrl\+(?:shift\+)?tab)$/i;

// A model cannot grant itself permission with a "confirmed" flag or a reply.
// Unknown targets get the same review as explicitly sensitive ones.
function centerButton(step, item) {
  return (
    step.action === "click" &&
    item?.role === "button" &&
    Math.abs(step.x - item.x) <= 1 &&
    Math.abs(step.y - item.y) <= 1
  );
}
function needsReview(step) {
  // A control's name comes from the active app and cannot establish intent.
  if (step.action.includes("click")) return true;
  if (step.action === "press") return !safeKey.test(step.text);
  return ["record", "copy_region", "type"].includes(step.action);
}
const mutates = (s) =>
  s.action.includes("click") ||
  ["type", "press", "scroll", "open"].includes(s.action);
function signature({ action, x, y, dy, text }, item) {
  if (action.includes("click")) {
    if (!item) {
      return Number.isFinite(x) && Number.isFinite(y)
        ? { action, x, y }
        : JSON.stringify([action]);
    }
    return JSON.stringify([action, item.target.window, item.target.control.id]);
  }
  if (action === "scroll") return JSON.stringify([action, dy]);
  return JSON.stringify([action, text]);
}
function repeats(attempt, retry) {
  if (!retry || typeof retry !== "object" || typeof attempt !== "object")
    return attempt === retry;
  return (
    attempt.action === retry.action &&
    Math.abs(attempt.x - retry.x) < 5 &&
    Math.abs(attempt.y - retry.y) < 5
  );
}
const stale = () => {
  throw Error("Paused · The target changed. Ask again.");
};

class Guard {
  constructor({
    access,
    bounds,
    read,
    approve,
    patchMatches,
    sameSpot = null,
    samePage = null,
    sameNear = null,
    recolored = null,
    showLabel,
    delay = wait,
    reviewMode = () => "all",
    trusted = () => false,
    vouch = null,
    pointAt = null,
    flourish = null,
    front = () => null,
    pointer = () => null,
  }) {
    Object.assign(this, {
      access,
      bounds,
      read,
      approve,
      patchMatches,
      sameSpot,
      samePage,
      sameNear,
      recolored,
      showLabel,
      delay,
      reviewMode,
      trusted,
      vouch,
      // Bob's own cursor (app/bob-cursor.js): goes to the place first; and how long his click's ring is still in the pictures.
      pointAt,
      flourish,
      front,
      pointer,
    });
    this.reset();
  }
  asks(step, item, kind) {
    // A numbered selection is chosen locally from a badge, so it always gets
    // the preview and one-time approval promised in SECURITY.md.
    // Not for Bob, who was told not to ask at all (app/options.js askMode).
    if (item?.number != null && !this.trusted()) return true;
    const mode = this.reviewMode();
    if (mode === "never") return false;
    // Ask when a mistake would pay, send, delete, move or record something.
    if (mode === "matters") return !!kind;
    if (mode === "clicks") return step.action.includes("click");
    return true;
  }
  reset(keepAccess = false) {
    this.controller?.abort();
    this.controller = new AbortController();
    // A numbered selection spans two commands and needs the original AX references.
    if (!keepAccess) this.access.close();
    this.observation = this.retry = this.cached = this.attempt = null;
    this.chosen = this.into = this.hover = null;
    this.turns = 0;
    this.restless = false;
    this.unverified = false;
    this.unverifiedClick = false;
    // Words typed for one request must never appear in a question about another.
    this.typed = null;
    this.typedBefore = false;
  }
  get signal() {
    return this.controller.signal;
  }
  // Remember what Opensky typed and in which window, so “Send” can show the
  // exact words. A window that can't be identified leaves them out. So does
  // typing twice, because the last words may be only part of the message.
  wrote(text) {
    const app = this.front();
    const again = this.typedBefore;
    this.typedBefore = true;
    this.typed = null;
    if (!app || again) return;
    if (!this.observation?.map) this.map().catch(() => {});
    this.typed = {
      app: app.id,
      window: this.looked,
      text,
      at: performance.now(),
    };
  }
  // Look again right before the question. The person may have moved to another
  // window of the same app since the last screen was read.
  async written(app, item) {
    const last = this.typed;
    if (!last || !app || last.app !== app.id) return "";
    if (performance.now() - last.at >= 3e5) return "";
    return (await this.inWindow(await last.window, item)) ? last.text : "";
  }
  async inWindow(window, item) {
    if (!window) return false;
    if (item)
      return (
        item.target.window === window &&
        !!(await this.access.run("matches", item.target))
      );
    await this.map();
    return (await this.looked) === window;
  }
  map() {
    const bounds = this.bounds();
    const snapshot = bounds
      ? this.access.run("snapshot")
      : Promise.resolve(null);
    this.looked = snapshot.then(
      (s) => s?.window || "",
      () => "",
    );
    return snapshot.then((s) => (bounds ? controlMap(s, bounds) : []));
  }
  // Bind the review to the exact control shown, even when several have
  // the same name. Never replace it with a new snapshot at this position.
  async select(item) {
    const { signal } = this;
    if (!(await this.access.run("matches", item.target))) stale();
    signal.throwIfAborted();
    const frame = await this.read();
    signal.throwIfAborted();
    if (!frame || hit([item], item.x, item.y) !== item) stale();
    this.observation = { frame, map: [item] };
  }
  async point(text, language) {
    const target = pointTarget(text, language);
    if (!target) return false;
    const { signal } = this;
    const item = findLabel(await this.map(), target);
    if (
      !item ||
      signal.aborted ||
      !(await this.access.run("matches", item.target)) ||
      signal.aborted
    )
      return false;
    this.showLabel({
      action: "label",
      text: target.label,
      x: item.x,
      y: item.y,
    });
    return true;
  }
  // Start a read only for a command, never for idle live video. Without
  // permission to share labels, model inference starts without waiting for it.
  // Every picture has the pointer drawn in. Where it was and where it is now don't count as changes, unless it hasn't
  // moved (then both pictures show it alike).
  pointers(was) {
    const now = this.pointer();
    const between = (a, b) =>
      !a && !b
        ? []
        : a && b && Math.abs(a.x - b.x) < 3 && Math.abs(a.y - b.y) < 3
          ? []
          : [a, b].filter(Boolean);
    return [
      ...(was && now ? between(was, now) : []),
      // Bob's own cursor is drawn there too, and may be somewhere else.
      ...between(was?.bob, now?.bob),
    ];
  }
  async observe(frame, share = false, size) {
    if (!frame) {
      this.observation = null;
      this.access.close();
      return "";
    }
    const current = (this.observation = {
      frame,
      map: this.map(),
      at: this.pointer(),
    });
    // The picture the model chooses its next steps from.
    this.chosen = current;
    if (!share) return "";
    const controls = await current.map;
    return this.observation === current ? hints(controls, size) : "";
  }
  // Several steps can come at once, all chosen from one picture. When an earlier one changed the page, a later click
  // must still land on what was there when it was chosen. (12/21: the third click of a batch hit the new page blind.) And
  // when something opened meanwhile, suggestions under what he typed, he deals with that first, not with Save.
  // typed: the fields he typed in since that picture, as places on the screen. near: the steps before it changed nothing
  // here (they opened a tab beside this one). What moves then is the page itself, pictures coming in: it has to look the
  // same right where he clicks, no more.
  async stillThere(step, again = false, typed = [], near = false) {
    const { chosen, signal } = this;
    if (!chosen || step.x == null) return true;
    // The click itself needs the list of controls next (before, below): asked for now, it's there by then.
    if (this.observation && !this.observation.map) {
      this.observation.map = this.map();
      this.observation.map.catch(() => {});
    }
    const now = await this.read();
    signal.throwIfAborted();
    const looks = this.patchMatches(chosen.frame, now, step, {
      pointers: this.pointers(chosen.at),
      shapes: again ? "again" : "close",
    });
    const turned = !near && this.turnedOver(chosen.frame, now, typed);
    if (looks && !turned) return true;
    // It looks different there (words he typed in the field beside it, or the page went dark), but the app itself says this
    // is the same control: the only one with these words, in the same place. Never on another page, where the same "Add to
    // cart" can belong to something else, and never under a list that opened.
    if (again || !this.samePage) return false;
    if (turned && !this.recolored?.(chosen.frame, now)) return false;
    const items = (await chosen.map) || [];
    signal.throwIfAborted();
    const was = hit(items, step.x, step.y);
    if (!was || items.filter((c) => c.name === was.name).length > 1)
      return false;
    const item = hit(await this.map(), step.x, step.y);
    signal.throwIfAborted();
    if (
      item?.target.control.id !== was.target.control.id ||
      item.target.window !== was.target.window ||
      item.name !== was.name ||
      Math.abs(item.x - was.x) > 3 ||
      Math.abs(item.y - was.y) > 3
    )
      return false;
    await this.select(item);
    return true;
  }
  // Where Tab goes from this field, by the list the app gave (in its own order).
  async fieldAfter(item) {
    const items = (await this.chosen?.map) || [];
    const at = items.findIndex(
      (c) => c.target.control.id === item.target.control.id,
    );
    const next = at < 0 ? null : items[at + 1];
    return ["field", "list"].includes(next?.role) ? next : null;
  }
  // The page is another one than in the picture he chose from: he looks again. Not on a screen that never rests, a film
  // playing (app/main.js calmed says so), and never more than twice in a row.
  turnedOver(frame, now, typed) {
    if (!this.samePage || this.restless) return false;
    this.turns = this.samePage(frame, now, typed) ? 0 : this.turns + 1;
    return this.turns > 0 && this.turns < 3;
  }
  async only(item, observation) {
    if (!this.sameNear || !item || String(item.name || "").length < 3)
      return false;
    const items = (await observation?.map) || [];
    return (
      items.filter((c) => c.name === item.name).length === 1 &&
      !!(await this.access.run("matches", item.target))
    );
  }
  // It took longer than after() waits, but the screen did change: what was done worked.
  progressed() {
    this.retry = this.cached = null;
    this.unverified = this.unverifiedClick = false;
  }
  takeFrame() {
    const cached = this.cached;
    this.cached = null;
    return cached && performance.now() - cached.at < 180 ? cached.frame : null;
  }
  // page: keys go wherever the cursor is, so for the quick engine the page itself must still be the one they were chosen
  // for. "skip" for an Enter right after his words: a list of suggestions may open under them.
  async before(step, check, { requireReview = false, page } = {}) {
    const { signal, observation } = this;
    this.cached = null;
    signal.throwIfAborted();
    if (this.unverified && !observation?.map && mutates(step))
      throw Error("Paused · Waiting for a new screen.");
    const click = step.action.includes("click");
    const item =
      click && step.x != null && observation
        ? hit(await (observation.map ??= this.map()), step.x, step.y)
        : null;
    signal.throwIfAborted();
    if (mutates(step)) {
      this.attempt = signature(step, item);
      if (repeats(this.attempt, this.retry))
        throw Error("Paused · That action had no visible effect.");
    }
    const review = needsReview(step, item);
    if (!click && !review && page !== "check") return {};
    await check();
    const frame = observation?.frame ?? (await this.read());
    const at = observation?.at ?? this.pointer();
    let asked = false;
    signal.throwIfAborted();
    if (!frame) stale();
    if (!observation && !this.observation)
      this.observation = { frame, map: null, at };
    // A saved sequence can outlive the connection for which someone
    // reduced model prompts. Always review its sensitive steps.
    const app = review ? this.front() : null;
    const kind = review ? cost(step, { item, app }) : null;
    if (
      review &&
      ((requireReview && !this.trusted()) || this.asks(step, item, kind))
    ) {
      asked = true;
      const typed = this.typed;
      const words = await this.written(app, item);
      signal.throwIfAborted();
      const proposal = {
        step,
        item,
        frame,
        signal,
        kind,
        app,
        words,
        hand: needsHand(step, kind, item),
      };
      if (!(await this.approve(proposal))) throw Error("Action cancelled");
      signal.throwIfAborted();
      await this.delay(85);
      signal.throwIfAborted();
      await check(true);
      // The question was about this app. Never answer it in another one.
      if (app && this.front()?.id !== app.id) stale();
      // It also quoted words from one window, so the key must go to that one.
      if (words && !(await this.inWindow(await typed.window, item))) stale();
      signal.throwIfAborted();
    }
    // Nobody is asked, but his own words have to lead to anything that sends, pays or deletes: a page can't.
    else if (kind && kind !== "unknown" && this.vouch) {
      const ok = await this.vouch({ step, item, kind });
      signal.throwIfAborted();
      if (!ok) throw Error("Paused · He didn’t ask for that.");
      await check();
    }
    // A target must still look as it did in the proposal after confirmation.
    // This also protects unlabelled controls and apps with no accessibility API.
    if (click || asked || page !== "skip") {
      const now = await this.read();
      signal.throwIfAborted();
      // A button that only changed color is still that button, except after a question: then it must look the same.
      const same = { pointers: this.pointers(at), shapes: !asked };
      const ok =
        !click && !asked && page && this.samePage
          ? !this.turnedOver(frame, now)
          : this.patchMatches(frame, now, step, same);
      if (!ok) stale();
      // The button looks the same, but the page around it is another one: the list was sorted, the results came in.
      // But a page can go on changing by itself, an ad, pictures still coming in (12/27: a dozen clicks on Amazon's tabs and
      // links were thrown away for that): then it's enough that it's the same around the button, or that the app says it's
      // the very same control and there's only one with this name.
      if (
        click &&
        page &&
        !asked &&
        !this.sameNear?.(frame, now, step) &&
        !(await this.only(item, observation)) &&
        this.turnedOver(frame, now)
      )
        stale();
    }
    await check();
    if (click && step.x != null && this.pointAt) {
      // At the middle of the control when it's known: that's the spot the app is asked about, and his arrow leaves it free.
      const seen = await this.pointAt(item ?? step);
      signal.throwIfAborted();
      await check();
      // His cursor stands on it now. How it looks with that on it, for a tick that appears under it (ticked).
      if (seen) {
        this.hover = { frame: await this.read(), at: this.pointer() };
        signal.throwIfAborted();
      }
    }
    if (!item) return { frame, at };
    if (centerButton(step, item)) {
      // Native activation can await a slow app. Preserve takeover while it runs.
      let paused;
      const poll = setInterval(
        () =>
          Promise.resolve()
            .then(() => check())
            .catch((error) => {
              if (!signal.aborted && !paused) {
                paused = error;
                this.access.close();
              }
            }),
        35,
      );
      let ok;
      try {
        ok = await this.access.run("press", { ...item.target, check });
      } finally {
        clearInterval(poll);
      }
      if (paused) throw paused;
      signal.throwIfAborted();
      // A timed-out activation may have succeeded. Never send a second click.
      if (!ok)
        throw Error(
          "Paused · Couldn’t confirm this button. No second click was sent.",
        );
      return { pressed: true, item };
    }
    return { frame, at, target: item.target, item };
  }
  // The pointer is on it now, so it may have lit up.
  async recheck({ target, frame, at }, step) {
    const { signal } = this;
    if (target && !(await this.access.run("matches", target))) stale();
    signal.throwIfAborted();
    const now = await this.read();
    signal.throwIfAborted();
    const same = { pointers: this.pointers(at), shapes: true };
    if (!this.patchMatches(frame, now, step, same)) stale();
    this.hover = { frame: now, at: this.pointer() };
  }
  // The pointer is on what he clicked, in both pictures: a tick it half covers still shows.
  ticked(frame, step) {
    const { hover } = this;
    return (
      !!hover &&
      !this.flourish?.() &&
      !!this.sameSpot &&
      !this.pointers(hover.at).length &&
      !this.sameSpot(hover.frame, frame, step)
    );
  }
  // Nothing else is going on: the next keys go to what's there now.
  async settled() {
    const { signal } = this;
    const frame = await this.read();
    signal.throwIfAborted();
    if (frame) this.observation = { frame, map: null, at: this.pointer() };
  }
  // patience: how much longer to wait for something to show when more steps depend on it. typing: words come next. A click
  // into a field that already had the cursor changes nothing; then the words themselves must show up there.
  async after(step, more, { patience = 0, typing = false } = {}) {
    if (!mutates(step)) return "";
    // Any other input can send the words or open another conversation.
    if (!["type", "scroll"].includes(step.action)) this.typed = null;
    const { signal, observation } = this;
    if (!observation) return "";
    const next = async () => {
      signal.throwIfAborted();
      const frame = await this.read();
      signal.throwIfAborted();
      if (!frame) throw Error("No current screen. Paused.");
      return frame;
    };
    const local =
      step.action.includes("click") &&
      Number.isFinite(step.x) &&
      Number.isFinite(step.y);
    const unchanged = (frame) =>
      frame === observation.frame ||
      (local &&
        this.patchMatches(observation.frame, frame, step, {
          pointers: this.pointers(observation.at),
        }) &&
        !this.ticked(frame, step));
    let frame = await next();
    let same = unchanged(frame);
    for (let waited = 0; same && waited <= patience; waited += 120) {
      await this.delay(120);
      frame = await next();
      same = unchanged(frame);
    }
    // The ring of his own click hid whether a tick appeared under it.
    const ringing = same ? this.flourish?.() : 0;
    if (ringing) {
      await this.delay(ringing);
      frame = await next();
      same = unchanged(frame);
    }
    const { into } = this;
    this.into = this.hover = null;
    let missed = false;
    if (into && step.action === "type" && !same)
      missed = same = this.patchMatches(observation.frame, frame, into, {
        pointers: this.pointers(observation.at),
      });
    if (same && typing && local) {
      this.into = step;
      this.unverified = this.unverifiedClick = false;
      this.retry = this.attempt;
      this.cached = { frame, at: performance.now() };
      this.observation = { frame, map: null, at: this.pointer() };
      return "";
    }
    this.unverified = same;
    this.unverifiedClick = same && local;
    this.retry = this.unverified ? this.attempt : null;
    this.cached = { frame, at: performance.now() };
    // Another complete call can arrive in this same model response.
    // Keep its baseline, but never reuse the previous control identities.
    this.observation = { frame, map: null, at: this.pointer() };
    return this.unverified
      ? (missed ? elsewhere : local ? uncertainClick : uncertain) +
          (more ? " Remaining actions were skipped." : "")
      : changed;
  }
}
module.exports = { Guard, needsReview, mutates };
