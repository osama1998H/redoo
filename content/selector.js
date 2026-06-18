// Selector generation — pure functions, no state. Loaded before ui.js and recorder.js.
(() => {
  if (window.RedooSelector) return;

  const TEST_ATTRS = ['data-testid', 'data-test-id', 'data-test', 'data-cy', 'data-qa'];
  const NAMING_ATTRS = ['name', 'aria-label', 'placeholder', 'title', 'role'];
  const INTERACTIVE =
    'a, button, input, select, textarea, label, summary, ' +
    '[role="button"], [role="link"], [role="tab"], [role="menuitem"], ' +
    '[role="option"], [role="checkbox"], [role="switch"], [onclick]';

  // Reject ids that look auto-generated (uuids, react/ember/radix ids, long digit runs).
  function isStableId(id) {
    if (!id || id.length > 40) return false;
    if (/^\d|^:|^radix-|^ember\d|^react-|^mui-/.test(id)) return false;
    if (/\d{3,}/.test(id)) return false;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(id)) return false;
    return true;
  }

  function isUnique(selector) {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch {
      return false;
    }
  }

  function attrSelector(el, attr) {
    const v = el.getAttribute(attr);
    if (!v || v.length > 80) return null;
    return `${el.tagName.toLowerCase()}[${attr}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
  }

  // Structural CSS path, anchored at the nearest stable id / test attribute ancestor.
  function cssPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node !== el) {
        if (node.id && isStableId(node.id)) {
          parts.unshift(`#${CSS.escape(node.id)}`);
          break;
        }
        const testAttr = TEST_ATTRS.find((a) => node.getAttribute(a));
        if (testAttr) {
          parts.unshift(`[${testAttr}="${node.getAttribute(testAttr)}"]`);
          break;
        }
      }
      let part = node.tagName.toLowerCase();
      const parent = node.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (sameTag.length > 1) part += `:nth-of-type(${sameTag.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(' > ');
  }

  function getSelector(el) {
    const candidates = [];
    for (const a of TEST_ATTRS) {
      const v = el.getAttribute(a);
      if (v) candidates.push(`[${a}="${v}"]`);
    }
    if (el.id && isStableId(el.id)) candidates.push(`#${CSS.escape(el.id)}`);
    for (const a of NAMING_ATTRS) {
      const sel = attrSelector(el, a);
      if (sel) candidates.push(sel);
    }
    const path = cssPath(el);
    const unique = candidates.filter(isUnique);
    const selector = unique[0] || path;
    const fallbacks = [...new Set([...unique.slice(1), path])].filter((s) => s && s !== selector);
    return { selector, fallbacks };
  }

  // Climb from a raw click target to the interactive element the user meant to hit.
  function interactiveTarget(el) {
    if (!el || el.nodeType !== 1) return null;
    return el.closest(INTERACTIVE) || el;
  }

  function elementInfo(el) {
    const text = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    let html = el.outerHTML || '';
    if (html.length > 300) html = html.slice(0, 300) + '…';
    const info = { tag: el.tagName.toLowerCase(), text, html };
    const aria = el.getAttribute('aria-label');
    if (aria) info.ariaLabel = aria;
    return info;
  }

  // Short human-readable label for the hover indicator.
  function shortDescription(el) {
    let d = el.tagName.toLowerCase();
    if (el.id) d += `#${el.id}`;
    else if (el.classList.length) d += `.${el.classList[0]}`;
    const text = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    if (text) d += ` “${text}”`;
    return d;
  }

  window.RedooSelector = { getSelector, interactiveTarget, elementInfo, shortDescription };
})();
