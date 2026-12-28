# Bob on the Mac

This is Jon's fork of [Opensky](https://github.com/saadkamal/opensky), the open-source Skydive. Opensky
already sees the screen, hears you and drives the Mac. This fork makes it Bob's front door at the desk, so
talking to it is talking to Bob: the same persona, voice and memory as Bob Face on the glasses, his notes, his
phone, his agents, and Bob for Chrome for the web.

## How it fits

- **The brain stays on the dashboard.** The app pairs once with Jon's Hermes Dashboard. Each voice session
  comes from the dashboard: Bob's card, voice and tools, plus this app's screen tool. The OpenAI key never
  reaches the Mac.
- **The screen tool runs here.** `desktop` is Opensky's own: real pointer and keys, its review before anything
  that sends, buys, deletes or agrees, Esc to stop.
- **Bob's other tools run on the dashboard.** Notes (`search_notes`, `read_note`), the phone, tasks and water,
  `browser` (Bob for Chrome, in Bob's own window), and `work_on`, which hands bigger jobs to the agents. Their
  answers come back over the dashboard's event stream, and Bob says each one at the next pause. Only answers to
  work this Mac handed off are spoken here; the glasses hear their own.
- **Bob talks back.** Opensky answers in text. With Bob, the session answers out loud: his voice plays in the
  bar, his words show there too, and he stops the moment you talk.

## Speed

- **Warm start:** showing the bar asks the dashboard for the next session, so it's ready when Jon speaks.
- **Answer quickly** (Preferences → Voice): Bob answers after Opensky's 270 ms pause instead of waiting for the end
  of a thought.
- **Instant commands:** with the local speech recognizer, a short phrase that is one of Opensky's own commands
  ("scroll down", "next tab", "zoom in") runs on the Mac at once and the voice model isn't asked; anything else
  waits at most 0.4 s for that check, then goes to Bob. The same recognizer hears yes or no for approvals.

## Astra works the screen

With **Astra works the screen** on (Preferences → Voice, or the offer the bar shows once Bob is paired), Bob keeps
talking and hands screen work to GPT-6.3 Astra through Opensky's ChatGPT connection (Jon's ChatGPT plan, through
the Codex CLI). Bob's session gets a `screen` tool instead of `desktop`: he says the whole task in words, Astra does
it with Opensky's own hands (the same guard and the same questions before anything that matters) and says what it
did, then Bob looks at the screen and tells Jon.

- Turning it on downloads ChatGPT's connector if it's missing and signs in with ChatGPT once, in the browser.
- Each conversation picks the newest Astra the account offers and its fastest tier (Ultrafast, else Priority),
  with low reasoning effort. One Astra starts alongside Bob's session, so the first task doesn't wait for it.
- Talking (or typing) stops Bob and Astra together. If Astra fails, Bob hears why; a missing sign-in brings the
  offer back next time the bar opens.

## "The target changed"

Before and after moving onto a button, Opensky checks that it still looks as it did in the picture the model chose it
from. The pointer is drawn into every picture, so its arrival could look like a new button, and many buttons light up
under it: Bob stopped for that 4 times in one session on 12/17. `app/controls/patch.js` leaves out the pointer's old and
new places and accepts a button that only changed color (same words and outline, same place). Another label, a moved
button or something on top of it still stops him, and after a question on screen it must look exactly the same. In a
test run of the whole app, refused actions went from 7 of 36 to 1 of 36.

## New engine (test)

Off unless Jon turns on **New engine (test)** in Preferences → Voice. The switch shows on any paired Mac, whichever AI
is chosen: turning it on makes Bob the AI, turning it off goes back to the one there was. (Preferences → Your AI →
Switch → **Bob** also brings him back.) Off, Bob is exactly as above. Jon, 12/21, on
beating OpenAI's Skydive: "Build and race it." Two models work at once, both through the dashboard, which keeps the
OpenAI key:

- **Voice, ears and eyes: GPT-Live 1.2.** The bar holds one WebRTC connection: his microphone and, once the
  conversation has started, his screen as video (5 pictures a second, 1600 px) go up; Bob's voice comes down. It talks
  and listens at once and answers from what it sees.
- **Hands: GPT-6.1 Terra.** When GPT-Live hands something over, the app sends the words, a sharp picture and the list of
  controls to the dashboard and gets steps back. They run here with Opensky's own hands: the same guard, Esc to stop. A step runs as soon as it's complete; the
  last batch can end the task without another look when nothing's left to check. `look_closer` reads small text from a
  full-sharpness crop. With Astra connected, `ask_astra` hands over the hard jobs.
