# Per-step Screenshots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Capture a viewport screenshot with the clicked element highlighted on every click step, and include those images in Redoo's export (base64-inline for Copy MD/JSON, files in a `.zip` download).

**Architecture:** The recorder fires a capture request with the element's rect the instant a click happens. The background service worker captures the visible tab, draws an orange highlight box with `OffscreenCanvas`, and stores the annotated JPEG in IndexedDB keyed by a `shotId`. The export panel fetches the images once, shows thumbnails, and builds the embedded/zipped outputs in the page. Two pure modules — `markdown.js` (image render modes) and a new `zip.js` (store-only ZIP writer) — carry the testable logic.

**Tech Stack:** Vanilla JS, Chrome Manifest V3 (no build step, loaded unpacked). Node 22 `node --test` for unit tests. Playwright + Chrome for Testing + CDP for end-to-end.

## Global Constraints

- Vanilla JS only, **no build step**; files are loaded unpacked as-is.
- Manifest V3. **No new permissions** — `captureVisibleTab` is covered by the existing `tabs` + `<all_urls>`.
- Unit tests run with `node --test test/<file>.mjs` (Node 22). Pure modules use the dual pattern: attach to `window.Redoo*` in the browser **and** `module.exports` for Node.
- The default behavior of `markdown.fromExport(data)` (called with no options) MUST stay byte-for-byte unchanged so the existing test suite passes.
- Screenshots are captured for **top-frame click steps only**. Typing, key presses, navigations, and iframe clicks stay text-only.
- Image encoding: **JPEG, quality 0.9, downscaled to logical (CSS) pixels** (divide captured device pixels by `devicePixelRatio`).
- Highlight: orange `#D9A23C`, ~3px rounded stroke with `rgba(217,162,60,0.18)` fill, baked into the image.
- Image filenames in the zip: `images/step-NN.jpg` where `NN` is the 1-based step number, zero-padded to 2 digits.

---

### Task 1: Store-only ZIP writer (`content/zip.js`) + manifest wiring

**Files:**
- Create: `content/zip.js`
- Create: `test/zip.test.mjs`
- Modify: `manifest.json` (add `content/zip.js` to `content_scripts[0].js`)
- Modify: `background.js:59-62` (add `content/zip.js` to the `executeScript` files list)

**Interfaces:**
- Produces: `window.RedooZip` / `module.exports = { buildZip, crc32 }`
  - `crc32(bytes: Uint8Array) -> number` (unsigned 32-bit)
  - `buildZip(files: Array<{ name: string, bytes: Uint8Array }>) -> Uint8Array` (a complete `.zip`)

- [ ] **Step 1: Write the failing test**

Create `test/zip.test.mjs`:

```js
// Unit tests for the store-only ZIP writer. Pure, runs under Node.
// Run: node --test test/zip.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zip from '../content/zip.js';

const { buildZip, crc32 } = zip;

test('crc32 matches the known value for "hello"', () => {
  const bytes = new TextEncoder().encode('hello');
  assert.equal(crc32(bytes), 0x3610a686);
});

test('buildZip produces an archive unzip can verify and read', () => {
  const files = [
    { name: 'recording.md', bytes: new TextEncoder().encode('# Hello\n') },
    { name: 'images/step-01.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]) },
  ];
  const archive = buildZip(files);
  const dir = mkdtempSync(join(tmpdir(), 'redoo-zip-'));
  const zipPath = join(dir, 'out.zip');
  writeFileSync(zipPath, Buffer.from(archive));

  const integrity = execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });
  assert.match(integrity, /No errors detected/);

  const listing = execFileSync('unzip', ['-l', zipPath], { encoding: 'utf8' });
  assert.match(listing, /recording\.md/);
  assert.match(listing, /images\/step-01\.jpg/);

  const md = execFileSync('unzip', ['-p', zipPath, 'recording.md'], { encoding: 'utf8' });
  assert.equal(md, '# Hello\n');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/zip.test.mjs`
Expected: FAIL — `Cannot find module '../content/zip.js'`.

- [ ] **Step 3: Write `content/zip.js`**

