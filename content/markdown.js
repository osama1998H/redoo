// Markdown rendering of a Redoo export — pure, no DOM or state.
// Same data the JSON export uses, rendered for humans and AI agents.
// Attaches to window in the content script; also exports for the Node test.
(() => {
  if (typeof window !== 'undefined' && window.RedooMarkdown) return;

  const Diagnostics =
    typeof window !== 'undefined' && window.RedooDiagnostics
      ? window.RedooDiagnostics
      : typeof require === 'function'
        ? require('./diagnostics.js')
        : null;

  function navVerb(trigger) {
    if (trigger === 'reload') return 'Reload';
    if (trigger === 'spa') return 'Navigate to';
    if (trigger === 'back') return 'Go back to';
    return 'Go to';
  }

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
      case 'navigation':
        if (step.trigger === 'lost') return '**Left for another site** _(not recorded there)_';
        return `**${navVerb(step.trigger)}** ${displayPath(step.url, origin)}${iframe}`;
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

  function subLines(step, origin) {
    const out = [];
    for (const fb of step.fallbackSelectors || []) out.push(`   - fallback: \`${fb}\``);
    if (Diagnostics) {
      for (const issue of step.issues || []) {
        out.push(`   - **Error:** ${Diagnostics.describeIssue(issue, origin).replace(/`/g, "'")}`);
      }
    }
    if (step.issuesDropped) out.push(`   - **Error:** …and ${step.issuesDropped} more`);
    if (step.comment && step.comment.trim()) out.push(`   > 💬 ${step.comment.trim()}`);
    return out;
  }

  function errorSummary(steps) {
    const at = [];
    let n = 0;
    (steps || []).forEach((st, i) => {
      const k = (st.issues || []).length;
      if (k) {
        n += k;
        at.push(i + 1);
      }
    });
    if (!n) return '';
    const where = at.length === 1 ? `step ${at[0]}` : `steps ${at.slice(0, -1).join(', ')} and ${at[at.length - 1]}`;
    return `**Errors captured:** ${n}, right after ${where}`;
  }

  function describeStep(step, origin) {
    switch (step.action) {
      case 'navigation':
        if (step.trigger === 'lost') return 'Left for another site (not recorded there)';
        return `${navVerb(step.trigger)} ${displayPath(step.url, origin)}`;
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
    const errs = errorSummary(data.steps);
    if (errs) {
      lines.push('');
      lines.push(errs);
    }

    // Steps.
    lines.push('');
    lines.push('## Steps to reproduce');
    lines.push('');
    let n = 0;
    for (const step of data.steps || []) {
      n += 1;
      lines.push(`${n}. ${renderStep(step, origin)}`);
      for (const sub of subLines(step, origin)) lines.push(sub);
      const img = imageLine(step, n, opts);
      if (img) lines.push(img);
    }

    // Footer for the agent.
    lines.push('');
    lines.push(
      '*Replay in order. Use the fallback selector if the primary doesn\'t match. ' +
        'Lines beginning with `>` are notes on what\'s wrong. **Error** lines are console ' +
        'errors and failed requests seen right after that step. Secret-looking URL values ' +
        'are replaced with REDACTED.*'
    );

    return lines.join('\n') + '\n';
  }

  if (typeof window !== 'undefined') window.RedooMarkdown = { fromExport, describeStep };
  if (typeof module !== 'undefined' && module.exports) module.exports = { fromExport, describeStep };
})();
