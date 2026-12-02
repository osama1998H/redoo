// Runs in the page's MAIN world (injected only while a recording is active).
// Observes console.error, uncaught exceptions, unhandled rejections, failed
// fetch/XHR requests and failed resource loads, and hands them to the isolated
// recorder as JSON strings on `redoo:issue` events. It never reads request or
// response bodies, and every wrapper returns exactly what the original returns.
(() => {
  const HOOK = Symbol.for('redoo.pageHook');
  if (window[HOOK]) return;

  // pending: buffer until the recorder says it's listening; live: dispatch; off: drop.
  let mode = 'pending';
  const queue = [];
  const IN_IFRAME = window !== window.top;
  window[HOOK] = true;

  // Throttle error storms (a console.error in a render loop): each distinct
  // error is reported at most PER_KEY times, and the document at most TOTAL.
  const PER_KEY = 20;
  const TOTAL = 300;
  const seen = new Map();
  let total = 0;

  function emit(entry) {
    if (mode === 'off') return;
    const key = [entry.kind, entry.method, entry.url, entry.status, entry.message].join('|');
    const n = (seen.get(key) || 0) + 1;
    if (n > PER_KEY || total >= TOTAL) return;
    if (seen.size < 1000) seen.set(key, n);
    total += 1;
    entry.timestamp = new Date().toISOString();
    if (IN_IFRAME) entry.inIframe = true;
    if (mode === 'pending') {
      if (queue.length < 100) queue.push(entry);
      return;
    }
    dispatch(entry);
  }

  function dispatch(entry) {
    try {
      document.dispatchEvent(new CustomEvent('redoo:issue', { detail: JSON.stringify(entry) }));
    } catch {
      /* never break the page */
    }
  }

  document.addEventListener('redoo:ready', () => {
    mode = 'live';
    while (queue.length) dispatch(queue.shift());
  });
  document.addEventListener('redoo:off', () => {
    mode = 'off';
    queue.length = 0;
  });

  function fmt(a) {
    try {
      if (a instanceof Error) return `${a.name}: ${a.message}`;
      if (typeof a === 'string') return a;
      if (a instanceof Node) return `<${(a.nodeName || 'node').toLowerCase()}>`;
      const s = JSON.stringify(a);
      return s === undefined ? String(a) : s.length > 300 ? `${s.slice(0, 299)}…` : s;
    } catch {
      try {
        return String(a);
      } catch {
        return '[unprintable]';
      }
    }
  }

  function abs(url) {
    try {
      return new URL(url, location.href).href;
    } catch {
      return String(url);
    }
  }

  // console.error('Failed %s: %o', name, obj) — apply format specifiers the way
  // the console does (%c styling is dropped), then append leftover arguments.
  function formatConsole(args) {
    if (typeof args[0] !== 'string' || !args[0].includes('%')) return args.map(fmt).join(' ');
    let i = 1;
    const head = args[0].replace(/%([sdifoOjc%])/g, (m, f) => {
      if (f === '%') return '%';
      if (i >= args.length) return m;
      const a = args[i++];
      if (f === 'c') return '';
      if (f === 'd' || f === 'i') return String(parseInt(a, 10));
      if (f === 'f') return String(parseFloat(a));
      return fmt(a);
    });
    return [head, ...args.slice(i).map(fmt)].join(' ');
  }

  // --- console.error ----------------------------------------------------------
  const origError = console.error;
  console.error = function (...args) {
    if (mode !== 'off') {
      try {
        const err = args.find((a) => a instanceof Error);
        emit({ kind: 'console', message: formatConsole(args), stack: err && err.stack });
      } catch {
        /* ignore */
      }
    }
    return origError.apply(this, args);
  };

  // --- uncaught exceptions + failed resource loads ----------------------------
  window.addEventListener(
    'error',
    (e) => {
      const t = e.target;
      if (t && t !== window && t.tagName) {
        const url = t.currentSrc || t.src || t.href || '';
        if (url) emit({ kind: 'resource', tag: t.tagName, url: abs(url) });
        return;
      }
      emit({
        kind: 'exception',
        message: e.message || (e.error ? fmt(e.error) : 'Script error'),
        source: e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : '',
        stack: e.error && e.error.stack,
      });
    },
    true
  );

  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    emit({ kind: 'rejection', message: fmt(r), stack: r && r.stack });
  });

  // --- fetch -----------------------------------------------------------------
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const p = origFetch.apply(this, arguments);
      if (mode === 'off') return p;
      let method = 'GET';
      let url = '';
      try {
        if (typeof Request !== 'undefined' && input instanceof Request) {
          method = input.method;
          url = input.url;
        } else {
          url = String((input && input.href) || input);
        }
        if (init && init.method) method = String(init.method);
      } catch {
        /* ignore */
      }
      p.then(
        (res) => {
          if (res && res.status >= 400) {
            emit({ kind: 'network', method, url: abs(url), status: res.status, statusText: res.statusText });
          }
        },
        (err) => {
          if (err && err.name === 'AbortError') return;
          emit({ kind: 'network', method, url: abs(url), message: (err && err.message) || String(err) });
        }
      );
      return p;
    };
  }

  // --- XMLHttpRequest ----------------------------------------------------------
  const META = Symbol('redoo.xhr');
  const XHR = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
  if (XHR) {
    const origOpen = XHR.open;
    const origSend = XHR.send;
    XHR.open = function (method, url) {
      try {
        this[META] = { method: String(method).toUpperCase(), url: abs(url) };
      } catch {
        /* ignore */
      }
      return origOpen.apply(this, arguments);
    };
    XHR.send = function () {
      const meta = this[META];
      if (meta && mode !== 'off' && !meta.bound) {
        meta.bound = true;
        this.addEventListener('load', () => {
          if (this.status >= 400) {
            emit({ kind: 'network', method: meta.method, url: meta.url, status: this.status, statusText: this.statusText });
          }
        });
        this.addEventListener('error', () =>
          emit({ kind: 'network', method: meta.method, url: meta.url, message: 'Network error' })
        );
        this.addEventListener('timeout', () =>
          emit({ kind: 'network', method: meta.method, url: meta.url, message: 'Timed out' })
        );
      }
      return origSend.apply(this, arguments);
    };
  }

  // --- what happened before we were injected -----------------------------------
  // The document itself, and fetch/XHR calls that finished before the hook was
  // installed, are visible through the Performance API (status only).
  const installedAt = performance.now();
  try {
    const nav = performance.getEntriesByType('navigation')[0];
    if (nav && nav.responseStatus >= 400) {
      emit({ kind: 'network', method: 'GET', url: location.href, status: nav.responseStatus, document: true });
    }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.startTime >= installedAt) continue; // live calls are covered by the wrappers
        if ((e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest') && e.responseStatus >= 400) {
          emit({ kind: 'network', url: e.name, status: e.responseStatus });
        }
      }
    }).observe({ type: 'resource', buffered: true });
  } catch {
    /* older Chrome without responseStatus */
  }
})();