```js
// Minimal store-only (no compression) ZIP writer + CRC32.
// PNG/JPEG are already compressed, so "store" is the right method.
// Pure: takes [{ name, bytes: Uint8Array }] and returns a Uint8Array of the .zip.
// Attaches to window.RedooZip in the content script; module.exports for the Node test.
(() => {
  if (typeof window !== 'undefined' && window.RedooZip) return;

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  const enc = (s) => new TextEncoder().encode(s);
  const DOS_TIME = 0;
  const DOS_DATE = 0x21; // 1980-01-01

  function buildZip(files) {
    const body = [];        // local headers + names + data, in order
    const central = [];     // central directory records
    let offset = 0;

    for (const file of files) {
      const nameBytes = enc(file.name);
      const data = file.bytes;
      const crc = crc32(data);
      const size = data.length;

      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); // local file header signature
      lh.setUint16(4, 20, true);         // version needed to extract
      lh.setUint16(6, 0, true);          // general purpose flags
      lh.setUint16(8, 0, true);          // compression method: 0 = store
      lh.setUint16(10, DOS_TIME, true);
      lh.setUint16(12, DOS_DATE, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, size, true);      // compressed size
      lh.setUint32(22, size, true);      // uncompressed size
      lh.setUint16(26, nameBytes.length, true);
      lh.setUint16(28, 0, true);         // extra field length
      const lhBytes = new Uint8Array(lh.buffer);
      body.push(lhBytes, nameBytes, data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); // central directory signature
      ch.setUint16(4, 20, true);         // version made by
      ch.setUint16(6, 20, true);         // version needed
      ch.setUint16(8, 0, true);          // flags
      ch.setUint16(10, 0, true);         // method
      ch.setUint16(12, DOS_TIME, true);
      ch.setUint16(14, DOS_DATE, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, size, true);
      ch.setUint32(24, size, true);
      ch.setUint16(28, nameBytes.length, true);
      ch.setUint16(30, 0, true);         // extra len
      ch.setUint16(32, 0, true);         // comment len
      ch.setUint16(34, 0, true);         // disk number start
      ch.setUint16(36, 0, true);         // internal attrs
      ch.setUint32(38, 0, true);         // external attrs
      ch.setUint32(42, offset, true);    // relative offset of local header
      central.push(new Uint8Array(ch.buffer), nameBytes);

      offset += lhBytes.length + nameBytes.length + data.length;
    }

    const centralStart = offset;
    let centralSize = 0;
    for (const c of central) centralSize += c.length;

    const eo = new DataView(new ArrayBuffer(22));
    eo.setUint32(0, 0x06054b50, true);   // end of central directory signature
    eo.setUint16(4, 0, true);            // disk number
    eo.setUint16(6, 0, true);            // disk with central dir
    eo.setUint16(8, files.length, true); // entries on this disk
    eo.setUint16(10, files.length, true);// total entries
    eo.setUint32(12, centralSize, true);
    eo.setUint32(16, centralStart, true);
    eo.setUint16(20, 0, true);           // comment length

    const parts = [...body, ...central, new Uint8Array(eo.buffer)];
    let total = 0;
    for (const p of parts) total += p.length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const p of parts) { out.set(p, pos); pos += p.length; }
    return out;
  }

  const api = { buildZip, crc32 };
  if (typeof window !== 'undefined') window.RedooZip = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test test/zip.test.mjs`
Expected: PASS (2 tests).

- [ ] **Step 5: Wire `zip.js` into the manifest and background injector**

In `manifest.json`, change the content-script `js` array (currently):
```json
"js": ["content/selector.js", "content/markdown.js", "content/ui.js", "content/recorder.js"],
```
to (insert `content/zip.js` before `content/ui.js`, since `ui.js` will use it):
```json
"js": ["content/selector.js", "content/markdown.js", "content/zip.js", "content/ui.js", "content/recorder.js"],
```

In `background.js`, the `activateContentScript` injection list (currently around line 60):
```js
      files: ['content/selector.js', 'content/markdown.js', 'content/ui.js', 'content/recorder.js'],
```
becomes:
```js
      files: ['content/selector.js', 'content/markdown.js', 'content/zip.js', 'content/ui.js', 'content/recorder.js'],
```

