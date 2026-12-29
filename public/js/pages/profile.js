/**
 * public/js/pages/profile.js — Customer Profile & Wishlist Page (#/profile)
 *
 * Implements:
 * 1. Single source of truth: Always queries /api/me.
 * 2. If logged out: Clean Google-only Sign-In / Sign-Up card powered by Google Identity Services (GIS).
 * 3. If logged in: Shows user details (avatar, name, email), editable display name, logout button,
 *    saved wishlist, and active price alerts.
 */

import { AuthState } from '../auth.js';
import {
  fetchGoogleAuthConfig,
  loginWithGoogle,
  updateProfile,
  fetchWhatsAppStatus,
  requestLinkWhatsApp,
  verifyLinkWhatsApp,
  unlinkWhatsApp,
  buildAffiliateGoUrl
} from '../api.js';
import { Wishlist } from '../wishlist.js';
import { PriceAlerts } from '../alerts.js';
import { escapeHtml, formatPrice } from '../product-card.js';
import { proxyImg, decodeEntities, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from '../img.js';

const PROFILE_ICONS = {
  heart: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
  bell: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  eye: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
  lock: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  key: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>',
  message: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  shield: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  check: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
  googleG: '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>'
};

let gisScriptPromise = null;
function loadGoogleIdentityScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gisScriptPromise) return gisScriptPromise;
  gisScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Failed to load Google Sign-In'));
    };
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

function safeAvatarUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

export async function renderProfilePage(container) {
  if (!container) return;

  container.innerHTML = `
    <div class="profile-page-loading">
      <div class="spinner"></div>
      <p>Loading your account details...</p>
    </div>
  `;

  // Always check current session with /api/me
  const user = await AuthState.syncCurrentUser();

  if (!user) {
    renderAuthForm(container);
  } else {
    await renderLoggedInProfile(container, user);
  }
}

/**
 * Renders the Saved Wishlist & Active Price Alerts page for both guests and logged-in users.
 * Never forces Sign In when clicking Wishlist or Alerts.
 */
