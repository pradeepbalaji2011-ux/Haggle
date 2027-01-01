/**
 * public/js/pages/profile.js — Sign-In & Account Details Page (#/profile, #/login)
 *
 * Dedicated exclusively to authentication and user account details:
 * 1. Always syncs current session via /api/me.
 * 2. Logged out: Google Sign-In card with separate links to Wishlist & Alerts.
 * 3. Logged in: Avatar, name, email, member date, display name editor,
 *    password / Google-managed status, security note, sign out, and compact
 *    count-only links to the separate #/wishlist and #/alerts pages.
 */

import { AuthState } from '../auth.js';
import {
  fetchGoogleAuthConfig,
  loginWithGoogle,
  updateProfile
} from '../api.js';
import { Wishlist } from '../wishlist.js';
import { PriceAlerts } from '../alerts.js';
import { escapeHtml } from '../product-card.js?v=2';

const PROFILE_ICONS = {
  heart: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
  bell: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  eye: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>',
  key: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>',
  shield: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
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

  const user = await AuthState.syncCurrentUser();
  if (!user) {
    renderAuthForm(container);
  } else {
    await renderLoggedInAccount(container, user);
  }
}

function renderAuthForm(container) {
  container.innerHTML = `
    <div class="auth-card-wrapper google-auth-wrapper">
      <div class="auth-card google-auth-card">
        <div class="auth-card-body google-auth-body">
          <div class="google-auth-brand">
            <img src="/images/haggle-icon.png?v=2" alt="Haggle" width="44" height="44" class="google-auth-logo" />
            <div class="google-auth-heading-group">
              <h1 id="authHeading">Sign in to Haggle</h1>
              <p id="authSubtitle">Continue with your Google account to manage your profile and sync saved items across devices.</p>
            </div>
          </div>

          <ul class="google-auth-benefits" aria-label="Account benefits">
            <li>
              <span class="google-benefit-icon" aria-hidden="true">${PROFILE_ICONS.heart}</span>
              <span>Sync your saved wishlist across every device</span>
            </li>
            <li>
              <span class="google-benefit-icon" aria-hidden="true">${PROFILE_ICONS.bell}</span>
              <span>Get instant email alerts when target prices drop</span>
            </li>
            <li>
              <span class="google-benefit-icon" aria-hidden="true">${PROFILE_ICONS.shield}</span>
              <span>No passwords to forget — simple one-click sign-in</span>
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

          <div class="google-auth-guest-row hg-guest-split-links">
            <a href="#/wishlist" class="google-guest-link">Wishlist →</a>
            <span aria-hidden="true">·</span>
            <a href="#/alerts" class="google-guest-link">Price Alerts →</a>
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
        await renderLoggedInAccount(container, syncedUser);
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

/**
 * Renders the Account Details ONLY view for authenticated users
 * (no wishlist items or alert cards embedded here).
 */
async function renderLoggedInAccount(container, user) {
  const memberSince = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
    : 'Member';

  const initial = ((user.name || user.email || 'U')[0] || 'U').toUpperCase();
  const isGoogleUser = user.authProvider === 'google';
  const avatarUrl = safeAvatarUrl(user.avatarUrl);

  const [wishItems, alertItems] = await Promise.all([
    Wishlist.getItems().catch(() => []),
    PriceAlerts.getAlerts().catch(() => [])
  ]);
  const wishCount = Array.isArray(wishItems) ? wishItems.length : 0;
  const alertCount = Array.isArray(alertItems) ? alertItems.length : 0;

  container.innerHTML = `
    <div class="hg-dedicated-page hg-account-only-page">
      <section class="profile-header-card hg-account-header" aria-label="Account summary">
        <div class="profile-avatar-area">
          <div class="profile-avatar-large" id="profileAvatarLarge">${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(user.name || 'Account avatar')}" class="auth-avatar-img" referrerpolicy="no-referrer" />` : escapeHtml(initial)}</div>
          <div class="profile-user-copy">
            <div class="profile-name-row">
              <h1 id="userHeadingName">${escapeHtml(user.name || 'Shopper')}</h1>
            </div>
            <p class="profile-email-text">${escapeHtml(user.email)}</p>
            <p class="hg-account-meta-line">
              <span>${isGoogleUser ? 'Google Account' : 'Verified Account'}</span>
              <span aria-hidden="true">·</span>
              <span>Member since ${escapeHtml(memberSince)}</span>
            </p>
          </div>
        </div>
        <div class="profile-header-actions">
          <button type="button" id="profileLogoutBtn" class="logout-btn">Sign Out</button>
        </div>
      </section>

      <div class="hg-account-grid">
        <section class="profile-settings-panel hg-account-card" aria-label="User details">
          <h2>Account Details</h2>
          <p class="settings-desc">Manage your display name and login settings.</p>

          <div id="profileUpdateAlert" class="settings-alert" style="display: none;"></div>

          <form id="editProfileForm" class="settings-form">
            <div class="form-group">
              <label for="editNameInput">Display Name</label>
              <input type="text" id="editNameInput" value="${escapeHtml(user.name || '')}" required />
            </div>

            <div class="form-group">
              <label for="displayEmailInput">Email Address</label>
              <input type="email" id="displayEmailInput" value="${escapeHtml(user.email)}" disabled class="disabled-input" />
              <span class="field-hint">Linked to your primary Haggle account.</span>
            </div>

            <button type="submit" id="saveNameBtn" class="save-settings-btn">
              Save Changes
            </button>
          </form>

          ${isGoogleUser ? `
          <div class="password-change-block google-managed-card" style="margin-top:22px; padding-top:18px; border-top:1px solid var(--border);">
            <h3 class="inline-heading">${PROFILE_ICONS.googleG}<span>Signed in with Google</span></h3>
            <p style="margin:6px 0 0; font-size:0.84rem; color:var(--text-muted); line-height:1.55;">Your login is managed by your Google account. There is no separate Haggle password to manage or reset.</p>
          </div>
          ` : `
          <div class="password-change-block" style="margin-top:22px; padding-top:18px; border-top:1px solid var(--border);">
            <h3 class="inline-heading">${PROFILE_ICONS.key}<span>Change Password</span></h3>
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
        </section>

        <aside class="hg-account-side">
          <section class="hg-account-card" aria-label="Saved pages">
            <h2>Your Saved Pages</h2>
            <p class="settings-desc">Wishlist and alerts each have their own dedicated page.</p>
            <div class="hg-account-shortcuts">
              <a href="#/wishlist" class="hg-account-shortcut-row">
                <span class="hg-shortcut-icon" aria-hidden="true">${PROFILE_ICONS.heart}</span>
                <span class="hg-shortcut-copy">
                  <strong>Saved Wishlist</strong>
                  <small>${wishCount} item${wishCount === 1 ? '' : 's'}</small>
                </span>
                <span class="hg-shortcut-arrow" aria-hidden="true">→</span>
              </a>
              <a href="#/alerts" class="hg-account-shortcut-row">
                <span class="hg-shortcut-icon" aria-hidden="true">${PROFILE_ICONS.bell}</span>
                <span class="hg-shortcut-copy">
                  <strong>Price Drop Alerts</strong>
                  <small>${alertCount} active</small>
                </span>
                <span class="hg-shortcut-arrow" aria-hidden="true">→</span>
              </a>
            </div>
          </section>

          <section class="security-card hg-account-security" aria-label="Security and privacy">
            <h3 class="inline-heading">${PROFILE_ICONS.shield}<span>Security &amp; Privacy</span></h3>
            <p>${isGoogleUser
              ? 'Your sign-in token is verified directly with Google. We never receive your Google password or share your account data with advertisers.'
              : 'Your password is cryptographically hashed with bcrypt. We never share your account data with advertisers.'}</p>
          </section>
        </aside>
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

  container.querySelector('#profileLogoutBtn')?.addEventListener('click', async () => {
    await AuthState.logout();
    window.location.hash = '#/';
  });

  const alertBox = container.querySelector('#profileUpdateAlert');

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
      alertBox.textContent = 'Password updated! Other devices were signed out.';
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
          alertBox.textContent = 'Name updated successfully.';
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
}
