/**
 * public/js/pwa.js — Downloadable Web App (PWA) Support
 *
 * Registers the service worker, listens for beforeinstallprompt / appinstalled,
 * shows clean "Install App" controls (hidden when already installed in standalone mode),
 * provides an iOS Safari "Add to Home Screen" guide modal, and surfaces offline state.
 */

let deferredInstallPrompt = null;
let isStandaloneMode = false;
let isIOSDevice = false;

function checkStandalone() {
  try {
    return window.matchMedia('(display-mode: standalone)').matches
      || window.navigator.standalone === true;
  } catch {
    return false;
  }
}

function checkIOS() {
  try {
    const ua = String(window.navigator.userAgent || '').toLowerCase();
    return /iphone|ipad|ipod/.test(ua)
      || (ua.includes('macintosh') && 'ontouchend' in document);
  } catch {
    return false;
  }
}

function updateInstallControls() {
  const buttons = document.querySelectorAll('[data-pwa-install]');
  const shouldShow = !isStandaloneMode && (Boolean(deferredInstallPrompt) || isIOSDevice || hasDesktopManualSupport());
  buttons.forEach((btn) => {
    btn.hidden = !shouldShow;
    btn.style.display = shouldShow ? '' : 'none';
    if (btn.dataset.pwaVariant === 'header') {
      btn.setAttribute('aria-label', deferredInstallPrompt ? 'Install Haggle app' : 'Download Haggle web app');
    }
  });
}

function hasDesktopManualSupport() {
  // Show a helpful guide on Chromium / desktop browsers even before beforeinstallprompt fires
  return 'serviceWorker' in navigator && !isStandaloneMode;
}

function closeInstallModal() {
  const existing = document.getElementById('pwaInstallModal');
  if (existing) existing.remove();
}

function openInstallGuideModal(mode = 'ios') {
  closeInstallModal();
  const overlay = document.createElement('div');
  overlay.id = 'pwaInstallModal';
  overlay.className = 'pwa-modal-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-labelledby', 'pwaInstallModalTitle');

  const isIos = mode === 'ios';
  overlay.innerHTML = `
    <div class="pwa-modal-card">
      <div class="pwa-modal-head">
        <img src="/images/pwa-192x192.png" alt="Haggle app icon" class="pwa-modal-icon" width="44" height="44" />
        <div>
          <h3 id="pwaInstallModalTitle">Install Haggle App</h3>
          <p class="pwa-modal-sub">${isIos ? 'Add Haggle to your iPhone or iPad Home Screen.' : 'Use Haggle as a standalone app on your device.'}</p>
        </div>
      </div>
      ${isIos ? `
        <ol class="pwa-modal-steps">
          <li>Tap the <strong>Share</strong> button in Safari&rsquo;s toolbar.</li>
          <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
          <li>Tap <strong>Add</strong> in the top-right corner to finish.</li>
        </ol>
      ` : `
        <ol class="pwa-modal-steps">
          <li><strong>Chrome / Edge (Desktop):</strong> Click the install icon (<strong>⊕</strong>) in the right side of the address bar, or open menu <strong>⋮ → Save and share → Install Haggle</strong>.</li>
          <li><strong>Chrome (Android):</strong> Tap menu <strong>⋮ → Add to Home screen / Install app</strong>.</li>
        </ol>
      `}
      <button type="button" id="pwaInstallModalClose" class="pwa-modal-close-btn">Got it</button>
    </div>
  `;

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeInstallModal();
  });
  document.body.appendChild(overlay);
  overlay.querySelector('#pwaInstallModalClose')?.addEventListener('click', closeInstallModal);
  const onEsc = (e) => {
    if (e.key === 'Escape') {
      closeInstallModal();
      document.removeEventListener('keydown', onEsc);
    }
  };
  document.addEventListener('keydown', onEsc);
}

async function triggerInstall() {
  if (isStandaloneMode) return;
  if (deferredInstallPrompt) {
    try {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        isStandaloneMode = true;
        deferredInstallPrompt = null;
        updateInstallControls();
      }
    } catch {
      deferredInstallPrompt = null;
      updateInstallControls();
    }
    return;
  }
  openInstallGuideModal(isIOSDevice ? 'ios' : 'browser');
}

function updateOfflineBanner() {
  const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
  let banner = document.getElementById('pwaOfflineBanner');
  if (online) {
    if (banner) banner.remove();
    return;
  }
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'pwaOfflineBanner';
    banner.className = 'pwa-offline-banner';
    banner.setAttribute('role', 'status');
    banner.textContent = 'Offline mode — showing cached app shell.';
    document.body.appendChild(banner);
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
}

function initPWA() {
  isStandaloneMode = checkStandalone();
  isIOSDevice = checkIOS();

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallControls();
  });

  window.addEventListener('appinstalled', () => {
    isStandaloneMode = true;
    deferredInstallPrompt = null;
    updateInstallControls();
  });

  document.addEventListener('click', (e) => {
    const trigger = e.target?.closest?.('[data-pwa-install]');
    if (!trigger) return;
    e.preventDefault();
    triggerInstall();
  });

  window.addEventListener('online', updateOfflineBanner);
  window.addEventListener('offline', updateOfflineBanner);

  registerServiceWorker();
  updateInstallControls();
  updateOfflineBanner();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initPWA);
} else {
  initPWA();
}
