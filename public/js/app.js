/**
 * public/js/app.js — Core Client Application & Hash Router
 *
 * Implements:
 * 1. Hash Routing:
 *    - #/ (or empty): Minimal Home Page with live rotating product cards
 *    - #/search/<query>: Search Results Page
 *    - #/product/<id>: Dedicated Product Comparison & Price History Page
 *    - #/profile: User Profile & Wishlist Page
 * 2. Header State Synchronization (/api/me as single source of truth).
 * 3. Clean Dark Mode theme toggle with local storage persistence.
 */

import { AuthState } from './auth.js';
import { renderHomePage } from './pages/home.js';
import { renderSearchPage } from './pages/search.js';
import { renderProductPage } from './pages/product.js';
import { renderProfilePage } from './pages/profile.js';

const appRoot = document.getElementById('app-root');

/**
 * Hash router matching URL hashes to page renderers
 */
export async function router() {
  if (!appRoot) return;

  const rawHash = window.location.hash || '#/';
  const cleanHash = rawHash.replace(/^#\/?/, ''); // strip leading # and /

  // Scroll to top on navigation
  window.scrollTo({ top: 0, behavior: 'instant' });

  const setHeaderSearch = (val) => {
    const headerInput = document.getElementById('headerSearchInput');
    if (headerInput && document.activeElement !== headerInput) {
      headerInput.value = val;
    }
  };

  // Route 1: Search Results — #/search/<query>
  if (cleanHash.startsWith('search/')) {
    const query = cleanHash.slice('search/'.length);
    const decoded = decodeURIComponent(query || '').trim();
    setHeaderSearch(decoded);
    document.title = decoded ? `${decoded} — Compare Prices | Haggle` : 'Search | Haggle';
    await renderSearchPage(appRoot, query);
    return;
  }

  // Route 1b: Platform Products — #/platform/<platformId>[?q=<query>]
  if (cleanHash.startsWith('platform/')) {
    const remaining = cleanHash.slice('platform/'.length);
    const qIndex = remaining.indexOf('?');
    const platformId = decodeURIComponent(qIndex !== -1 ? remaining.slice(0, qIndex) : remaining).trim();
    const params = qIndex !== -1 ? new URLSearchParams(remaining.slice(qIndex + 1)) : null;
    const platformQuery = params ? String(params.get('q') || '').trim() : '';
    setHeaderSearch('');
    const { renderPlatformPage } = await import('./pages/platform.js');
    await renderPlatformPage(appRoot, platformId, platformQuery);
    return;
  }

  // Route 2: Product Page — #/product/<id> or #/product?<params>
  if (cleanHash.startsWith('product')) {
    let productId = '';
    const queryParams = Object.create(null);
    const safeAssignParam = (key, val) => {
      if (key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
        queryParams[key] = val;
      }
    };

    if (cleanHash.startsWith('product/')) {
      const remaining = cleanHash.slice('product/'.length);
      const qIndex = remaining.indexOf('?');
      if (qIndex !== -1) {
        productId = decodeURIComponent(remaining.slice(0, qIndex));
        new URLSearchParams(remaining.slice(qIndex + 1)).forEach((val, key) => {
          safeAssignParam(key, val);
        });
      } else {
        productId = decodeURIComponent(remaining);
      }
    } else if (cleanHash.includes('?')) {
      const qIndex = cleanHash.indexOf('?');
      new URLSearchParams(cleanHash.slice(qIndex + 1)).forEach((val, key) => {
        safeAssignParam(key, val);
      });
      productId = queryParams.id || queryParams.productId || '';
    }

    document.title = queryParams.title
      ? `${queryParams.title} — Compare Prices | Haggle`
      : 'Product Comparison | Haggle';
    await renderProductPage(appRoot, productId, queryParams);
    return;
  }

  // Route 3: Wishlist & Alerts Page — #/wishlist or #/alerts (works for guests & logged-in users)
  if (cleanHash === 'wishlist' || cleanHash.startsWith('wishlist') || cleanHash === 'alerts' || cleanHash.startsWith('alerts')) {
    setHeaderSearch('');
    const isAlerts = cleanHash.startsWith('alerts');
    document.title = isAlerts ? 'Price Alerts | Haggle' : 'Wishlist | Haggle';
    const { renderWishlistPage } = await import('./pages/profile.js');
    await renderWishlistPage(appRoot, isAlerts ? 'alerts' : 'wishlist');
    return;
  }

  // Route 4: Profile & Login Page — #/profile or #/login
  if (cleanHash === 'profile' || cleanHash.startsWith('profile') || cleanHash === 'login' || cleanHash.startsWith('login')) {
    setHeaderSearch('');
    document.title = 'Account | Haggle';
    await renderProfilePage(appRoot);
    return;
  }

  // Route 5: Contact & Support Page — #/contact
  if (cleanHash === 'contact' || cleanHash.startsWith('contact')) {
    setHeaderSearch('');
    document.title = 'Contact & Support | Haggle';
    const { renderContactPage } = await import('./pages/contact.js');
    renderContactPage(appRoot);
    return;
  }

  // Route 6: Deals Page — #/deals (dedicated cross-store matches & observed price drops)
  if (cleanHash === 'deals' || cleanHash.startsWith('deals')) {
    setHeaderSearch('');
    document.title = 'Cross-Store Deals & Drops | Haggle';
    const { renderDealsPage } = await import('./pages/deals.js');
    await renderDealsPage(appRoot);
    return;
  }

  // Route 7: Chrome Extension Download & Live Sync Status — #/extension
  if (cleanHash === 'extension' || cleanHash.startsWith('extension')) {
    setHeaderSearch('');
    document.title = 'Chrome Extension & Sync Status | Haggle';
    const { renderExtensionPage } = await import('./pages/extension.js');
    await renderExtensionPage(appRoot);
    return;
  }

  // Default Route: Home Page — #/ or empty
  setHeaderSearch('');
  document.title = 'Haggle — Compare Real Prices Across 12 Indian Stores';
  await renderHomePage(appRoot);
}

/**
 * Highlights the active category-strip link based on the current hash.
 */function updateCategoryStrip() {
  const strip = document.getElementById('categoryStrip');
  if (!strip) return;
  const hash = window.location.hash || '#/';
  const links = strip.querySelectorAll('.strip-link');
  let matched = false;
  links.forEach(link => {
    const target = link.getAttribute('href') || '';
    const isActive = target !== '#/' && hash.startsWith(target.split('%')[0]);
    link.classList.toggle('active', isActive);
    if (isActive) matched = true;
  });
  // "All" is active on home / deals / anything unmatched
  const allLink = strip.querySelector('[data-strip="all"]');
  if (allLink) allLink.classList.toggle('active', !matched && !hash.includes('search/') && !hash.includes('platform/'));
}

/**
 * Reads saved theme preference with safe fallback to light
 * Key: "haggle-theme"
 */
function getSavedTheme() {
  try {
    const saved = localStorage.getItem('haggle-theme');
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch (e) {
    // Storage blocked in private mode / restricted environments
  }
  return 'light';
}

/**
 * Saves theme preference safely
 */
function saveTheme(theme) {
  try {
    localStorage.setItem('haggle-theme', theme);
  } catch (e) {
    // Storage blocked in private mode / restricted environments
  }
}

/**
 * Applies theme to DOM and updates toggle icon
 */
function applyTheme(theme) {
  const safeTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = safeTheme;
  document.documentElement.setAttribute('data-theme', safeTheme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', safeTheme === 'dark' ? '#0F1115' : '#FFFFFF');
  updateThemeIcon(safeTheme);
}

/**
 * Initializes Light/Dark theme toggle
 */
function initTheme() {
  const toggleBtn = document.getElementById('themeToggleBtn');
  const currentTheme = getSavedTheme();
  applyTheme(currentTheme);

  toggleBtn?.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme || document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    saveTheme(next);
  });
}

const SUN_ICON_SVG = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>';
const MOON_ICON_SVG = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
const MENU_ICON_SVG = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
const CLOSE_ICON_SVG = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';

function updateThemeIcon(theme) {
  const iconSpan = document.getElementById('themeIcon');
  if (iconSpan) {
    iconSpan.innerHTML = theme === 'dark' ? SUN_ICON_SVG : MOON_ICON_SVG;
  }
  const toggleBtn = document.getElementById('themeToggleBtn');
  if (toggleBtn) {
    toggleBtn.setAttribute('title', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    toggleBtn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  }
}

// Application Startup
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();

  // Header search form → search route
  const headerForm = document.getElementById('headerSearchForm');
  const headerInput = document.getElementById('headerSearchInput');
  headerForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = headerInput?.value.trim();
    if (q) window.location.hash = `#/search/${encodeURIComponent(q)}`;
  });

  // Hamburger menu toggle
  const menuToggle = document.getElementById('menuToggle');
  const mobileNav = document.getElementById('mobileNav');
  if (menuToggle && mobileNav) {
    menuToggle.addEventListener('click', () => {
      const isOpen = mobileNav.classList.toggle('open');
      menuToggle.setAttribute('aria-expanded', String(isOpen));
      menuToggle.innerHTML = isOpen ? CLOSE_ICON_SVG : MENU_ICON_SVG;
    });
    // Close nav on link click
    mobileNav.querySelectorAll('.nav-link').forEach(link => {
      link.addEventListener('click', () => {
        mobileNav.classList.remove('open');
        menuToggle.setAttribute('aria-expanded', 'false');
        menuToggle.innerHTML = MENU_ICON_SVG;
      });
    });
  }

  // Global keyboard shortcuts: '/' focuses search, 'Escape' closes mobile menu
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && mobileNav?.classList.contains('open')) {
      mobileNav.classList.remove('open');
      menuToggle?.setAttribute('aria-expanded', 'false');
      if (menuToggle) menuToggle.innerHTML = MENU_ICON_SVG;
      return;
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.isContentEditable) {
        return;
      }
      const target = document.getElementById('homeSearchInput') || document.getElementById('platformSearchInput') || document.getElementById('searchPageInput') || headerInput;
      if (target) {
        e.preventDefault();
        target.focus();
      }
    }
  });

  // Sync authentication with /api/me (single source of truth)
  await AuthState.syncCurrentUser();

  // Map clean SEO entry URLs (from sitemap.xml / direct links) into hash routes
  if (!window.location.hash || window.location.hash === '#') {
    const p = window.location.pathname.replace(/\/+$/, '');
    if (p === '/deals' || p === '/extension' || p === '/contact' || p === '/wishlist' || p === '/alerts') {
      window.history.replaceState(null, '', '/#' + p);
    } else if (/^\/platform\/[a-z0-9-]+$/i.test(p)) {
      window.history.replaceState(null, '', '/#' + p);
    }
  }

  // Route current page
  router();
  updateCategoryStrip();
});

// Listen to URL hash change
window.addEventListener('hashchange', () => {
  router();
  updateCategoryStrip();
});