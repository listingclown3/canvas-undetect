'use strict';

// Deliberately leaves no visible footprint in the page: no injected DOM.
// It only relays the on/off setting to the page-world protection script.
(() => {
  function relay(enabled) {
    document.dispatchEvent(new CustomEvent('x7f3a-sync', { detail: enabled === true }));
  }

  chrome.storage.local.get({ enabled: false }, ({ enabled }) => relay(enabled));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.enabled) relay(changes.enabled.newValue);
  });
})();
