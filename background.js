// Redoo background service worker — single source of truth for recording state.
// Content scripts are destroyed on every navigation, so steps live here,
// mirrored to chrome.storage.session to survive service-worker suspension.
//
// Permissions model: no host permissions. Clicking the toolbar button or using
// the shortcut grants `activeTab` for the current site; we inject the recorder
// into that tab ourselves, and re-inject after each same-site page load (the
// grant survives same-origin navigations). If the tab leaves for another site
// the grant is gone: the recording pauses ("access lost") until the user clicks
// Redoo again on the page they want to keep recording.

importScripts('content/diagnostics.js');

const EMPTY_STATE = {
  active: false,
  tabId: null,
  startUrl: null,
  startedAt: null,
  app: {},
  steps: [],
  access: 'ok', // 'ok' | 'lost'
  issueTotal: 0,
};

const MAX_ISSUES_TOTAL = 300;
const PAGE_HOOK = ['content/page-hook.js'];
const CONTENT_FILES = [
  'content/selector.js',
  'content/diagnostics.js',
  'content/markdown.js',
  'content/zip.js',
  'content/ui.js',
  'content/recorder.js',
];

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
    req.onerror = () => { dbPromise = null; reject(req.error); };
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

let statePromise = null;

function getState() {
  if (!statePromise) {
    statePromise = chrome.storage.session
      .get('recording')
      .then((res) => ({ ...structuredClone(EMPTY_STATE), ...(res.recording || {}) }));
  }
  return statePromise;
}

async function saveState() {
  const s = await getState();
  await chrome.storage.session.set({ recording: s });
}

function setBadge(state) {
  // state: 'rec' | 'lost' | 'off'
  const text = state === 'rec' ? 'REC' : state === 'lost' ? '!' : '';
  chrome.action.setBadgeText({ text });
  if (state === 'rec') chrome.action.setBadgeBackgroundColor({ color: '#D7372B' });
  if (state === 'lost') chrome.action.setBadgeBackgroundColor({ color: '#B07A12' });
  chrome.action.setTitle({
    title:
      state === 'rec'
        ? 'Redoo: recording'
        : state === 'lost'
          ? 'Redoo: paused, click to keep recording on this page'
          : 'Redoo: record a bug repro',
  });
}

function isRecordablePage(url) {
  return /^(https?|file):/.test(url || '');
}

// Inject the page hook (MAIN world) and the recorder (isolated world). All
// scripts are idempotent. Frames we have no access to (other sites) are skipped.
async function injectInto(tabId) {
  const run = (target) =>
    Promise.all([
      chrome.scripting.executeScript({ target, files: PAGE_HOOK, world: 'MAIN', injectImmediately: true }),
      chrome.scripting.executeScript({ target, files: CONTENT_FILES, injectImmediately: true }),
    ]);
  try {
    await run({ tabId, allFrames: true });
  } catch {
    await run({ tabId, frameIds: [0] }); // throws if even the top frame is off-limits
  }
  // If nothing answers, the tab holds a recorder from before the extension was
  // reloaded or updated, which can't talk to us any more.
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'ACTIVATE' });
  } catch {
    throw new Error('stale');
  }
}

// Try to (re)attach to the recording tab. Returns true if the recorder is live.
async function attach(s) {
  try {
    await injectInto(s.tabId);
  } catch {
    return false;
  }
  if (s.access === 'lost') {
    s.access = 'ok';
    await saveState();
    setBadge('rec');
  }
  return true;
}

async function markLost(s) {
  if (s.access === 'lost') return;
  s.access = 'lost';
  await addStep(s, { action: 'navigation', url: null, trigger: 'lost', timestamp: new Date().toISOString() });
  setBadge('lost');
}

const redact = (url) => (url ? self.RedooDiagnostics.redactUrl(url) : url);

