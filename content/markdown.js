// Markdown rendering of a Redoo export — pure, no DOM or state.
// Same data the JSON export uses, rendered for humans and AI agents.
// Attaches to window in the content script; also exports for the Node test.
(() => {
  if (typeof window !== 'undefined' && window.RedooMarkdown) return;

  function originFromUrl(url) {
    try {
      return new URL(url).origin;
    } catch {
      return '';
    }
  }

  function hostFromOrigin(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return origin || '';
    }
  }

  function dateOnly(iso) {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso || '');
    return m ? m[1] : '';
  }

  // Path relative to the app origin; full URL if cross-origin.
  function displayPath(url, origin) {
    if (!url) return '';
    if (origin && url.startsWith(origin)) return url.slice(origin.length) || '/';
    return url;
  }

  function clickLabel(step) {
    const el = step.element || {};
    const text = (el.text || '').trim();
    if (text) return text;
    if (el.ariaLabel) return el.ariaLabel.trim();
    return '';
  }

  function renderStep(step, origin) {
    const iframe = step.inIframe ? ' _(in iframe)_' : '';
    switch (step.action) {
      case 'navigation': {
        const verb =
          step.trigger === 'reload' ? 'Reload' : step.trigger === 'spa' ? 'Navigate to' : 'Go to';
        return `**${verb}** ${displayPath(step.url, origin)}${iframe}`;
      }
      case 'input': {
        const value = step.value == null ? '' : String(step.value);
        return `**Type** "${value}" into \`${step.selector}\`${iframe}`;
      }
      case 'keypress':
        return `**Press ${step.key}**${iframe}`;
      case 'click': {
        const label = clickLabel(step);
        return label
          ? `**Click** "${label}" — \`${step.selector}\`${iframe}`
          : `**Click** \`${step.selector}\`${iframe}`;
      }
      default:
        return `**${step.action}**${iframe}`;
    }
  }

  function subLines(step) {
    const out = [];
    for (const fb of step.fallbackSelectors || []) out.push(`   - fallback: \`${fb}\``);
    if (step.comment && step.comment.trim()) out.push(`   > 💬 ${step.comment.trim()}`);
    return out;
  }

  function describeStep(step, origin) {
    switch (step.action) {
      case 'navigation': {
        const verb =
          step.trigger === 'reload' ? 'Reload' : step.trigger === 'spa' ? 'Navigate to' : 'Go to';
        return `${verb} ${displayPath(step.url, origin)}`;
      }
      case 'input': {
        const value = step.value == null ? '' : String(step.value);
        return `Type "${value}" into ${step.selector}`;
      }
      case 'keypress':
        return `Press ${step.key}`;
      case 'click': {
        const label = clickLabel(step);
        return label ? `Click "${label}"` : `Click ${step.selector}`;
      }
      default:
        return step.action;
    }
  }

  function imageLine(step, n, opts) {
    const mode = (opts && opts.images) || 'none';
    if (mode === 'none') return '';
    if (step.action !== 'click' || !step.shot || !step.shot.id) return '';
    const url = (opts.imageMap || {})[step.shot.id];
    if (!url) return '';
    if (mode === 'embed') return `   ![Step ${n} screenshot](${url})`;
    if (mode === 'files') {
      // INVARIANT: filename uses the 1-based step number (n) over data.steps in order.
      // markdown.js (n) and ui.js downloadZip (i+1) MUST use the identical scheme so
      // the images/step-NN.jpg links in recording.md resolve to the actual zip entries.
      return `   ![Step ${n} screenshot](images/step-${String(n).padStart(2, '0')}.jpg)`;
    }
    return '';
  }

  function fromExport(data, opts = {}) {
    const lines = [];
    const app = data.app || {};
    const origin = app.origin || originFromUrl(data.startUrl);
    const host = hostFromOrigin(origin);

    // Header: finalNote first line → title, remaining lines → intro paragraph.
    const noteLines = (data.finalNote || '').trim() ? data.finalNote.trim().split('\n') : [];
    if (noteLines.length) {
      lines.push(`# ${noteLines[0].trim()}`);
      const rest = noteLines.slice(1).join('\n').trim();
      if (rest) {
        lines.push('');
        lines.push(rest);
      }
    } else {
      lines.push(`# Click-path recording${host ? ` on ${host}` : ''}`);
    }

    // Metadata line: host · viewport · date (skip missing fields).
    const meta = [];
    if (host) meta.push(host);
    if (app.viewport && app.viewport.w && app.viewport.h) {
      meta.push(`${app.viewport.w}×${app.viewport.h}`);
    }
    const date = dateOnly(data.recordedAt);
    if (date) meta.push(date);
    if (meta.length) {
      lines.push('');
      lines.push(`**App:** ${meta.join(' · ')}`);
    }

    // Steps.
    lines.push('');
    lines.push('## Steps to reproduce');
    lines.push('');
    let n = 0;
    for (const step of data.steps || []) {
      n += 1;
      lines.push(`${n}. ${renderStep(step, origin)}`);
      for (const sub of subLines(step)) lines.push(sub);
      const img = imageLine(step, n, opts);
      if (img) lines.push(img);
    }

    // Footer for the agent.
    lines.push('');
    lines.push(
      '*Replay in order. Use the fallback selector if the primary doesn\'t match. ' +
        'Lines beginning with `>` are notes on what\'s wrong.*'
    );

    return lines.join('\n') + '\n';
  }

  if (typeof window !== 'undefined') window.RedooMarkdown = { fromExport, describeStep };
  if (typeof module !== 'undefined' && module.exports) module.exports = { fromExport, describeStep };
})();