- **The shortcut starts him listening** without bringing the bar to the front, and pressed again stops him. What Jon says while it connects is kept and sent a
  little fast until it's caught up.
- GPT-Live sometimes hands over before Jon has finished. A first step that comes back while he's still talking waits
  for the rest of his words (twice at most, so a long explanation doesn't hold Bob up).
- What Jon adds while Bob works goes with the next picture. "Stop", "wait" or "never mind" stops at once, and whatever
  follows ("Wait, make it Saturday") is what Bob does next. If Jon uses the mouse himself, Bob waits until it's still,
  looks again and carries on (four times a job). Instant commands ("scroll down") still need no model.
- **Files:** `files` (`app/mac-files.js`) lists, waits for a download, moves, copies, renames, makes folders and opens,
  without clicking in Finder. `wait_download` can put the file away and rename it in the same call, only when exactly one
  file arrived during the job. It never deletes or replaces, looks on disk afterwards,
  and says so when macOS refuses access to a folder.
- **When it isn't watching:** before the conversation starts, during a question on screen (the microphone is muted
  too), after 45 quiet seconds (GPT-Live pauses), and after 60 quiet seconds, when Bob stops listening altogether. While
  on, his voice and screen go to OpenAI and are not stored there. About $4 an hour on his API account.
- Timings go to the dashboard's log as `[face] mac: duo …` and `[face] mac hands …`, never words.

### Whole jobs

Jon, 12/21, after his first evening with it: "with multi-turn complex tasks, it fails pretty hardcore. Sometimes it
clicks the wrong thing." On a test desktop with a website that answers as slowly as a real one, that version finished 4
of 9 jobs. What it took:

- **Aim in pixels.** Asked for Opensky's 0 to 1000, Terra hit 32 of 42 targets; in the picture's own pixels 42 of 42, a
  pixel from the middle. Every picture goes up with its size, and the app converts (`scaled` in `app/bob-duo.js`).
- **Look when the page has answered** (`app/calm.js`). He used to look 0.2 s after a click, at the old page. The bar
  watches its live picture of the screen in small gray squares: Bob looks once something has come and gone quiet, or
  after 0.6 s when nothing does (0.8 s for Enter, 1.5 s for a `wait` step). A button that lights up or a field that loses
  its outline isn't an answer. "Done" is only said when the page answered, or after another look.
- **Never act on an old picture.** Steps come in batches chosen from one picture. A later click is only done while its
  place looks the same and nothing opened meanwhile; keys only while it's still the same page. "Next" that became
  "Finish" in the same spot is another button.
- **What fails goes back to the hands**, with why: they look again and try another way, thinking harder after the second
  miss. Five in a row, Jon's own no, or something only he can fix ends the job.
- **Long jobs** start a fresh thread after 14 steps with a list of what's done, so answers stay quick, and Bob's voice
  hears where the job is.

### Fewer looks

Jon, 12/26: "skydive is still MUCH faster", then "Build the speed changes". Every look costs about a second (a picture up,
steps back), so Bob now looks less often:

- **The whole job in one go.** Terra says up to 14 steps at once, with buttons that aren't on the screen yet by name:
  `{"action":"click","name":"Save"}`. `app/ahead.js` finds each when its turn comes: the one control with exactly those
  words, pressed as soon as it's there and stands still; else the quick picker; else the words read off the screen
  (`findPhrase` in `app/pointing.js`, on this Mac, never for a word that pays, sends or deletes). Not there, or not sure:
  the rest isn't done and Terra gets the new picture. The same guard and the same questions as any other click.
- **The quick picker** is OpenAI's Decisions (GPT-6 Luna), through the dashboard's `POST /api/face/pick`: it only chooses
  from the controls that are there, or none, in about 0.3 s. It also says whether the job looks done, when Bob finished
  it ahead of pages he hadn't seen or the last click showed too little to see. Below 0.7 sure of a button, Terra looks.
- **No stalls.** The picker is asked again after 1 s, and a step of the hands after 1.6 s (on the dashboard); the first
  answer counts.
- **Fields and drop-downs** are in the list of controls now, by their label or hint, never by what's in them. A
  drop-down without a label goes by the choice written on it. Asking an app its role makes Chrome start listing the
  buttons in its pages.