- [ ] **Step 6: Commit**

```bash
git add content/zip.js test/zip.test.mjs manifest.json background.js
git commit -m "feat: add store-only zip writer and wire it into the content scripts"
```

---

### Task 2: Markdown image render modes (`content/markdown.js`)

**Files:**
- Modify: `content/markdown.js` (the `fromExport` function and a new `imageLine` helper)
- Modify: `test/markdown.test.mjs` (add image-mode tests)

**Interfaces:**
- Consumes: nothing new.
- Produces: `fromExport(data, opts = {})` where `opts = { images?: 'none' | 'embed' | 'files', imageMap?: { [shotId: string]: string } }`. Default `opts = {}` ⇒ `images: 'none'` ⇒ identical output to today. `imageMap` maps a step's `shot.id` to a data-URL; a step whose `shot.id` is absent from `imageMap` gets no image line (this is how removed screenshots are excluded).

- [ ] **Step 1: Write the failing tests**

Append to `test/markdown.test.mjs`:

```js
const withShot = (id) => ({
  ...FIXTURE,
  steps: [...FIXTURE.steps.slice(0, 3), { ...FIXTURE.steps[3], shot: { id } }],
});

test('default output is unchanged — no image lines', () => {
  const md = fromExport(FIXTURE);
  assert.doesNotMatch(md, /!\[/);
});

test('embed mode renders an inline data-URL image for a click step with a shot', () => {
  const md = fromExport(withShot('abc'), {
    images: 'embed',
    imageMap: { abc: 'data:image/jpeg;base64,XXXX' },
  });
  assert.match(md, /^ {3}!\[Step 4 screenshot\]\(data:image\/jpeg;base64,XXXX\)$/m);
});

test('files mode references images/step-NN.jpg', () => {
  const md = fromExport(withShot('abc'), {
    images: 'files',
    imageMap: { abc: 'data:image/jpeg;base64,XXXX' },
  });
  assert.match(md, /^ {3}!\[Step 4 screenshot\]\(images\/step-04\.jpg\)$/m);
});

test('a shot missing from imageMap (e.g. removed) produces no image line', () => {
  const md = fromExport(withShot('abc'), { images: 'files', imageMap: {} });
  assert.doesNotMatch(md, /images\/step-/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/markdown.test.mjs`
Expected: the 3 new image tests FAIL (embed/files lines absent); the "default output is unchanged" test PASSES; all 9 original tests still PASS.

- [ ] **Step 3: Implement the image modes**

In `content/markdown.js`, change the `fromExport` signature and add the image line inside the steps loop. Replace:

```js
  function fromExport(data) {
```
with:
```js
  function imageLine(step, n, opts) {
    const mode = (opts && opts.images) || 'none';
    if (mode === 'none') return '';
    if (step.action !== 'click' || !step.shot || !step.shot.id) return '';
    const url = (opts.imageMap || {})[step.shot.id];
    if (!url) return '';
    if (mode === 'embed') return `   ![Step ${n} screenshot](${url})`;
    if (mode === 'files') {
      return `   ![Step ${n} screenshot](images/step-${String(n).padStart(2, '0')}.jpg)`;
    }
    return '';
  }

  function fromExport(data, opts = {}) {
```

Then in the steps loop, currently:
```js
    let n = 0;
    for (const step of data.steps || []) {
      n += 1;
      lines.push(`${n}. ${renderStep(step, origin)}`);
      for (const sub of subLines(step)) lines.push(sub);
    }
```
becomes:
```js
    let n = 0;
    for (const step of data.steps || []) {
      n += 1;
      lines.push(`${n}. ${renderStep(step, origin)}`);
      for (const sub of subLines(step)) lines.push(sub);
      const img = imageLine(step, n, opts);
      if (img) lines.push(img);
    }
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/markdown.test.mjs`
Expected: PASS (all 13 tests).

- [ ] **Step 5: Commit**

```bash
git add content/markdown.js test/markdown.test.mjs
git commit -m "feat: render per-step screenshots in markdown (embed and files modes)"
```

---

