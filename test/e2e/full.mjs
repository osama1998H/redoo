import { targets, connect, sleep } from './cdp.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const PORT = 9333, OUT = process.argv[2];
const APP = 'http://localhost:8765/test/sample-app.html';
const browser = await connect((await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl);

let ext;
for (let i = 0; i < 40 && !ext; i++) { ext = (await targets(PORT)).find((t) => t.type === 'service_worker' && t.url.includes('background.js')); if (!ext) await sleep(250); }
const extId = new URL(ext.url).host;
console.log('ext', extId);

async function openTab(url) {
  const { targetId } = await browser.send('Target.createTarget', { url });
  await sleep(800);
  const t = (await targets(PORT)).find((x) => x.id === targetId);
  const c = await connect(t.webSocketDebuggerUrl);
  await c.send('Runtime.enable');
  return { c, targetId };
}
const app = await openTab(APP);
await sleep(800);
const pop = await openTab(`chrome-extension://${extId}/popup/popup.html`);
const msg = (m) => pop.c.evaluate(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);
const appTabId = await pop.c.evaluate(`chrome.tabs.query({}).then(ts => ts.find(t => (t.url||'').includes('sample-app')).id)`);
console.log('start', await msg({ type: 'START_RECORDING', tabId: appTabId }));
await browser.send('Target.activateTarget', { targetId: app.targetId });
await sleep(800);
const click = async (sel) => { await app.c.evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`); await sleep(500); };
for (const id of ['#err-fetch404', '#err-post', '#err-xhr', '#err-console', '#err-throw', '#err-reject', '#err-img', '#err-console', '#err-storm', '#err-format', '#nav-orders']) await click(id);
await click('[data-testid="delete-42"]');
await click('#nav-page2');          // full same-origin navigation → reinjection
await sleep(1500);
await app.c.evaluate(`history.back()`).catch(() => {}); // back to the app (bfcache if eligible)
await sleep(2000);
const appT = (await targets(PORT)).find((x) => x.id === app.targetId);
const app2 = await connect(appT.webSocketDebuggerUrl);
await app2.send('Runtime.enable');
await app2.evaluate(`document.querySelector('#err-console').click()`);
await sleep(600);
const state = await msg({ type: 'GET_STATE' });
console.log('state', JSON.stringify(state));
const { data } = await msg({ type: 'GET_EXPORT_DATA', finalNote: 'Deleting order 42 leaves the row\nThe DELETE returns 501.' });
for (const s of data.steps) {
  console.log(s.step, s.action, s.trigger || '', s.url ? s.url.replace('http://localhost:8765', '') : '', s.selector || '', s.shot ? '[shot]' : '');
  for (const i of s.issues || []) console.log('     !', i.kind, i.method || '', i.url ? i.url.replace('http://localhost:8765', '') : '', i.status || '', (i.message || '').slice(0, 70), i.count > 1 ? 'x' + i.count : '');
}
fs.writeFileSync(`${OUT}/export.json`, JSON.stringify(data, null, 2));

// --- assertions ---------------------------------------------------------------
const issues = data.steps.flatMap((s) => s.issues || []);
const find = (pred, what) => { const i = issues.find(pred); assert.ok(i, `missing issue: ${what}`); return i; };
find((i) => i.kind === 'network' && /token=REDACTED/.test(i.url) && i.status === 404, 'redacted 404 fetch');
find((i) => i.kind === 'network' && i.method === 'POST' && i.status === 501, 'POST 501');
find((i) => i.kind === 'network' && i.method === 'DELETE' && i.status === 501, 'XHR DELETE 501');
find((i) => i.kind === 'exception' && /rows/.test(i.message), 'uncaught exception');
find((i) => i.kind === 'rejection' && /save failed/.test(i.message), 'rejection');
find((i) => i.kind === 'resource' && /missing-logo/.test(i.url), 'broken image');
find((i) => i.kind === 'network' && /boot-config/.test(i.url), 'load-time 404 via Performance API');
const fmt = find((i) => i.kind === 'console' && /Each child/.test(i.message), 'formatted console');
assert.equal(fmt.message, 'Warning: Each child in a list should have a unique "key" prop. in li in ul');
const storm = issues.filter((i) => /render loop/.test(i.message));
assert.equal(storm.length, 2, 'storm dedupes to two distinct issues');
for (const st of storm) assert.ok(st.count <= 20, `storm throttled (count ${st.count})`);
const page2 = data.steps.findIndex((s) => s.action === 'navigation' && /sample-page2/.test(s.url));
assert.ok(page2 > 0, 'full navigation to page 2 recorded');
const back = data.steps.slice(page2 + 1).find((s) => s.action === 'navigation' && /sample-app/.test(s.url));
assert.ok(back, 'returning to the app is recorded');
console.log(`return trigger: ${back.trigger}`);
assert.equal(data.steps[data.steps.length - 1].action, 'click', 'clicks still recorded after going back');
console.log('ASSERTIONS PASSED');
const md = await pop.c.evaluate(`chrome.runtime.sendMessage({type:'GET_EXPORT_DATA', finalNote:'Deleting order 42 leaves the row'}).then(r => RedooMarkdown.fromExport(r.data))`);
fs.writeFileSync(`${OUT}/export.md`, md);

// Screenshots: widget, then review sheet (light + dark), then popup.
await app2.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
await sleep(300);
const shot = async (c, name) => { const { data } = await c.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${OUT}/${name}.png`, Buffer.from(data, 'base64')); };
await app2.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 120, y: 205 });
await sleep(300);
await shot(app2, 'widget');
console.log('panel', await msg({ type: 'OPEN_EXPORT_PANEL' }));
await sleep(800);
await shot(app2, 'sheet-light');
await app2.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
await sleep(300);
await shot(app2, 'sheet-dark');
await pop.c.send('Emulation.setDeviceMetricsOverride', { width: 332, height: 260, deviceScaleFactor: 2, mobile: false });
await pop.c.send('Page.reload'); await sleep(800);
await shot(pop.c, 'popup-rec');
await msg({ type: 'END_RECORDING' });
await pop.c.send('Page.reload'); await sleep(800);
await shot(pop.c, 'popup-idle');
await pop.c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
await sleep(200);
await shot(pop.c, 'popup-idle-dark');
process.exit(0);
