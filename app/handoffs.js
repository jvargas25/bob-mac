// Jobs that reach this Mac from outside: from Bob on his phone, on his word, and since 12/27 from his own agents ("any agent
// here should be able to hand off a task to any active node either mac or phone"). What decides whether one opens here.

// An agent's job opens a conversation nobody here asked for, so only in front of him: the keyboard or mouse used this
// recently (s), and never into a conversation he's having.
const AT_IT = 5 * 60;

// Why a job can't be taken now, in words for whoever handed it over; "" when it can.
function whyNot({ agent, locked, voiceOff, talking, idle = 0 }) {
  if (locked) return "his Mac is locked";
  if (voiceOff) return "voice is off in Bob on his Mac";
  if (!agent) return "";
  if (talking) return "he’s talking with Bob on his Mac already";
  if (idle > AT_IT) return "he isn’t at his Mac right now";
  return "";
}

// Says every minute whether he's at this Mac: how long the keyboard and mouse have rested, whether it's locked, whether he's
// talking with Bob. Nothing of what he does, and once he's been away a while, nothing at all until he's back.
function sayWhetherHere(link, state, { every = 60_000 } = {}) {
  let away = false;
  const tell = () => {
    const now = state();
    // A long talk without touching anything is still being here.
    const gone = now.locked || (now.idle > 2 * AT_IT && !now.talking);
    if (gone && away) return;
    away = gone;
    link.presence({
      idle_s: Math.round(now.idle),
      locked: now.locked,
      talking: now.talking,
    });
  };
  tell();
  const timer = setInterval(tell, every);
  timer.unref?.();
  // now(): when a conversation ends, the dashboard hears it at once. Until then, what his phone overhears may be Bob, out loud.
  return Object.assign(() => clearInterval(timer), { now: tell });
}

module.exports = { whyNot, sayWhetherHere };
