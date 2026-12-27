// The first click on an app that isn't in front only brings it there, on a Mac. (Jon, 12/27: "My first click only brought that app
// forward, and I initially reported it done.") So Bob brings it there first, and then his click does what it's for.
//
// over(place): the app whose window is there, {id}, or null when it isn't known or a menu is in the way (it would close).
// front(): the app in front, {id}. open(id): brings an app to the front. True when it was needed.
async function bringForward(place, { over, front, open, delay }) {
  const was = front();
  const owner = was && over(place);
  if (!owner?.id || owner.id === was.id) return false;
  await open(owner.id);
  for (let i = 0; i < 24 && front()?.id !== owner.id; i++) await delay(25);
  // Its window takes a moment to be drawn in front.
  await delay(60);
  return true;
}
module.exports = { bringForward };
