# Per-step screenshots in Redoo — design

**Date:** 2026-06-22
**Status:** Approved (design), pending implementation plan

## Summary

Add Tango-style step screenshots to Redoo. On every **click** step, capture a
screenshot of the visible viewport with an **orange highlight box baked around
the clicked element**, store it for the duration of the recording, and include
it in the export:

- **Copy MD / Copy JSON** — image embedded inline as a base64 `data:` URL, so the
  output stays a single self-contained, pasteable artifact (as today).
- **Download .zip** — `recording.md` + `recording.json` + `images/step-NN.jpg`,
  with the report referencing images by relative path.

Image filenames use the encoded format's extension (`.jpg`, since we encode
JPEG — see "Image sizing / format").

Scope is **clicks only**. Typing, key presses, and navigations stay text-only.

No new permissions: `captureVisibleTab` is satisfied by the `tabs` + `<all_urls>`
permissions already declared in the manifest.

## Goals

- Each click step carries a screenshot showing what the user clicked, with the
  element ringed in Redoo's orange accent.
- The screenshot rides along in all three export paths (Copy MD, Copy JSON,
  Download .zip).
- The user can see each screenshot in the export panel and remove individual
  screenshots before exporting (privacy escape hatch).
- Graceful degradation: a failed capture leaves that step text-only; recording
  is never blocked by capture failure.

## Non-goals (v1)

- No image editor: no blur/redaction, arrows, cropping, or annotation UI beyond
  the baked-in highlight box. (Possible future work.)
- No screenshots for typing / keypress / navigation steps.
- No full-page (scroll-stitched) screenshots — visible viewport only.

## Capture pipeline

The recorder already resolves the interactive element and has its
`getBoundingClientRect()` at click time. Capture and annotation happen entirely
in the background service worker, which has `OffscreenCanvas`,
`createImageBitmap`, and `IndexedDB`.

```
recorder.js (onClick)              background.js                        IndexedDB
─────────────────────              ─────────────                        ─────────
compute rect + dpr + shotId   ──►  captureVisibleTab({format:'jpeg'})
stamp shotId onto the step         createImageBitmap → OffscreenCanvas
                                   draw shot, then draw orange rect
                                   (rect scaled to captured pixels)
                                   canvas.convertToBlob → dataURL    ──►  shots[shotId]
```

**Why this approach (over the alternatives):**

- *Annotate in the content script* — rejected: content scripts are destroyed on
  navigation, and they cannot call `captureVisibleTab`.
- *Store raw screenshot + highlight at render time* — rejected: Markdown/JSON/ZIP
  can't overlay a box, and the baked-in highlight is exactly what makes the
  image useful to an AI agent. We'd still need a canvas at export time, so this
  is strictly more complex.
- *Capture + annotate in the background* — chosen: one place, all required APIs
  available, highlight baked once, our shadow-DOM UI never leaks into the shot.

### shotId and step association

`recorder.js` generates a per-recording `shotId` (e.g. a monotonic counter
combined with a timestamp), fires `CAPTURE_SHOT` with `{ shotId, rect, dpr }`
**immediately** in `onClick` (as early as possible, before navigation can
begin), and stamps `shot: { id: shotId }` onto the step it adds via `ADD_STEP`.
Background stores the annotated image under `shotId` in IndexedDB. On export,
steps are joined to images by `shotId`. Decoupling the image key from the step
index keeps capture timing independent of step bookkeeping.

### Storage

- **Images:** IndexedDB object store `shots` (key = `shotId`, value = the
  annotated JPEG as a `data:` URL string). IndexedDB has a large quota and
  survives service-worker restarts. Cleared on `END_RECORDING`.
- **Steps:** unchanged — remain in `chrome.storage.session` as today, now
  carrying a small `shot: { id }` reference. Session storage's 10 MB cap is the
  reason image bytes must NOT go there.

### Image sizing / format

Capture as **JPEG, quality ~0.9**, **downscaled to logical (CSS) pixels** (divide
captured dimensions by `devicePixelRatio`). This keeps a 1440px-wide shot at
roughly 150–350 KB instead of multiple MB at retina density. The highlight box is
large enough that JPEG softening is not a concern.

### Highlight style

Orange (`#D9A23C`, Redoo's existing accent), ~3px rounded stroke with a faint
translucent fill, drawn at the element's rect (scaled from CSS px to captured
px). Matches the in-page hover/flash boxes.

