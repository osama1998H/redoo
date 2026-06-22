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
    `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
  const ICONS = {
    route: SVG('<circle cx="6" cy="18.5" r="2.1" fill="currentColor" stroke="none"/><circle cx="18" cy="5.5" r="2.1" fill="currentColor" stroke="none"/><path d="M8 18.5h4.5a3.5 3.5 0 0 0 0-7h-1a3.5 3.5 0 0 1 0-7h4.5"/>'),
    stop: SVG('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
    message: SVG('<path d="M20 4H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3v4l4-4h9a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1z"/>'),
    x: SVG('<path d="M6 6l12 12M18 6 6 18"/>'),
    copy: SVG('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
    code: SVG('<path d="M8 9l-3 3 3 3M16 9l3 3-3 3"/>'),
    download: SVG('<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>'),
    play: SVG('<path d="M7 5l11 7-11 7z"/>'),
    check: SVG('<path d="M5 12l5 5 9-11"/>'),
    arrowRight: SVG('<path d="M5 12h14M13 6l6 6-6 6"/>'),
    cursorText: SVG('<path d="M12 6v12M9 6h6M9 18h6"/>'),
    cornerDownLeft: SVG('<path d="M20 5v6a3 3 0 0 1-3 3H5"/><path d="M9 10l-4 4 4 4"/>'),
    pointer: SVG('<path d="M6 3l15 7-7 2-2 7z"/>'),
  };
  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    svg { width: 1.3em; height: 1.3em; display: inline-block; vertical-align: -0.22em; flex: none; }
    button { cursor: pointer; border: none; border-radius: 8px; font-size: 12px; font-weight: 500; padding: 8px 12px; background: #1E2024; color: #ECECEE; display: inline-flex; align-items: center; gap: 6px; }
    button:hover { background: #26282E; }
    textarea { width: 100%; background: #0F1113; color: #ECECEE; border: 1px solid rgba(255,255,255,0.11); border-radius: 9px; padding: 10px 11px; font-size: 12.5px; font-family: inherit; resize: vertical; min-height: 62px; outline: none; }
    textarea:focus { border-color: #D9A23C; }

    .widget { position: fixed; right: 20px; bottom: 20px; z-index: ${Z}; display: none; align-items: center; gap: 9px; background: #16181B; color: #ECECEE; border: 1px solid rgba(255,255,255,0.10); border-radius: 999px; padding: 7px 8px 7px 13px; font-size: 12px; cursor: grab; user-select: none; }
    .widget.visible { display: flex; }
    .widget .dot { width: 9px; height: 9px; border-radius: 50%; background: #F0574E; animation: redoo-pulse 1.2s ease-in-out infinite; flex: none; }
    .widget .route-ic { color: #D9A23C; font-size: 15px; display: inline-flex; }
    .widget .count { min-width: 46px; }
    .widget .stop { background: #F0574E; color: #fff; border-radius: 999px; padding: 6px 12px; font-size: 12px; }
    .widget .stop:hover { background: #F2675F; }
    @keyframes redoo-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }

    .hover-box { position: fixed; z-index: ${Z - 1}; border: 2px solid #D9A23C; background: rgba(217,162,60,0.10); border-radius: 5px; pointer-events: none; display: none; }
    .hover-label { position: absolute; top: -22px; left: -2px; background: #D9A23C; color: #2A1D05; font-size: 11px; padding: 2px 7px; border-radius: 4px; white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }
    .flash-box { position: fixed; z-index: ${Z - 1}; border: 2px solid #D9A23C; background: rgba(217,162,60,0.18); border-radius: 5px; pointer-events: none; opacity: 0; }
    .flash-box.flash { animation: redoo-flash .6s ease-out; }
    @keyframes redoo-flash { 0% { opacity: 1; } 100% { opacity: 0; } }

    .chip { position: fixed; z-index: ${Z}; display: none; align-items: center; gap: 7px; background: #16181B; color: #ECECEE; font-size: 12px; padding: 6px 11px; border-radius: 999px; cursor: pointer; border: 1px solid rgba(255,255,255,0.10); user-select: none; }
    .chip svg { color: #D9A23C; font-size: 15px; }
    .chip:hover { background: #1E2024; }

    .popover { position: fixed; z-index: ${Z}; display: none; width: 270px; background: #16181B; border: 1px solid rgba(255,255,255,0.10); border-radius: 12px; padding: 10px; }
    .popover-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px; }
    .popover .save { background: #D9A23C; color: #2A1D05; }
    .popover .save:hover { background: #E2AE4F; }

    .overlay { position: fixed; inset: 0; z-index: ${Z}; display: none; background: rgba(8,9,11,0.64); align-items: center; justify-content: center; }
    .overlay.visible { display: flex; }
    .modal { width: 444px; max-width: calc(100vw - 40px); background: #16181B; color: #ECECEE; border: 1px solid rgba(255,255,255,0.10); border-radius: 16px; padding: 20px; }
    .modal-head { display: flex; align-items: flex-start; gap: 11px; margin-bottom: 16px; }
    .modal-logo { width: 30px; height: 30px; border-radius: 8px; background: #D9A23C; color: #2A1D05; display: flex; align-items: center; justify-content: center; flex: none; font-size: 17px; }
    .modal-title { font-size: 16px; font-weight: 500; color: #ECECEE; }
    .modal-sub { font-size: 12px; color: #9A9CA1; margin-top: 1px; }
    .modal-close { margin-left: auto; background: transparent; color: #7E8187; padding: 2px; font-size: 18px; }
    .modal-close:hover { background: transparent; color: #C7C9CD; }
    .modal textarea { margin-bottom: 16px; }

    .step-list { background: #121417; border: 1px solid rgba(255,255,255,0.06); border-radius: 10px; padding: 4px; margin-bottom: 16px; max-height: 190px; overflow: auto; }
    .step { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 8px; }
    .step:hover { background: #1E2024; }
    .step-idx { width: 19px; height: 19px; border-radius: 50%; background: #22242A; color: #9A9CA1; font-size: 11px; display: flex; align-items: center; justify-content: center; flex: none; }
    .step-ic { color: #6E7177; font-size: 15px; display: inline-flex; flex: none; }
    .step-label { font-size: 12.5px; color: #D7D8DA; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .step-note { color: #D9A23C; font-size: 14px; display: inline-flex; flex: none; }

    .primary { width: 100%; justify-content: center; background: #D9A23C; color: #2A1D05; border-radius: 9px; padding: 11px; font-size: 13px; margin-bottom: 8px; }
    .primary:hover { background: #E2AE4F; }
    .sec-row { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-bottom: 16px; }
    .sec { justify-content: center; background: transparent; border: 1px solid rgba(255,255,255,0.13); color: #C7C9CD; padding: 8px; border-radius: 8px; }
    .sec:hover { background: #1E2024; }
    .modal-foot { display: flex; align-items: center; justify-content: space-between; border-top: 1px solid rgba(255,255,255,0.06); padding-top: 14px; }
    .ghost { background: transparent; color: #C7C9CD; padding: 7px 0; }
    .ghost:hover { background: transparent; color: #ECECEE; }
    .danger { background: transparent; border: 1px solid rgba(240,87,78,0.34); color: #F2756D; padding: 7px 14px; border-radius: 8px; }
    .danger:hover { background: rgba(240,87,78,0.08); }
    .toast { display: none; color: #D9A23C; font-size: 12px; margin: 10px 0 0; }
    .thumb-wrap { position: relative; flex: none; margin-left: 4px; }
    .thumb { height: 30px; width: auto; max-width: 64px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.14); object-fit: cover; cursor: zoom-in; display: block; }
    .thumb-x { position: absolute; top: -7px; right: -7px; width: 17px; height: 17px; padding: 0; border-radius: 50%; background: #F0574E; color: #fff; display: flex; align-items: center; justify-content: center; }
    .thumb-x:hover { background: #F2675F; }
    .thumb-x svg { width: 11px; height: 11px; }
    .lightbox { position: fixed; inset: 0; z-index: ${Z}; display: none; align-items: center; justify-content: center; background: rgba(0,0,0,0.85); cursor: zoom-out; }
    .lightbox img { max-width: 92vw; max-height: 92vh; border-radius: 8px; box-shadow: 0 8px 40px rgba(0,0,0,0.6); }
  `;

  const MARKUP = `
    <div class="widget" id="widget">
      <span class="dot"></span>
      <span class="route-ic">${ICONS.route}</span>
      <span class="count" id="count">0 steps</span>
      <button class="stop" id="stopBtn" title="Stop and export the recording">${ICONS.stop}Stop</button>
    </div>
    <div class="hover-box" id="hoverBox"><span class="hover-label" id="hoverLabel"></span></div>
    <div class="flash-box" id="flashBox"></div>
    <div class="chip" id="chip">${ICONS.message}Add note</div>
    <div class="popover" id="popover">
      <textarea id="noteText" placeholder="Note for this step… e.g. this button does nothing"></textarea>
      <div class="popover-actions">
        <button id="noteCancel">Cancel</button>
        <button class="save" id="noteSave">Save note</button>
      </div>
    </div>
    <div class="overlay" id="overlay">
      <div class="modal">
        <div class="modal-head">
          <span class="modal-logo">${ICONS.route}</span>
          <div>
            <div class="modal-title">Export recording</div>
            <div class="modal-sub" id="exportSubtitle"></div>
          </div>
          <button class="modal-close" id="closeBtn" aria-label="Close">${ICONS.x}</button>
        </div>
        <div class="step-list" id="stepList"></div>
        <textarea id="finalNote" placeholder="What's wrong, and what should the agent fix?"></textarea>
        <button class="primary" id="copyMdBtn">${ICONS.copy}Copy Markdown</button>
        <div class="sec-row">
          <button class="sec" id="copyJsonBtn">${ICONS.code}Copy JSON</button>
          <button class="sec" id="downloadZipBtn">${ICONS.download}.zip</button>
        </div>
        <div class="modal-foot">
          <button class="ghost" id="resumeBtn">${ICONS.play}Resume</button>
          <button class="danger" id="finishBtn">${ICONS.check}Finish</button>
        </div>
        <p class="toast" id="toast"></p>
      </div>
    </div>
    <div class="lightbox" id="lightbox"><img id="lightboxImg" alt="Step screenshot"></div>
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

  const ACTION_ICON = {
    navigation: 'arrowRight',
    input: 'cursorText',
    keypress: 'cornerDownLeft',
    click: 'pointer',
  };

  function modalHost(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return location.host;
    }
  }

  function renderStepList(steps, origin) {
    panelSteps = steps;
    panelOrigin = origin;
    els.stepList.innerHTML = '';
    steps.forEach((step, i) => {
      const row = document.createElement('div');
      row.className = 'step';
      const idx = document.createElement('span');
      idx.className = 'step-idx';
      idx.textContent = String(i + 1);
      const ic = document.createElement('span');
      ic.className = 'step-ic';
      ic.innerHTML = ICONS[ACTION_ICON[step.action] || 'arrowRight'];
      const label = document.createElement('span');
      label.className = 'step-label';
      label.textContent = window.RedooMarkdown.describeStep(step, origin);
      row.append(idx, ic, label);
      if (step.comment && step.comment.trim()) {
        const note = document.createElement('span');
        note.className = 'step-note';
        note.innerHTML = ICONS.message;
        row.appendChild(note);
      }
      const shotId = step.shot && step.shot.id;
      if (shotId && shotMap[shotId] && !removedShots.has(shotId)) {
        const wrap = document.createElement('span');
        wrap.className = 'thumb-wrap';
        const thumb = document.createElement('img');
        thumb.className = 'thumb';
        thumb.src = shotMap[shotId];
        thumb.addEventListener('click', () => openLightbox(shotMap[shotId]));
        const rm = document.createElement('button');
        rm.className = 'thumb-x';
        rm.innerHTML = ICONS.x;
        rm.title = 'Remove this screenshot from the export';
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
    const n = steps.length;
    els.exportSubtitle.textContent = `${n} step${n === 1 ? '' : 's'} · ${modalHost(origin)}`;
    renderStepList(steps, origin);
    els.toast.style.display = 'none';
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
    els.toast.style.display = 'block';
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
    toast('JSON copied! Paste it into your AI agent, then hit Finish.');
  }

  async function copyMarkdown() {
    await writeClipboard(await exportMarkdown());
    toast('Markdown copied! Paste it into your AI agent, then hit Finish.');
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
      toast('Downloaded .zip. Hit Finish when you are done.');
    } catch {
      toast('Export failed — try Copy Markdown instead.');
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

  function updateCount(n) {
    if (!host) return;
    els.count.textContent = `${n} step${n === 1 ? '' : 's'}`;
  }

  function ownsEvent(e) {
    return host ? e.composedPath().includes(host) : false;
  }

  window.RedooUI = { show, hide, flashClick, offerNote, updateCount, showExportPanel, ownsEvent };
})();
