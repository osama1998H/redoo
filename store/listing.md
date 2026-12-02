# Chrome Web Store listing

Copy for the developer dashboard. Upload `dist/redoo-<version>.zip` from
`scripts/package.sh`.

## Store listing tab

**Name:** Redoo — Bug Repro Recorder

**Summary** (132 chars max):
Record the clicks, typing and page errors behind a bug, add notes, and hand an AI agent a report it can reproduce.

**Category:** Developer Tools

**Language:** English

**Description:**

Found a bug in your web app? Record it once and give your AI coding agent everything it needs to reproduce and fix it.

Start recording, use the page as normal, and Redoo writes down each step:

• Every click, with a selector the agent can target and a screenshot showing exactly what you clicked
• What you typed into each field (passwords are masked)
• Enter, Escape and Tab presses
• Page loads, reloads and single-page-app route changes
• The errors behind the bug: console errors, uncaught exceptions, unhandled promise rejections, and failed requests with their status codes, each attached to the step that caused it

Add a note to any step ("nothing happens here"), describe what should happen, then copy the report as Markdown or JSON, or download a .zip with the screenshots as files. Paste it into Claude Code, Cursor, Copilot or any agent.

Private by design:
• No access to any site until you start recording on it, and no install warnings
• Nothing leaves your browser unless you copy or download it
• Request and response bodies are never read; tokens, keys and passwords in URLs are redacted
• No accounts, servers, analytics or tracking

Shortcut: ⌘⇧9 on Mac, Ctrl+Shift+9 on Windows and Linux.

## Graphics

- Icon: `icons/icon128.png`
- Screenshots (1280×800): take from a real recording on `test/sample-app.html`:
  1. Recording pill and hover highlight on the page
  2. Review sheet with steps, errors and screenshots
  3. Review sheet in dark mode
  4. Popup, idle and recording
  5. The Markdown report pasted into an agent

## Privacy practices tab

**Single purpose:** Record the steps a user takes on a web page, plus the page's errors, and export them as a bug report for an AI agent or developer.

**Permission justifications:**

- `activeTab`: Gives Redoo access only to the tab where the user clicks the toolbar button or presses the shortcut to start a recording. Needed to record clicks and capture screenshots of that tab.
- `scripting`: Injects the recorder into the tab being recorded, and again after each page load in that tab, since no content scripts are declared.
- `storage`: Keeps the in-progress recording in session storage so it survives page navigations and service-worker restarts. Cleared when the recording ends.

**Remote code:** No, all code ships in the package.

**Data usage disclosures:** Check "Website content" and "User activity" (clicks, keystrokes into form fields, page addresses, screenshots), used only for the app's functionality and kept on the device. Certify: not sold, not used for unrelated purposes, not used for creditworthiness.

**Privacy policy URL:** host `PRIVACY.md` (for example with GitHub Pages) and paste the public URL.
