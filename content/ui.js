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
  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    button { cursor: pointer; border: none; border-radius: 7px; font-size: 12px; font-weight: 600; padding: 7px 12px; background: #2a3040; color: #fff; }
    button:hover { filter: brightness(1.15); }
    button.primary { background: #4f8cff; }
    button.danger { background: #e53935; }
    textarea { width: 100%; background: #12151d; color: #eee; border: 1px solid #3a4050; border-radius: 7px; padding: 8px; font-size: 12px; font-family: inherit; resize: vertical; min-height: 60px; outline: none; }
    textarea:focus { border-color: #4f8cff; }

    .widget { position: fixed; right: 20px; bottom: 20px; z-index: ${Z}; display: none; align-items: center; gap: 10px; background: #1e222d; color: #fff; border-radius: 999px; padding: 8px 10px 8px 14px; box-shadow: 0 4px 16px rgba(0,0,0,.35); font-size: 13px; cursor: grab; user-select: none; }
    .widget.visible { display: flex; }
    .widget button { border-radius: 999px; padding: 6px 12px; background: #e53935; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #e53935; animation: redoo-pulse 1.2s ease-in-out infinite; }
    @keyframes redoo-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .4; transform: scale(.8); } }
    .count { min-width: 50px; text-align: center; }

    .hover-box { position: fixed; z-index: ${Z - 1}; border: 2px solid #4f8cff; background: rgba(79,140,255,.08); border-radius: 3px; pointer-events: none; display: none; }
    .hover-label { position: absolute; top: -24px; left: -2px; background: #4f8cff; color: #fff; font-size: 11px; padding: 2px 7px; border-radius: 4px; white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }

    .flash-box { position: fixed; z-index: ${Z - 1}; border: 2px solid #2ecc71; background: rgba(46,204,113,.18); border-radius: 3px; pointer-events: none; opacity: 0; }
    .flash-box.flash { animation: redoo-flash .6s ease-out; }
    @keyframes redoo-flash { 0% { opacity: 1; } 100% { opacity: 0; } }

    .chip { position: fixed; z-index: ${Z}; display: none; background: #1e222d; color: #fff; font-size: 12px; padding: 6px 11px; border-radius: 999px; cursor: pointer; box-shadow: 0 2px 10px rgba(0,0,0,.35); border: 1px solid #3a4050; user-select: none; }
    .chip:hover { background: #2a3040; }

    .popover { position: fixed; z-index: ${Z}; display: none; width: 270px; background: #1e222d; border: 1px solid #3a4050; border-radius: 10px; padding: 10px; box-shadow: 0 8px 30px rgba(0,0,0,.45); }
    .popover-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px; }

    .overlay { position: fixed; inset: 0; z-index: ${Z}; display: none; background: rgba(0,0,0,.55); align-items: center; justify-content: center; }
    .overlay.visible { display: flex; }
    .modal { width: 460px; max-width: calc(100vw - 40px); background: #1e222d; color: #fff; border-radius: 14px; padding: 20px; box-shadow: 0 16px 60px rgba(0,0,0,.5); }
    .modal h2 { margin: 0 0 6px; font-size: 16px; font-weight: 700; }
    .modal p { margin: 0 0 12px; font-size: 12px; color: #9aa3b5; }
    .modal textarea { min-height: 90px; }
    .modal-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; flex-wrap: wrap; }
    .toast { display: none; color: #2ecc71; font-size: 12px; margin: 10px 0 0; }
  `;

  const MARKUP = `
    <div class="widget" id="widget">
      <span class="dot"></span>
      <span class="count" id="count">0 steps</span>
      <button id="stopBtn" title="Stop and export the recording">Stop</button>
    </div>
    <div class="hover-box" id="hoverBox"><span class="hover-label" id="hoverLabel"></span></div>
    <div class="flash-box" id="flashBox"></div>
    <div class="chip" id="chip">💬 Add note</div>
    <div class="popover" id="popover">
      <textarea id="noteText" placeholder="Note for this step… e.g. “this button does nothing”"></textarea>
      <div class="popover-actions">
        <button id="noteCancel">Cancel</button>
        <button id="noteSave" class="primary">Save note</button>
      </div>
    </div>
    <div class="overlay" id="overlay">
      <div class="modal">
        <h2>Export recording</h2>
        <p id="exportSummary"></p>
        <textarea id="finalNote" placeholder="Final note for the AI agent — what's wrong, and what should it fix?"></textarea>
        <div class="modal-actions">
          <button id="resumeBtn">Resume</button>
          <button id="downloadBtn">Download .json</button>
          <button id="copyBtn">Copy JSON</button>
          <button id="downloadMdBtn">Download .md</button>
          <button id="copyMdBtn" class="primary">Copy MD</button>
          <button id="finishBtn" class="danger">Finish</button>
        </div>
        <p class="toast" id="toast"></p>
      </div>
    </div>
  `;

  let host = null;
  let root = null;
  const els = {};
  let chipTimer = null;
  let chipStepIndex = null;
  let popoverStepIndex = null;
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
    els.copyBtn.addEventListener('click', copyJSON);
    els.downloadBtn.addEventListener('click', downloadJSON);
    els.copyMdBtn.addEventListener('click', copyMarkdown);
    els.downloadMdBtn.addEventListener('click', downloadMarkdown);
    els.resumeBtn.addEventListener('click', () => els.overlay.classList.remove('visible'));
    els.finishBtn.addEventListener('click', () => send({ type: 'END_RECORDING' }));
    makeDraggable();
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
    Object.assign(els.chip.style, { display: 'block', left: `${left}px`, top: `${top}px` });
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

  async function showExportPanel() {
    ensureUI();
    hideChip();
    closePopover();
    els.hoverBox.style.display = 'none';
    const state = await send({ type: 'GET_STATE' });
    const n = state ? state.stepCount : 0;
    els.exportSummary.textContent =
      `${n} step${n === 1 ? '' : 's'} recorded on ${location.origin}. ` +
      'Add a final note, then copy or download it for your AI agent.';
    els.toast.style.display = 'none';
    els.overlay.classList.add('visible');
    els.finalNote.focus();
  }

  async function exportJSON() {
    const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: els.finalNote.value.trim() });
    return JSON.stringify(resp.data, null, 2);
  }

  async function exportMarkdown() {
    const resp = await send({ type: 'GET_EXPORT_DATA', finalNote: els.finalNote.value.trim() });
    return window.RedooMarkdown.fromExport(resp.data);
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

  function download(text, ext, mime) {
    const blob = new Blob([text], { type: mime });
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

  async function downloadJSON() {
    download(await exportJSON(), 'json', 'application/json');
    toast('Downloaded JSON. Hit Finish when you are done.');
  }

  async function copyMarkdown() {
    await writeClipboard(await exportMarkdown());
    toast('Markdown copied! Paste it into your AI agent, then hit Finish.');
  }

  async function downloadMarkdown() {
    download(await exportMarkdown(), 'md', 'text/markdown');
    toast('Downloaded Markdown. Hit Finish when you are done.');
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