### Task 3: Capture + annotate + store in the background (`background.js`)

**Files:**
- Modify: `background.js` (add IndexedDB shot store, capture/annotate helpers, `CAPTURE_SHOT` + `GET_SHOTS` message handlers, clear-on-start/end)

**Interfaces:**
- Consumes: `CAPTURE_SHOT { shotId: string, rect: {x,y,width,height}, dpr: number }` and `GET_SHOTS {}` messages from the recorder/UI.
- Produces: `GET_SHOTS` returns `{ shots: { [shotId]: dataUrl } }`. Annotated images are JPEG data-URLs stored in IndexedDB (`db: 'redoo'`, store: `'shots'`), cleared on start and on `END_RECORDING`.

This task is browser-glue (Chrome APIs + `OffscreenCanvas` + IndexedDB) that cannot be unit-tested under Node. It is verified by loading the extension (Step 5 here) and end-to-end in Task 6.

- [ ] **Step 1: Add the IndexedDB shot store helpers**

Add near the top of `background.js`, after the `EMPTY_STATE` block:

```js
// --- screenshot store (IndexedDB; images are too large for storage.session) -
const SHOT_DB = 'redoo';
const SHOT_STORE = 'shots';
let dbPromise = null;

function openShotDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(SHOT_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(SHOT_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function putShot(id, dataUrl) {
  return openShotDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(SHOT_STORE, 'readwrite');
        tx.objectStore(SHOT_STORE).put(dataUrl, id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function getAllShots() {
  return openShotDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(SHOT_STORE, 'readonly');
        const store = tx.objectStore(SHOT_STORE);
        const keysReq = store.getAllKeys();
        const valsReq = store.getAll();
        tx.oncomplete = () => {
          const out = {};
          keysReq.result.forEach((k, i) => (out[k] = valsReq.result[i]));
          resolve(out);
        };
        tx.onerror = () => reject(tx.error);
      })
  );
}

function clearShots() {
  return openShotDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(SHOT_STORE, 'readwrite');
        tx.objectStore(SHOT_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}
```

- [ ] **Step 2: Add the capture + annotate helpers**

Add below the shot-store helpers:

```js
// Build a JPEG data-URL from an OffscreenCanvas blob (FileReader is unavailable
// in the service worker, so base64-encode the bytes ourselves, in chunks).
async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return `data:${blob.type};base64,${btoa(bin)}`;
}

// Draw the captured viewport at CSS-pixel scale and ring the element rect.
async function annotateShot(rawDataUrl, rect, dpr) {
  const blob = await (await fetch(rawDataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = 1 / (dpr || 1);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const x = rect.x - 2;
  const y = rect.y - 2;
  const rw = rect.width + 4;
  const rh = rect.height + 4;
  ctx.beginPath();
  ctx.roundRect(x, y, rw, rh, 5);
  ctx.fillStyle = 'rgba(217,162,60,0.18)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#D9A23C';
  ctx.stroke();
  const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  return blobToDataUrl(outBlob);
}

async function captureAndStore(s, shotId, rect, dpr) {
  try {
    const tab = await chrome.tabs.get(s.tabId);
    const raw = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'jpeg',
      quality: 92,
    });
    const annotated = await annotateShot(raw, rect, dpr);
    await putShot(shotId, annotated);
  } catch (e) {
    // Capture failed (timing, rate limit, tab gone) — the step stays text-only.
  }
}
```

- [ ] **Step 3: Handle the new messages and clear shots on start/end**

In `handleMessage`'s `switch`, add two cases (next to `ADD_STEP`):
```js
    case 'CAPTURE_SHOT': {
      if (!s.active || senderTabId !== s.tabId) return { ok: false };
      await captureAndStore(s, msg.shotId, msg.rect, msg.dpr);
      return { ok: true };
    }

    case 'GET_SHOTS':
      return { shots: await getAllShots() };
```

In `startRecording`, after `await saveState();`, add:
```js
  await clearShots().catch(() => {});
```

In `endRecording`, after `await chrome.storage.session.remove('recording');`, add:
```js
  await clearShots().catch(() => {});
```

- [ ] **Step 4: Sanity-check the syntax**

