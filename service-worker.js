'use strict';

const SCRIPT_ID = 'cts-protection';

async function syncRegistration() {
  const { enabled } = await chrome.storage.local.get({ enabled: false });
  if (typeof enabled !== 'boolean') {
    await chrome.storage.local.set({ enabled: false });
  }
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  const registered = existing.length > 0;

  if (enabled === true && !registered) {
    await chrome.scripting.registerContentScripts([{
      id: SCRIPT_ID,
      matches: ['http://*/*', 'https://*/*'],
      js: ['protection.js'],
      runAt: 'document_start',
      allFrames: true,
      matchOriginAsFallback: true,
      world: 'MAIN',
      persistAcrossSessions: true
    }]);
  } else if (enabled !== true && registered) {
    await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  }
}

function handleStart() {
  syncRegistration().catch((error) => {
    console.error('Extension startup failed:', error);
  });
}

chrome.runtime.onInstalled.addListener(handleStart);
chrome.runtime.onStartup.addListener(handleStart);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.enabled) handleStart();
});
