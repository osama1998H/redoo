#!/bin/sh
# Build a test copy of the extension in test/e2e/.out/ext. Automation can't
# click the toolbar, so activeTab is never granted: the copy gets host
# permissions instead ($HOSTS, default <all_urls>). captureVisibleTab hangs in
# an unfocused/headless window, so it is stubbed with a generated JPEG.
set -e
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
DST="$ROOT/test/e2e/.out/ext"
rm -rf "$DST" && mkdir -p "$DST"
cp -R "$ROOT/manifest.json" "$ROOT/background.js" "$ROOT/content" "$ROOT/popup" "$ROOT/icons" "$DST/"
HOSTS="${HOSTS:-<all_urls>}" python3 - "$DST" <<'PY'
import json, os, sys
d = sys.argv[1]
m = json.load(open(d + '/manifest.json'))
m['host_permissions'] = [os.environ['HOSTS']]
json.dump(m, open(d + '/manifest.json', 'w'), indent=2)
open(d + '/background.js', 'a').write('''
// TEST STUB
chrome.tabs.captureVisibleTab = async () => {
  const c = new OffscreenCanvas(1280, 800); const x = c.getContext('2d');
  x.fillStyle = '#e8eef7'; x.fillRect(0, 0, 1280, 800); x.fillStyle = '#4f8cff'; x.fillRect(40, 40, 500, 60);
  return blobToDataUrl(await c.convertToBlob({ type: 'image/jpeg' }));
};
''')
PY
