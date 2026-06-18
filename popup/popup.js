const $ = (id) => document.getElementById(id);

async function refresh() {
  const state = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  $('idleView').classList.toggle('hidden', state.active);
  $('recView').classList.toggle('hidden', !state.active);
  if (state.active) {
    const where = state.tabTitle ? ` on “${state.tabTitle}”` : '';
    $('recInfo').textContent = `${state.stepCount} step${state.stepCount === 1 ? '' : 's'} captured${where}.`;
  } else {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const recordable = tab && /^(https?|file):/.test(tab.url || '');
    $('start').disabled = !recordable;
    $('status').textContent = recordable
      ? ''
      : 'This page can’t be recorded — open your app’s tab first.';
  }
}

$('start').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.runtime.sendMessage({ type: 'START_RECORDING', tabId: tab.id });
  window.close();
});

$('stopExport').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'OPEN_EXPORT_PANEL' });
  window.close();
});

$('discard').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'END_RECORDING' });
  refresh();
});

refresh();