- **What he typed himself doesn't count as the page changing** (`without` in `app/calm.js`), but something that opened
  under a field he typed in does (`under`): suggestions have to be dealt with before Save.
- The log says how it went: `duo named name 355 ms` (or `pick`, `text`, `missing`), `duo pick 210 ms, 0.92`,
  `duo done? 220 ms, 0.97`, and for each go at the screen `duo did click+type+~click in 900 ms, quiet after 240` (`~`: by
  name): kinds and times, never words.

On the test desktop on 12/26, one job at a time, in seconds from his last word to Bob's answer, before → after (one run
each; all finished): video 10.4 → 4.1, change of mind in a form 14.2 → 8.0, invoice PDF 5.7 → 3.3, reply 13.8 → 8.2, setup
16.9 → 10.3, form 8.5 → 5.3, shop 11.3 → 7.3, bank statement 8.3 → 5.7, change of mind in the shop 13.8 → 10.4, dark mode and
back 10.0 → 7.9, invoice with a new name 7.7 → 6.2, trip 14.2 → 11.6. Together 134.8 → 88.3, and 68 looks → 32. (Form and
reply were run again: the dashboard froze for a few seconds in the first ones, which bae7624 there fixes.) The list of
controls on that desktop comes from the browser itself, not from macOS; how much of it Chrome gives on a real Mac shows in
the `named` lines.

### No questions, fewer words, and a memory

Jon, 12/27, dictating to Bob on his Mac: "Bob doesn't always need to respond. Long-running context needs improvement: I had
to correct Bob repeatedly to close the tabs he made. Typing this message was interrupted repeatedly, preventing Bob from
finishing and sending it. Also, I don't like the permission dialogues. I don't want to have to allow or deny anything."

