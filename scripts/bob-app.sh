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
npx electron-builder --mac dir --"$arch" --config bob-builder.json --publish never
app="dist-bob/mac-$arch/Bob.app"
[ -d "$app" ] || app="dist-bob/mac/Bob.app"
# Signed for this Mac only: no Apple developer account needed.
codesign --force --deep --sign - "$app"
dest=/Applications
[ -w "$dest" ] || { dest="$HOME/Applications"; mkdir -p "$dest"; }
osascript -e 'quit app "Bob"' 2>/dev/null || true
rm -rf "$dest/Bob.app"
ditto "$app" "$dest/Bob.app"
open "$dest/Bob.app"
echo "Bob is in $dest. From now on, open him from there, the Dock or Spotlight."
