/**
 * public/js/auth.js — Authentication State & Header Synchronization
 *
 * Provides a single source of truth for user authentication by querying /api/me.
 * If the session is invalid or expired, logs out cleanly and clears the name from the header.
 */

import { fetchMe, logoutUser, clearApiCache } from './api.js';

const TOKEN_KEY = 'haggle_token';

let cachedUser = null;
let isCheckingAuth = false;

const USER_ICON_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
const LOGOUT_ICON_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>';

export const AuthState = {
  getToken() {
    return localStorage.getItem(TOKEN_KEY);
  },

  setToken(token) {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  },

  getCurrentUser() {
    return cachedUser;
  },

  isLoggedIn() {
    return !!this.getToken() && !!cachedUser;
  },

  async logout() {
    const token = this.getToken();
    // Clear client session state immediately for instant feedback
    this.setToken(null);
    cachedUser = null;
    clearApiCache();
    window.dispatchEvent(new CustomEvent('auth-changed', { detail: { user: null } }));
    updateHeaderAuthUI();
    // Revoke token server-side (best-effort)
    if (token) {
      try {
        await logoutUser(token);
      } catch {
        // Session is already cleared locally
      }
    }
  },

  /**
   * Validates session against /api/me.
   * If token is invalid or expired, logs out cleanly and clears header name.
   */
  async syncCurrentUser() {
    const token = this.getToken();
    if (!token) {
      cachedUser = null;
      updateHeaderAuthUI();
      return null;
    }

    if (isCheckingAuth) return cachedUser;
    isCheckingAuth = true;

    try {
      const data = await fetchMe(token);
      if (data && data.user) {
        cachedUser = data.user;
        updateHeaderAuthUI();
        window.dispatchEvent(new CustomEvent('auth-changed', { detail: { user: cachedUser } }));
        return cachedUser;
      } else {
        throw new Error('Invalid session');
      }
    } catch {
      // Clean logout on expired or invalid token
      this.setToken(null);
      cachedUser = null;
      clearApiCache();
      updateHeaderAuthUI();
      window.dispatchEvent(new CustomEvent('auth-changed', { detail: { user: null } }));
      return null;
    } finally {
      isCheckingAuth = false;
    }
  }
};

function escapeAuthHtml(str = '') {
  return String(str || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function closeMobileNavIfOpen() {
  const mobileNav = document.getElementById('mobileNav');
  const menuToggle = document.getElementById('menuToggle');
  if (mobileNav?.classList.contains('open')) {
    mobileNav.classList.remove('open');
    menuToggle?.setAttribute('aria-expanded', 'false');
    if (menuToggle) {
      menuToggle.innerHTML = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
    }
  }
}

function updateMobileNavAuthUI(user) {
  const mobileAuth = document.getElementById('mobileNavAuth');
  if (!mobileAuth) return;

  if (user) {
    const displayName = escapeAuthHtml((user.name || 'Account').split(' ')[0]);
    mobileAuth.innerHTML = `
      <a href="#/profile" class="nav-link mobile-auth-link">${USER_ICON_SVG}<span>${displayName}</span></a>
      <button type="button" class="nav-link mobile-logout-btn" data-mobile-logout>${LOGOUT_ICON_SVG}<span>Log out</span></button>
    `;
    mobileAuth.querySelector('[data-mobile-logout]')?.addEventListener('click', async () => {
      closeMobileNavIfOpen();
      await AuthState.logout();
      if (window.location.hash.startsWith('#/profile')) {
        window.location.hash = '#/';
      }
    });
    mobileAuth.querySelector('.mobile-auth-link')?.addEventListener('click', closeMobileNavIfOpen);
  } else {
    mobileAuth.innerHTML = `
      <a href="#/profile" class="nav-link mobile-auth-link">${USER_ICON_SVG}<span>Sign In</span></a>
    `;
    mobileAuth.querySelector('.mobile-auth-link')?.addEventListener('click', closeMobileNavIfOpen);
  }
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

/**
 * Updates the topbar profile/login & logout buttons and mobile menu auth controls based on synced AuthState
 */
export function updateHeaderAuthUI() {
  const container = document.getElementById('headerAuthContainer');
  const user = AuthState.getCurrentUser();

  updateMobileNavAuthUI(user);

  if (!container) return;

  if (user) {
    const displayName = escapeAuthHtml((user.name || 'User').split(' ')[0]);
    const initial = escapeAuthHtml(((user.name || 'User')[0] || 'U').toUpperCase());
    const safeEmail = escapeAuthHtml(user.email || '');
    const avatarUrl = safeAvatarUrl(user.avatarUrl);

    container.innerHTML = `
      <div class="header-auth-group">
        <a href="#/profile" class="header-profile-link" title="Open your profile &amp; wishlist (${safeEmail})">
          <span class="user-avatar-circle" aria-hidden="true">${avatarUrl ? `<img src="${escapeAuthHtml(avatarUrl)}" alt="" class="header-avatar-img" referrerpolicy="no-referrer" />` : initial}</span>
          <span class="user-display-name">${displayName}</span>
        </a>
        <button type="button" class="header-logout-btn" data-header-logout aria-label="Log out" title="Log out">
          ${LOGOUT_ICON_SVG}
          <span class="header-logout-label">Log out</span>
        </button>
      </div>
    `;

    const avatarImg = container.querySelector('.header-avatar-img');
    if (avatarImg) {
      avatarImg.addEventListener('error', () => {
        const parent = avatarImg.parentElement;
        if (parent) parent.textContent = (user.name || 'U')[0].toUpperCase();
      }, { once: true });
    }

    container.querySelector('[data-header-logout]')?.addEventListener('click', async () => {
      await AuthState.logout();
      if (window.location.hash.startsWith('#/profile')) {
        window.location.hash = '#/';
      }
    });
  } else {
    container.innerHTML = `
      <a href="#/profile" class="header-login-btn" title="Sign in or create an account">
        <span class="login-icon" aria-hidden="true">${USER_ICON_SVG}</span>
        <span>Sign In</span>
      </a>
    `;
  }
}