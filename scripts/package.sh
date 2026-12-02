#!/bin/sh
# Build the Chrome Web Store upload: extension files only (no tests, docs, store copy).
set -e
cd "$(dirname "$0")/.."
VERSION=$(python3 -c "import json;print(json.load(open('manifest.json'))['version'])")
OUT="dist/redoo-$VERSION.zip"
mkdir -p dist
rm -f "$OUT"
zip -qr "$OUT" manifest.json background.js content popup icons -x "icons/icon.svg" -x "*.DS_Store"
echo "$OUT"
unzip -l "$OUT" | tail -1