Run: `node --check background.js`
Expected: no output (exit 0). (This only checks parse validity; runtime behavior is verified next.)

- [ ] **Step 5: Manual load smoke test**

1. Open `chrome://extensions`, Developer mode on, reload the Redoo card (or Load unpacked).
2. Serve the test app: `python3 -m http.server 8765` and open `http://localhost:8765/test/sample-app.html`.
3. Start recording (⌘⇧9), click a button, then open the service-worker console from the extension card (“Inspect views: service worker”) and run:
   ```js
   chrome.runtime.sendMessage({ type: 'GET_SHOTS' }, (r) => console.log(Object.keys(r.shots)));
   ```
   Expected: at least one shot id is logged, and `r.shots[id]` starts with `data:image/jpeg;base64,`.

Expected: a screenshot is stored for the click. If not, stop and debug before continuing (check the service-worker console for capture errors).

- [ ] **Step 6: Commit**

```bash
git add background.js
git commit -m "feat: capture and highlight click screenshots in the background, stored in IndexedDB"
```

---

### Task 4: Fire the capture from the recorder (`content/recorder.js`)

**Files:**
- Modify: `content/recorder.js` (`onClick`, plus a small `shotId` generator)

**Interfaces:**
- Consumes: the background `CAPTURE_SHOT` handler from Task 3.
- Produces: click steps now carry `shot: { id }` (top frame only); a `CAPTURE_SHOT` message is sent with the element rect at click time.

This is browser-glue verified end-to-end in Task 6; `node --check` guards syntax here.

- [ ] **Step 1: Add a shot-id generator**

Near the top of the IIFE in `content/recorder.js`, after `let pendingInput = null;`, add:
```js
  let shotSeq = 0;
  const nextShotId = () => `${Date.now()}-${(shotSeq += 1)}`;
```

- [ ] **Step 2: Fire the capture and stamp the step in `onClick`**

Replace the body of `onClick` (currently):
```js
  function onClick(e) {
    if (window.RedooUI.ownsEvent(e)) return;
    flushPendingInput();
    const el = window.RedooSelector.interactiveTarget(e.target);
    if (!el || el === document.body || el === document.documentElement) return;
    const { selector, fallbacks } = window.RedooSelector.getSelector(el);
    const step = {
      action: 'click',
      selector,
      fallbackSelectors: fallbacks,
      element: window.RedooSelector.elementInfo(el),
      ...stepBase(),
    };
    window.RedooUI.flashClick(el);
    addStep(step, (stepIndex) => window.RedooUI.offerNote(el, stepIndex));
  }
```
with:
```js
  function onClick(e) {
    if (window.RedooUI.ownsEvent(e)) return;
    flushPendingInput();
    const el = window.RedooSelector.interactiveTarget(e.target);
    if (!el || el === document.body || el === document.documentElement) return;
    const { selector, fallbacks } = window.RedooSelector.getSelector(el);
    const step = {
      action: 'click',
      selector,
      fallbackSelectors: fallbacks,
      element: window.RedooSelector.elementInfo(el),
      ...stepBase(),
    };
    // Top-frame clicks get a screenshot. Fire the capture ASAP — before any
    // navigation the click may trigger — so the background grabs the "before" frame.
    if (IS_TOP) {
      const r = el.getBoundingClientRect();
      const shotId = nextShotId();
      step.shot = { id: shotId };
      send({
        type: 'CAPTURE_SHOT',
        shotId,
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        dpr: window.devicePixelRatio || 1,
      });
    }
    window.RedooUI.flashClick(el);
    addStep(step, (stepIndex) => window.RedooUI.offerNote(el, stepIndex));
  }
```

- [ ] **Step 3: Sanity-check the syntax**

Run: `node --check content/recorder.js`
Expected: no output (exit 0).

- [ ] **Step 4: Commit**

```bash
git add content/recorder.js
git commit -m "feat: request a screenshot on each top-frame click"
```

---

### Task 5: Export-panel thumbnails, lightbox, remove, and image-aware export (`content/ui.js`)

**Files:**
- Modify: `content/ui.js` (markup, styles, panel state, render, export builders, buttons)

