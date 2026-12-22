#!/bin/bash
# Bob on the Mac: builds Bob.app from this folder and puts it in Applications, so Bob opens like any app (the Dock,
# Spotlight, login items) and macOS gives the microphone, Screen Recording and Accessibility to Bob himself, not to
# Terminal. Run it once; after that Bob updates himself (app/bob-update.js runs it with --build, then --install).
#   bash scripts/bob-app.sh                 build, put in Applications, open
#   bash scripts/bob-app.sh --build         build and sign only (into dist-bob)
#   bash scripts/bob-app.sh --install PID   once PID (the running Bob) has quit: put the built app in place, open it
set -euo pipefail
cd "$(dirname "$0")/.."
case "$(uname -m)" in arm64) arch=arm64 ;; *) arch=x64 ;; esac
built() { if [ -d "dist-bob/mac-$arch/Bob.app" ]; then echo "dist-bob/mac-$arch/Bob.app"; else echo "dist-bob/mac/Bob.app"; fi; }

# Signed with Bob's own certificate, made once on this Mac and kept in the login keychain. macOS ties the microphone,
# Screen Recording and Accessibility to an app's signature: with this one every build is the same Bob to it, so they
# stay granted through updates (an ad-hoc signature made each build a new app). No Apple developer account needed.
identity="Bob Local Signing"
signer() { security find-identity -p codesigning 2>/dev/null | awk -v n="\"$identity\"" 'index($0, n) { print $2; exit }' || true; }
adhoc() { case "$(codesign -dvv "$1" 2>&1 || true)" in *Signature=adhoc*) return 0 ;; *) return 1 ;; esac; }
make_signer() {
  local tmp pass ok
  tmp="$(mktemp -d)"
  pass="$(/usr/bin/openssl rand -hex 16)"
  cat >"$tmp/cert.cnf" <<EOF
[req]
distinguished_name = dn
prompt = no
x509_extensions = ext
[dn]
CN = $identity
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
EOF
  # macOS's own openssl: its .p12 is one the keychain can read.
  /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$tmp/cert.cnf" \
    -keyout "$tmp/key.pem" -out "$tmp/cert.pem" >/dev/null 2>&1 &&
    /usr/bin/openssl pkcs12 -export -inkey "$tmp/key.pem" -in "$tmp/cert.pem" -name "$identity" \
      -out "$tmp/bob.p12" -passout "pass:$pass" >/dev/null 2>&1 &&
    security import "$tmp/bob.p12" -k "$HOME/Library/Keychains/login.keychain-db" -P "$pass" \
      -T /usr/bin/codesign >/dev/null
  ok=$?
  rm -rf "$tmp"
  return $ok
}
sign() {
  local id
  id="$(signer)"
  if [ -z "$id" ]; then
    echo "Making Bob's signing certificate (once, in your login keychain). If macOS asks whether codesign may use it,"
    echo "type your Mac password and choose Always Allow."
    make_signer || echo "The certificate couldn't be made."
    id="$(signer)"
  fi
  if [ -n "$id" ] && codesign --force --deep --sign "$id" "$1"; then
    echo "Signed with Bob's certificate: macOS keeps his permissions through updates."
  else
    echo "Bob's certificate didn't work, so this build is signed ad hoc: macOS will ask for his permissions again."
    codesign --force --deep --sign - "$1"
  fi
}

build() {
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
  local speech="vendor/whisper/mac-$arch" app
  if command -v cmake >/dev/null 2>&1; then
    node scripts/whisper.js || echo "The local speech recognizer didn't build; Bob works without it."
  else
    echo "No cmake: Bob is built without the local speech recognizer (no instant commands or spoken approvals)."
  fi
  npx electron-builder --mac dir --"$arch" --config bob-builder.json --publish never
  app="$(built)"
  if [ -f "$speech/whisper-server" ] && [ -f "$speech/ggml-base-q5_1.bin" ]; then
    mkdir -p "$app/Contents/Resources/whisper"
    cp "$speech/whisper-server" "$speech/ggml-base-q5_1.bin" "$speech/LICENSE" "$app/Contents/Resources/whisper/"
    echo "Local speech recognizer included."
  fi
  # Where this Bob came from, so he can update himself (app/bob-update.js). Written before signing, which seals it.
  node -e 'const [source, branch, commit, path] = process.argv.slice(1); process.stdout.write(JSON.stringify({ source, branch, commit, path }) + "\n");' \
    "$PWD" "$(git symbolic-ref --short HEAD 2>/dev/null || true)" "$(git rev-parse HEAD)" \
    "$(dirname "$(command -v node)"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    >"$app/Contents/Resources/bob-build.json"
  sign "$app"
}

install() {
  local app dest
  app="$(built)"
  [ -d "$app" ] || { echo "There's no built Bob.app to put in place."; exit 1; }
  dest="${BOB_APPLICATIONS:-/Applications}"
  [ -w "$dest" ] || { dest="$HOME/Applications"; mkdir -p "$dest"; }
  # Moving from an ad-hoc build to the certificate: what macOS granted the old build matches nothing now (it would
  # list Bob as allowed and still refuse him), so it's cleared once and macOS asks the new Bob afresh.
  if [ -d "$dest/Bob.app" ] && adhoc "$dest/Bob.app" && ! adhoc "$app"; then
    for service in Microphone ScreenCapture Accessibility ListenEvent PostEvent; do
      tccutil reset "$service" com.jvargas.bob >/dev/null 2>&1 || true
    done
    echo "Bob's old permissions were cleared: allow him once more when he asks, and that's the last time."
  fi
  # Copied next to the old one first, then swapped, so there's always a whole Bob to open.
  rm -rf "$dest/.Bob-new.app" "$dest/.Bob-old.app"
  ditto "$app" "$dest/.Bob-new.app"
  [ ! -d "$dest/Bob.app" ] || mv "$dest/Bob.app" "$dest/.Bob-old.app"
  mv "$dest/.Bob-new.app" "$dest/Bob.app"
  rm -rf "$dest/.Bob-old.app"
  # He quit Bob himself: the update goes in, Bob stays closed.
  [ "${BOB_OPEN:-1}" = 0 ] || open "$dest/Bob.app"
  echo "Bob is in $dest. From now on, open him from there, the Dock or Spotlight. He updates himself."
}

case "${1:-}" in
  --build) build ;;
  --install)
    # Bob quits himself for this; the new one goes in only once he's gone.
    pid="${2:-}"
    for _ in $(seq 1 120); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    if kill -0 "$pid" 2>/dev/null; then echo "Bob didn't quit, so the update waits for next time."; exit 1; fi
    install
    ;;
  *)
    build
    osascript -e 'quit app "Bob"' 2>/dev/null || true
    install
    ;;
esac
