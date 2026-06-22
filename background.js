// Redoo background service worker — single source of truth for recording state.
// Content scripts are destroyed on every navigation, so steps live here,
// mirrored to chrome.storage.session to survive service-worker suspension.

const EMPTY_STATE = {
  active: false,
  tabId: null,
  startUrl: null,
  startedAt: null,
  app: {},
  steps: [],
};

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
      .then((res) => res.recording || structuredClone(EMPTY_STATE));
  }
  return statePromise;
}

async function saveState() {
  const s = await getState();
  await chrome.storage.session.set({ recording: s });
}

function setBadge(on) {
  chrome.action.setBadgeText({ text: on ? 'REC' : '' });
  if (on) chrome.action.setBadgeBackgroundColor({ color: '#F0574E' });
}

function isRecordablePage(url) {
  return /^(https?|file):/.test(url || '');
}

async function startRecording(tab) {
  const now = new Date().toISOString();
  statePromise = Promise.resolve({
    active: true,
    tabId: tab.id,
    startUrl: tab.url,
    startedAt: now,
    app: { title: tab.title || '' },
    steps: [{ step: 1, action: 'navigation', url: tab.url, trigger: 'start', timestamp: now }],
  });
  await saveState();
  await clearShots().catch(() => {});
  setBadge(true);
  await activateContentScript(tab.id);
}

async function activateContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'ACTIVATE' });
  } catch (e) {
    // Content script not there yet (page was open before the extension loaded) — inject and retry.
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content/selector.js', 'content/markdown.js', 'content/zip.js', 'content/ui.js', 'content/recorder.js'],
    });
    await chrome.tabs.sendMessage(tabId, { type: 'ACTIVATE' });
  }
}

async function endRecording() {
  const s = await getState();
  const tabId = s.tabId;
  statePromise = Promise.resolve(structuredClone(EMPTY_STATE));
  await chrome.storage.session.remove('recording');
  await clearShots().catch(() => {});
  setBadge(false);
  if (tabId != null) {
    chrome.tabs.sendMessage(tabId, { type: 'DEACTIVATE' }).catch(() => {});
  }
}

function notifyCount(s) {
  if (s.tabId == null) return;
  chrome.tabs.sendMessage(s.tabId, { type: 'STEP_COUNT', count: s.steps.length }).catch(() => {});
}

async function addStep(s, step) {
  step.step = s.steps.length + 1;
  s.steps.push(step);
  await saveState();
  notifyCount(s);
  return step.step;
}

async function recordNavigation(url, trigger) {
  const s = await getState();
  if (!s.active) return;
  const last = s.steps[s.steps.length - 1];
  // The content script reloads on every navigation, so onCommitted often follows
  // a click we already captured; skip consecutive duplicates of the same URL.
  if (last && last.action === 'navigation' && last.url === url && trigger !== 'reload') return;
  await addStep(s, { action: 'navigation', url, trigger, timestamp: new Date().toISOString() });
}

function buildExport(s, finalNote) {
  return {
    tool: 'redoo-recorder',
    version: 1,
    app: s.app,
    recordedAt: s.startedAt,
    startUrl: s.startUrl,
    finalNote: finalNote || '',
    instructions:
      'Reproduce this bug by performing the steps in order. Each step has a primary ' +
      'selector plus fallbackSelectors and element text to locate the element. ' +
      'Per-step "comment" fields and the finalNote describe what is wrong and what to fix.',
    steps: s.steps,
  };
}

async function handleMessage(msg, sender) {
  const s = await getState();
  const senderTabId = sender.tab ? sender.tab.id : null;

  switch (msg.type) {
    case 'GET_STATE':
      return {
        active: s.active,
        tabId: s.tabId,
        stepCount: s.steps.length,
        tabTitle: s.app.title || '',
        activeForThisTab: s.active && senderTabId === s.tabId,
      };

    case 'START_RECORDING': {
      const tab = await chrome.tabs.get(msg.tabId);
      if (!isRecordablePage(tab.url)) return { ok: false, error: 'Page cannot be recorded' };
      await startRecording(tab);
      return { ok: true };
    }

    case 'SET_APP_INFO':
      if (s.active && senderTabId === s.tabId) {
        s.app = { ...s.app, ...msg.app };
        await saveState();
      }
      return { ok: true };

    case 'ADD_STEP': {
      if (!s.active || senderTabId !== s.tabId) return { ok: false };
      const stepIndex = await addStep(s, msg.step);
      return { ok: true, stepIndex, count: s.steps.length };
    }

    case 'CAPTURE_SHOT': {
      if (!s.active || senderTabId !== s.tabId) return { ok: false };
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

    case 'OPEN_EXPORT_PANEL':
      if (s.active && s.tabId != null) {
        await chrome.tabs.update(s.tabId, { active: true });
        chrome.tabs.sendMessage(s.tabId, { type: 'SHOW_EXPORT_PANEL' }).catch(() => {});
      }
      return { ok: true };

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

chrome.webNavigation.onCommitted.addListener((details) => {
  getState().then((s) => {
    if (!s.active || details.tabId !== s.tabId || details.frameId !== 0) return;
    recordNavigation(details.url, details.transitionType === 'reload' ? 'reload' : 'load');
  });
});

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  getState().then((s) => {
    if (!s.active || details.tabId !== s.tabId || details.frameId !== 0) return;
    recordNavigation(details.url, 'spa');
  });
});

chrome.webNavigation.onReferenceFragmentUpdated.addListener((details) => {
  getState().then((s) => {
    if (!s.active || details.tabId !== s.tabId || details.frameId !== 0) return;
    recordNavigation(details.url, 'spa');
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  getState().then((s) => {
    if (s.active && s.tabId === tabId) endRecording();
  });
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-recording') return;
  const s = await getState();
  if (s.active) {
    await chrome.tabs.update(s.tabId, { active: true });
    chrome.tabs.sendMessage(s.tabId, { type: 'SHOW_EXPORT_PANEL' }).catch(() => {});
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && isRecordablePage(tab.url)) await startRecording(tab);
  }
});
