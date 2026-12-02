const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function show(view) {
  $('idleView').classList.toggle('hidden', view !== 'idle');
  $('recView').classList.toggle('hidden', view !== 'rec');
}

async function renderShortcut() {
  const cmds = await chrome.commands.getAll();
  const cmd = cmds.find((c) => c.name === 'toggle-recording');
  const html = cmd && cmd.shortcut
    ? `Shortcut ${(cmd.shortcut.includes('+') ? cmd.shortcut.split('+') : [...cmd.shortcut])
        .map((k) => `<kbd>${k}</kbd>`)
        .join(' ')}`
    : '<a href="#" id="setShortcut">Set a keyboard shortcut</a>';
  $('shortcut').innerHTML = html;
  $('shortcutRec').innerHTML = cmd && cmd.shortcut ? html : '';
  const link = document.getElementById('setShortcut');
  if (link) {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    });
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function refresh() {
  let state = await send({ type: 'GET_STATE' });
  const tab = await activeTab();

  if (!state.active) {
    show('idle');
    const recordable = tab && /^(https?|file):/.test(tab.url || '');
    $('start').disabled = !recordable;
    $('idleError').textContent = recordable
      ? ''
      : 'Redoo can’t record this page. Switch to your app’s tab and open Redoo there.';
    return;
  }

  // Opening the popup grants access to this tab. If the recording paused
  // because the tab left the site, pick it back up here.
  if (state.access === 'lost' && tab && tab.id === state.tabId) {
    await send({ type: 'REATTACH', tabId: tab.id });
    state = await send({ type: 'GET_STATE' });
  }

  show('rec');
  const paused = state.access === 'lost';
  $('statusLine').innerHTML = paused
    ? '<span class="pause"></span>Paused'
    : '<span class="rec"></span>Recording';
  $('where').textContent = state.tabTitle;
  $('pausedNote').classList.toggle('hidden', !paused);
  $('pausedNote').textContent =
    tab && tab.id === state.tabId
      ? 'Redoo can’t record this page. Go back to your app in this tab, then open Redoo to keep recording.'
      : 'The recorded tab left the site. Open that tab on your app, then open Redoo to keep recording.';
  $('counts').innerHTML = '';
  $('counts').append(plural(state.stepCount, 'step'));
  if (state.issueCount) {
    const err = document.createElement('span');
    err.className = 'err';
    err.textContent = `, ${plural(state.issueCount, 'error')}`;
    $('counts').append(err);
  }
}

$('start').addEventListener('click', async () => {
  const tab = await activeTab();
  $('start').disabled = true;
  const resp = await send({ type: 'START_RECORDING', tabId: tab.id });
  if (resp && resp.ok) return window.close();
  $('start').disabled = false;
  $('idleError').textContent = (resp && resp.error) || 'Couldn’t start recording on this page.';
});

$('stopExport').addEventListener('click', async () => {
  const resp = await send({ type: 'OPEN_EXPORT_PANEL' });
  if (resp && resp.ok) return window.close();
  // The page can't show the review sheet (Redoo has no access there).
  $('stopExport').classList.add('hidden');
  $('copyFallback').classList.remove('hidden');
  $('recError').textContent = 'The review sheet can’t open on this page. You can still copy the recording from here.';
});

$('copyFallback').addEventListener('click', async () => {
  const { data } = await send({ type: 'GET_EXPORT_DATA', finalNote: '' });
  const { shots } = await send({ type: 'GET_SHOTS' });
  const md = window.RedooMarkdown.fromExport(data, { images: 'embed', imageMap: shots || {} });
  await navigator.clipboard.writeText(md);
  $('recError').textContent = '';
  $('copyFallback').textContent = 'Copied';
});

$('discard').addEventListener('click', async () => {
  await send({ type: 'END_RECORDING' });
  refresh();
});

renderShortcut();
refresh();
