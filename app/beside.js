// Jon and Bob on one Mac at the same time (Jon, 12/27: "when I use Skydive, my own interactions never interfere"). Most of Bob's
// clicks go to the button itself and never use the pointer. So where the pointer is matters only while Bob has borrowed it:
// from putting it on a place to clicking there. Jon's typing and clicks still count, since keys go to whatever is in front.
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= 2;

// Once his hand has left the mouse alone for a moment, or it's been long enough: where the pointer is then.
async function rested(
  cursor,
  { delay, step = 40, still = 120, most = 1500 } = {},
) {
  let at = await cursor();
  for (let quiet = 0, all = 0; quiet < still && all < most; all += step) {
    await delay(step);
    const now = await cursor();
    quiet = near(at, now) ? quiet + step : 0;
    at = now;
  }
  return at;
}

// Borrow the pointer for one click: put it there and see that it stayed. If he moved it just then, wait for his hand and put it
// there again. put: moves it and waits until it has arrived. stayed: throws when it isn't there any more. there: it's there now.
async function borrow({ put, stayed, wait, there = false, tries = 4 }) {
  for (let i = 1; ; i++) {
    if (i > 1 || !there) await put();
    try {
      return await stayed();
    } catch (error) {
      if (error.his !== "the pointer moved" || i >= tries) throw error;
      await wait();
    }
  }
}
module.exports = { rested, borrow, near };
