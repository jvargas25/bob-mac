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

## Files

- `app/bob.js`: the dashboard link. Pairing (`/face/pair/start` with `surface: "mac"`, Jon approves "Bob on the
  Mac" with the code), the session (`POST /api/face/secret`), Bob's tools (`POST /api/face/tool`), and the
  answer stream (`/api/face/events`).
- `app/bob-live.js`: `BobLive`, Opensky's live loop (`app/realtime.js`) with the dashboard's session, Bob's
  tools, his voice and his answers.
- `app/realtime.js`: three small hooks for that (`sessionConfig`, `handles`, `next`); Opensky's own behavior is
  unchanged.
- `app/main.js`: the `bob` connection, first launch pairs with the dashboard, and the voice goes to the bar.
- `app/astra.js`: Astra (the ChatGPT connection held to the newest Astra on its fastest tier), `Hands` (one warm
  Astra per conversation, one task at a time) and the `screen` tool.
- `app/bar.js`: plays Bob's voice (24 kHz pieces) and stops it when you talk.
- `bob-builder.json` and `scripts/bob-app.sh`: Bob.app (`com.jvargas.bob`), built on the Mac and put in Applications.
- `test/bob.test.js`: pairing, the link, and the session with fakes; `test/astra.test.js`: Astra's pick and
  hand-off.

## Setup on the Mac

Bob runs as his own app, **Bob.app**, so macOS gives its permissions to Bob. (Started with `npm start`, the app
borrows Terminal's permissions instead, and granting Electron doesn't help.)

1. Once, in Terminal: `cd ~/bob-mac && bash scripts/bob-app.sh`. It builds Bob.app for this Mac (signed for this
   Mac only), puts it in Applications and opens it. Run it again after pulling changes. It also builds Opensky's
   local speech recognizer (whisper.cpp, which needs cmake: installed with Homebrew when that's there), for instant
   commands and spoken approvals; without cmake Bob still works, without those.
2. First launch: the bar shows a code and the dashboard opens. Approve **Bob on the Mac** there with that code.
3. macOS asks for the microphone. For Screen Recording and Accessibility, use **Turn on access** in Bob's menu, switch
   on **Bob** in System Settings, then **Quit & Reopen**. A rebuild can ask for them again.
4. From then on, open Bob from Applications, the Dock or Spotlight, and press Ctrl+Space to talk. **Start at
   login** is in Bob's Preferences.

The dashboard address defaults to Jon's; set `bobUrl` in the app's preferences file to use another.

## Keeping up with Opensky

`git remote add upstream https://github.com/saadkamal/opensky`, then merge `upstream/main`. The Bob changes
sit in their own files apart from the hooks in `realtime.js`, `main.js`, `bar.js`, `providers.js`, `ai.js` and
the translations.
