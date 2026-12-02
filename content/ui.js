// All in-page UI: floating widget, hover highlight, click flash, comment chips,
// and the export panel. Everything lives in one closed shadow root so page CSS
// can't touch it. Renders only in the top frame; iframes get a no-op API.
(() => {
  if (window.RedooUI) return;

  if (window !== window.top) {
    window.RedooUI = {
      show() {},
      hide() {},
      flashClick() {},
      offerNote() {},
      updateCount() {},
      showExportPanel() {},
      ownsEvent: () => false,
    };
    return;
  }

  const Z = 2147483647;
  const SVG = (inner) =>
    `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  const ICONS = {
    message: SVG('<path d="M20 4H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3v4l4-4h9a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1z"/>'),
    x: SVG('<path d="M6 6l12 12M18 6 6 18"/>'),
  };

  // Colour roles: graphite for controls, paper for surfaces, amber only as the
  // highlighter on page elements, red only for "recording" and for errors.
  const STYLE = `
    :host {
      all: initial;
      --ink: #23262B;
      --on-ink: #F2F2EF;
      --sheet: #FBFBF9;
      --text: #1E2125;
      --muted: #676B72;
      --rule: #DCDED8;
      --hover: #EFF0EC;
      --btn: #23262B;
      --on-btn: #F7F7F4;
      --amber: #D9A23C;
      --amber-ink: #2A1D05;
      --red: #C9332A;
      --red-wash: rgba(201, 51, 42, 0.07);
      --sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      --code: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    }
    @media (prefers-color-scheme: dark) {
      :host {
        --sheet: #212327;
        --text: #E8E9E5;
        --muted: #9A9EA5;
        --rule: #383B41;
        --hover: #2A2D32;
        --btn: #E8E9E5;
        --on-btn: #1B1D20;
        --red: #F06A5F;
        --red-wash: rgba(240, 106, 95, 0.10);
      }
    }
    * { box-sizing: border-box; font-family: var(--sans); }
    svg { width: 1.15em; height: 1.15em; display: inline-block; flex: none; }
    button { cursor: pointer; border: none; background: none; color: inherit; font: 500 12.5px/1 var(--sans); display: inline-flex; align-items: center; justify-content: center; gap: 6px; border-radius: 6px; }
    button:focus-visible, textarea:focus-visible { outline: 2px solid var(--amber); outline-offset: 2px; }
    textarea { display: block; width: 100%; background: var(--sheet); color: var(--text); border: 1px solid var(--rule); border-radius: 8px; padding: 9px 10px; font: 13px/1.45 var(--sans); resize: vertical; min-height: 64px; outline: none; }
    textarea:focus { border-color: var(--muted); }
    textarea::placeholder { color: var(--muted); }

    /* Recording widget: always graphite so it reads on light and dark pages. */
    .widget { position: fixed; right: 20px; bottom: 20px; z-index: ${Z}; display: none; align-items: center; gap: 10px; height: 36px; padding: 0 4px 0 13px; background: var(--ink); color: var(--on-ink); border-radius: 18px; font: 500 12.5px/1 var(--sans); cursor: grab; user-select: none; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.09), 0 8px 24px rgba(0,0,0,0.22), 0 1px 3px rgba(0,0,0,0.18); }
    .widget.visible { display: flex; }
    .widget .rec { width: 8px; height: 8px; border-radius: 50%; background: #E5483D; box-shadow: 0 0 0 3px rgba(229,72,61,0.22); animation: redoo-pulse 1.6s ease-in-out infinite; flex: none; }
    .widget .count { font-variant-numeric: tabular-nums; }
    .widget .errs { display: none; color: #FF8F84; font-variant-numeric: tabular-nums; }
    .widget .errs.on { display: inline; }
    .widget .stop { height: 28px; padding: 0 12px 0 10px; border-radius: 14px; background: var(--on-ink); color: var(--ink); }
    .widget .stop:hover { background: #FFFFFF; }
    .widget .stop .sq { width: 8px; height: 8px; border-radius: 1.5px; background: #E5483D; }
    @keyframes redoo-pulse { 50% { opacity: .35; } }

    /* Highlighter marks on the page. */
    .hover-box { position: fixed; z-index: ${Z - 1}; outline: 2px solid var(--amber); outline-offset: 1px; background: rgba(217,162,60,0.08); border-radius: 4px; pointer-events: none; display: none; }
    .hover-label { position: absolute; bottom: calc(100% + 6px); left: -3px; background: var(--amber); color: var(--amber-ink); font: 500 11.5px/1 var(--sans); padding: 4px 7px; border-radius: 4px; white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }
    .flash-box { position: fixed; z-index: ${Z - 1}; background: rgba(217,162,60,0.32); outline: 2px solid var(--amber); outline-offset: 1px; border-radius: 4px; pointer-events: none; opacity: 0; }
    .flash-box.flash { animation: redoo-flash .5s ease-out; }
    @keyframes redoo-flash { from { opacity: 1; } to { opacity: 0; } }

    .chip { position: fixed; z-index: ${Z}; display: none; align-items: center; gap: 6px; height: 28px; padding: 0 11px 0 9px; background: var(--ink); color: var(--on-ink); border-radius: 14px; font: 500 12px/1 var(--sans); cursor: pointer; user-select: none; box-shadow: 0 4px 14px rgba(0,0,0,0.2); }
    .chip svg { color: var(--amber); }
    .chip:hover { background: #30343A; }

    .popover { position: fixed; z-index: ${Z}; display: none; width: 280px; background: var(--sheet); color: var(--text); border-radius: 10px; padding: 10px; box-shadow: 0 0 0 1px var(--rule), 0 12px 32px rgba(0,0,0,0.2); }
    .popover-actions { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; }
    .popover .popover-actions button { height: 30px; font-size: 12.5px; }

    .btn { height: 32px; padding: 0 12px; border: 1px solid var(--rule); color: var(--text); }
    .btn:hover { background: var(--hover); }
    .btn-primary { height: 36px; padding: 0 14px; background: var(--btn); color: var(--on-btn); border: none; font-size: 13px; }
    .btn-primary:hover { opacity: .9; }
    .btn-text { height: 32px; padding: 0 4px; color: var(--muted); }
    .btn-text:hover { color: var(--text); }
    .btn-text.danger:hover { color: var(--red); }

    /* Review sheet, docked right so the page stays in view. */
    .overlay { position: fixed; inset: 0; z-index: ${Z}; display: none; background: rgba(18,20,23,0.28); }
    .overlay.visible { display: block; }
    .sheet { position: absolute; top: 12px; right: 12px; bottom: 12px; width: 440px; max-width: calc(100vw - 24px); display: flex; flex-direction: column; background: var(--sheet); color: var(--text); border-radius: 12px; box-shadow: 0 0 0 1px var(--rule), 0 24px 64px rgba(0,0,0,0.28); overflow: hidden; animation: redoo-in .18s ease-out; }
    @keyframes redoo-in { from { transform: translateX(14px); opacity: 0; } }
    .sheet-head { display: flex; align-items: flex-start; gap: 12px; padding: 18px 20px 14px; border-bottom: 1px solid var(--rule); }
    .sheet-title { font: 600 16px/1.25 var(--sans); }
    .sheet-sub { font: 12.5px/1.4 var(--sans); color: var(--muted); margin-top: 3px; }
    .sheet-sub .err { color: var(--red); }
    .close { margin-left: auto; width: 28px; height: 28px; color: var(--muted); font-size: 16px; }
    .close:hover { color: var(--text); background: var(--hover); }

    .steps { flex: 1; overflow: auto; padding: 14px 20px 6px; }
    .step { position: relative; display: grid; grid-template-columns: 26px 1fr auto; column-gap: 12px; padding-bottom: 14px; }
    .step::before { content: ""; position: absolute; left: 12.5px; top: 0; bottom: 0; width: 1px; background: var(--rule); }
    .step:first-child::before { top: 13px; }
    .step:last-child::before { bottom: auto; height: 13px; }
    .step:only-child::before { display: none; }
    .num { position: relative; z-index: 1; width: 26px; height: 26px; border-radius: 50%; background: var(--sheet); border: 1px solid var(--rule); color: var(--muted); font: 600 11.5px/1 var(--sans); font-variant-numeric: tabular-nums; display: flex; align-items: center; justify-content: center; }
    .step.has-issues .num { border-color: var(--red); color: var(--red); }
    .body { min-width: 0; padding-top: 4px; }
    .label { font: 13px/1.45 var(--sans); overflow-wrap: anywhere; }
    .detail { font: 11.5px/1.5 var(--code); color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
    .comment { margin-top: 6px; padding-left: 9px; border-left: 2px solid var(--amber); font: 12.5px/1.45 var(--sans); }
    .issue { margin-top: 6px; padding: 5px 8px; border-radius: 6px; background: var(--red-wash); color: var(--red); font: 11.5px/1.45 var(--code); overflow-wrap: anywhere; }
    .lost .label { color: var(--muted); }

    .thumb-wrap { position: relative; margin-top: 2px; }
    .thumb { display: block; width: 64px; height: 40px; object-fit: cover; object-position: top left; border-radius: 4px; border: 1px solid var(--rule); cursor: zoom-in; }
    .thumb-x { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; border-radius: 50%; background: var(--sheet); color: var(--muted); box-shadow: 0 0 0 1px var(--rule); font-size: 11px; opacity: 0; }
    .thumb-wrap:hover .thumb-x, .thumb-x:focus-visible { opacity: 1; }
    .thumb-x:hover { color: var(--red); }

    .foot { border-top: 1px solid var(--rule); padding: 14px 20px 14px; }
    .field-label { display: block; font: 600 13px/1.3 var(--sans); margin-bottom: 2px; }
    .field-hint { font: 12px/1.4 var(--sans); color: var(--muted); margin-bottom: 8px; }
    .actions { display: flex; gap: 6px; margin-top: 12px; }
    .actions .btn-primary { flex: 1; }
    .actions .btn { height: 36px; }
    .foot-row { display: flex; justify-content: space-between; align-items: center; margin-top: 10px; }
    .status { margin: 10px 0 0; font: 12.5px/1.4 var(--sans); color: var(--text); }
    .status:empty { display: none; }

    .lightbox { position: fixed; inset: 0; z-index: ${Z}; display: none; align-items: center; justify-content: center; background: rgba(0,0,0,0.82); cursor: zoom-out; }
    .lightbox img { max-width: 92vw; max-height: 92vh; border-radius: 6px; }

    @media (prefers-reduced-motion: reduce) {
      .widget .rec { animation: none; }
      .sheet { animation: none; }
      .flash-box.flash { animation-duration: .01s; }
    }
  `;

  const MARKUP = `
    <div class="widget" id="widget" title="Drag to move">
      <span class="rec" aria-hidden="true"></span>
      <span class="count" id="count">0 steps</span>
      <span class="errs" id="errs"></span>
      <button class="stop" id="stopBtn" title="Stop and review the recording"><span class="sq"></span>Stop</button>
    </div>
    <div class="hover-box" id="hoverBox"><span class="hover-label" id="hoverLabel"></span></div>
    <div class="flash-box" id="flashBox"></div>
    <div class="chip" id="chip" role="button" tabindex="0">${ICONS.message}Add a note</div>
    <div class="popover" id="popover">
      <textarea id="noteText" placeholder="What happened at this step? e.g. nothing happens on click"></textarea>
      <div class="popover-actions">
        <button class="btn" id="noteCancel">Cancel</button>
        <button class="btn-primary" id="noteSave">Save note</button>
      </div>
    </div>
    <div class="overlay" id="overlay">
      <div class="sheet" role="dialog" aria-labelledby="sheetTitle">
        <div class="sheet-head">
          <div>
            <div class="sheet-title" id="sheetTitle">Review recording</div>
            <div class="sheet-sub" id="exportSubtitle"></div>
          </div>
          <button class="close" id="closeBtn" aria-label="Close and keep recording">${ICONS.x}</button>
        </div>
        <div class="steps" id="stepList"></div>
        <div class="foot">
          <label class="field-label" for="finalNote">What went wrong?</label>
          <div class="field-hint">Say what you expected and what the agent should fix. The first line becomes the title.</div>
          <textarea id="finalNote" placeholder="Deleting an order leaves the row in the table"></textarea>
          <div class="actions">
            <button class="btn-primary" id="copyMdBtn">Copy as Markdown</button>
            <button class="btn" id="copyJsonBtn">Copy JSON</button>
            <button class="btn" id="downloadZipBtn">Download .zip</button>
          </div>
          <p class="status" id="toast" role="status"></p>
          <div class="foot-row">
            <button class="btn-text" id="resumeBtn">Keep recording</button>
            <button class="btn-text danger" id="finishBtn">Clear recording</button>
          </div>
        </div>
      </div>
    </div>
    <div class="lightbox" id="lightbox"><img id="lightboxImg" alt="Screenshot of this step"></div>
  `;

  let host = null;
  let root = null;
  const els = {};
  let chipTimer = null;
  let chipStepIndex = null;
  let popoverStepIndex = null;
  let shotMap = {};
  let removedShots = new Set();
  let panelSteps = [];
  let panelOrigin = '';
  let hoverRaf = null;
  let lastHoverEvent = null;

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

  function ensureUI() {
    if (host) return;
    host = document.createElement('div');
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    root.appendChild(style);
    const wrap = document.createElement('div');
    wrap.innerHTML = MARKUP;
    while (wrap.firstChild) root.appendChild(wrap.firstChild);
    for (const el of root.querySelectorAll('[id]')) els[el.id] = el;
    bindEvents();
    // Our UI lives in a shadow root, but composed events still bubble out to the
    // host page. Keystrokes trigger its shortcuts; pointer/click events on our
    // widget, note chip, popover, or export panel look like an "outside" click
    // and dismiss its open modals/menus; and focusin/focusout let a focus-trapping
    // modal yank focus out of our note field (so the user can't type). Each
    // leaks the user's in-progress data. Stop them at the host boundary so they
    // stay in our UI. This only affects events that originate inside our UI;
    // page events never pass through here, so recording (which listens on
    // window) and the page's own outside-click/focus-trap logic are unaffected.
    for (const type of [
      'keydown', 'keyup', 'keypress',
      'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu',
      'focusin', 'focusout',
    ]) {
      host.addEventListener(type, (e) => e.stopPropagation());
    }
    document.documentElement.appendChild(host);
  }

  function bindEvents() {
    els.stopBtn.addEventListener('click', showExportPanel);
    els.chip.addEventListener('click', openPopover);
    els.noteCancel.addEventListener('click', closePopover);
    els.noteSave.addEventListener('click', saveNote);
    els.noteText.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closePopover();
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) saveNote();
    });
    els.copyMdBtn.addEventListener('click', copyMarkdown);
    els.copyJsonBtn.addEventListener('click', copyJSON);
    els.downloadZipBtn.addEventListener('click', downloadZip);
    els.lightbox.addEventListener('click', () => (els.lightbox.style.display = 'none'));
    els.closeBtn.addEventListener('click', hideOverlay);
    els.overlay.addEventListener('click', (e) => {
      if (e.target === els.overlay) hideOverlay();
    });
    els.overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hideOverlay();
    });
    els.chip.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') openPopover();
    });
    els.resumeBtn.addEventListener('click', hideOverlay);
    els.finishBtn.addEventListener('click', () => send({ type: 'END_RECORDING' }));
    makeDraggable();
  }

  function hideOverlay() {
    els.overlay.classList.remove('visible');
  }

  function makeDraggable() {
    els.widget.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      const rect = els.widget.getBoundingClientRect();
      const offX = e.clientX - rect.left;
      const offY = e.clientY - rect.top;
      els.widget.setPointerCapture(e.pointerId);
      const move = (ev) => {
        els.widget.style.left = `${ev.clientX - offX}px`;
        els.widget.style.top = `${ev.clientY - offY}px`;
        els.widget.style.right = 'auto';
        els.widget.style.bottom = 'auto';
      };
      const up = () => {
        els.widget.removeEventListener('pointermove', move);
        els.widget.removeEventListener('pointerup', up);
      };
      els.widget.addEventListener('pointermove', move);
      els.widget.addEventListener('pointerup', up);
    });
  }

  // --- hover highlight -------------------------------------------------------

  function onMouseMove(e) {
    lastHoverEvent = e;
    if (!hoverRaf) hoverRaf = requestAnimationFrame(updateHover);
  }

  function onScroll() {
    els.hoverBox.style.display = 'none';
  }

  function updateHover() {
    hoverRaf = null;
    const e = lastHoverEvent;
    if (!e) return;
    const t = e.target;
    if (!t || t === document.body || t === document.documentElement || ownsEvent(e)) {
      els.hoverBox.style.display = 'none';
      return;
    }
    const el = window.RedooSelector.interactiveTarget(t);
    if (!el || el === document.body || el === document.documentElement) {
      els.hoverBox.style.display = 'none';
      return;
    }
    const rect = el.getBoundingClientRect();
    Object.assign(els.hoverBox.style, {
      display: 'block',
      left: `${rect.left - 2}px`,
      top: `${rect.top - 2}px`,
      width: `${rect.width + 4}px`,
      height: `${rect.height + 4}px`,
    });
    els.hoverLabel.textContent = window.RedooSelector.shortDescription(el);
  }

  // --- click feedback + comment chip -----------------------------------------

  function flashClick(el) {
    ensureUI();
    const rect = el.getBoundingClientRect();
    Object.assign(els.flashBox.style, {
      left: `${rect.left - 2}px`,
      top: `${rect.top - 2}px`,
      width: `${rect.width + 4}px`,
      height: `${rect.height + 4}px`,
    });
    els.flashBox.classList.remove('flash');
    void els.flashBox.offsetWidth; // restart the animation
    els.flashBox.classList.add('flash');
  }

  function offerNote(el, stepIndex) {
    ensureUI();
    closePopover();
    const rect = el.getBoundingClientRect();
    chipStepIndex = stepIndex;
    const left = Math.min(Math.max(rect.left, 8), window.innerWidth - 130);
    const top = rect.top > 44 ? rect.top - 38 : rect.bottom + 8;
    Object.assign(els.chip.style, { display: 'flex', left: `${left}px`, top: `${top}px` });
    clearTimeout(chipTimer);
    chipTimer = setTimeout(hideChip, 4000);
  }

  function hideChip() {
    clearTimeout(chipTimer);
    els.chip.style.display = 'none';
  }

  function openPopover() {
    if (chipStepIndex == null) return;
    popoverStepIndex = chipStepIndex;
    const chipRect = els.chip.getBoundingClientRect();
    hideChip();
    const left = Math.min(Math.max(chipRect.left, 8), window.innerWidth - 290);
    const top = Math.min(Math.max(chipRect.top, 8), window.innerHeight - 160);
    Object.assign(els.popover.style, { display: 'block', left: `${left}px`, top: `${top}px` });
    els.noteText.value = '';
    els.noteText.focus();
  }

  function closePopover() {
    els.popover.style.display = 'none';
    popoverStepIndex = null;
  }

  async function saveNote() {
    const comment = els.noteText.value.trim();
    if (comment && popoverStepIndex != null) {
      await send({ type: 'UPDATE_STEP_COMMENT', stepIndex: popoverStepIndex, comment });
    }
    closePopover();
  }

  // --- export panel -----------------------------------------------------------

  function modalHost(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return location.host;
    }
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function renderStepList(steps, origin) {
    panelSteps = steps;
    panelOrigin = origin;
    els.stepList.innerHTML = '';
    steps.forEach((step, i) => {
      const issues = step.issues || [];
      const row = document.createElement('div');
      row.className = 'step';
      if (issues.length) row.classList.add('has-issues');
      if (step.trigger === 'lost') row.classList.add('lost');

      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(i + 1);

      const body = document.createElement('div');
      body.className = 'body';
      const label = document.createElement('div');
      label.className = 'label';
      label.textContent = window.RedooMarkdown.describeStep(step, origin);
      body.appendChild(label);
      if (step.action === 'click' && step.selector) {
        const detail = document.createElement('div');
        detail.className = 'detail';
        detail.textContent = step.selector;
        detail.title = step.selector;
        body.appendChild(detail);
      }
      if (step.comment && step.comment.trim()) {
        const c = document.createElement('div');
        c.className = 'comment';
        c.textContent = step.comment.trim();
        body.appendChild(c);
      }
      for (const issue of issues) {
        const line = document.createElement('div');
        line.className = 'issue';
        line.textContent = window.RedooDiagnostics.describeIssue(issue, origin);
        body.appendChild(line);
      }
      if (step.issuesDropped) {
        const more = document.createElement('div');
        more.className = 'issue';
        more.textContent = `…and ${step.issuesDropped} more`;
        body.appendChild(more);
      }

      row.append(num, body);

      const shotId = step.shot && step.shot.id;
      if (shotId && shotMap[shotId] && !removedShots.has(shotId)) {
        const wrap = document.createElement('span');
        wrap.className = 'thumb-wrap';
        const thumb = document.createElement('img');
        thumb.className = 'thumb';
        thumb.src = shotMap[shotId];
        thumb.alt = `Screenshot of step ${i + 1}`;
        thumb.addEventListener('click', () => openLightbox(shotMap[shotId]));
        const rm = document.createElement('button');
        rm.className = 'thumb-x';
        rm.innerHTML = ICONS.x;
        rm.title = 'Leave this screenshot out of the export';
        rm.setAttribute('aria-label', rm.title);
        rm.addEventListener('click', (ev) => {
          ev.stopPropagation();
          removedShots.add(shotId);
          renderStepList(panelSteps, panelOrigin);
        });
        wrap.append(thumb, rm);
        row.appendChild(wrap);
      }
      els.stepList.appendChild(row);
    });
  }

  function openLightbox(src) {
    els.lightboxImg.src = src;
    els.lightbox.style.display = 'flex';
  }

  async function showExportPanel() {
    ensureUI();
    hideChip();
    closePopover();
    els.hoverBox.style.display = 'none';
    const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: '' });
    const data = (resp && resp.data) || { steps: [], app: {} };
    const steps = data.steps || [];
    const origin = (data.app && data.app.origin) || '';
    const shotsResp = await send({ type: 'GET_SHOTS' });
    shotMap = (shotsResp && shotsResp.shots) || {};
    removedShots = new Set();
    const issueCount = window.RedooDiagnostics.countIssues(steps);
    els.exportSubtitle.textContent = `${plural(steps.length, 'step')} on ${modalHost(origin)}`;
    if (issueCount) {
      const err = document.createElement('span');
      err.className = 'err';
      err.textContent = `, ${plural(issueCount, 'error')} captured`;
      els.exportSubtitle.appendChild(err);
    }
    renderStepList(steps, origin);
    els.toast.textContent = '';
    els.overlay.classList.add('visible');
    els.finalNote.focus();
  }

  function activeShotMap() {
    const m = {};
    for (const id of Object.keys(shotMap)) if (!removedShots.has(id)) m[id] = shotMap[id];
    return m;
  }

  function dataUrlToBytes(dataUrl) {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function exportJSON() {
    const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: els.finalNote.value.trim() });
    const data = (resp && resp.data) || { steps: [], app: {} };
    const map = activeShotMap();
    const steps = (data.steps || []).map((st) =>
      st.shot && map[st.shot.id] ? { ...st, screenshot: map[st.shot.id] } : st
    );
    return JSON.stringify({ ...data, steps }, null, 2);
  }

  async function exportMarkdown() {
    const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: els.finalNote.value.trim() });
    const data = (resp && resp.data) || { steps: [], app: {} };
    return window.RedooMarkdown.fromExport(data, { images: 'embed', imageMap: activeShotMap() });
  }

  function toast(text) {
    els.toast.textContent = text;
  }

  async function writeClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Insecure context (http://) — fall back to a hidden textarea.
      // Must live in the light DOM: execCommand('copy') can't read a selection
      // inside our closed shadow root.
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
  }

  function downloadBytes(bytes, ext, mime) {
    const blob = new Blob([bytes], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    a.download = `redoo-${location.hostname || 'recording'}-${stamp}.${ext}`;
    root.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async function copyJSON() {
    await writeClipboard(await exportJSON());
    toast('JSON copied. Paste it into your agent, then clear the recording.');
  }

  async function copyMarkdown() {
    await writeClipboard(await exportMarkdown());
    toast('Markdown copied. Paste it into your agent, then clear the recording.');
  }

  async function downloadZip() {
    try {
      const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: els.finalNote.value.trim() });
      const data = (resp && resp.data) || { steps: [], app: {} };
      const map = activeShotMap();
      const steps = data.steps || [];

      const md = window.RedooMarkdown.fromExport(data, { images: 'files', imageMap: map });
      // INVARIANT: filename uses the 1-based step number (i+1) over data.steps in order.
      // ui.js (i+1) and markdown.js (n) MUST use the identical scheme so the
      // images/step-NN.jpg links in recording.md resolve to the actual zip entries,
      // and screenshotFile values in recording.json match those same zip entries.
      const jsonSteps = steps.map((st, i) =>
        st.shot && map[st.shot.id]
          ? { ...st, screenshotFile: `images/step-${String(i + 1).padStart(2, '0')}.jpg` }
          : st
      );
      const json = JSON.stringify({ ...data, steps: jsonSteps }, null, 2);

      const files = [
        { name: 'recording.md', bytes: new TextEncoder().encode(md) },
        { name: 'recording.json', bytes: new TextEncoder().encode(json) },
      ];
      steps.forEach((st, i) => {
        if (st.shot && map[st.shot.id]) {
          files.push({
            name: `images/step-${String(i + 1).padStart(2, '0')}.jpg`,
            bytes: dataUrlToBytes(map[st.shot.id]),
          });
        }
      });

      downloadBytes(window.RedooZip.buildZip(files), 'zip', 'application/zip');
      toast('Downloaded the .zip. Clear the recording when you’re done.');
    } catch {
      toast('Couldn’t build the .zip. Copy as Markdown still works.');
    }
  }

  // --- public API -------------------------------------------------------------

  function show() {
    ensureUI();
    els.widget.classList.add('visible');
    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('scroll', onScroll, true);
  }

  function hide() {
    if (!host) return;
    window.removeEventListener('mousemove', onMouseMove, true);
    window.removeEventListener('scroll', onScroll, true);
    els.widget.classList.remove('visible');
    els.hoverBox.style.display = 'none';
    els.overlay.classList.remove('visible');
    hideChip();
    closePopover();
  }

  function updateCount(n, issues) {
    if (!host) return;
    els.count.textContent = plural(n, 'step');
    els.errs.textContent = issues ? plural(issues, 'error') : '';
    els.errs.classList.toggle('on', !!issues);
  }

  function ownsEvent(e) {
    return host ? e.composedPath().includes(host) : false;
  }

  window.RedooUI = { show, hide, flashClick, offerNote, updateCount, showExportPanel, ownsEvent };
})();
