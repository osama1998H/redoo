// Diagnostics helpers — pure, no DOM or state. Normalizes and redacts console
// errors, uncaught exceptions and failed requests captured by page-hook.js,
// merges duplicates, and renders one-line descriptions for the export.
// Attaches to the global (window in content scripts, self in the service
// worker); also exports for the Node tests.
(() => {
  const g = typeof window !== 'undefined' ? window : typeof self !== 'undefined' ? self : null;
  if (g && g.RedooDiagnostics) return;

  const MAX_MESSAGE = 500;
  const MAX_STACK = 1500;
  const MAX_ISSUES_PER_STEP = 25;

  // Query/hash keys whose values are credentials or one-time codes. Long words
  // match anywhere in the key (authToken, client_secret); short ones only whole.
  const SENSITIVE_KEY =
    /token|secret|passw(or)?d|api[_-]?key|signature|credential|session|auth(?!or)|^(key|code|sig|sid|pwd|otp|jwt|cookie|nonce)$/i;

  // Long opaque values look like tokens: letters and digits mixed, no spaces,
  // dots or slug-style hyphen runs (search terms, slugs and UUIDs stay).
  function looksOpaque(v) {
    if (!v || v.length < 24) return false;
    if (!/^[A-Za-z0-9_~+/=-]+$/.test(v)) return false;
    if (!/[0-9]/.test(v) || !/[A-Za-z]/.test(v)) return false;
    return (v.match(/-/g) || []).length < 3;
  }

  function truncate(s, n) {
    s = s == null ? '' : String(s);
    return s.length > n ? `${s.slice(0, n - 1)}…` : s;
  }

  function redactText(s) {
    if (!s) return s;
    return String(s)
      .replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,}/g, '[redacted-jwt]')
      .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 [redacted]');
  }

  function redactParams(params) {
    let changed = false;
    for (const [k, v] of [...params.entries()]) {
      if (SENSITIVE_KEY.test(k) || looksOpaque(v)) {
        params.set(k, 'REDACTED');
        changed = true;
      }
    }
    return changed;
  }

  // Strip credentials and secret-looking query/hash values from a URL.
  function redactUrl(url, base) {
    if (!url) return '';
    let u;
    try {
      u = new URL(url, base || undefined);
    } catch {
      return redactText(truncate(url, 300));
    }
    u.username = '';
    u.password = '';
    if (u.search) redactParams(u.searchParams);
    // Hash params (#access_token=…) and hash-router queries (#/reset?token=…).
    const hash = u.hash.slice(1);
    if (hash.includes('=')) {
      const q = hash.indexOf('?');
      const prefix = q >= 0 ? hash.slice(0, q + 1) : '';
      const hp = new URLSearchParams(q >= 0 ? hash.slice(q + 1) : hash);
      if (redactParams(hp)) u.hash = prefix + hp.toString();
    }
    return truncate(u.href, 500);
  }

  const KINDS = ['console', 'exception', 'rejection', 'network', 'resource'];

  // Raw entry from the page hook → bounded, redacted issue. Null if unusable.
  function normalize(raw, base) {
    if (!raw || !KINDS.includes(raw.kind)) return null;
    const out = { kind: raw.kind, count: 1 };
    if (raw.message) out.message = truncate(redactText(String(raw.message).replace(/\s+/g, ' ').trim()), MAX_MESSAGE);
    if (raw.stack) out.stack = truncate(redactText(raw.stack), MAX_STACK);
    if (raw.source) out.source = redactUrl(raw.source, base);
    if (raw.url) out.url = redactUrl(raw.url, base);
    if (raw.method) out.method = String(raw.method).toUpperCase().slice(0, 10);
    if (raw.status) out.status = Number(raw.status) || undefined;
    if (raw.statusText) out.statusText = truncate(raw.statusText, 80);
    if (raw.tag) out.tag = String(raw.tag).toLowerCase().slice(0, 20);
    if (raw.document) out.document = true;
    if (raw.inIframe) out.inIframe = true;
    out.timestamp = raw.timestamp || new Date().toISOString();
    return out;
  }

  function issueKey(i) {
    return [i.kind, i.method || '', i.url || '', i.status || '', i.message || ''].join('|');
  }

  // Attach an issue to a step: duplicates bump `count`, distinct issues are
  // capped per step. Returns 'added', 'merged' or 'dropped'.
  function addIssue(step, issue) {
    const list = step.issues || (step.issues = []);
    const key = issueKey(issue);
    const dup = list.find((i) => issueKey(i) === key);
    if (dup) {
      dup.count = (dup.count || 1) + 1;
      return 'merged';
    }
    if (list.length >= MAX_ISSUES_PER_STEP) {
      step.issuesDropped = (step.issuesDropped || 0) + 1;
      return 'dropped';
    }
    list.push(issue);
    return 'added';
  }

  function countIssues(steps) {
    let n = 0;
    for (const s of steps || []) n += (s.issues || []).length;
    return n;
  }

  function shortUrl(url, origin) {
    if (!url) return '';
    if (origin && url.startsWith(origin)) return url.slice(origin.length) || '/';
    return url;
  }

  function fileLine(source, origin) {
    if (!source) return '';
    return shortUrl(source, origin);
  }

  // One line, plain text. Used by the export panel and the Markdown export.
  function describeIssue(i, origin) {
    const times = i.count > 1 ? ` (×${i.count})` : '';
    switch (i.kind) {
      case 'network': {
        const subject = `${i.document ? 'Page load' : 'Request'} ${i.method ? `${i.method} ` : ''}${shortUrl(i.url, origin)}`;
        if (i.status) {
          return `${subject} returned ${i.status}${i.statusText ? ` ${i.statusText}` : ''}${times}`;
        }
        return `${subject} failed${i.message ? `: ${i.message}` : ''}${times}`;
      }
      case 'resource':
        return `Couldn't load ${i.tag ? `<${i.tag}> ` : ''}${shortUrl(i.url, origin)}${times}`;
      case 'exception': {
        const at = i.source ? ` at ${fileLine(i.source, origin)}` : '';
        return `Uncaught ${i.message || 'error'}${at}${times}`;
      }
      case 'rejection':
        return `Unhandled promise rejection: ${i.message || '(no reason)'}${times}`;
      case 'console':
      default:
        return `console.error: ${i.message || ''}${times}`;
    }
  }

  const api = { normalize, addIssue, countIssues, describeIssue, redactUrl, redactText, MAX_ISSUES_PER_STEP };
  if (g) g.RedooDiagnostics = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
