'use strict';

(() => {
  let dismissed = false;
  let indicatorHost;

  function removeIndicator() {
    if (indicatorHost) {
      indicatorHost.remove();
      indicatorHost = undefined;
    }
  }

  function showIndicator() {
    if (dismissed || indicatorHost || !document.documentElement) return;

    indicatorHost = document.createElement('div');
    indicatorHost.setAttribute('aria-label', 'Simple Site Helper');
    indicatorHost.style.cssText =
      'all:initial;position:fixed;right:12px;bottom:12px;z-index:2147483647;';

    const shadow = indicatorHost.attachShadow({ mode: 'closed' });
    const badge = document.createElement('div');
    badge.style.cssText = [
      'align-items:center',
      'background:#202124',
      'border-radius:8px',
      'box-shadow:0 2px 8px #0005',
      'color:#fff',
      'display:flex',
      'font:13px/1.4 system-ui,sans-serif',
      'gap:10px',
      'padding:9px 10px 9px 12px'
    ].join(';');

    const label = document.createElement('span');
    label.textContent = 'Site Helper is on';

    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss indicator');
    close.textContent = '×';
    close.style.cssText =
      'all:initial;color:#fff;cursor:pointer;font:20px/1 system-ui,sans-serif;padding:0 2px;';
    close.addEventListener('click', () => {
      dismissed = true;
      removeIndicator();
    });

    badge.append(label, close);
    shadow.append(badge);
    document.documentElement.append(indicatorHost);
  }

  function updateIndicator(enabled) {
    // Tell the page-world protection script (if loaded) to switch on/off live.
    document.dispatchEvent(new CustomEvent('cts:state', { detail: enabled === true }));
    if (enabled === true) showIndicator();
    else removeIndicator();
  }

  chrome.storage.local.get({ enabled: false }, ({ enabled }) => {
    updateIndicator(enabled);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.enabled) {
      updateIndicator(changes.enabled.newValue);
    }
  });
})();