async function startRecording(tab) {
  const now = new Date();
  const startUrl = redact(tab.url);
  statePromise = Promise.resolve({
    ...structuredClone(EMPTY_STATE),
    active: true,
    tabId: tab.id,
    startUrl,
    startedAt: now.toISOString(),
    startedAtMs: now.getTime(),
    app: { title: tab.title || '' },
    steps: [{ step: 1, action: 'navigation', url: startUrl, trigger: 'start', timestamp: now.toISOString() }],
  });
  await saveState();
  await clearShots().catch(() => {});
  try {
    await injectInto(tab.id);
  } catch {
    await endRecording();
    throw new Error('Redoo can’t record this page yet. Reload the page and try again.');
  }
  setBadge('rec');
}

async function endRecording() {
  const s = await getState();
  const tabId = s.tabId;
  statePromise = Promise.resolve(structuredClone(EMPTY_STATE));
  await chrome.storage.session.remove('recording');
  await clearShots().catch(() => {});
  setBadge('off');
  if (tabId != null) {
    chrome.tabs.sendMessage(tabId, { type: 'DEACTIVATE' }).catch(() => {});
  }
}

function notifyCount(s) {
  if (s.tabId == null) return;
  chrome.tabs
    .sendMessage(s.tabId, { type: 'STEP_COUNT', count: s.steps.length, issues: s.issueTotal })
    .catch(() => {});
}

async function addStep(s, step) {
  step.step = s.steps.length + 1;
  if (step.url) step.url = redact(step.url);
  s.steps.push(step);
  await saveState();
  notifyCount(s);
  return step.step;
}

async function recordNavigation(rawUrl, trigger) {
  const s = await getState();
  if (!s.active) return;
  const url = redact(rawUrl);
  const last = s.steps[s.steps.length - 1];
  // A click that navigates is already a step; skip a repeat of the same URL.
  if (last && last.action === 'navigation' && last.url === url && trigger !== 'reload') return;
  await addStep(s, { action: 'navigation', url, trigger, timestamp: new Date().toISOString() });
}

async function addIssue(s, issue) {
  if (s.issueTotal >= MAX_ISSUES_TOTAL) return;
  const step = s.steps[s.steps.length - 1];
  if (!step) return;
  const result = self.RedooDiagnostics.addIssue(step, issue);
  if (result === 'added') s.issueTotal += 1;
  if (result === 'dropped') return;
  await saveState();
  notifyCount(s);
}

function buildExport(s, finalNote) {
  return {
    tool: 'redoo-recorder',
    version: 2,
    app: s.app,
    recordedAt: s.startedAt,
    startUrl: s.startUrl,
    finalNote: finalNote || '',
    instructions:
      'Reproduce this bug by performing the steps in order. Each step has a primary ' +
      'selector plus fallbackSelectors and element text to locate the element. ' +
      'Per-step "comment" fields and the finalNote describe what is wrong and what to fix. ' +
      'A step\'s "issues" list holds console errors, uncaught exceptions and failed network ' +
      'requests observed right after that step: start debugging there. Secret-looking URL ' +
      'parameters are replaced with REDACTED.',
    issueCount: s.issueTotal,
    steps: s.steps,
  };
}

