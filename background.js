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
