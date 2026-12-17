#!/bin/bash
# Bob on the Mac: builds Bob.app from this folder and puts it in Applications, so Bob opens like any app (the Dock,
# Spotlight, login items) and macOS gives the microphone, Screen Recording and Accessibility to Bob himself, not to
# Terminal. Run it once, and again after pulling changes:  bash scripts/bob-app.sh
set -euo pipefail
cd "$(dirname "$0")/.."
case "$(uname -m)" in arm64) arch=arm64 ;; *) arch=x64 ;; esac
echo "Building Bob.app for this Mac ($arch). This takes a minute or two."
node scripts/check-lockfile.js
npm ci --ignore-scripts --no-audit --no-fund
# Opensky's local speech recognizer (whisper.cpp, built here from pinned source, model checked by its SHA-256):
# instant commands like "scroll down" and saying yes or no to an approval. It needs cmake: installed with Homebrew
# when that's here; otherwise Bob is built without it and says so.
if ! command -v cmake >/dev/null 2>&1 && command -v brew >/dev/null 2>&1; then
  echo "Installing cmake with Homebrew (to build the local speech recognizer)."
  brew install cmake || echo "Homebrew couldn't install cmake; going on without it."
fi
speech="vendor/whisper/mac-$arch"
if command -v cmake >/dev/null 2>&1; then
  node scripts/whisper.js || echo "The local speech recognizer didn't build; Bob works without it."
else
  echo "No cmake: Bob is built without the local speech recognizer (no instant commands or spoken approvals)."
fi
npx electron-builder --mac dir --"$arch" --config bob-builder.json --publish never
app="dist-bob/mac-$arch/Bob.app"
[ -d "$app" ] || app="dist-bob/mac/Bob.app"
if [ -f "$speech/whisper-server" ] && [ -f "$speech/ggml-base-q5_1.bin" ]; then
  mkdir -p "$app/Contents/Resources/whisper"
  cp "$speech/whisper-server" "$speech/ggml-base-q5_1.bin" "$speech/LICENSE" "$app/Contents/Resources/whisper/"
  echo "Local speech recognizer included."
fi
# Signed for this Mac only: no Apple developer account needed.
codesign --force --deep --sign - "$app"
dest=/Applications
[ -w "$dest" ] || { dest="$HOME/Applications"; mkdir -p "$dest"; }
osascript -e 'quit app "Bob"' 2>/dev/null || true
rm -rf "$dest/Bob.app"
ditto "$app" "$dest/Bob.app"
open "$dest/Bob.app"
echo "Bob is in $dest. From now on, open him from there, the Dock or Spotlight."
