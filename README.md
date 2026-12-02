# Redoo — Bug Repro Recorder

A Chrome extension that records the path to a bug (clicks, typing, navigation,
screenshots, and the page's own errors) and exports it as a report an AI agent
can replay and fix.

## Install (load unpacked)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. After editing the code, hit the reload arrow on the extension card.

## Usage

1. Open the app you're testing, click the Redoo toolbar button, and choose
   **Start recording** (or press **⌘⇧9** / **Ctrl+Shift+9**).
2. A small recorder sits at the bottom right. While recording:
   - Hovering outlines the element that a click would record.
   - Each click is captured with a screenshot of the page, the clicked element
     highlighted. An **Add a note** chip appears for 4 seconds so you can say
     what went wrong at that step.
   - Console errors, uncaught exceptions, unhandled promise rejections, failed
     requests (4xx/5xx or no response) and broken images/scripts are attached to
     the step they followed. The recorder shows a live error count.
3. Click **Stop** (or the shortcut again). The review sheet lists every step,
   its errors and screenshots. Remove any screenshot you don't want to share.
4. Describe what went wrong, then **Copy as Markdown**, **Copy JSON**, or
   **Download .zip**, and paste it into your agent.
5. **Clear recording** when you're done, or **Keep recording**.

## Permissions

Redoo asks for no host permissions and shows no install warnings:

| Permission  | Why                                                                     |
| ----------- | ----------------------------------------------------------------------- |
| `activeTab` | Access to the tab you start recording on, granted by your click/shortcut |
| `scripting` | Inject the recorder into that tab, and again after each page load        |
| `storage`   | Keep the in-progress recording while the browser is open (session only)  |

`activeTab` lasts while the tab stays on the same site. If the tab leaves for
another site (a login redirect, for example), the recording **pauses**: the
toolbar badge shows **!**, and the steps so far are kept. Click Redoo on the page
you want to keep recording and it picks up again. Cross-origin iframes are not
recorded.

## What gets recorded

| Action     | Captured as                                                               |
| ---------- | ------------------------------------------------------------------------- |
| Click      | selector + fallback selectors, tag, text, aria-label, HTML snippet         |
| Typing     | one `input` step per field with the final value (passwords masked)         |
| Key press  | Enter / Escape / Tab with the focused element's selector                   |
| Navigation | page loads, reloads, back/forward, and SPA route changes                   |
| Screenshot | visible page with the clicked element highlighted (click steps, top frame) |
| Errors     | `issues` on the step they followed: console errors, exceptions, rejections, failed requests (method, URL, status), failed resource loads |

Redoo never reads request or response bodies. Query-string and hash values that
look like secrets (`token`, `key`, `password`, `code`, long opaque strings, …),
URL credentials, JWTs and bearer tokens are replaced with `REDACTED` before they
leave the page.

## JSON shape

```json
{
  "tool": "redoo-recorder",
  "version": 2,
  "app": { "origin": "...", "title": "...", "viewport": { "w": 1440, "h": 900 } },
  "recordedAt": "2026-06-11T20:15:00.000Z",
  "startUrl": "https://app.example.com/orders",
  "finalNote": "what's wrong and what to fix",
  "issueCount": 1,
  "steps": [
    { "step": 1, "action": "navigation", "url": "...", "trigger": "start" },
    {
      "step": 2,
      "action": "click",
      "selector": "[data-testid=\"delete-42\"]",
      "fallbackSelectors": ["#orders > tr:nth-of-type(2) button"],
      "element": { "tag": "button", "text": "Delete", "html": "<button …>" },
      "comment": "this button doesn't remove the row",
      "issues": [
        { "kind": "network", "method": "DELETE", "url": "https://app.example.com/api/orders/42", "status": 500, "count": 1 }
      ]
    }
  ]
}
```

`trigger` is `start`, `load`, `reload`, `back`, `spa`, or `lost` (the tab left
for a site Redoo had no access to). Issue `kind` is `console`, `exception`,
`rejection`, `network` or `resource`.

## Markdown output

```markdown
# Deleting an order leaves the row in the table

**App:** app.example.com · 1440×900 · 2026-06-11

**Errors captured:** 1, right after step 2

## Steps to reproduce

1. **Go to** /orders
2. **Click** "Delete" — `[data-testid="delete-42"]`
   - fallback: `#orders > tr:nth-of-type(2) button`
   - **Error:** Request DELETE /api/orders/42 returned 500 Internal Server Error
   > 💬 this button doesn't remove the row
   ![Step 2 screenshot](images/step-02.jpg)
```

**Copy as Markdown** / **Copy JSON** embed screenshots inline as base64.
**Download .zip** produces `recording.md`, `recording.json` and an `images/`
folder that the report links to.

## Testing locally

`test/sample-app.html` is a small fake app with a form, a password field, SPA
and full-page navigation, and buttons that trigger each kind of error:

```sh
python3 -m http.server 8765   # then open http://localhost:8765/test/sample-app.html
node --test test/*.test.mjs   # unit tests: diagnostics, Markdown, ZIP
test/e2e/run.sh full          # end-to-end in Chrome for Testing (Playwright's build), with screenshots
test/e2e/run.sh lost          # leaving the site pauses; reopening Redoo resumes
```

The end-to-end runs use a copy of the extension with host permissions added,
because automation can't click the toolbar to grant `activeTab`. The real
`activeTab` path still needs a manual check in Chrome.

## Publishing

`scripts/package.sh` builds `dist/redoo-<version>.zip` for the Chrome Web Store
(extension files only). Listing copy is in `store/listing.md` and the privacy
policy in `PRIVACY.md`.

## Layout

```
manifest.json          MV3 manifest (activeTab + scripting + storage)
background.js          recording state, on-demand injection, paused/lost state, screenshots (service worker)
content/page-hook.js   MAIN-world hook: console.error, exceptions, rejections, fetch/XHR failures, resource errors
content/diagnostics.js normalize, redact, merge and describe captured errors (pure; Node-tested)
content/selector.js    selector generation (data-testid → stable id → attributes → CSS path)
content/markdown.js    export → Markdown (pure; Node-tested)
content/zip.js         store-only ZIP writer + CRC32 (pure; Node-tested)
content/ui.js          shadow-DOM recorder pill, highlights, note chip, review sheet
content/recorder.js    event capture, navigation reporting, bridge from the page hook
popup/                 toolbar popup (start, stop and review, paused state)
```
