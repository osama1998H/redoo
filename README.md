# Redoo — Click Path Recorder

A Chrome extension that records your click path through a web app and exports it
as JSON you can paste into an AI agent to reproduce a bug.

## Install (load unpacked)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this folder.
4. After editing the code, hit the reload (circular arrow) button on the extension card.

## Usage

1. Open the app you're testing, click the Redoo icon, and hit **● Start recording**
   (or press **⌘⇧9** / **Ctrl+Shift+9**).
2. A floating widget appears bottom-right. While recording:
   - Hovering shows a **blue outline** around the element that would be recorded.
   - Every click flashes **green** and is captured (typing and Enter/Escape/Tab too).
   - After each click a **💬 Add note** chip appears for 4 seconds — click it to
     attach a comment to that step (e.g. *"this button does nothing"*).
3. Click **Stop** on the widget (or **⌘⇧9** again, or "Stop & export" in the popup).
4. Write a final note describing what's wrong and what the agent should fix, then
   **Copy JSON** and paste it into your AI agent, or **Download .json**.
5. Hit **Finish** to clear the recording (or **Resume** to keep going).

## What gets recorded

| Action       | Captured as                                                        |
| ------------ | ------------------------------------------------------------------ |
| Click        | selector + fallback selectors, tag, text, aria-label, HTML snippet |
| Typing       | one `input` step per field with the final value (passwords masked) |
| Key press    | Enter / Escape / Tab with the focused element's selector           |
| Navigation   | full page loads, reloads, and SPA route changes (`history` API)    |

Recording survives page navigations and reloads — state lives in the background
service worker, not the page.

## JSON shape

```json
{
  "tool": "redoo-recorder",
  "version": 1,
  "app": { "origin": "...", "title": "...", "viewport": { "w": 1440, "h": 900 } },
  "recordedAt": "2026-06-11T20:15:00.000Z",
  "startUrl": "https://app.example.com/orders",
  "finalNote": "what's wrong and what to fix",
  "steps": [
    { "step": 1, "action": "navigation", "url": "...", "trigger": "start" },
    { "step": 2, "action": "input", "selector": "input[name=\"search\"]", "element": { "...": "..." } },
    { "step": 3, "action": "keypress", "key": "Enter", "selector": "input[name=\"search\"]" },
    {
      "step": 4,
      "action": "click",
      "selector": "[data-testid=\"delete-42\"]",
      "fallbackSelectors": ["#orders > tr:nth-of-type(2) button"],
      "element": { "tag": "button", "text": "Delete", "html": "<button …>" },
      "comment": "this button doesn't remove the row"
    }
  ]
}
```

## Testing locally

`test/sample-app.html` is a small fake app with buttons, a form, a password
field, an SPA-style page switch, and a full-page navigation. Serve it with:

```sh
python3 -m http.server 8765
```

then record a session at `http://localhost:8765/test/sample-app.html`.

## Layout

```
manifest.json          MV3 manifest
background.js          recording state machine + navigation tracking (service worker)
content/selector.js    selector generation (data-testid → stable id → attributes → CSS path)
content/ui.js          shadow-DOM widget, hover highlight, note chips, export panel
content/recorder.js    capture-phase event listeners + messaging
popup/                 toolbar popup (start/stop)
```
