'use strict';

const status = document.getElementById('status');
const site = document.getElementById('site');
const toggle = document.getElementById('toggle');

function render(enabled) {
  status.textContent = enabled
    ? 'Protection is on (reload open tabs to apply).'
    : 'Protection is off.';
  toggle.textContent = enabled ? 'Turn off' : 'Turn on';
  toggle.disabled = false;
}

chrome.storage.local.get({ enabled: false }, ({ enabled }) => {
  render(enabled === true);
});

chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (tab && tab.url) {
    try {
      site.textContent = new URL(tab.url).hostname || 'This browser page';
    } catch {
      site.textContent = 'This page does not support the site indicator.';
    }
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.enabled) {
    render(changes.enabled.newValue === true);
  }
});

toggle.addEventListener('click', async () => {
  toggle.disabled = true;
  try {
    const { enabled } = await chrome.storage.local.get({ enabled: false });
    const nextEnabled = enabled !== true;
    await chrome.storage.local.set({ enabled: nextEnabled });
    render(nextEnabled);
  } catch (error) {
    status.textContent = `Could not update the setting: ${error.message}`;
    toggle.disabled = false;
  }
});
