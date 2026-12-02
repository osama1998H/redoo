# Redoo privacy policy

_Last updated: 2 December 2026_

Redoo is a Chrome extension that records the steps you take on a web page so
you can hand a bug report to an AI agent or a developer. This policy explains
what it handles and where that data goes.

## What Redoo records

Only while you have a recording running, and only on the tab you started it on:

- The elements you click, the keys Enter, Escape and Tab, and the final value
  of form fields you type into. Password fields are recorded as `***`.
- The addresses of pages you visit in that tab.
- A screenshot of the visible page each time you click.
- Errors the page reports: console errors, uncaught exceptions, unhandled
  promise rejections, and failed network requests (method, address and status
  code). Request and response bodies are never read. Address parameters that
  look like secrets, such as tokens, keys and passwords, are replaced with
  `REDACTED`.
- Any notes you type.

## Where it goes

Nowhere, unless you send it. Redoo has no server and makes no network requests
of its own. The recording is kept in your browser's session storage and the
screenshots in the extension's local IndexedDB. Both are deleted when you clear
or discard the recording or close the recorded tab. If the browser quits
mid-recording, the steps are dropped with the session and any leftover
screenshots are deleted when the next recording starts.

The recording leaves your browser only when you choose **Copy as Markdown**,
**Copy JSON** or **Download .zip**, and then only to your clipboard or your
downloads folder. What you paste it into, and that service's handling of it,
is up to you. Review the steps and remove screenshots before you share them.

## What Redoo doesn't do

- No analytics, tracking, advertising or third-party code.
- No access to any site until you start a recording there.
- No sale or transfer of data to anyone.

## Contact

Questions or requests: open an issue at https://github.com/osama1998H/redoo/issues.
