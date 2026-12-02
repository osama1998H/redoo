// Event capture. Steps are sent to the background immediately on the capture
// phase, so a click that triggers navigation is recorded before the page dies.
// Typed input is held in `pendingInput` and flushed as ONE step (final value)
// on blur, Enter/Escape/Tab, the next click, or page unload.
(() => {
  if (window.RedooRecorder) return;

  const IS_TOP = window === window.top;
  let active = false;
  let pendingInput = null; // { el, selector, fallbackSelectors, value, url, timestamp }
  let shotSeq = 0;
  const nextShotId = () => `${Date.now()}-${(shotSeq += 1)}`;

  const send = (msg) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          void chrome.runtime.lastError;
          resolve(resp);
        });
      } catch {
        resolve(null);
      }
    });

  const now = () => new Date().toISOString();

  function stepBase() {
    const base = { url: location.href, timestamp: now() };
    if (!IS_TOP) base.inIframe = true;
    return base;
  }

  function addStep(step, onAdded) {
    send({ type: 'ADD_STEP', step }).then((resp) => {
      if (resp && resp.ok) {
        window.RedooUI.updateCount(resp.count, resp.issues);
        if (onAdded) onAdded(resp.stepIndex);
      }
    });
  }

  // --- page diagnostics (from page-hook.js in the MAIN world) -----------------

  function onIssue(e) {
    if (!active || typeof e.detail !== 'string') return;
    let raw;
    try {
      raw = JSON.parse(e.detail);
    } catch {
      return;
    }
    const issue = window.RedooDiagnostics.normalize(raw, location.href);
    if (issue) send({ type: 'ADD_ISSUE', issue });
  }

  // --- navigations --------------------------------------------------------------
  // Full page loads are reported once per document by the freshly injected
  // recorder; same-document (SPA) route changes by watching location.href.

  let lastHref = location.href;
  let hrefTimer = null;
  let pageViewSent = false;

  function navType() {
    const nav = performance.getEntriesByType('navigation')[0];
    if (!nav) return 'load';
    if (nav.type === 'reload') return 'reload';
    if (nav.type === 'back_forward') return 'back';
    return 'load';
  }

  function reportPageView(startedAtMs) {
    if (!IS_TOP || pageViewSent) return;
    pageViewSent = true;
    // Only documents that loaded after the recording started are new steps.
    if (startedAtMs && performance.timeOrigin < startedAtMs) return;
    send({ type: 'PAGE_VIEW', url: location.href, trigger: navType() });
  }

  function checkHref() {
    if (!active || location.href === lastHref) return;
    lastHref = location.href;
    flushPendingInput();
    send({ type: 'PAGE_VIEW', url: location.href, trigger: 'spa' });
  }

  // --- input buffering --------------------------------------------------------

  function readValue(el) {
    if (el.type === 'password') return '***';
    if (el.tagName === 'SELECT') {
      const opt = el.selectedOptions && el.selectedOptions[0];
      return opt ? opt.textContent.trim() : el.value;
    }
    return el.value;
  }

  function maskedElementInfo(el) {
    const info = window.RedooSelector.elementInfo(el);
    if (el.type === 'password') info.html = info.html.replace(/value="[^"]*"/, 'value="***"');
    return info;
  }

  function onInput(e) {
    if (window.RedooUI.ownsEvent(e)) return;
    const el = e.target;
    const tag = el && el.tagName ? el.tagName.toLowerCase() : '';
    if (!['input', 'textarea', 'select'].includes(tag)) return;
    // Checkbox/radio toggles are already captured as click steps.
    if (el.type === 'checkbox' || el.type === 'radio') return;

    if (pendingInput && pendingInput.el !== el) flushPendingInput();
    if (!pendingInput) {
      const { selector, fallbacks } = window.RedooSelector.getSelector(el);
      pendingInput = { el, selector, fallbackSelectors: fallbacks, ...stepBase() };
    }
    pendingInput.value = readValue(el);
    pendingInput.timestamp = now();

    // Selects change discretely — record right away so step order stays intuitive.
    if (tag === 'select') flushPendingInput();
  }

  function flushPendingInput() {
    if (!pendingInput) return;
    const { el, ...step } = pendingInput;
    pendingInput = null;
    addStep({ action: 'input', ...step, element: maskedElementInfo(el) });
  }

  function onFocusOut(e) {
    if (pendingInput && e.target === pendingInput.el) flushPendingInput();
  }

  // --- clicks and keys --------------------------------------------------------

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

  function onKeydown(e) {
    if (window.RedooUI.ownsEvent(e)) return;
    if (!['Enter', 'Escape', 'Tab'].includes(e.key)) return;
    flushPendingInput();
    const el = window.RedooSelector.interactiveTarget(e.target);
    const selector =
      el && el !== document.body && el !== document.documentElement
        ? window.RedooSelector.getSelector(el).selector
        : 'body';
    addStep({ action: 'keypress', key: e.key, selector, ...stepBase() });
  }

  function onPageHide() {
    flushPendingInput();
  }

  // --- lifecycle ---------------------------------------------------------------

  const LISTENERS = [
    ['click', onClick],
    ['input', onInput],
    ['keydown', onKeydown],
    ['focusout', onFocusOut],
    ['pagehide', onPageHide],
    ['popstate', checkHref],
    ['hashchange', checkHref],
  ];

  function start() {
    if (active) return;
    active = true;
    for (const [type, fn] of LISTENERS) window.addEventListener(type, fn, true);
    document.addEventListener('redoo:issue', onIssue);
    document.dispatchEvent(new CustomEvent('redoo:ready'));
    if (IS_TOP) {
      lastHref = location.href;
      hrefTimer = setInterval(checkHref, 400);
      if (window.navigation) window.navigation.addEventListener('currententrychange', checkHref);
      window.RedooUI.show();
      send({
        type: 'SET_APP_INFO',
        app: {
          origin: location.origin,
          title: document.title,
          viewport: { w: window.innerWidth, h: window.innerHeight },
          userAgent: navigator.userAgent,
        },
      });
      send({ type: 'GET_STATE' }).then((resp) => {
        if (!resp) return;
        window.RedooUI.updateCount(resp.stepCount, resp.issueCount);
        reportPageView(resp.startedAtMs);
      });
    }
  }

  function stop() {
    if (!active) return;
    active = false;
    pendingInput = null;
    for (const [type, fn] of LISTENERS) window.removeEventListener(type, fn, true);
    document.removeEventListener('redoo:issue', onIssue);
    document.dispatchEvent(new CustomEvent('redoo:off'));
    clearInterval(hrefTimer);
    if (window.navigation) window.navigation.removeEventListener('currententrychange', checkHref);
    if (IS_TOP) window.RedooUI.hide();
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    switch (msg.type) {
      case 'ACTIVATE':
        start();
        // The page hook may have been (re)injected after we started listening.
        document.dispatchEvent(new CustomEvent('redoo:ready'));
        break;
      case 'DEACTIVATE':
        stop();
        break;
      case 'STEP_COUNT':
        if (IS_TOP) window.RedooUI.updateCount(msg.count, msg.issues);
        break;
      case 'SHOW_EXPORT_PANEL':
        if (IS_TOP) window.RedooUI.showExportPanel();
        break;
    }
    sendResponse({ ok: true });
  });

  // Back/forward cache: the old document (and this recorder) comes back as it
  // was, with no new injection. Sync with the background and log the visit.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    send({ type: 'GET_STATE' }).then((resp) => {
      if (!resp || !resp.activeForThisTab) {
        stop();
        return;
      }
      start();
      if (IS_TOP) {
        lastHref = location.href;
        send({ type: 'PAGE_VIEW', url: location.href, trigger: 'back' });
      }
    });
  });

  // Fresh page after a navigation: resume silently if this tab is recording.
  send({ type: 'GET_STATE' }).then((resp) => {
    if (resp && resp.activeForThisTab) start();
  });

  window.RedooRecorder = { start, stop };
})();
