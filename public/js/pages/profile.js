/**
 * public/js/pages/profile.js — Customer Profile & Wishlist Page (#/profile)
 *
 * Implements:
 * 1. Single source of truth: Always queries /api/me.
 * 2. If logged out: Displays a clean Sign In / Register form with specific error messages:
 *    "Email not registered", "Wrong password", "Network problem, try again".
 * 3. If logged in: Shows user details (name, email), editable name, logout button,
 *    and saved wishlist with direct Buy buttons and remove option.
 */

import { AuthState } from '../auth.js';
import {
  loginUser,
  registerUser,
  updateProfile,
  fetchWhatsAppStatus,
  requestWhatsAppLoginOtp,
  verifyWhatsAppLoginOtp,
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
  shield: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>'
};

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
 * Renders the Login / Registration prompt when logged out
 */
function renderAuthForm(container) {
  let isSignUp = false;

  container.innerHTML = `
    <div class="auth-card-wrapper">
      <div class="auth-card">
        <div class="auth-tabs">
          <button type="button" id="tabSignIn" class="auth-tab active">Sign In</button>
          <button type="button" id="tabSignUp" class="auth-tab">Create Account</button>
        </div>

        <div class="auth-card-body">
          <div class="auth-header-copy">
            <h2 id="authHeading">Welcome Back to Haggle</h2>
            <p id="authSubtitle">Sign in to access your profile, saved wishlist, and price tracking alerts.</p>
          </div>

          <!-- Alert box for specific error messages -->
          <div id="authAlertBox" class="auth-alert" style="display: none;" role="alert"></div>

          <form id="authMainForm" class="auth-form" novalidate>
            <div id="authNameGroup" class="form-group" style="display: none;">
              <label for="authName">Full Name</label>
              <input
                type="text"
                id="authName"
                placeholder="e.g. Rahul Sharma"
                autocomplete="name"
              />
            </div>

            <div class="form-group">
              <label for="authEmail">Email Address</label>
              <input
                type="email"
                id="authEmail"
                placeholder="name@example.com"
                autocomplete="email"
                required
              />
              <span class="field-hint">We handle mobile autofill and spaces automatically.</span>
            </div>

            <div class="form-group">
              <label for="authPassword">Password</label>
              <div class="password-input-wrap">
                <input
                  type="password"
                  id="authPassword"
                  placeholder="Enter your password"
                  autocomplete="current-password"
                  required
                />
                <button type="button" id="togglePasswordVisibility" class="password-toggle-btn" aria-label="Show password" title="Show or hide password">${PROFILE_ICONS.eye}</button>
              </div>
              <span id="passwordCapsHint" class="field-hint" style="display:none; color:#d97706; font-weight:600;">Caps Lock is on.</span>
              <span id="passwordSpaceHint" class="field-hint" style="display:none; color:#d97706;">Note: Your password starts or ends with a space.</span>
              <div id="signupPasswordHint" style="display:none; margin-top:6px;">
                <div style="height:4px; border-radius:4px; background:var(--border, #e2e8f0); overflow:hidden;">
                  <div id="signupStrengthFill" style="height:100%; width:0%; transition:width 0.25s, background 0.25s;"></div>
                </div>
                <span id="signupStrengthText" class="field-hint" style="display:block; margin-top:4px;">Use at least 8 characters with a letter and a number.</span>
              </div>
              <div id="forgotPasswordRow" style="text-align:right; margin-top:4px;">
                <a id="forgotPasswordLink" href="/forgot-password.html" style="font-size:0.8rem; color:var(--hg-accent, #0F52BA); text-decoration:none; font-weight:600;">Forgot password?</a>
              </div>
            </div>

            <div id="authConfirmPasswordGroup" class="form-group" style="display: none;">
              <label for="authConfirmPassword">Confirm Password</label>
              <div class="password-input-wrap">
                <input
                  type="password"
                  id="authConfirmPassword"
                  placeholder="Re-enter your password"
                  autocomplete="new-password"
                />
                <button type="button" id="toggleConfirmPasswordVisibility" class="password-toggle-btn" aria-label="Show confirm password" title="Show or hide password">${PROFILE_ICONS.eye}</button>
              </div>
            </div>

            <button type="submit" id="authSubmitBtn" class="auth-submit-btn">
              <span>Sign In</span>
              <span aria-hidden="true">→</span>
            </button>
          </form>

          <!-- Other ways to sign in (Sign In mode only) -->
          <div id="otherWaysSection" style="margin-top:16px;">
            <div style="display:flex; align-items:center; gap:10px; margin-bottom:12px; color:var(--text-muted, #8e929c); font-size:0.78rem; text-transform:uppercase; letter-spacing:0.05em;">
              <span style="flex:1; height:1px; background:var(--border-graphite, #26262E);"></span>
              <span>Or sign in another way</span>
              <span style="flex:1; height:1px; background:var(--border-graphite, #26262E);"></span>
            </div>

            <button
              type="button"
              id="toggleWaLoginBtn"
              aria-expanded="false"
              style="width:100%; display:flex; align-items:center; justify-content:center; gap:8px; padding:10px 14px; border-radius:10px; border:1px solid rgba(5,150,105,0.45); background:rgba(5,150,105,0.08); color:#10b981; font-weight:600; font-size:0.9rem; cursor:pointer;"
            >
              ${PROFILE_ICONS.message}
              <span>Sign in with WhatsApp OTP</span>
            </button>

            <div id="waLoginPanel" style="display:none; margin-top:12px; padding:14px; border-radius:12px; border:1px solid var(--border-graphite, #26262E); background:rgba(255,255,255,0.02);">
              <p style="margin:0 0 10px; font-size:0.82rem; color:var(--text-muted, #9ca3af);">
                Enter a WhatsApp number already linked to your Haggle account to receive a 6-digit sign-in code.
              </p>

              <div id="waLoginStatusNote" style="display:none; margin-bottom:10px; padding:9px 11px; border-radius:8px; border:1px solid rgba(245,158,11,0.4); background:rgba(245,158,11,0.1); color:#fbbf24; font-size:0.8rem; line-height:1.4;"></div>
              <div id="waLoginAlert" class="auth-alert" style="display:none; margin-bottom:10px;" role="alert"></div>

              <div id="waLoginPhoneStep">
                <div class="form-group" style="margin-bottom:10px;">
                  <label for="waLoginPhone">WhatsApp Number (with country code)</label>
                  <input
                    type="tel"
                    id="waLoginPhone"
                    inputmode="numeric"
                    autocomplete="tel"
                    placeholder="e.g. 919876543210"
                  />
                  <span class="field-hint">Digits only with country code (India starts with 91).</span>
                </div>
                <button type="button" id="waLoginSendBtn" class="auth-submit-btn" style="background:#059669;">
                  <span>Send Sign-In Code</span>
                </button>
              </div>

              <div id="waLoginVerifyStep" style="display:none;">
                <p id="waLoginSentInfo" style="margin:0 0 10px; font-size:0.8rem; color:#10b981; font-weight:600;"></p>
                <div class="form-group" style="margin-bottom:10px;">
                  <label for="waLoginOtp">6-Digit WhatsApp Code</label>
                  <input
                    type="text"
                    id="waLoginOtp"
                    inputmode="numeric"
                    maxlength="6"
                    autocomplete="one-time-code"
                    placeholder="Enter 6-digit code"
                  />
                </div>
                <div style="display:flex; gap:8px;">
                  <button type="button" id="waLoginVerifyBtn" class="auth-submit-btn" style="flex:1; background:#059669;">
                    <span>Verify &amp; Sign In</span>
                  </button>
                  <button
                    type="button"
                    id="waLoginChangePhoneBtn"
                    style="padding:10px 12px; border-radius:10px; border:1px solid var(--border-graphite, #26262E); background:transparent; color:var(--text-main, #e5e7eb); font-size:0.82rem; font-weight:600; cursor:pointer;"
                  >
                    Change
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div style="text-align:center; margin-top:16px; padding-top:14px; border-top:1px solid var(--border-graphite, #26262E);">
            <a href="#/wishlist" style="font-size:0.85rem; color:var(--cerulean-light, #2BB8EA); text-decoration:none; font-weight:600;">View saved Wishlist &amp; Alerts without signing in →</a>
          </div>
        </div>
      </div>
    </div>
  `;

  const tabSignIn = container.querySelector('#tabSignIn');
  const tabSignUp = container.querySelector('#tabSignUp');
  const nameGroup = container.querySelector('#authNameGroup');
  const heading = container.querySelector('#authHeading');
  const subtitle = container.querySelector('#authSubtitle');
  const submitBtn = container.querySelector('#authSubmitBtn');
  const alertBox = container.querySelector('#authAlertBox');
  const form = container.querySelector('#authMainForm');

  const setMode = (signUp) => {
    isSignUp = signUp;
    if (alertBox) alertBox.style.display = 'none';

    const forgotRow = container.querySelector('#forgotPasswordRow');
    const confirmGroup = container.querySelector('#authConfirmPasswordGroup');
    const confirmInput = container.querySelector('#authConfirmPassword');
    const otherWays = container.querySelector('#otherWaysSection');
    const waPanel = container.querySelector('#waLoginPanel');
    const waToggleBtn = container.querySelector('#toggleWaLoginBtn');

    if (isSignUp) {
      tabSignUp?.classList.add('active');
      tabSignIn?.classList.remove('active');
      if (nameGroup) nameGroup.style.display = 'flex';
      if (confirmGroup) confirmGroup.style.display = 'flex';
      if (heading) heading.textContent = 'Create a Haggle Account';
      if (subtitle) subtitle.textContent = 'Sign up to sync your wishlist across devices and track lowest prices.';
      if (submitBtn) submitBtn.querySelector('span').textContent = 'Create Account';
      if (forgotRow) forgotRow.style.display = 'none';
      if (otherWays) otherWays.style.display = 'none';
      if (waPanel) waPanel.style.display = 'none';
      if (waToggleBtn) waToggleBtn.setAttribute('aria-expanded', 'false');
      const pwdInput = container.querySelector('#authPassword');
      if (pwdInput) {
        pwdInput.setAttribute('autocomplete', 'new-password');
        pwdInput.type = 'password';
      }
      if (confirmInput) confirmInput.type = 'password';
      const hint = container.querySelector('#signupPasswordHint');
      if (hint) hint.style.display = 'block';
    } else {
      tabSignIn?.classList.add('active');
      tabSignUp?.classList.remove('active');
      if (nameGroup) nameGroup.style.display = 'none';
      if (confirmGroup) confirmGroup.style.display = 'none';
      if (confirmInput) {
        confirmInput.value = '';
        confirmInput.type = 'password';
      }
      if (heading) heading.textContent = 'Welcome Back to Haggle';
      if (subtitle) subtitle.textContent = 'Sign in to access your profile, saved wishlist, and price tracking alerts.';
      if (submitBtn) submitBtn.querySelector('span').textContent = 'Sign In';
      if (forgotRow) forgotRow.style.display = 'block';
      if (otherWays) otherWays.style.display = 'block';
      const pwdInput = container.querySelector('#authPassword');
      if (pwdInput) {
        pwdInput.setAttribute('autocomplete', 'current-password');
        pwdInput.type = 'password';
      }
      const hint = container.querySelector('#signupPasswordHint');
      if (hint) hint.style.display = 'none';
    }
    container.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
    const eyeBtn = container.querySelector('#togglePasswordVisibility');
    if (eyeBtn) {
      eyeBtn.innerHTML = PROFILE_ICONS.eye;
      eyeBtn.setAttribute('aria-label', 'Show password');
    }
    const eyeConfirmBtn = container.querySelector('#toggleConfirmPasswordVisibility');
    if (eyeConfirmBtn) {
      eyeConfirmBtn.innerHTML = PROFILE_ICONS.eye;
      eyeConfirmBtn.setAttribute('aria-label', 'Show confirm password');
    }
  };

  tabSignIn?.addEventListener('click', () => setMode(false));
  tabSignUp?.addEventListener('click', () => setMode(true));

  const emailInput = container.querySelector('#authEmail');
  const pwdInputEl = container.querySelector('#authPassword');
  const confirmInputEl = container.querySelector('#authConfirmPassword');
  const forgotLink = container.querySelector('#forgotPasswordLink');
  const capsHint = container.querySelector('#passwordCapsHint');
  const spaceHint = container.querySelector('#passwordSpaceHint');

  const syncForgotHref = () => {
    if (!forgotLink) return;
    const typed = (emailInput?.value || '').trim();
    forgotLink.href = typed && typed.includes('@')
      ? `/forgot-password.html?email=${encodeURIComponent(typed)}`
      : '/forgot-password.html';
  };
  emailInput?.addEventListener('input', () => {
    emailInput.removeAttribute('aria-invalid');
    syncForgotHref();
  });

  // Caps Lock & accidental leading/trailing space hints (never mutates password)
  const handleCapsLock = (ev) => {
    if (!capsHint) return;
    const isOn = typeof ev.getModifierState === 'function' && ev.getModifierState('CapsLock');
    capsHint.style.display = isOn ? 'block' : 'none';
  };
  pwdInputEl?.addEventListener('keydown', handleCapsLock);
  pwdInputEl?.addEventListener('keyup', handleCapsLock);
  pwdInputEl?.addEventListener('blur', () => { if (capsHint) capsHint.style.display = 'none'; });
  confirmInputEl?.addEventListener('keydown', handleCapsLock);
  confirmInputEl?.addEventListener('keyup', handleCapsLock);

  pwdInputEl?.addEventListener('input', () => {
    pwdInputEl.removeAttribute('aria-invalid');
    const val = pwdInputEl.value || '';
    if (spaceHint) {
      spaceHint.style.display = (val.length > 0 && (val.startsWith(' ') || val.endsWith(' '))) ? 'block' : 'none';
    }
    const fill = container.querySelector('#signupStrengthFill');
    const text = container.querySelector('#signupStrengthText');
    if (fill && text) {
      let score = 0;
      if (val.length >= 8) score++;
      if (/[a-zA-Z]/.test(val)) score++;
      if (/[0-9]/.test(val)) score++;
      if (/[^a-zA-Z0-9]/.test(val)) score++;
      if (val.length >= 12) score++;
      const levels = [
        { pct: 0, color: 'transparent', label: 'Use at least 8 characters with a letter and a number.' },
        { pct: 25, color: '#ef4444', label: 'Weak — add more characters, a letter, and a number.' },
        { pct: 45, color: '#f97316', label: 'Fair — keep going (8+ chars, letter & number).' },
        { pct: 65, color: '#eab308', label: 'Good — meets requirements.' },
        { pct: 85, color: '#22c55e', label: 'Strong password.' },
        { pct: 100, color: '#059669', label: 'Very strong password.' }
      ];
      const lvl = levels[val ? Math.min(score, 5) : 0];
      fill.style.width = `${lvl.pct}%`;
      fill.style.background = lvl.color;
      text.textContent = lvl.label;
      text.style.color = val ? lvl.color : '';
    }
  });
  confirmInputEl?.addEventListener('input', () => confirmInputEl.removeAttribute('aria-invalid'));

  // Password visibility toggles
  const wirePasswordToggle = (btnId, inputId, labelWord) => {
    container.querySelector(btnId)?.addEventListener('click', (e) => {
      e.preventDefault();
      const input = container.querySelector(inputId);
      const btn = container.querySelector(btnId);
      if (!input || !btn) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? PROFILE_ICONS.eyeOff : PROFILE_ICONS.eye;
      btn.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${labelWord}`);
    });
  };
  wirePasswordToggle('#togglePasswordVisibility', '#authPassword', 'password');
  wirePasswordToggle('#toggleConfirmPasswordVisibility', '#authConfirmPassword', 'confirm password');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (alertBox) alertBox.style.display = 'none';

    const email = (container.querySelector('#authEmail')?.value || '').trim();
    const password = container.querySelector('#authPassword')?.value || '';
    const confirmPassword = container.querySelector('#authConfirmPassword')?.value || '';
    const name = (container.querySelector('#authName')?.value || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      emailInput?.setAttribute('aria-invalid', 'true');
      emailInput?.focus();
      showAlert(alertBox, 'Please enter a valid email address.');
      return;
    }
    if (!password) {
      pwdInputEl?.setAttribute('aria-invalid', 'true');
      pwdInputEl?.focus();
      showAlert(alertBox, 'Please enter your password.');
      return;
    }
    if (isSignUp) {
      if (password.length < 8) {
        pwdInputEl?.setAttribute('aria-invalid', 'true');
        pwdInputEl?.focus();
        showAlert(alertBox, 'Password must be at least 8 characters long.');
        return;
      }
      if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
        pwdInputEl?.setAttribute('aria-invalid', 'true');
        pwdInputEl?.focus();
        showAlert(alertBox, 'Password must contain at least one letter and one number.');
        return;
      }
      if (password !== confirmPassword) {
        confirmInputEl?.setAttribute('aria-invalid', 'true');
        confirmInputEl?.focus();
        showAlert(alertBox, 'Passwords do not match.');
        return;
      }
    }

    const submitLabel = submitBtn?.querySelector('span');
    const originalLabel = submitLabel ? submitLabel.textContent : (isSignUp ? 'Create Account' : 'Sign In');
    if (submitBtn) submitBtn.disabled = true;
    if (submitLabel) submitLabel.textContent = isSignUp ? 'Creating Account...' : 'Signing In...';

    try {
      let res;
      if (isSignUp) {
        res = await registerUser(name, email, password);
      } else {
        res = await loginUser(email, password);
      }

      if (res && res.token) {
        AuthState.setToken(res.token);
        // Merge any guest wishlist items & price alerts into the user's account
        await Promise.all([
          Wishlist.syncGuestToServer(),
          PriceAlerts.syncGuestToServer()
        ]);
        // Sync once and render profile directly without a duplicate /api/me request
        const syncedUser = await AuthState.syncCurrentUser();
        if (syncedUser) {
          await renderLoggedInProfile(container, syncedUser);
        } else {
          renderAuthForm(container);
        }
      } else {
        throw new Error('Authentication response missing token');
      }
    } catch (err) {
      console.warn('Auth error:', err.message);
      const rawMsg = err.message || 'Network problem, try again';
      if (!isSignUp && /invalid email or password/i.test(rawMsg) && alertBox) {
        const safeFpUrl = `/forgot-password.html?email=${encodeURIComponent(email)}`;
        alertBox.innerHTML = '';
        const txt = document.createElement('span');
        txt.textContent = 'Incorrect email or password. Double-check Caps Lock and spaces, or ';
        const fpLink = document.createElement('a');
        fpLink.href = safeFpUrl;
        fpLink.textContent = 'reset your password';
        fpLink.style.cssText = 'color:inherit; font-weight:700; text-decoration:underline;';
        const mid = document.createElement('span');
        mid.textContent = ' / ';
        const suBtn = document.createElement('button');
        suBtn.type = 'button';
        suBtn.textContent = 'create a new account';
        suBtn.style.cssText = 'background:none; border:none; padding:0; color:inherit; font:inherit; font-weight:700; text-decoration:underline; cursor:pointer;';
        suBtn.addEventListener('click', () => setMode(true));
        const end = document.createElement('span');
        end.textContent = '.';
        alertBox.append(txt, fpLink, mid, suBtn, end);
        alertBox.style.display = 'block';
      } else {
        showAlert(alertBox, rawMsg);
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
      if (submitLabel) submitLabel.textContent = originalLabel;
    }
  });

  // WhatsApp OTP Sign-In Drawer Handlers
  const waToggleBtn = container.querySelector('#toggleWaLoginBtn');
  const waPanel = container.querySelector('#waLoginPanel');
  const waStatusNote = container.querySelector('#waLoginStatusNote');
  const waAlert = container.querySelector('#waLoginAlert');
  const waPhoneStep = container.querySelector('#waLoginPhoneStep');
  const waVerifyStep = container.querySelector('#waLoginVerifyStep');
  const waPhoneInput = container.querySelector('#waLoginPhone');
  const waOtpInput = container.querySelector('#waLoginOtp');
  const waSentInfo = container.querySelector('#waLoginSentInfo');
  const waSendBtn = container.querySelector('#waLoginSendBtn');
  const waVerifyBtn = container.querySelector('#waLoginVerifyBtn');
  const waChangeBtn = container.querySelector('#waLoginChangePhoneBtn');

  let waStatusChecked = false;
  let waConfigured = true;
  let waLoginPhone = '';

  const showWaAlert = (msg, isSuccess = false) => {
    if (!waAlert) return;
    waAlert.textContent = msg;
    waAlert.style.display = 'block';
    waAlert.style.background = isSuccess ? 'rgba(16,185,129,0.12)' : '';
    waAlert.style.borderColor = isSuccess ? 'rgba(16,185,129,0.4)' : '';
    waAlert.style.color = isSuccess ? '#10b981' : '';
  };

  waToggleBtn?.addEventListener('click', async () => {
    if (!waPanel) return;
    const opening = waPanel.style.display === 'none';
    waPanel.style.display = opening ? 'block' : 'none';
    waToggleBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
    if (opening && !waStatusChecked) {
      waStatusChecked = true;
      try {
        const status = await fetchWhatsAppStatus();
        waConfigured = Boolean(status && status.configured);
      } catch {
        waConfigured = false;
      }
      if (!waConfigured && waStatusNote) {
        waStatusNote.textContent = 'WhatsApp sign-in is not configured on this server yet. Add WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID (or CALLMEBOT_APIKEY) in your server environment to enable live codes.';
        waStatusNote.style.display = 'block';
        if (waSendBtn) waSendBtn.disabled = true;
      }
    }
  });

  waSendBtn?.addEventListener('click', async () => {
    if (waAlert) waAlert.style.display = 'none';
    const rawPhone = (waPhoneInput?.value || '').trim();
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      showWaAlert('Please enter a valid WhatsApp number with country code (10–15 digits, e.g. 919876543210).');
      return;
    }

    const labelSpan = waSendBtn.querySelector('span');
    waSendBtn.disabled = true;
    if (labelSpan) labelSpan.textContent = 'Sending Code...';
    try {
      const res = await requestWhatsAppLoginOtp(digits);
      waLoginPhone = digits;
      if (waPhoneStep) waPhoneStep.style.display = 'none';
      if (waVerifyStep) waVerifyStep.style.display = 'block';
      if (waSentInfo) waSentInfo.textContent = res?.message || 'If this WhatsApp number is linked to an account, a 6-digit sign-in code has been sent.';
      waOtpInput?.focus();
    } catch (err) {
      showWaAlert(err?.message || 'Could not send WhatsApp sign-in code.');
    } finally {
      waSendBtn.disabled = !waConfigured;
      if (labelSpan) labelSpan.textContent = 'Send Sign-In Code';
    }
  });

  waChangeBtn?.addEventListener('click', () => {
    if (waAlert) waAlert.style.display = 'none';
    if (waOtpInput) waOtpInput.value = '';
    if (waVerifyStep) waVerifyStep.style.display = 'none';
    if (waPhoneStep) waPhoneStep.style.display = 'block';
    waPhoneInput?.focus();
  });

  waVerifyBtn?.addEventListener('click', async () => {
    if (waAlert) waAlert.style.display = 'none';
    const otp = (waOtpInput?.value || '').trim();
    if (!/^\d{6}$/.test(otp)) {
      showWaAlert('Please enter the 6-digit sign-in code from WhatsApp.');
      return;
    }

    const labelSpan = waVerifyBtn.querySelector('span');
    waVerifyBtn.disabled = true;
    if (labelSpan) labelSpan.textContent = 'Verifying...';
    try {
      const res = await verifyWhatsAppLoginOtp(waLoginPhone, otp);
      if (res && res.token) {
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
      } else {
        throw new Error('Authentication response missing token');
      }
    } catch (err) {
      showWaAlert(err?.message || 'Invalid or expired sign-in code.');
    } finally {
      waVerifyBtn.disabled = false;
      if (labelSpan) labelSpan.textContent = 'Verify & Sign In';
    }
  });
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
          <div class="profile-avatar-large">${escapeHtml(initial)}</div>
          <div class="profile-user-copy">
            <div class="profile-name-row">
              <h1 id="userHeadingName">${escapeHtml(user.name || 'Shopper')}</h1>
              <span class="verified-pill">✓ Verified Account</span>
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
            <p>Your password is cryptographically hashed with bcrypt. We never share your data with advertisers.</p>
          </div>
        </div>
      </div>
    </div>
  `;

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