**Interfaces:**
- Consumes: `GET_SHOTS` (Task 3), `markdown.fromExport(data, opts)` (Task 2), `window.RedooZip.buildZip` (Task 1).
- Produces: in-panel thumbnails + lightbox + per-shot remove; Copy MD/JSON embed base64; a `.zip` download with `recording.md` (file refs), `recording.json` (file refs via `screenshotFile`), and `images/step-NN.jpg`.

Browser-glue; verified end-to-end in Task 6. `node --check` guards syntax.

- [ ] **Step 1: Add lightbox markup**

In `MARKUP`, immediately after the `</div>` that closes `.overlay` (the export modal), add:
```html
    <div class="lightbox" id="lightbox"><img id="lightboxImg" alt="Step screenshot"></div>
```

- [ ] **Step 2: Add styles**

Append to the `STYLE` template literal (before the closing backtick):
```css
    .thumb-wrap { position: relative; flex: none; margin-left: 4px; }
    .thumb { height: 30px; width: auto; max-width: 64px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.14); object-fit: cover; cursor: zoom-in; display: block; }
    .thumb-x { position: absolute; top: -7px; right: -7px; width: 17px; height: 17px; padding: 0; border-radius: 50%; background: #F0574E; color: #fff; display: flex; align-items: center; justify-content: center; }
    .thumb-x:hover { background: #F2675F; }
    .thumb-x svg { width: 11px; height: 11px; }
    .lightbox { position: fixed; inset: 0; z-index: ${Z}; display: none; align-items: center; justify-content: center; background: rgba(0,0,0,0.85); cursor: zoom-out; }
    .lightbox img { max-width: 92vw; max-height: 92vh; border-radius: 8px; box-shadow: 0 8px 40px rgba(0,0,0,0.6); }
```

- [ ] **Step 3: Change the export action buttons**

In `MARKUP`, replace the current `.sec-row` block:
```html
        <div class="sec-row">
          <button class="sec" id="copyJsonBtn">${ICONS.code}Copy JSON</button>
          <button class="sec" id="downloadMdBtn">${ICONS.download}.md</button>
          <button class="sec" id="downloadJsonBtn">${ICONS.download}.json</button>
        </div>
```
with:
```html
        <div class="sec-row">
          <button class="sec" id="copyJsonBtn">${ICONS.code}Copy JSON</button>
          <button class="sec" id="downloadZipBtn">${ICONS.download}.zip</button>
        </div>
```
And change the `.sec-row` grid in `STYLE` from `grid-template-columns: repeat(3, 1fr);` to `grid-template-columns: repeat(2, 1fr);`.

- [ ] **Step 4: Add panel state and update `bindEvents`**

Near the other module-level lets (after `let popoverStepIndex = null;`), add:
```js
  let shotMap = {};
  let removedShots = new Set();
  let panelSteps = [];
  let panelOrigin = '';
```

In `bindEvents`, replace:
```js
    els.downloadMdBtn.addEventListener('click', downloadMarkdown);
    els.downloadJsonBtn.addEventListener('click', downloadJSON);
```
with:
```js
    els.downloadZipBtn.addEventListener('click', downloadZip);
    els.lightbox.addEventListener('click', () => (els.lightbox.style.display = 'none'));
```

- [ ] **Step 5: Render thumbnails in `renderStepList`**