## Known limitation

`captureVisibleTab` is asynchronous. For a click that triggers an *instant* hard
navigation, the capture could occasionally land mid-transition. In practice the
old page is still painted during the network round-trip, so the correct "before"
frame is usually captured — and this matches Tango's real-world behavior.
Captures that fail (error, or a rate limit under very rapid clicking) degrade
gracefully: that step simply has no screenshot. We hold `<all_urls>`, so the
`captureVisibleTab` per-second rate limit (which only applies to `activeTab`
without host permission) does not apply, but capture is still wrapped in
try/catch.

## Export panel changes (`content/ui.js`)

- Each **click** step row in the step-list shows a small **thumbnail** of its
  screenshot. Clicking the thumbnail enlarges it in a simple lightbox overlay.
- Each thumbnail has a small **✕** that removes that screenshot from the export
  (drops the `shot` reference for that step in the panel's working copy). This is
  the v1 privacy control.
- Action buttons:
  - **Copy Markdown** (primary) — base64 images inline.
  - **Copy JSON** — base64 images inline.
  - **Download .zip** — `recording.md` + `recording.json` + `images/step-NN.jpg`.
  - The separate **Download .md** / **Download .json** buttons are removed; the
    `.zip` supersedes them (it contains both).

The panel fetches images once via a new `GET_SHOTS` message (returns
`{ shotId: dataUrl }`) to render thumbnails and to build both the embedded and
zipped exports.

## Data shape

A click step gains an optional `shot` reference:

```json
{
  "step": 4,
  "action": "click",
  "selector": "[data-testid=\"delete-42\"]",
  "element": { "tag": "button", "text": "Delete" },
  "shot": { "id": "1718900000000-4" }
}
```

In the **JSON export** with embedded images, the step also carries the resolved
image as `screenshot` (a `data:` URL). In the **Markdown export**, the image is
rendered under the step line:

- `embed` mode: `![Step 4 screenshot](data:image/jpeg;base64,...)`
- `files` mode (zip): `![Step 4 screenshot](images/step-04.jpg)`

## ZIP format

`content/zip.js` — a minimal **store-only** ZIP writer (no compression; PNG/JPEG
are already compressed) implementing CRC32, local file headers, and the central
directory. Pure functions, usable from both the content script and a Node test.
Image entries are written as `step-NN.jpg`, matching what the Markdown
references.

## Messages (background)

- `CAPTURE_SHOT { shotId, rect, dpr }` → capture, annotate, store in IDB.
- `GET_SHOTS` → `{ [shotId]: dataUrl }` for all shots in the current recording.
- `END_RECORDING` → also clears the `shots` IDB store.

Existing messages (`ADD_STEP`, `GET_EXPORT_DATA`, etc.) are unchanged except that
click steps now carry `shot`.

## Files

| File | Change |
| --- | --- |
| `content/zip.js` | **new** — store-only ZIP writer + CRC32 (pure, Node-testable) |
| `background.js` | capture + OffscreenCanvas annotation + IDB store/clear; `CAPTURE_SHOT`, `GET_SHOTS`; clear IDB on `END_RECORDING` |
| `content/recorder.js` | fire `CAPTURE_SHOT` on click, stamp `shot.id` on the step |
| `content/markdown.js` | add `images: 'none' \| 'embed' \| 'files'` mode; **default `'none'`** so existing test is unchanged |
| `content/ui.js` | thumbnails, lightbox, remove-shot, base64 embed + zip build wiring; button changes |
| `manifest.json` | add `content/zip.js` to the content-script list and the background inject list; **no permission changes** |

## Testing

- **`test/zip.test.mjs` (new):** build a zip buffer for known byte inputs, write
  it to a temp file, and validate with `unzip -t` / `unzip -l` (verifies CRC and
  archive structure).
- **`test/markdown.test.mjs` (extended):** assert `embed` and `files` modes emit
  the correct `![...](...)` lines, and that the default (`none`) output is
  unchanged.
- **End-to-end (Playwright + Chrome for Testing + CDP, per the project recipe):**
  start recording, perform a click on `test/sample-app.html`, stop, and confirm
  (a) a thumbnail appears in the export panel, (b) the Markdown export contains an
  image reference, and (c) the zip download contains `images/step-NN.jpg`.
