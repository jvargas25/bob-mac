// Escape stops Bob, and Bob presses Escape too, to close a menu. macOS hands his key on a moment after he sent it, so taking the
// shortcut back at once caught his own Escape, and that ended the conversation (12/27). It stays free until his key is through.
const THROUGH = 400;

class OwnEscape {
  constructor({
    watched,
    free,
    again,
    now = () => performance.now(),
    after = setTimeout,
    forget = clearTimeout,
  }) {
    Object.assign(this, { watched, free, again, now, after, forget });
    this.at = -Infinity;
  }
  // Is an Escape that arrives now his own?
  get fresh() {
    return this.now() - this.at < THROUGH;
  }
  // send: presses the keys.
  async around(keys, send) {
    if (String(keys).trim().toLowerCase() !== "escape") return send();
    const watched = this.fresh || this.watched();
    if (watched) this.free();
    this.at = this.now();
    try {
      return await send();
    } finally {
      this.at = this.now();
      this.forget(this.timer);
      if (watched) this.timer = this.after(() => this.again(), THROUGH + 20);
    }
  }
}
module.exports = { OwnEscape, THROUGH };