async function handleMessage(msg, sender) {
  const s = await getState();
  const senderTabId = sender.tab ? sender.tab.id : null;
  const fromRecordingTab = s.active && senderTabId === s.tabId;

  switch (msg.type) {
    case 'GET_STATE':
      return {
        active: s.active,
        tabId: s.tabId,
        stepCount: s.steps.length,
        issueCount: s.issueTotal,
        access: s.access,
        startedAtMs: s.startedAtMs,
        tabTitle: s.app.title || '',
        activeForThisTab: fromRecordingTab,
      };

    case 'START_RECORDING': {
      const tab = await chrome.tabs.get(msg.tabId);
      if (!isRecordablePage(tab.url)) return { ok: false, error: 'This page can’t be recorded.' };
      try {
        await startRecording(tab);
      } catch (e) {
        return { ok: false, error: e.message };
      }
      return { ok: true };
    }

    // Popup opened (which grants activeTab): if it's the recording tab and we'd
    // lost access, pick the recording back up on this page.
    case 'REATTACH': {
      if (!s.active || msg.tabId !== s.tabId) return { ok: false, access: s.access };
      const ok = await attach(s);
      return { ok, access: s.access };
    }

    case 'SET_APP_INFO':
      if (fromRecordingTab) {
        s.app = { ...s.app, ...msg.app };
        await saveState();
      }
      return { ok: true };

    case 'PAGE_VIEW':
      if (fromRecordingTab && (sender.frameId || 0) === 0) await recordNavigation(msg.url, msg.trigger);
      return { ok: true };

    case 'ADD_STEP': {
      if (!fromRecordingTab) return { ok: false };
      const stepIndex = await addStep(s, msg.step);
      return { ok: true, stepIndex, count: s.steps.length, issues: s.issueTotal };
    }

    case 'ADD_ISSUE':
      if (fromRecordingTab && msg.issue) await addIssue(s, msg.issue);
      return { ok: true };

    case 'CAPTURE_SHOT': {
      if (!fromRecordingTab) return { ok: false };
      await captureAndStore(s, msg.shotId, msg.rect, msg.dpr);
      return { ok: true };
    }

    case 'GET_SHOTS':
      return { shots: await getAllShots() };

    case 'UPDATE_STEP_COMMENT': {
      const target = s.steps[msg.stepIndex - 1];
      if (!target) return { ok: false };
      target.comment = msg.comment;
      await saveState();
      return { ok: true };
    }

    case 'OPEN_EXPORT_PANEL': {
      if (!s.active || s.tabId == null) return { ok: false };
      await chrome.tabs.update(s.tabId, { active: true });
      const shown = await chrome.tabs
        .sendMessage(s.tabId, { type: 'SHOW_EXPORT_PANEL' })
        .then(() => true, () => false);
      return { ok: shown };
    }

    case 'GET_EXPORT_DATA':
      return { data: buildExport(s, msg.finalNote) };

    case 'END_RECORDING':
      await endRecording();
      return { ok: true };
  }
  return { ok: false, error: `unknown message: ${msg.type}` };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender)
    .then(sendResponse)
    .catch((e) => sendResponse({ ok: false, error: String(e) }));
  return true; // keep the channel open for the async response
});

// Re-inject after every page load in the recording tab. `url` arrives when the
// new document commits (early, so load-time errors are caught); `complete` is
// the fallback and the moment we decide whether access was lost.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (!info.url && info.status !== 'complete') return;
  getState().then(async (s) => {
    if (!s.active || tabId !== s.tabId) return;
    if (s.access === 'lost') return; // waits for the user to click Redoo again
    let ok = true;
    try {
      await injectInto(tabId);
    } catch {
      ok = false;
    }
    if (!ok && info.status === 'complete') await markLost(s);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  getState().then((s) => {
    if (s.active && s.tabId === tabId) endRecording();
  });
});

chrome.runtime.onStartup.addListener(() => setBadge('off'));

// The shortcut also grants activeTab, so it can start a recording, resume a
// paused one, or stop and open the export panel.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'toggle-recording') return;
  const s = await getState();
  if (!s.active) {
    const [active] = tab ? [tab] : await chrome.tabs.query({ active: true, currentWindow: true });
    if (active && isRecordablePage(active.url)) await startRecording(active).catch(() => {});
    return;
  }
  await chrome.tabs.update(s.tabId, { active: true });
  if (s.access === 'lost') {
    const current = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (current && current.id === s.tabId) await attach(s);
  }
  chrome.tabs.sendMessage(s.tabId, { type: 'SHOW_EXPORT_PANEL' }).catch(() => {});
});
