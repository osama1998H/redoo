#!/bin/sh
# Usage: test/e2e/run.sh [full|lost]
#   full: errors, redaction, navigation, bfcache, screenshots → test/e2e/.out/
#   lost: leaving for another site pauses; reattaching resumes
set -e
D=$(cd "$(dirname "$0")" && pwd)
ROOT=$(cd "$D/../.." && pwd)
SCENARIO=${1:-full}
[ "$SCENARIO" = lost ] && export HOSTS='http://localhost/*'
"$D/setup.sh"
OUT="$D/.out"; rm -rf "$OUT/profile"; mkdir -p "$OUT/shots"
CHROME=$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac-arm64/"Google Chrome for Testing.app" | tail -1)
(cd "$ROOT" && python3 -m http.server 8765 >/dev/null 2>&1) & SERVER=$!
"$CHROME/Contents/MacOS/Google Chrome for Testing" --headless=new --user-data-dir="$OUT/profile" \
  --remote-debugging-port=9333 --load-extension="$OUT/ext" --disable-extensions-except="$OUT/ext" \
  --no-first-run about:blank >/dev/null 2>&1 & BROWSER=$!
trap 'kill $BROWSER $SERVER 2>/dev/null' EXIT
sleep 2
node "$D/$SCENARIO.mjs" "$OUT/shots"