Replace `renderStepList` with this version (adds the thumbnail + remove button; keeps the existing idx/icon/label/note):
```js
  function renderStepList(steps, origin) {
    panelSteps = steps;
    panelOrigin = origin;
    els.stepList.innerHTML = '';
    steps.forEach((step, i) => {
      const row = document.createElement('div');
      row.className = 'step';
      const idx = document.createElement('span');
      idx.className = 'step-idx';
      idx.textContent = String(i + 1);
      const ic = document.createElement('span');
      ic.className = 'step-ic';
      ic.innerHTML = ICONS[ACTION_ICON[step.action] || 'arrowRight'];
      const label = document.createElement('span');
      label.className = 'step-label';
      label.textContent = window.RedooMarkdown.describeStep(step, origin);
      row.append(idx, ic, label);
      if (step.comment && step.comment.trim()) {
        const note = document.createElement('span');
        note.className = 'step-note';
        note.innerHTML = ICONS.message;
        row.appendChild(note);
      }
      const shotId = step.shot && step.shot.id;
      if (shotId && shotMap[shotId] && !removedShots.has(shotId)) {
        const wrap = document.createElement('span');
        wrap.className = 'thumb-wrap';
        const thumb = document.createElement('img');
        thumb.className = 'thumb';
        thumb.src = shotMap[shotId];
        thumb.addEventListener('click', () => openLightbox(shotMap[shotId]));
        const rm = document.createElement('button');
        rm.className = 'thumb-x';
        rm.innerHTML = ICONS.x;
        rm.title = 'Remove this screenshot from the export';
        rm.addEventListener('click', (ev) => {
          ev.stopPropagation();
          removedShots.add(shotId);
          renderStepList(panelSteps, panelOrigin);
        });
        wrap.append(thumb, rm);
        row.appendChild(wrap);
      }
      els.stepList.appendChild(row);
    });
  }

  function openLightbox(src) {
    els.lightboxImg.src = src;
    els.lightbox.style.display = 'flex';
  }
```

- [ ] **Step 6: Fetch shots when opening the panel**

In `showExportPanel`, after the line `const origin = (data.app && data.app.origin) || '';` add:
```js
    const shotsResp = await send({ type: 'GET_SHOTS' });
    shotMap = (shotsResp && shotsResp.shots) || {};
    removedShots = new Set();
```

- [ ] **Step 7: Make the export builders image-aware**

Add a helper and update the builders. After `showExportPanel`, add:
```js
  function activeShotMap() {
    const m = {};
    for (const id of Object.keys(shotMap)) if (!removedShots.has(id)) m[id] = shotMap[id];
    return m;
  }

  function dataUrlToBytes(dataUrl) {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
```

Replace `exportJSON` and `exportMarkdown` with:
```js
  async function exportJSON() {
    const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: els.finalNote.value.trim() });
    const data = (resp && resp.data) || { steps: [], app: {} };
    const map = activeShotMap();
    data.steps = (data.steps || []).map((st) =>
      st.shot && map[st.shot.id] ? { ...st, screenshot: map[st.shot.id] } : st
    );
    return JSON.stringify(data, null, 2);
  }

  async function exportMarkdown() {
    const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: els.finalNote.value.trim() });
    const data = (resp && resp.data) || { steps: [], app: {} };
    return window.RedooMarkdown.fromExport(data, { images: 'embed', imageMap: activeShotMap() });
  }
```

- [ ] **Step 8: Add the zip builder and generalize the downloader**

Replace `download(text, ext, mime)` with a bytes-based downloader plus a text wrapper:
```js
  function downloadBytes(bytes, ext, mime) {
    const blob = new Blob([bytes], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    a.download = `redoo-${location.hostname || 'recording'}-${stamp}.${ext}`;
    root.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
```
(The old `downloadMarkdown`/`downloadJSON` functions are removed — delete them. Their buttons no longer exist.) Add the zip builder:
```js
  async function downloadZip() {
    const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: els.finalNote.value.trim() });
    const data = (resp && resp.data) || { steps: [], app: {} };
    const map = activeShotMap();
    const steps = data.steps || [];

    const md = window.RedooMarkdown.fromExport(data, { images: 'files', imageMap: map });
    const jsonSteps = steps.map((st, i) =>
      st.shot && map[st.shot.id]
        ? { ...st, screenshotFile: `images/step-${String(i + 1).padStart(2, '0')}.jpg` }
        : st
    );
    const json = JSON.stringify({ ...data, steps: jsonSteps }, null, 2);

    const files = [
      { name: 'recording.md', bytes: new TextEncoder().encode(md) },
      { name: 'recording.json', bytes: new TextEncoder().encode(json) },
    ];
    steps.forEach((st, i) => {
      if (st.shot && map[st.shot.id]) {
        files.push({
          name: `images/step-${String(i + 1).padStart(2, '0')}.jpg`,
          bytes: dataUrlToBytes(map[st.shot.id]),
        });
      }
    });

    downloadBytes(window.RedooZip.buildZip(files), 'zip', 'application/zip');
    toast('Downloaded .zip. Hit Finish when you are done.');
  }
```