export async function renderWishlistPage(container, focusSection = 'wishlist') {
  if (!container) return;

  container.innerHTML = `
    <div class="profile-page-loading">
      <div class="spinner"></div>
      <p>Loading your saved wishlist &amp; alerts...</p>
    </div>
  `;

  const user = await AuthState.syncCurrentUser();
  if (user) {
    await renderLoggedInProfile(container, user);
    if (focusSection === 'alerts') {
      setTimeout(() => {
        container.querySelector('.profile-alerts-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
    return;
  }

  const wishlist = await Wishlist.getItems();
  const alerts = await PriceAlerts.getAlerts();

  container.innerHTML = `
    <div class="profile-page-container">
      <div class="wishlist-guest-banner">
        <div>
          <h2 class="inline-heading">${focusSection === 'alerts' ? `${PROFILE_ICONS.bell}<span>Price Drop Alerts</span>` : `${PROFILE_ICONS.heart}<span>Your Saved Wishlist</span>`}</h2>
          <p>Saved locally on this device. Sign in anytime to sync your wishlist &amp; email alerts across devices.</p>
        </div>
        <a href="#/profile" class="header-login-btn" style="text-decoration:none;">Sign In to Sync →</a>
      </div>

      <div class="profile-wishlist-panel" style="margin-bottom:24px;">
        <div class="panel-header-row">
          <h2>Saved Wishlist</h2>
          <span class="wishlist-count-tag">${wishlist.length} items</span>
        </div>
        <div class="wishlist-cards-list">
          ${buildWishlistMarkup(wishlist)}
        </div>
      </div>

      <div class="profile-alerts-panel">
        <div class="panel-header-row">
          <h2>Active Price Alerts</h2>
          <span class="alerts-count-tag">${alerts.length} active</span>
        </div>
        <div class="alerts-cards-list">
          ${buildAlertsMarkup(alerts)}
        </div>
      </div>
    </div>
  `;

  wireWishlistAndAlertsActions(container, () => renderWishlistPage(container, focusSection));

  if (focusSection === 'alerts') {
    setTimeout(() => {
      container.querySelector('.profile-alerts-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }
}

/**
 * Renders the Google-only Sign-In / Sign-Up card when logged out
 */
function renderAuthForm(container) {
  container.innerHTML = `
    <div class="auth-card-wrapper google-auth-wrapper">
      <div class="auth-card google-auth-card">
        <div class="auth-card-body google-auth-body">
          <div class="google-auth-brand">
            <img src="/images/haggle-icon.png?v=2" alt="Haggle" width="44" height="44" class="google-auth-logo" />
            <div class="google-auth-heading-group">
              <h1 id="authHeading">Sign in to Haggle</h1>
              <p id="authSubtitle">Continue with your Google account to sign in or create your account in one click.</p>
            </div>
          </div>

          <ul class="google-auth-benefits" aria-label="Account benefits">
            <li>
              <span class="google-benefit-icon" aria-hidden="true">${PROFILE_ICONS.heart}</span>
              <span>Sync your saved wishlist across every device</span>
            </li>
            <li>
              <span class="google-benefit-icon" aria-hidden="true">${PROFILE_ICONS.bell}</span>
              <span>Track target prices and get instant drop alerts</span>
            </li>
            <li>
              <span class="google-benefit-icon" aria-hidden="true">${PROFILE_ICONS.shield}</span>
              <span>No passwords to forget — existing wishlists carry over by email</span>
            </li>
          </ul>

          <div id="authAlertBox" class="auth-alert" style="display: none;" role="alert"></div>

          <div id="googleAuthActionArea" class="google-auth-action-area">
            <div id="googleLoadingState" class="google-loading-row">
              <div class="spinner google-spinner" aria-hidden="true"></div>
              <span id="googleLoadingText">Loading Google Sign-In...</span>
            </div>

            <div id="googleBtnWrap" class="google-btn-wrap" style="display: none;">
              <div id="googleButtonHost" class="google-btn-host"></div>
            </div>

            <div id="googleSetupNotice" class="google-setup-notice" style="display: none;" role="status">
              <div class="google-setup-header">
                ${PROFILE_ICONS.googleG}
                <strong>Google Sign-In setup needed</strong>
              </div>
              <p id="googleSetupMessage">Google Sign-In is not connected to this server yet. Add your public <code>GOOGLE_CLIENT_ID</code> in Render &rarr; Environment and redeploy to activate one-click sign-in.</p>
            </div>
          </div>

          <p class="google-auth-footnote">
            We only receive your name, email address, and profile picture from Google. We never post or read your Gmail.
          </p>

          <div class="google-auth-guest-row">
            <a href="#/wishlist" class="google-guest-link">View saved Wishlist &amp; Alerts without signing in &rarr;</a>
          </div>
        </div>
      </div>
    </div>
  `;

  const alertBox = container.querySelector('#authAlertBox');
  const loadingState = container.querySelector('#googleLoadingState');
  const loadingText = container.querySelector('#googleLoadingText');
  const btnWrap = container.querySelector('#googleBtnWrap');
  const buttonHost = container.querySelector('#googleButtonHost');
  const setupNotice = container.querySelector('#googleSetupNotice');
  const setupMsg = container.querySelector('#googleSetupMessage');

  let activeClientId = null;
  let themeObserver = null;

  const isDarkTheme = () => document.documentElement.getAttribute('data-theme') === 'dark';

  const cleanupObserver = () => {
    if (themeObserver) {
      themeObserver.disconnect();
      themeObserver = null;
    }
  };

  const renderGoogleButton = () => {
    if (!buttonHost || !window.google?.accounts?.id || !activeClientId) return;
    buttonHost.innerHTML = '';
    const availableWidth = Math.max(240, Math.min(360, (btnWrap?.clientWidth || 340)));
    window.google.accounts.id.renderButton(buttonHost, {
      type: 'standard',
      theme: isDarkTheme() ? 'filled_black' : 'outline',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      logo_alignment: 'left',
      width: availableWidth
    });
  };

  const handleGoogleCredential = async (response) => {
    const credential = response?.credential;
    if (!credential) {
      showAlert(alertBox, 'Google did not return a sign-in credential. Please try again.');
      return;
    }

    if (alertBox) alertBox.style.display = 'none';
    if (btnWrap) btnWrap.style.display = 'none';
    if (loadingText) loadingText.textContent = 'Signing you in with Google...';
    if (loadingState) loadingState.style.display = 'flex';

    try {
      const res = await loginWithGoogle(credential);
      if (!res || !res.token) {
        throw new Error('Authentication response missing token');
      }
      cleanupObserver();
      AuthState.setToken(res.token);
      await Promise.all([
        Wishlist.syncGuestToServer(),
        PriceAlerts.syncGuestToServer()
      ]);
      const syncedUser = await AuthState.syncCurrentUser();
      if (syncedUser) {
        await renderLoggedInProfile(container, syncedUser);
      } else {
        renderAuthForm(container);
      }
    } catch (err) {
      if (loadingState) loadingState.style.display = 'none';
      if (btnWrap) btnWrap.style.display = 'flex';
      showAlert(alertBox, err?.message || 'Could not sign in with Google. Please try again.');
    }
  };

  const initGoogleSignIn = async () => {
    try {
      const config = await fetchGoogleAuthConfig();
      if (!container.isConnected || !buttonHost) return;

      if (!config || !config.enabled || !config.clientId) {
        if (loadingState) loadingState.style.display = 'none';
        if (setupNotice) setupNotice.style.display = 'block';
        return;
      }

      activeClientId = config.clientId;
      await loadGoogleIdentityScript();
      if (!container.isConnected || !window.google?.accounts?.id) return;

      window.google.accounts.id.initialize({
        client_id: activeClientId,
        callback: handleGoogleCredential,
        auto_select: false,
        cancel_on_tap_outside: true,
        context: 'signin',
        ux_mode: 'popup'
      });

      if (loadingState) loadingState.style.display = 'none';
      if (btnWrap) btnWrap.style.display = 'flex';
      renderGoogleButton();

      themeObserver = new MutationObserver(() => {
        if (!container.isConnected) {
          cleanupObserver();
          return;
        }
        renderGoogleButton();
      });
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    } catch (err) {
      if (!container.isConnected) return;
      if (loadingState) loadingState.style.display = 'none';
      if (setupMsg) {
        setupMsg.textContent = err?.message === 'Failed to load Google Sign-In'
          ? 'Could not load Google Sign-In right now. Check your internet connection or ad-blocker and refresh the page.'
          : 'Could not check Google Sign-In configuration right now. Please refresh and try again.';
      }
      if (setupNotice) setupNotice.style.display = 'block';
    }
  };

  initGoogleSignIn();
}

function showAlert(box, msg) {
  if (!box) return;
  box.textContent = msg;
  box.style.display = 'block';
}

function safeExternalUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function buildWishlistMarkup(wishlist) {
  if (!wishlist || wishlist.length === 0) {
    return `
      <div class="wishlist-empty-box">
        <span class="empty-icon" aria-hidden="true">${PROFILE_ICONS.heart}</span>
        <h3>Your wishlist is empty</h3>
        <p>Save items by clicking the heart button on any product page, and track price changes here.</p>
        <a href="#/" class="browse-link">Find Best Prices →</a>
      </div>
    `;
  }

  return wishlist.map(item => {
    const prodId = item.id || item.productId;
    const detailUrl = `#/product/${encodeURIComponent(prodId)}?title=${encodeURIComponent(item.name || '')}&price=${encodeURIComponent(item.price || '')}&store=${encodeURIComponent(item.store || '')}&image=${encodeURIComponent(item.image || '')}`;

    const currentP = Number(item.price);
    const addedP = Number(item.addedPrice ?? item.price);
    let priceDiffHtml = '';

    if (Number.isFinite(currentP) && Number.isFinite(addedP) && addedP > 0) {
      if (currentP < addedP) {
        const drop = addedP - currentP;
        priceDiffHtml = `
          <div class="wishlist-diff-row">
            <span class="price-drop-badge">Dropped ${formatPrice(drop)}</span>
            <span class="price-added-note">Added at ${formatPrice(addedP)}</span>
          </div>
        `;
      } else if (currentP > addedP) {
        priceDiffHtml = `
          <div class="wishlist-diff-row">
            <span class="price-added-note">Added at ${formatPrice(addedP)}</span>
          </div>
        `;
      } else {
        priceDiffHtml = `
          <div class="wishlist-diff-row">
            <span class="price-added-note">Unchanged since added</span>
          </div>
        `;
      }
    }

    const safeBuyUrl = safeExternalUrl(item.buyUrl);
    const trackedBuyUrl = safeBuyUrl ? (buildAffiliateGoUrl(safeBuyUrl, item.platformId || '') || safeBuyUrl) : '';
    const buyBtn = trackedBuyUrl
      ? `<a href="${escapeHtml(trackedBuyUrl)}" target="_blank" rel="noopener sponsored" class="wishlist-buy-link">
           <span>Buy at ${escapeHtml(item.store || 'Retailer')}</span>
           <span aria-hidden="true">↗</span>
         </a>`
      : `<a href="${detailUrl}" class="wishlist-buy-link"><span>Compare Stores</span><span aria-hidden="true">↗</span></a>`;

    const cleanName = decodeEntities(item.name || 'Product');
    const imgUrl = isValidProductImageUrl(item.image) ? proxyImg(item.image) : '';
    return `
      <div class="wishlist-item-card" data-item-id="${escapeHtml(prodId)}">
        <a href="${detailUrl}" class="wishlist-thumb-link">
          ${imgUrl
            ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(cleanName)}" class="wishlist-item-img" ${IMG_PERF_ATTRS} width="100" height="100" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />`
            : PRODUCT_NO_IMG_HTML}
        </a>
        <div class="wishlist-item-info">
          <span class="wishlist-store-badge">${escapeHtml(item.store || 'Verified Store')}</span>
          <a href="${detailUrl}" class="wishlist-item-title-link">
            <h4 class="wishlist-item-name" title="${escapeHtml(cleanName)}">${escapeHtml(cleanName)}</h4>
          </a>
          <div class="wishlist-price-block">
            <span class="wishlist-current-price">${formatPrice(item.price)}</span>
            ${priceDiffHtml}
          </div>
        </div>
        <div class="wishlist-item-actions">
          ${buyBtn}
          <button type="button" class="remove-wishlist-btn" data-id="${escapeHtml(prodId)}" aria-label="Remove ${escapeHtml(item.name)} from wishlist">
            Remove
          </button>
        </div>
      </div>
    `;
  }).join('');
}

function buildAlertsMarkup(alerts) {
  if (!alerts || alerts.length === 0) {
    return `
      <div class="alerts-empty-box">
        <span class="empty-icon" aria-hidden="true">${PROFILE_ICONS.bell}</span>
        <h4>No active price alerts</h4>
        <p>Set a target price on any product page, and we will monitor it 24/7 across Indian stores.</p>
      </div>
    `;
  }

  return alerts.map(a => {
    const prodId = a.productId || a.id;
    const targetP = Number(a.targetPrice);
    const currentP = Number(a.currentPrice);
    const isReached = currentP && targetP && currentP <= targetP;

    return `
      <div class="alert-item-card" data-alert-id="${escapeHtml(prodId)}">
        <div class="alert-item-info">
          <div class="alert-meta-top">
            <span class="alert-store-pill">${escapeHtml(a.store || 'Retailer')}</span>
            ${a.alertMode === 'percent' && a.dropPercent ? `<span class="alert-drop-pill">−${escapeHtml(String(a.dropPercent))}% drop</span>` : ''}
            <span class="alert-status-pill ${isReached ? 'reached' : 'tracking'}">
              ${isReached ? 'Target reached' : 'Tracking'}
            </span>
          </div>
          <h4 class="alert-product-title" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</h4>
          <div class="alert-prices-row">
            <span class="alert-target-label">Target: <strong>${formatPrice(targetP)}</strong></span>
            ${currentP ? `<span class="alert-curr-label">Current: ${formatPrice(currentP)}</span>` : ''}
          </div>
        </div>
        <div class="alert-item-actions">
          ${safeExternalUrl(a.buyUrl) ? `<a href="${escapeHtml(buildAffiliateGoUrl(safeExternalUrl(a.buyUrl), a.platformId || '') || safeExternalUrl(a.buyUrl))}" target="_blank" rel="noopener sponsored" class="alert-buy-btn">Buy at Store ↗</a>` : ''}
          <button type="button" class="remove-alert-btn" data-id="${escapeHtml(prodId)}">Remove Alert</button>
        </div>
      </div>
    `;
  }).join('');
}

function wireWishlistAndAlertsActions(container, reloadFn) {
  container.querySelectorAll('.remove-wishlist-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pid = btn.getAttribute('data-id');
      if (pid) {
        await Wishlist.remove(pid);
        await reloadFn();
      }
    });
  });

  container.querySelectorAll('.remove-alert-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const pid = btn.getAttribute('data-id');
      if (pid) {
        await PriceAlerts.removeAlert(pid);
        await reloadFn();
      }
    });
  });
}

/**
 * Renders the full Profile Page for authenticated users
 */
async function renderLoggedInProfile(container, user) {
  const memberSince = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    : 'Member';

  const initial = ((user.name || user.email || 'U')[0] || 'U').toUpperCase();
  const isGoogleUser = user.authProvider === 'google';
  const avatarUrl = safeAvatarUrl(user.avatarUrl);

  // Load user wishlist and active alerts
  const wishlist = await Wishlist.getItems();
  const alerts = await PriceAlerts.getAlerts();

  const wishlistHtml = buildWishlistMarkup(wishlist);
  const alertsHtml = buildAlertsMarkup(alerts);

  container.innerHTML = `
    <div class="profile-page-container">
      <!-- Profile Header Banner -->
      <div class="profile-header-card">
        <div class="profile-avatar-area">
          <div class="profile-avatar-large" id="profileAvatarLarge">${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(user.name || 'Account avatar')}" class="auth-avatar-img" referrerpolicy="no-referrer" />` : escapeHtml(initial)}</div>
          <div class="profile-user-copy">
            <div class="profile-name-row">
              <h1 id="userHeadingName">${escapeHtml(user.name || 'Shopper')}</h1>
              ${isGoogleUser
                ? `<span class="google-provider-badge">${PROFILE_ICONS.googleG}<span>Google Account</span></span>`
                : `<span class="verified-pill">✓ Verified Account</span>`}
            </div>
            <p class="profile-email-text">${escapeHtml(user.email)}</p>
            <span class="profile-meta-text">Member since ${escapeHtml(memberSince)}</span>
          </div>
        </div>
        <div class="profile-header-actions">
          <button type="button" id="profileLogoutBtn" class="logout-btn">Sign Out</button>
        </div>
      </div>

      <!-- Main Profile Grid: Wishlist + Alerts + Settings -->
      <div class="profile-sections-grid">
        <!-- Left: Wishlist and Alerts Panels -->
        <div class="profile-main-column">
          <!-- Wishlist Panel -->
          <div class="profile-wishlist-panel">
            <div class="panel-header-row">
              <h2 class="inline-heading">${PROFILE_ICONS.heart}<span>Saved Wishlist</span></h2>
              <span class="wishlist-count-tag">${wishlist.length} item${wishlist.length === 1 ? '' : 's'}</span>
            </div>
            <div id="wishlistCardsContainer" class="wishlist-cards-list">
              ${wishlistHtml}
            </div>
          </div>

          <!-- Active Price Alerts Panel -->
          <div class="profile-alerts-panel">
            <div class="panel-header-row">
              <h2 class="inline-heading">${PROFILE_ICONS.bell}<span>Active Price Alerts</span></h2>
              <span class="wishlist-count-tag">${alerts.length} alert${alerts.length === 1 ? '' : 's'}</span>
            </div>
            <div id="alertsContainer" class="alerts-cards-list">
              ${alertsHtml}
            </div>
          </div>
        </div>

        <!-- Right: Edit Profile Settings -->
        <div class="profile-settings-panel">
          <h3>Account Settings</h3>
          <p class="settings-desc">Update your display name or account credentials.</p>

          <div id="profileUpdateAlert" class="settings-alert" style="display: none;"></div>

          <form id="editProfileForm" class="settings-form">
            <div class="form-group">
              <label for="editNameInput">Display Name</label>
              <input type="text" id="editNameInput" value="${escapeHtml(user.name || '')}" required />
            </div>

            <div class="form-group">
              <label for="displayEmailInput">Email Address</label>
              <input type="email" id="displayEmailInput" value="${escapeHtml(user.email)}" disabled class="disabled-input" />
              <span class="field-hint">Email is linked to your primary account identifier.</span>
            </div>

            <button type="submit" id="saveNameBtn" class="save-settings-btn">
              Save Changes
            </button>
          </form>

          ${isGoogleUser ? `
          <div class="password-change-block google-managed-card" style="margin-top:22px; padding-top:18px; border-top:1px solid var(--border);">
            <h4 class="inline-heading">${PROFILE_ICONS.googleG}<span>Signed in with Google</span></h4>
            <p style="margin:6px 0 0; font-size:0.82rem; color:var(--text-muted); line-height:1.5;">Your login is protected by your Google account. There is no separate Haggle password to manage or reset.</p>
          </div>
          ` : `
          <!-- Change Password Form -->
          <div class="password-change-block" style="margin-top:22px; padding-top:18px; border-top:1px solid var(--border);">
            <h4 class="inline-heading">${PROFILE_ICONS.key}<span>Change Password</span></h4>
            <p style="margin:0 0 12px; font-size:0.8rem; color:var(--text-muted);">Use at least 8 characters with a letter and a number.</p>
            <form id="changePasswordForm" class="settings-form">
              <div class="form-group">
                <label for="currentPasswordInput">Current Password</label>
                <div class="password-input-wrap">
                  <input type="password" id="currentPasswordInput" autocomplete="current-password" required />
                  <button type="button" class="password-toggle-btn" data-toggle-pwd="currentPasswordInput" aria-label="Show current password">${PROFILE_ICONS.eye}</button>
                </div>
              </div>
              <div class="form-group">
                <label for="newPasswordInput">New Password</label>
                <div class="password-input-wrap">
                  <input type="password" id="newPasswordInput" autocomplete="new-password" minlength="8" required />
                  <button type="button" class="password-toggle-btn" data-toggle-pwd="newPasswordInput" aria-label="Show new password">${PROFILE_ICONS.eye}</button>
                </div>
              </div>
              <div class="form-group">
                <label for="confirmPasswordInput">Confirm New Password</label>
                <div class="password-input-wrap">
                  <input type="password" id="confirmPasswordInput" autocomplete="new-password" minlength="8" required />
                  <button type="button" class="password-toggle-btn" data-toggle-pwd="confirmPasswordInput" aria-label="Show confirm password">${PROFILE_ICONS.eye}</button>
                </div>
              </div>
              <button type="submit" id="changePasswordBtn" class="save-settings-btn">Update Password</button>
            </form>
          </div>
          `}

          <!-- WhatsApp Sign-In & Recovery Card -->
          <div class="whatsapp-link-block" style="margin-top:22px; padding-top:18px; border-top:1px solid var(--border);">
            <h4 class="inline-heading">${PROFILE_ICONS.message}<span>WhatsApp Sign-In &amp; Recovery</span></h4>
            <div id="waLinkAlert" class="settings-alert" style="display:none; margin-bottom:10px;" role="alert"></div>
            ${user.phoneVerified && user.phoneMasked ? `
              <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 12px; border-radius:10px; border:1px solid rgba(16,185,129,0.4); background:rgba(16,185,129,0.08); margin-bottom:10px;">
                <div>
                  <div style="font-size:0.86rem; font-weight:700; color:#10b981;">✓ Verified: ${escapeHtml(user.phoneMasked)}</div>
                  <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">Enabled for WhatsApp OTP sign-in and password reset.</div>
                </div>
              </div>
              <button type="button" id="unlinkWaBtn" class="logout-btn" style="width:100%;">Unlink WhatsApp Number</button>
            ` : `
              <p style="margin:0 0 10px; font-size:0.8rem; color:var(--text-muted);">Link a verified WhatsApp number to sign in with a 6-digit code or reset your password.</p>
              <div id="waLinkStatusNote" style="display:none; margin-bottom:10px; padding:9px 11px; border-radius:8px; border:1px solid rgba(245,158,11,0.4); background:rgba(245,158,11,0.1); color:#fbbf24; font-size:0.79rem; line-height:1.4;"></div>
              <div id="waLinkPhoneStep" class="settings-form">
                <div class="form-group">
                  <label for="waLinkPhoneInput">WhatsApp Number (with country code)</label>
                  <input type="tel" id="waLinkPhoneInput" inputmode="numeric" autocomplete="tel" placeholder="e.g. 919876543210" />
                  <span class="field-hint">Digits only with country code (India starts with 91).</span>
                </div>
                <button type="button" id="waLinkSendBtn" class="save-settings-btn" style="background:#059669;">Send Verification Code</button>
              </div>
              <div id="waLinkVerifyStep" class="settings-form" style="display:none;">
                <p id="waLinkSentText" style="margin:0 0 8px; font-size:0.8rem; color:#10b981; font-weight:600;"></p>
                <div class="form-group">
                  <label for="waLinkOtpInput">6-Digit WhatsApp Code</label>
                  <input type="text" id="waLinkOtpInput" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="Enter 6-digit code" />
                </div>
                <div style="display:flex; gap:8px;">
                  <button type="button" id="waLinkVerifyBtn" class="save-settings-btn" style="flex:1; background:#059669;">Verify &amp; Link</button>
                  <button type="button" id="waLinkChangeBtn" class="logout-btn" style="padding:10px 12px;">Change</button>
                </div>
              </div>
            `}
          </div>

          <div class="security-card">
            <h4 class="inline-heading">${PROFILE_ICONS.shield}<span>Security &amp; Privacy</span></h4>
            <p>${isGoogleUser
              ? 'Your sign-in token is verified directly with Google. We never receive your Google password or share your data with advertisers.'
              : 'Your password is cryptographically hashed with bcrypt. We never share your data with advertisers.'}</p>
          </div>
        </div>
      </div>
    </div>
  `;

  const avatarImg = container.querySelector('#profileAvatarLarge .auth-avatar-img');
  if (avatarImg) {
    avatarImg.addEventListener('error', () => {
      const parent = avatarImg.parentElement;
      if (parent) parent.textContent = initial;
    }, { once: true });
  }

  // Logout Handler
  container.querySelector('#profileLogoutBtn')?.addEventListener('click', async () => {
    await AuthState.logout();
    window.location.hash = '#/';
  });

  wireWishlistAndAlertsActions(container, () => renderLoggedInProfile(container, user));

  // Declare alertBox before both Change Password and Edit Name handlers
  const alertBox = container.querySelector('#profileUpdateAlert');

  // Wire show/hide password toggles in Change Password form
  container.querySelectorAll('[data-toggle-pwd]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const targetId = btn.getAttribute('data-toggle-pwd');
      const input = targetId ? container.querySelector(`#${targetId}`) : null;
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? PROFILE_ICONS.eyeOff : PROFILE_ICONS.eye;
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    });
  });

  // Change Password Form Handler
  const changePwdForm = container.querySelector('#changePasswordForm');
  changePwdForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!alertBox) return;

    const currentPassword = container.querySelector('#currentPasswordInput')?.value || '';
    const newPassword = container.querySelector('#newPasswordInput')?.value || '';
    const confirmPassword = container.querySelector('#confirmPasswordInput')?.value || '';

    if (newPassword.length < 8) {
      alertBox.textContent = 'New password must be at least 8 characters long.';
      alertBox.className = 'settings-alert error';
      alertBox.style.display = 'block';
      return;
    }
    if (!/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      alertBox.textContent = 'New password must contain at least one letter and one number.';
      alertBox.className = 'settings-alert error';
      alertBox.style.display = 'block';
      return;
    }
    if (newPassword !== confirmPassword) {
      alertBox.textContent = 'New passwords do not match.';
      alertBox.className = 'settings-alert error';
      alertBox.style.display = 'block';
      return;
    }

    const token = AuthState.getToken();
    if (!token) return;

    const changeBtn = container.querySelector('#changePasswordBtn');
    if (changeBtn) changeBtn.disabled = true;

    try {
      const res = await updateProfile(token, { currentPassword, newPassword, confirmPassword });
      if (res && res.token) {
        AuthState.setToken(res.token);
      }
      alertBox.textContent = '✓ Password updated! Other devices were signed out and a confirmation email is on its way.';
      alertBox.className = 'settings-alert success';
      alertBox.style.display = 'block';
      changePwdForm.reset();
      setTimeout(() => { alertBox.style.display = 'none'; }, 5000);
    } catch (err) {
      alertBox.textContent = err.message || 'Failed to change password.';
      alertBox.className = 'settings-alert error';
      alertBox.style.display = 'block';
    } finally {
      if (changeBtn) changeBtn.disabled = false;
    }
  });

  // Edit Name Form Handler
  const editForm = container.querySelector('#editProfileForm');
  editForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const newName = container.querySelector('#editNameInput')?.value.trim();
    if (!newName) return;

    const token = AuthState.getToken();
    if (!token) return;

    try {
      const res = await updateProfile(token, { name: newName });
      if (res && res.user) {
        if (alertBox) {
          alertBox.textContent = '✓ Name updated successfully!';
          alertBox.className = 'settings-alert success';
          alertBox.style.display = 'block';
        }
        await AuthState.syncCurrentUser();
        const heading = container.querySelector('#userHeadingName');
        if (heading) heading.textContent = res.user.name;
        setTimeout(() => {
          if (alertBox) alertBox.style.display = 'none';
        }, 3000);
      }
    } catch (err) {
      if (alertBox) {
        alertBox.textContent = err.message || 'Failed to update name.';
        alertBox.className = 'settings-alert error';
        alertBox.style.display = 'block';
      }
    }
  });

  // WhatsApp Linking / Verification / Unlink Handlers
  const waLinkAlert = container.querySelector('#waLinkAlert');
  const setWaLinkAlert = (msg, type = 'error') => {
    if (!waLinkAlert) return;
    waLinkAlert.textContent = msg;
    waLinkAlert.className = `settings-alert ${type}`;
    waLinkAlert.style.display = 'block';
  };

  const unlinkWaBtn = container.querySelector('#unlinkWaBtn');
  if (unlinkWaBtn) {
    unlinkWaBtn.addEventListener('click', async () => {
      const token = AuthState.getToken();
      if (!token) return;
      unlinkWaBtn.disabled = true;
      try {
        await unlinkWhatsApp(token);
        const refreshed = await AuthState.syncCurrentUser();
        await renderLoggedInProfile(container, refreshed || { ...user, phoneVerified: false, phoneMasked: null });
      } catch (err) {
        setWaLinkAlert(err?.message || 'Could not unlink WhatsApp number.', 'error');
        unlinkWaBtn.disabled = false;
      }
    });
  } else {
    const waLinkStatusNote = container.querySelector('#waLinkStatusNote');
    const waLinkPhoneStep = container.querySelector('#waLinkPhoneStep');
    const waLinkVerifyStep = container.querySelector('#waLinkVerifyStep');
    const waLinkPhoneInput = container.querySelector('#waLinkPhoneInput');
    const waLinkOtpInput = container.querySelector('#waLinkOtpInput');
    const waLinkSentText = container.querySelector('#waLinkSentText');
    const waLinkSendBtn = container.querySelector('#waLinkSendBtn');
    const waLinkVerifyBtn = container.querySelector('#waLinkVerifyBtn');
    const waLinkChangeBtn = container.querySelector('#waLinkChangeBtn');

    let linkWaConfigured = true;
    fetchWhatsAppStatus()
      .then((status) => {
        linkWaConfigured = Boolean(status && status.configured);
        if (!linkWaConfigured && waLinkStatusNote) {
          waLinkStatusNote.textContent = 'WhatsApp gateway is not configured on this server yet. Add WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID (or CALLMEBOT_APIKEY) on the server to enable linking.';
          waLinkStatusNote.style.display = 'block';
          if (waLinkSendBtn) waLinkSendBtn.disabled = true;
        }
      })
      .catch(() => {
        linkWaConfigured = false;
        if (waLinkStatusNote) {
          waLinkStatusNote.textContent = 'Could not check WhatsApp gateway status right now.';
          waLinkStatusNote.style.display = 'block';
        }
      });

    waLinkSendBtn?.addEventListener('click', async () => {
      if (waLinkAlert) waLinkAlert.style.display = 'none';
      const token = AuthState.getToken();
      if (!token) return;
      const digits = (waLinkPhoneInput?.value || '').replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) {
        setWaLinkAlert('Please enter a valid WhatsApp number with country code (10–15 digits).', 'error');
        return;
      }
      waLinkSendBtn.disabled = true;
      waLinkSendBtn.textContent = 'Sending Code...';
      try {
        const res = await requestLinkWhatsApp(token, digits);
        if (waLinkPhoneStep) waLinkPhoneStep.style.display = 'none';
        if (waLinkVerifyStep) waLinkVerifyStep.style.display = 'flex';
        if (waLinkSentText) waLinkSentText.textContent = res?.message || '6-digit verification code sent on WhatsApp.';
        waLinkOtpInput?.focus();
      } catch (err) {
        setWaLinkAlert(err?.message || 'Could not send WhatsApp verification code.', 'error');
      } finally {
        waLinkSendBtn.disabled = !linkWaConfigured;
        waLinkSendBtn.textContent = 'Send Verification Code';
      }
    });

    waLinkChangeBtn?.addEventListener('click', () => {
      if (waLinkAlert) waLinkAlert.style.display = 'none';
      if (waLinkOtpInput) waLinkOtpInput.value = '';
      if (waLinkVerifyStep) waLinkVerifyStep.style.display = 'none';
      if (waLinkPhoneStep) waLinkPhoneStep.style.display = 'flex';
      waLinkPhoneInput?.focus();
    });

    waLinkVerifyBtn?.addEventListener('click', async () => {
      if (waLinkAlert) waLinkAlert.style.display = 'none';
      const token = AuthState.getToken();
      if (!token) return;
      const otp = (waLinkOtpInput?.value || '').trim();
      if (!/^\d{6}$/.test(otp)) {
        setWaLinkAlert('Please enter the 6-digit verification code.', 'error');
        return;
      }
      waLinkVerifyBtn.disabled = true;
      waLinkVerifyBtn.textContent = 'Verifying...';
      try {
        await verifyLinkWhatsApp(token, otp);
        const refreshed = await AuthState.syncCurrentUser();
        await renderLoggedInProfile(container, refreshed || user);
      } catch (err) {
        setWaLinkAlert(err?.message || 'Could not verify WhatsApp code.', 'error');
      } finally {
        waLinkVerifyBtn.disabled = false;
        waLinkVerifyBtn.textContent = 'Verify & Link';
      }
    });
  }
}