- **Nothing asks him.** With Bob as the AI, "Ask before" is Never (`askMode` in `app/options.js`), whatever was set before,
  also for numbers, saved routines and file moves; choosing something else in Preferences brings questions back. In their
  place, before a step that sends, pays, deletes, runs or agrees, the app asks the dashboard whether his own words led to it
  (`vouch` in `app/bob-duo.js`; his words only, never the page's). Under 0.5 it isn't done, and Bob says what's ready; from
  0.2 it is when his newest words plainly say it too ("install the update" scores 0.22). No answer, twice: only those words
  count. Words that ask to wait ("let me read it first", "before you send it", "don't submit it", "draft a …", "not yet":
  `HOLD`) hold it whatever the score, until he says to do it. The log: `duo asked? send 210 ms, 0.96`.
- **He speaks when there's something to say.** What a job ended on with `finish` shows in the bar and isn't spoken; Bob's
  voice only gets a quiet note. Answers, trouble and questions are still said.
- **Dictation.** When his words go on a page (`DICTATES`), Bob waits for a 0.8 s gap instead of 0.12, types each piece at the
  end of what's there, and sends when he says so. Opensky's own "type ..." command is off here: it typed "a message for me".
  An instant command that didn't take goes to the hands instead of ending in "You couldn't finish".
- **His own keys** (12/27, 12:58 AM: "his typing got interrupted", with all of the above installed). On a Mac text goes in 60
  characters at a time, with a look 12 ms after each piece whether somebody pressed a key, and the last key was Bob's: every
  text longer than that stopped itself. `ownKeys` in `app/input-guard.js` compares the system's count of key presses with
  Bob's own, so only one more than his is Jon. A nudge of the mouse doesn't stop words going in either (a click does, so
  they can't land somewhere else), and if he is stopped, he goes on from the words that are in. The log says why: `duo did type: stopped, a key was
pressed, 60 characters in`. The practice desktop types a text in one go and never saw this: to test typing, make it type in
  pieces and see its own keys.
- **A page that moves by itself** (a film, an answer being written in a chat) is noticed while he thinks (`moves` in
  `app/calm.js`), so its changing doesn't stop his keys.
- **What he opened or made** goes along with every job, so "close the tabs you made" means those and no others. That list,
  what was done and the last of the talk carry over to the next conversation for two hours, in memory only.

### In his browser

Jon, 12/27, 1:17 AM, after "search Amazon for socks, open the top five in tabs, scroll each to the reviews, recommend the
best": Chrome opened instead of Comet, the list didn't scroll, tabs and reviews were hard to reach, and Bob answered with one
Nike review. The log: every scroll "stopped, the pointer moved", a dozen clicks "the screen had changed".

- **Scrolling.** A Mac moves the pointer a moment after it's told to. A click waited for that, a scroll didn't, and took the old
  place for Jon's hand. Now both wait until the pointer has arrived.
- **A page that never rests** (an ad, pictures coming in) no longer costs him the click: it's enough that it looks the same
  around the button (`sameNear`), or that the app says it's the very same control and the only one of that name. Scrolling,
  waiting and the keys that go to a tab or move the page don't look at the page at all.
- **Links one after the other** with hold primary (a tab each) are clicked in one go: they change nothing on this page.
- **`read_page`** (`app/read-page.js`): the whole text of the page, reviews far below included, by select all and copy; his
  clipboard is put back. With `tabs` it goes through the tabs to the right as well. The page stays highlighted until someone
  clicks in it. The log says `duo read 5 in 2189 ms, 10285 characters`, never what.
- **His browser** is Comet when it's on this Mac, else the one macOS opens links with (`hisBrowser`).
- **A check whether he's human** is Jon's: Bob leaves that tab, goes on, and says which one needs him.
- **What's missing comes first**: "I've read three of the five; two still want a check from you."

The same job on a practice shop (ten socks, an ad that turns over, reviews 4,000 pixels down), on a copy of the app that
behaves like a Mac (types in pieces, the pointer arrives late): Before: 14 looks and
30.8 s; after: 4 looks and 12.3 s. With one page asking whether he's human: "I read four of the five; Bombora needs you to
complete a human check."

### Handing a job to the phone, and back

Jon, 12/27: "On my Mac, I could say, 'Hey, hand this off to Bob on my phone.' Conversation starts on my phone: screen use, all
context it needs, and then it finishes up. It could go both ways."

- **To the phone:** the hands' `hand_to_phone` tool writes what is left to do; `story()` in `app/bob-duo.js` adds what was done
  here, what they read, and what was said. `POST /api/face/handoff` on the dashboard answers once a conversation has opened on
  his phone; this one then stands by. If the phone can't be reached, Bob says why and the conversation goes on.
- **From the phone:** the app keeps the dashboard's event line open while it runs (`listenForHandoffs` in `app/main.js`), so
  `face.handoff` reaches it when Bob isn't listening. It takes the job (or refuses: the Mac is locked, voice is off), opens a
  conversation, and `takeOver` starts on the job with what happened there as Bob's own memory.
- **The line** says something every 25 s; after 70 s of nothing, or when the Mac wakes, it's opened again.
- The job and its story go through the dashboard's memory only (ten minutes, taken once). The logs say `handoff taken`, never
  what it was.

### A job from one of his agents

Jon, 12/27: "any agent here should be able to hand off a task to any active node either mac or phone. and a node should be able
to ask bob here anything and get context and instruction back."

- An agent posts the job to the dashboard; it reaches this Mac on the same line (`face.handoff` with `agent`). `app/handoffs.js`
  decides: not when it's locked, voice is off, he's talking with Bob already, or nobody touched the Mac for five minutes. For
  that, the app tells the dashboard every minute how long the keyboard and mouse have rested (`POST /api/face/presence`), and
  nothing of what he does; once he's away, nothing.
- Bob says first who it's from and what it is, then starts. The bar says it too: "Health admin · Looking…".
- **Nothing in the job is his word.** What the agent wrote is marked in the talk, in what's remembered and in what the next
  conversation is told, so `vouch` never counts it. What sends, pays or deletes waits for his own yes.
- **His yes to what Bob asked** counts for exactly that (`saidYes`): "Would you like me to submit it?", "Yes, submit it", within
  three minutes. The silent check hears only his words; that sentence alone got 0.04 there, since nothing said what "it" was.
- What came of it goes back to the agent (`jobDone`): done, not done and why, or that it waits for his word, and then what came
  of that. What he asks after that isn't theirs.
- **`ask_bob`**: the hands ask the Bob at the dashboard for what they need and can't see, up to 75 s, or until Jon says something.
  A later answer goes to them with the next step, or starts the job again, unless he said never mind. It's for them, not read out,
  and never his OK. The logs say `asked home, answered after 3024 ms`.

### Not before it's settled

What pays, sends or signs can take a while. After such a step (`vouch` marks it as `task.stake`) the app asks the dashboard what has
become of it, by the screen: through, still working, failed, wanting something first, or something else on the screen
(`POST /api/face/pick` with `outcome`). It waits up to 16 s for a payment, 8 s when he signs or agrees, or until he says something; the bar
says "Waiting for it to go through…".

- Still working after that: Bob says exactly that, never presses it again, and keeps an eye on it for three minutes (`keepWatch`).
  When it has settled he looks, and says how it came out by himself.
- Right before he answers, he checks once more (`sinceThen`): what was still working has settled, or the page has turned since the
  picture he answers from. Then he looks again first, once a job.

On a practice checkout with the real model: 9 s to go through, he answered 1 s after; 27 s, "it's still processing" at 17 s and "the
payment went through" 1 s after it had; declined after 5 s, said so 2 s later. Before, he gave up after three looks.

A message is different from a payment: it's in the conversation at once. The quick check takes an assistant thinking about its answer
for a message that's still being sent, so for messages Bob waits 2.5 seconds at most and then looks for himself.

### What he says and what's on the screen

A short or vague answer ("the second one") is about what's open there. The dashboard's rules tell his voice and his hands so. When
his voice lets words go by all the same, neither handed over nor answered in 0.9 s, the app asks whether they fit the screen
(`notTaken`, `pick` with `heard`): from 0.6 on, the hands start on them. On the practice desktop an answer to an open question got
0.95 and was picked; talk with somebody else in the room got 0.00. Sending such an answer is checked with the picture too
(`answersIt`): what's marked there has to be what he said. That's for sending only, never for paying, deleting or agreeing.

### What's already open

`app/open-windows.js` asks macOS for the list of windows: the apps, their titles, which is in front. It goes to the hands with the
picture when it has changed, and into no log. `open_on_mac` uses it: a site whose own app is open means that app, which comes to the
front instead of a new page (`in_browser` overrides that).

Two windows of one app are counted ("Claude (in front, 2 windows here)"). For the other one the hands press `` primary+` ``, the next
window of the app in front. They used to go through the app's Window menu, where a window isn't always listed by a name they know.

### Beside him

"When I use Skydive, my own interactions never interfere" (12/27). Most clicks go to the button itself and never use the pointer,
so where it is matters only while Bob has borrowed it: from putting it on a place to clicking there. Nudged just then, he waits
until the hand has left the mouse alone and puts it back on the spot (`app/beside.js`). Moving the mouse no longer pauses or ends a
job. Clicks and typing still make him wait a moment: keys go to whatever is in front, and there is only one of that. To work in an
app that isn't in front, the keys would have to go to that app alone; that needs trying on a real Mac.

### Escape is his, and Bob's

Escape stops Bob, and Bob presses Escape too, to close a menu. macOS hands a sent key on a moment later, and by then the shortcut
was taken back: Bob's own Escape ended the conversation (12/27). It now stays free until his key is through
(`app/own-escape.js`, 0.4 s). Whatever ends a conversation is in the log as `conversation ended: Escape` (or the shortcut, the stop
button, the microphone, trouble), never with the words of a message.

A name he says can come out wrong by ear ("garden plan notes" for "Garden requirements"). The hands look for it in the picture first,
in every window's list, sidebar and tabs, before they search or open something else.

### Done means it's there

The first click on an app that isn't in front only brings it there. That changes the screen, and it was enough for "done" when the
click went by place (12/27). Now every "done" after a click gets the quick look at the result first (`done? 0.03` in the log), and
the hands are told when an app came to the front. On a Mac, Bob also brings the app there before he clicks in it with the pointer
(`app/forward.js`; "brought an app forward first" in the log).

### Closed, or gone down

At every start the log says how it ended the last time (`app/last-end.js`): `started; closed 40 min ago`, or `started; went down last
time, begun 12 min ago: EXC_BAD_ACCESS SIGSEGV in …`, with the first functions of macOS's own report and nothing else from it.

### Bob's cursor

A blue arrow glides to each place Bob clicks or scrolls, and a ring shows the click (`app/bob-cursor.js`; Preferences → Voice →
Bob's cursor). It comes out of the bar, stays while he works, and goes when he's done or when Jon takes the mouse. The pointer
itself goes back to where Jon had it.

- Both are tiny windows that let every click through. The arrow stands beside the spot, not on it, so asking macOS what's at that
  spot finds the app's own button.
- They're in Bob's own pictures. The arrow is no bigger than what's left out around a pointer there (`REACH` in
  `app/controls/patch.js`) and rests without moving; the ring is gone after 140 ms, and `after` waits for that before it says that
  nothing changed.
- It costs up to 0.12 s a click. If the windows can't be made, he works without them.

## Files

- `app/bob.js`: the dashboard link. Pairing (`/face/pair/start` with `surface: "mac"`, Jon approves "Bob on the
  Mac" with the code), the session (`POST /api/face/secret`), Bob's tools (`POST /api/face/tool`), and the
  answer stream (`/api/face/events`).
- `app/forward.js`: an app comes to the front before Bob clicks in it.
- `app/beside.js`: Jon's pointer stays his; Bob borrows it for one click.
- `app/own-escape.js`: Bob's own Escape never reaches his stop shortcut.
- `app/bob-cursor.js` (with `cursor.html`, `ring.html`, `cursor-view.js`): Bob's own cursor.
- `app/open-windows.js`: the apps and windows that are open, and which app a site belongs to.
- `app/handoffs.js`: whether a job from the phone or an agent opens here, and whether he's at this Mac.
- `app/bob-live.js`: `BobLive`, Opensky's live loop (`app/realtime.js`) with the dashboard's session, Bob's
  tools, his voice and his answers.
- `app/realtime.js`: three small hooks for that (`sessionConfig`, `handles`, `next`); Opensky's own behavior is
  unchanged.
- `app/main.js`: the `bob` connection, first launch pairs with the dashboard, and the voice goes to the bar.
- `app/astra.js`: Astra (the ChatGPT connection held to the newest Astra on its fastest tier), `Hands` (one warm
  Astra per conversation, one task at a time) and the `screen` tool.
- `app/bar.js`: plays Bob's voice (24 kHz pieces) and stops it when you talk.
- `app/bob-astra.js`: Astra at the wheel (`test/bob-astra.test.js`).
- `app/bob-duo.js`: the new engine (`test/bob-duo.test.js`); its live connection is in `app/bar.js` (`openPeer`).
- `app/calm.js`: has the screen answered, and is it quiet (`test/calm.test.js`).
- `app/mac-files.js`: the `files` tool (`test/mac-files.test.js`).
- `app/mac-actions.js`: `open_on_mac` and `find_files`, the instant hands (`test/mac-actions.test.js`).
- `app/bob-update.js`: Bob.app updating himself from his folder (`test/bob-update.test.js`).
- `bob-builder.json` and `scripts/bob-app.sh`: Bob.app (`com.jvargas.bob`), built on the Mac and put in Applications.
- `test/bob.test.js`: pairing, the link, and the session with fakes; `test/astra.test.js`: Astra's pick and
  hand-off.

## Setup on the Mac

Bob runs as his own app, **Bob.app**, so macOS gives its permissions to Bob. (Started with `npm start`, the app
borrows Terminal's permissions instead, and granting Electron doesn't help.)

1. Once, in Terminal: `cd ~/bob-mac && bash scripts/bob-app.sh`. It builds Bob.app for this Mac, puts it in
   Applications and opens it. After that Bob updates himself (below). It also builds Opensky's
   local speech recognizer (whisper.cpp, which needs cmake: installed with Homebrew when that's there), for instant
   commands and spoken approvals; without cmake Bob still works, without those.
2. First launch: the bar shows a code and the dashboard opens. Approve **Bob on the Mac** there with that code.
3. macOS asks for the microphone. For Screen Recording and Accessibility, use **Turn on access** in Bob's menu, switch
   on **Bob** in System Settings, then **Quit & Reopen**. Updates keep them (below).
4. From then on, open Bob from Applications, the Dock or Spotlight, and press Ctrl+Space to talk. **Start at
   login** is in Bob's Preferences.

The dashboard address defaults to Jon's; set `bobUrl` in the app's preferences file to use another.

## Speed (12/17, after Jon's first tries with Astra)

Jon: "When I told it to open Amazon and find me some flip-flops, it did it in the browser, and I didn't know what was
happening because the browser was not front and center. It kept running into a bot check." And "The speed is just
nothing like the demos."

- **In front of him:** with Astra, Bob's session has no background browser (the dashboard leaves it out when the app
  sends `screen`). Everything happens in Jon's own apps and browser.
- **Instant hands, no model:** `open_on_mac` opens apps (`open -a`), web pages (several become tabs in his browser) and
  folders in his home folder at once; Bob goes straight to a site's search results by URL. `find_files` shows files in
  a Finder search window (a saved search over a folder: kind, how recent, name) and says how many and the newest
  (`app/mac-actions.js`). Bob uses them first and hands only the clicking to Astra.
- **Astra, warm and quick:** one Astra for the app, kept between conversations (a fresh thread after 15 quiet minutes
  or 25 tasks). It's told to use the keyboard, site search URLs, several steps per look, and a click with `hold:
"primary"` (new: Opensky's click can hold keys) to open links in new tabs. It stops at bot checks.
- **Visible:** Astra's progress shows in the bar as "Astra · …". Each screen task's time goes to the dashboard log
  (`mac: screen 6.2s done`).

## Astra at the wheel (12/17)

Jon tried Opensky's own ChatGPT mode next to Bob: "It was a lot faster, and I did prefer that." He chose one shortcut
with Astra at the wheel and Bob's abilities plugged in. With Astra on, **Astra at the wheel** (Preferences → Voice, on
by default) makes `BobAstra` (`app/bob-astra.js`) Bob's connection instead of `BobLive`:

- It's Opensky's ChatGPT connection (`Subscription`), held to the newest Astra on its fastest tier, hearing him
  through this Mac's speech recognizer (Astra takes no audio itself) with Opensky's instant commands.
- The thread gets Bob's card and tools from the dashboard (`POST /api/face/agent`: who Jon is, his memory, his notes
  map; notes, phone, calendar, mail, bigger jobs), plus `open_on_mac` and `find_files`. Bob's tools run through
  `/api/face/tool`, as in a voice session. Without the card (an older dashboard), it's Astra with the Mac's tools.
- Replies show in the bar and are spoken in Bob's voice (`/api/face/speak`, played by the bar; talking stops it). A
  bigger job's answer is said when it's quiet, and Astra hears it with the next screen.
- Bob's context now passes through Jon's ChatGPT plan, not the dashboard's API key.

Fixes for both connections:

- A turn that can't finish (a pause, a refused step) ends only that turn. While he's talking, the conversation stays and
  keeps listening, so "no, the image" works (`Subscription.stumble` and main.js's `paused`). Opensky's own ChatGPT mode
  without a handler keeps its old way.
- A step whose window changed under it gets a fresh screenshot and the model decides again, twice per turn, never a
  replay.
- "Display changed" stops work only when the screen itself changes, not when the Dock or menu bar moves the work area.

## Updates and permissions

Jon, 12/17: "can you auto deploy new changes without me having to rebuild the app myself every time? and without
having to grant permissions again and again?"

- **Signing:** `bob-app.sh` signs Bob.app with **Bob Local Signing**, a self-signed code-signing certificate it makes
  once in the login keychain (no Apple developer account). macOS ties the microphone, Screen Recording and
  Accessibility to an app's signature, and with this one every build is the same Bob to it, so permissions stay
  through updates. Ad-hoc signing made each build a new app, so macOS listed Bob as allowed and still refused him.
  Moving from an ad-hoc build to the certificate clears the old grants once (`tccutil reset … com.jvargas.bob`), so
  macOS asks one last time. The first time codesign uses the key, macOS may ask for the Mac password: choose
  **Always Allow**. If the certificate can't be made or used, the build falls back to ad hoc and says so.
- **Updating:** the build writes `Contents/Resources/bob-build.json` (its folder, branch, commit, and a `PATH` with
  this Mac's node). Bob.app checks that branch two minutes after it starts and every half hour (`app/bob-update.js`).
  When there are new commits it fast-forwards the folder, runs `bob-app.sh --build`, and when he's idle (not
  listening, working, asking or being set up) launches `bob-app.sh --install PID` and quits. That step waits for him to
  exit, puts the new app in place and opens it. It never merges over hand-made changes, other commits or another
  branch: it skips and says why once. A build that fails isn't tried again until there's a newer commit. Fetch
  failures (offline) are tried next time. Each step goes to the dashboard's log (`mac: update …`) and
  `~/Library/Logs/Bob/update.log`. A failure also shows a notification.
- **Settings → Updates** shows the build, **Update Bob automatically** (on by default), and **Check now**. Opensky's
  own release updater is off in Bob.app: it would put plain Opensky in his place.

## Keeping up with Opensky

`git remote add upstream https://github.com/saadkamal/opensky`, then merge `upstream/main`. The Bob changes
sit in their own files apart from the hooks in `realtime.js`, `main.js`, `bar.js`, `providers.js`, `ai.js` and
the translations.