- [ ] **Step 9: Sanity-check the syntax**

Run: `node --check content/ui.js`
Expected: no output (exit 0).

- [ ] **Step 10: Commit**

```bash
git add content/ui.js
git commit -m "feat: show screenshot thumbnails and ship images in MD/JSON/zip exports"
```

---

### Task 6: End-to-end verification + docs

**Files:**
- Modify: `README.md` (document screenshots + the zip export)

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Run the full unit suite**

Run: `node --test test/*.test.mjs`
Expected: PASS — all `markdown.test.mjs` and `zip.test.mjs` tests green.

- [ ] **Step 2: End-to-end via Playwright + Chrome for Testing + CDP**

Using the project's documented recipe (launch `~/Library/Caches/ms-playwright/chromium-*/chrome-mac-arm64/Google Chrome for Testing.app` with `--load-extension=<repo path>` and `--remote-debugging-port`, drive via CDP), perform:
1. Open `test/sample-app.html`, start recording, click a button.
2. Stop & open the export panel; assert a `.thumb` image element is present in the panel's shadow root.
3. Click **Copy Markdown**; assert the clipboard text contains `![Step` and `data:image/jpeg;base64,`.
4. Click **.zip** to download; unzip the downloaded file and assert it contains `recording.md`, `recording.json`, and at least one `images/step-*.jpg`, and that `unzip -t` reports no errors.

Expected: all assertions pass. If the thumbnail is missing, check the service-worker console for `captureVisibleTab` errors (Task 3 Step 5).

- [ ] **Step 3: Update the README**

In `README.md`, under "What gets recorded", add a row:
```markdown
| Screenshot   | viewport image with the clicked element highlighted (click steps, top frame) |
```
And under "Markdown output" / export section, add a short paragraph:
```markdown
## Screenshots

Each click step captures a screenshot of the visible page with the clicked
element ringed in orange. **Copy MD** / **Copy JSON** embed the images inline as
base64; **Download .zip** produces `recording.md` + `recording.json` + an
`images/` folder. Remove an individual screenshot from the export with the **✕**
on its thumbnail in the export panel.
```

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: document per-step screenshots and the zip export"
```

---

## Self-Review

**Spec coverage:**
- Capture on click, full viewport + orange highlight → Task 3 (`annotateShot`) + Task 4 (trigger). ✓
- Clicks only, top frame only → Task 4 (`IS_TOP` guard). ✓
- Store during recording, not in session storage → Task 3 (IndexedDB), cleared on start/end. ✓
- Copy MD/JSON embed base64 → Task 5 (`exportMarkdown`/`exportJSON` embed). ✓
- Download .zip with md + json + images/ → Task 5 (`downloadZip`) + Task 1 (`buildZip`). ✓
- Thumbnails + lightbox + per-shot remove → Task 5. ✓
- JPEG q0.9 downscaled to CSS px → Task 3 (`annotateShot`). ✓
- `.jpg` filenames, `step-NN` 1-based padded → Task 2 (`imageLine`) + Task 5 (zip + json refs) — consistent. ✓
- markdown default unchanged → Task 2 (default `images:'none'`, test asserts no `![`). ✓
- No new permissions → no manifest permission edits. ✓
- Tests: zip (Task 1), markdown modes (Task 2), e2e (Task 6). ✓

**Placeholder scan:** No TBD/TODO; every code step shows complete code. ✓

**Type consistency:** `shot: { id }` set in Task 4, read in Task 2 (`step.shot.id`), Task 3 (`putShot(shotId,...)`), Task 5 (`step.shot.id`). `GET_SHOTS` returns `{ shots }` (Task 3) and is read as `shotsResp.shots` (Task 5). `buildZip(files: {name,bytes})` defined Task 1, called Task 5 with `{name,bytes}`. Image path `images/step-${pad(n)}.jpg` identical in Task 2 (markdown), Task 5 (zip entries + json `screenshotFile`). ✓
