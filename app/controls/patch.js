// Is the control still what it was in the picture the model chose it from? Two pictures of the same small area, as
// BGRA pixels. (Jon, 12/17: "It keeps pausing and saying the target changed." The pointer is drawn into every picture,
// so moving it onto a button looked like a new button; and many buttons light up under it.)

// How far the pointer reaches around its position, in picture pixels (arrow, hand or text cursor).
const REACH = { left: 16, top: 16, right: 26, bottom: 32 };
const under = (spots, x, y) =>
  spots.some(
    (p) =>
      x >= p.x - REACH.left &&
      x <= p.x + REACH.right &&
      y >= p.y - REACH.top &&
      y <= p.y + REACH.bottom,
  );

// The same picture, apart from small JPEG noise, a blinking caret, and the pointer where it was or is now.
function samePatch(old, now, width, spots = []) {
  if (!old.length || old.length !== now.length) return false;
  let different = 0;
  const limit = Math.min(320, Math.ceil((old.length / 4) * 0.003));
  for (let i = 0; i < old.length; i += 4) {
    if (
      Math.abs(old[i] - now[i]) +
        Math.abs(old[i + 1] - now[i + 1]) +
        Math.abs(old[i + 2] - now[i + 2]) <=
      84
    )
      continue;
    const p = i / 4;
    if (spots.length && under(spots, p % width, Math.floor(p / width)))
      continue;
    if (++different > limit) return false;
  }
  return true;
}

// The same shapes in the same places, whatever their color: a button that lit up still has its words and outline; a
// moved button, another label or something on top of it doesn't. [at] is where the click goes.
function sameShapes(old, now, width, at, spots = []) {
  if (!old.length || old.length !== now.length) return false;
  const height = old.length / 4 / width;
  const gray = (b) => {
    const out = new Uint8Array(b.length / 4);
    for (let i = 0; i < out.length; i++)
      out[i] = (b[i * 4] + b[i * 4 + 1] * 2 + b[i * 4 + 2]) / 4;
    return out;
  };
  const edges = (b) => {
    const g = gray(b);
    const out = new Uint8Array(g.length);
    for (let y = 0; y < height - 1; y++)
      for (let x = 0; x < width - 1; x++) {
        const i = y * width + x;
        if (
          Math.abs(g[i] - g[i + 1]) > 32 ||
          Math.abs(g[i] - g[i + width]) > 32
        )
          out[i] = 1;
      }
    return out;
  };
  const before = edges(old);
  const after = edges(now);
  const near = (i) =>
    after[i] ||
    after[i - 1] ||
    after[i + 1] ||
    after[i - width] ||
    after[i + width];
  const all = { was: 0, is: 0 };
  const close = { was: 0, is: 0 };
  for (let i = 0; i < before.length; i++) {
    if (!before[i]) continue;
    const x = i % width;
    const y = Math.floor(i / width);
    if (under(spots, x, y)) continue;
    const kept = near(i) ? 1 : 0;
    all.was++;
    all.is += kept;
    if (Math.abs(x - at.x) <= 70 && Math.abs(y - at.y) <= 20) {
      close.was++;
      close.is += kept;
    }
  }
  // Nothing drawn there to recognize it by.
  if (all.was < 40) return false;
  return (
    all.is >= all.was * 0.85 && (close.was < 20 || close.is >= close.was * 0.85)
  );
}

module.exports = { samePatch, sameShapes };
