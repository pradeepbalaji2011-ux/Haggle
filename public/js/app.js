import { scheduleCompanion } from './invite.js';
scheduleCompanion();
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
import { renderHomePage } from './pages/home.js?v=10';
import { renderSearchPage } from './pages/search.js?v=7';
import { renderProductPage, cancelProductRender } from './pages/product.js?v=11';
import { renderProfilePage } from './pages/profile.js?v=3';
import { attachPredictiveSearch } from './predictive-search.js?v=2';
import { prefetchProductDetail } from './api.js';
import { clearListJsonLd } from './seo-client.js';

const appRoot = document.getElementById('app-root');

const DEFAULT_SEO = {
  title: 'Haggle — Compare Real Prices Across Top Indian Stores',
  description: 'Compare live prices across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ and more top Indian stores. Track real price history and set drop alerts.',
  path: '/'
};

export function updateSeoMeta({ title, description, path, keywords, ogType = 'website', image = '', imageAlt = '' } = {}) {
  const safeTitle = String(title || DEFAULT_SEO.title).trim();
  const safeDesc = String(description || DEFAULT_SEO.description).trim();
  const safePath = String(path || DEFAULT_SEO.path).trim();
  const defaultOgImg = `${window.location.origin}/images/haggle-logo.jpg?v=2`;
  const safeImg = image || defaultOgImg;
  const safeImgAlt = imageAlt || safeTitle;

  document.title = safeTitle;

  const setMeta = (selector, attr, val) => {
    const el = document.querySelector(selector);
    if (el && val !== undefined && val !== null && val !== '') el.setAttribute(attr, val);
  };

  setMeta('meta[name="description"]', 'content', safeDesc);
  setMeta('meta[name="keywords"]', 'content', keywords || safeTitle);
  setMeta('meta[property="og:type"]', 'content', ogType);
  setMeta('meta[property="og:title"]', 'content', safeTitle);
  setMeta('meta[property="og:description"]', 'content', safeDesc);
  setMeta('meta[property="og:image"]', 'content', safeImg);
  setMeta('meta[property="og:image:alt"]', 'content', safeImgAlt);
  setMeta('meta[name="twitter:title"]', 'content', safeTitle);
  setMeta('meta[name="twitter:description"]', 'content', safeDesc);
  setMeta('meta[name="twitter:image"]', 'content', safeImg);
  setMeta('meta[name="twitter:image:alt"]', 'content', safeImgAlt);

  try {
    const canonicalUrl = safePath.startsWith('http')
      ? safePath
      : `${window.location.origin}${safePath.startsWith('/') ? safePath : '/' + safePath}`;
    const canonEl = document.getElementById('canonicalLink');
    const ogUrlEl = document.getElementById('ogUrlMeta');
    if (canonEl) canonEl.setAttribute('href', canonicalUrl);
    if (ogUrlEl) ogUrlEl.setAttribute('content', canonicalUrl);
  } catch {}
}

function clearProductJsonLd() {
  const el = document.getElementById('haggleProductJsonLd');
  if (el) el.remove();
  document.querySelectorAll('meta[data-haggle-product-meta="1"]').forEach(node => node.remove());
}

/**
 * Hash router matching URL hashes to page renderers
 */
function decodeRoute(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

export async function router() {
  cancelProductRender();
  if (!appRoot) return;

  const rawHash = window.location.hash || '';
  let cleanHash = rawHash.replace(/^#\/?/, ''); // strip leading # and /
  if (!rawHash) {
    const p = window.location.pathname.replace(/\/+$/, '');
    if (
      p === '/deals' ||
      p === '/buses' ||
      p === '/grocery' ||
      p.startsWith('/grocery/item/') ||
      p === '/extension' ||
      p === '/contact' ||
      p === '/wishlist' ||
      p === '/alerts' ||
      /^\/platform\/[a-z0-9-]+$/i.test(p) ||
      /^\/product\/[^/]+(?:\/[^/]+)?$/i.test(p)
    ) {
      cleanHash = p.slice(1);
    }
  }

  // Remove stale Product / ItemList structured data unless the new route re-injects it
  if (!cleanHash.startsWith('product') && !(cleanHash.startsWith('grocery/item/') && !rawHash)) {
    clearProductJsonLd();
  }
  clearListJsonLd();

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
    const decoded = decodeRoute(query || '').trim();
    setHeaderSearch(decoded);
    updateSeoMeta({
      title: decoded ? `${decoded} — Compare Prices | Haggle` : 'Search Products | Haggle',
      description: decoded
        ? `Compare live prices for ${decoded} across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ and more top Indian stores.`
        : DEFAULT_SEO.description,
      path: '/'
    });
    await renderSearchPage(appRoot, encodeURIComponent(decoded));
    return;
  }

  // Route 1b: Platform Products — #/platform/<platformId>[?q=<query>]
  if (cleanHash.startsWith('platform/')) {
    const remaining = cleanHash.slice('platform/'.length);
    const qIndex = remaining.indexOf('?');
    const platformId = decodeRoute(qIndex !== -1 ? remaining.slice(0, qIndex) : remaining).trim();
    const params = qIndex !== -1 ? new URLSearchParams(remaining.slice(qIndex + 1)) : null;
    const platformQuery = params ? String(params.get('q') || '').trim() : '';
    setHeaderSearch('');
    const STORE_DISPLAY_NAMES = {
      amazon: 'Amazon India',
      flipkart: 'Flipkart',
      myntra: 'Myntra',
      ajio: 'AJIO',
      tatacliq: 'Tata CLiQ',
      jiomart: 'JioMart',
      nykaa: 'Nykaa',
      meesho: 'Meesho',
      shopsy: 'Shopsy',
      snapdeal: 'Snapdeal',
      firstcry: 'FirstCry',
      indiamart: 'IndiaMART',
      vijaysales: 'Vijay Sales',
      bigbasket: 'BigBasket',
      vivo: 'Vivo',
      snapmint: 'Snapmint',
      paiinternational: 'Pai International',
      poorvika: 'Poorvika Mobiles',
      sangeetha: 'Sangeetha Mobiles'
    };
    const storeName = STORE_DISPLAY_NAMES[platformId.toLowerCase()] || (platformId ? platformId.charAt(0).toUpperCase() + platformId.slice(1) : 'Store');
    updateSeoMeta({
      title: `${storeName} Live Prices & Deals | Haggle`,
      description: `Browse verified product listings and real-time prices from ${storeName} alongside other top Indian retailers on Haggle.`,
      path: `/platform/${encodeURIComponent(platformId)}`
    });
    const { renderPlatformPage } = await import('./pages/platform.js?v=4');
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
        productId = decodeRoute(remaining.slice(0, qIndex));
        new URLSearchParams(remaining.slice(qIndex + 1)).forEach((val, key) => {
          safeAssignParam(key, val);
        });
      } else {
        productId = decodeRoute(remaining);
      }
    } else if (cleanHash.includes('?')) {
      const qIndex = cleanHash.indexOf('?');
      new URLSearchParams(cleanHash.slice(qIndex + 1)).forEach((val, key) => {
        safeAssignParam(key, val);
      });
      productId = queryParams.id || queryParams.productId || '';
    }

    updateSeoMeta({
      title: queryParams.title
        ? `${queryParams.title} — Compare Prices | Haggle`
        : 'Product Comparison | Haggle',
      description: queryParams.title
        ? `Compare live offers and observed price history for ${queryParams.title} across top Indian shopping platforms.`
        : DEFAULT_SEO.description,
      path: productId ? `/product/${encodeURIComponent(productId)}` : '/',
      ogType: 'product'
    });
    await renderProductPage(appRoot, productId, queryParams);
    return;
  }

  // Route 3a: Dedicated Wishlist Page — #/wishlist
  if (cleanHash === 'wishlist' || cleanHash.startsWith('wishlist')) {
    setHeaderSearch('');
    updateSeoMeta({
      title: 'Saved Wishlist | Haggle',
      description: 'View and track your saved products across top Indian shopping platforms.',
      path: '/wishlist'
    });
    const { renderWishlistPage } = await import('./pages/wishlist.js?v=2');
    await renderWishlistPage(appRoot);
    return;
  }

  // Route 3b: Dedicated Price Drop Alerts Page — #/alerts
  if (cleanHash === 'alerts' || cleanHash.startsWith('alerts')) {
    setHeaderSearch('');
    updateSeoMeta({
      title: 'Price Drop Alerts | Haggle',
      description: 'Manage your target price drop alerts and receive notifications when prices fall across Indian stores.',
      path: '/alerts'
    });
    const { renderAlertsPage } = await import('./pages/alerts.js?v=2');
    await renderAlertsPage(appRoot);
    return;
  }

  // Route 4: Profile & Login Page — #/profile or #/login
  if (cleanHash === 'profile' || cleanHash.startsWith('profile') || cleanHash === 'login' || cleanHash.startsWith('login')) {
    setHeaderSearch('');
    updateSeoMeta({
      title: 'Account & Settings | Haggle',
      description: 'Sign in to sync your Haggle wishlist, price drop alerts, and account settings across devices.',
      path: '/profile'
    });
    await renderProfilePage(appRoot);
    return;
  }

  // Route 5: Contact & Support Page — #/contact
  if (cleanHash === 'contact' || cleanHash.startsWith('contact')) {
    setHeaderSearch('');
    updateSeoMeta({
      title: 'Contact & Support | Haggle',
      description: 'Reach Haggle support to report price inaccuracies, suggest stores, or ask questions about price alerts.',
      path: '/contact'
    });
    const { renderContactPage } = await import('./pages/contact.js?v=2');
    renderContactPage(appRoot);
    return;
  }

  // Route 6: Deals Page — #/deals (dedicated cross-store matches & observed price drops)
  if (cleanHash === 'deals' || cleanHash.startsWith('deals')) {
    setHeaderSearch('');
    updateSeoMeta({
      title: 'Cross-Store Deals & Price Drops | Haggle',
      description: 'Discover verified cross-store savings and observed price drops across Amazon, Flipkart, Myntra, AJIO and more.',
      path: '/deals'
    });
    const { renderDealsPage } = await import('./pages/deals.js?v=5');
    await renderDealsPage(appRoot);
    return;
  }

  // Route 6a: Grocery Product Detail & Comparison — #/grocery/item/<id>[?name=...&unit=...&category=...&query=...]
  if (cleanHash.startsWith('grocery/item/')) {
    setHeaderSearch('');
    const rest = cleanHash.slice('grocery/item/'.length);
    const qIndex = rest.indexOf('?');
    const itemId = decodeRoute(qIndex !== -1 ? rest.slice(0, qIndex) : rest);
    const params = qIndex !== -1 ? new URLSearchParams(rest.slice(qIndex + 1)) : null;
    const itemParams = {
      name: params ? String(params.get('name') || '').trim() : '',
      unit: params ? String(params.get('unit') || '').trim() : '',
      category: params ? String(params.get('category') || '').trim() : '',
      query: params ? String(params.get('query') || '').trim() : ''
    };
    if (rawHash) updateSeoMeta({
      title: itemParams.name
        ? `${itemParams.name} — Compare Grocery Prices | Haggle`
        : 'Grocery Product Comparison | Haggle',
      description: `Compare ${itemParams.name || 'grocery essentials'} across Zepto, Blinkit, and Swiggy Instamart on Haggle.`,
      path: `/grocery/item/${encodeURIComponent(itemId)}`
    });
    const { renderGroceryProductPage } = await import('./pages/grocery-product.js?v=8');
    await renderGroceryProductPage(appRoot, itemId, itemParams);
    return;
  }

  if (cleanHash === 'buses' || cleanHash.startsWith('buses?')) {
    setHeaderSearch('');
    updateSeoMeta({ title: 'Compare Bus Ticket Prices in India | Haggle', path: '/buses',
      description: 'Compare bus fares by date, operator, departure time, coach and booking website.' });
    const href = location.href;
    const { renderBuses } = await import('./pages/buses.js?v=7');
    if (href === location.href) renderBuses(appRoot, new URLSearchParams(cleanHash.split('?')[1] || location.search));
    return;
  }

  // Route 6b: Grocery Compare — #/grocery[?q=...&category=...&store=...]
  if (cleanHash === 'grocery' || cleanHash.startsWith('grocery?') || cleanHash.startsWith('grocery/')) {
    setHeaderSearch('');
    const qIndex = cleanHash.indexOf('?');
    const params = qIndex !== -1 ? new URLSearchParams(cleanHash.slice(qIndex + 1)) : null;
    const groceryParams = {
      q: params ? String(params.get('q') || '').trim() : '',
      category: params ? String(params.get('category') || '').trim() : '',
      store: params ? String(params.get('store') || 'all').trim() : 'all'
    };
    updateSeoMeta({
      title: groceryParams.q
        ? `${groceryParams.q} — Compare Grocery Prices | Haggle`
        : 'Grocery Compare — Zepto, Blinkit & Swiggy Instamart | Haggle',
      description: 'Compare everyday grocery essentials across Zepto, Blinkit, and Swiggy Instamart side by side on Haggle.',
      path: '/grocery'
    });
    const { renderGroceryPage } = await import('./pages/grocery.js?v=10');
    await renderGroceryPage(appRoot, groceryParams);
    return;
  }

  // Route 7: Chrome Extension Download & Live Sync Status — #/extension
  if (cleanHash === 'extension' || cleanHash.startsWith('extension')) {
    setHeaderSearch('');
    updateSeoMeta({
      title: 'Chrome Extension & Sync Status | Haggle',
      description: 'Download the Haggle Companion browser extension to compare live prices on product pages and sync fresh prices across top Indian stores.',
      path: '/extension'
    });
    const { renderExtensionPage } = await import('./pages/extension.js?v=3');
    await renderExtensionPage(appRoot);
    return;
  }

  // Default Route: Home Page — #/ or empty
  setHeaderSearch('');
  updateSeoMeta(DEFAULT_SEO);
  await renderHomePage(appRoot);
}

/**
 * Keep desktop and phone navigation in sync on both clean and hash URLs.
 */
function updateCategoryStrip() {
  const strip = document.getElementById('categoryStrip');
  if (!strip) return;
  const hash = (location.hash || location.pathname).replace(/^#?\/?/, '').split('?')[0];
  const section = hash.split('/')[0];
  document.querySelectorAll('#mobileTabs a').forEach(link => {
    if (link.dataset.tab === section) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  const links = strip.querySelectorAll('.strip-link');
  let matched = false;
  links.forEach(link => {
    const key = link.getAttribute('data-strip') || '';
    const isActive = key && key !== 'all' && (hash === key || hash.startsWith(`${key}/`));
    link.classList.toggle('active', Boolean(isActive));
    if (isActive) matched = true;
  });
  const allLink = strip.querySelector('[data-strip="all"]');
  if (allLink) {
    allLink.classList.toggle('active', !matched && (!hash || hash === ''));
  }
  const compareBtn = document.getElementById('compareMenuBtn');
  if (compareBtn) {
    compareBtn.classList.toggle('is-active', hash === 'deals' || hash === 'buses' || hash === 'grocery' || hash.startsWith('grocery/'));
  }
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
  if (meta) meta.setAttribute('content', safeTheme === 'dark' ? '#0B1513' : '#071E19');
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
    if (q) {
      headerInput.blur();
      window.location.hash = `#/search/${encodeURIComponent(q)}`;
    }
  });
  attachPredictiveSearch({
    input: headerInput,
    form: headerForm,
    dropdownId: 'headerPredictiveSearch',
    inHeader: true
  });

  // Hamburger menu toggle
  const menuToggle = document.getElementById('menuToggle');
  const mobileNav = document.getElementById('mobileNav');
  function setMenuOpen(open) {
    mobileNav.classList.toggle('open', open);
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    menuToggle.innerHTML = open ? CLOSE_ICON_SVG : MENU_ICON_SVG;
    if (!open) mobileNav.querySelector('details')?.removeAttribute('open');
  }
  if (menuToggle && mobileNav) {
    const stores = document.getElementById('mobileStoreLinks');
    document.querySelectorAll('#allPlatformsMenu a').forEach(link => {
      const copy = link.cloneNode(true);
      copy.removeAttribute('role');
      stores?.append(copy);
    });
    menuToggle.addEventListener('click', () => setMenuOpen(!mobileNav.classList.contains('open')));
    document.addEventListener('click', event => {
      if (!mobileNav.classList.contains('open') || event.composedPath().includes(menuToggle)) return;
      if (!mobileNav.contains(event.target) || event.target.closest('a,button')) setMenuOpen(false);
    });
    window.addEventListener('hashchange', () => setMenuOpen(false));
    const phone = window.matchMedia('(max-width: 768px)');
    const syncNavigation = () => {
      const tabs = document.getElementById('mobileTabs');
      if (tabs) tabs.hidden = !phone.matches;
      setMenuOpen(false);
    };
    syncNavigation();
    phone.addEventListener('change', syncNavigation);
  }

  const topbarEl = document.querySelector('.topbar');
  const syncTopbarOpenClass = () => {
    if (!topbarEl) return;
    const anyOpen = (platformsMenu && !platformsMenu.hidden) || (compareMenu && !compareMenu.hidden);
    topbarEl.classList.toggle('has-open-menu', Boolean(anyOpen));
  };

  // All Platforms dropdown toggle
  const platformsBtn = document.getElementById('allPlatformsBtn');
  const platformsMenu = document.getElementById('allPlatformsMenu');
  const closePlatformsMenu = () => {
    if (!platformsBtn || !platformsMenu) return;
    platformsMenu.hidden = true;
    platformsBtn.setAttribute('aria-expanded', 'false');
    syncTopbarOpenClass();
  };
  if (platformsBtn && platformsMenu) {
    platformsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeCompareMenu();
      const willOpen = platformsMenu.hidden;
      platformsMenu.hidden = !willOpen;
      platformsBtn.setAttribute('aria-expanded', String(willOpen));
      syncTopbarOpenClass();
    });
    platformsMenu.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', closePlatformsMenu);
    });
    document.addEventListener('click', (e) => {
      if (!platformsMenu.hidden && !platformsMenu.contains(e.target) && !platformsBtn.contains(e.target)) {
        closePlatformsMenu();
      }
    });
  }

  // Compare dropdown toggle (Product Price Compare & Grocery Compare)
  const compareBtn = document.getElementById('compareMenuBtn');
  const compareMenu = document.getElementById('compareMenu');
  const positionCompareMenu = () => {
    if (!compareBtn || !compareMenu || compareMenu.hidden) return;
    if (window.innerWidth <= 640) {
      const wrap = compareMenu.parentElement;
      const btnRect = compareBtn.getBoundingClientRect();
      const wrapRect = wrap ? wrap.getBoundingClientRect() : btnRect;
      const vw = window.innerWidth;
      const menuW = Math.min(328, vw - 24);
      const desiredScreenLeft = Math.max(12, Math.min(vw - menuW - 12, Math.round(btnRect.left)));
      compareMenu.style.position = 'absolute';
      compareMenu.style.top = 'calc(100% + 8px)';
      compareMenu.style.left = `${Math.round(desiredScreenLeft - wrapRect.left)}px`;
      compareMenu.style.right = 'auto';
      compareMenu.style.width = `${menuW}px`;
    } else {
      compareMenu.style.position = '';
      compareMenu.style.top = '';
      compareMenu.style.left = '';
      compareMenu.style.right = '';
      compareMenu.style.width = '';
    }
  };
  const closeCompareMenu = () => {
    if (!compareBtn || !compareMenu) return;
    compareMenu.hidden = true;
    compareBtn.setAttribute('aria-expanded', 'false');
    syncTopbarOpenClass();
  };
  if (compareBtn && compareMenu) {
    compareBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closePlatformsMenu();
      const willOpen = compareMenu.hidden;
      compareMenu.hidden = !willOpen;
      compareBtn.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) positionCompareMenu();
      syncTopbarOpenClass();
    });
    compareMenu.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', (e) => {
        const href = link.getAttribute('href') || '';
        if (href.startsWith('#/')) {
          e.preventDefault();
          e.stopPropagation();
          closeCompareMenu();
          window.location.hash = href;
          return;
        }
        setTimeout(closeCompareMenu, 0);
      });
    });
    window.addEventListener('resize', positionCompareMenu, { passive: true });
    window.addEventListener('scroll', () => {
      if (!compareMenu.hidden && window.innerWidth <= 640) positionCompareMenu();
    }, { passive: true });
    window.addEventListener('hashchange', closeCompareMenu);
    document.addEventListener('click', (e) => {
      if (!compareMenu.hidden && !compareMenu.contains(e.target) && !compareBtn.contains(e.target)) {
        closeCompareMenu();
      }
    });
  }

  // Hydrate and live-sync header Wishlist & Alerts counts (non-blocking)
  const refreshHeaderBadges = async () => {
    try {
      const [{ Wishlist }, { PriceAlerts }] = await Promise.all([
        import('./wishlist.js'),
        import('./alerts.js')
      ]);
      const [wishItems, alertItems] = await Promise.all([
        Wishlist.getItems ? Wishlist.getItems() : [],
        PriceAlerts.getAlerts ? PriceAlerts.getAlerts() : []
      ]);
      const wBadge = document.getElementById('headerWishlistBadge');
      const aBadge = document.getElementById('headerAlertsBadge');
      const wCount = Array.isArray(wishItems) ? wishItems.length : 0;
      const aCount = Array.isArray(alertItems) ? alertItems.length : 0;
      if (wBadge) { wBadge.textContent = String(wCount); wBadge.hidden = wCount === 0; }
      if (aBadge) { aBadge.textContent = String(aCount); aBadge.hidden = aCount === 0; }
    } catch {}
  };
  refreshHeaderBadges();
  window.addEventListener('wishlist-changed', refreshHeaderBadges);
  window.addEventListener('alerts-changed', refreshHeaderBadges);
  window.addEventListener('auth-changed', refreshHeaderBadges);

  // Global keyboard shortcuts: '/' focuses search, 'Escape' closes open menus
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePlatformsMenu();
      closeCompareMenu();
      if (mobileNav?.classList.contains('open')) {
        setMenuOpen(false);
        menuToggle.focus();
      }
      return;
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.isContentEditable) {
        return;
      }
      const target = ['grocSearchInput', 'platformSearchInput', 'headerSearchInput', 'searchPageInput', 'homeSearchInput']
        .map(id => document.getElementById(id)).find(el => el?.getClientRects().length);
      if (target) {
        e.preventDefault();
        target.focus();
      }
    }
  });

  // Route immediately on public SEO pages; only wait for auth sync on account/private views
  const p = window.location.pathname.replace(/\/+$/, '');
  const h = (window.location.hash || '').replace(/^#\/?/, '');
  const needsAuthWait = /^(profile|login|wishlist|alerts)(\/|$)/.test(h || p.slice(1));
  if (needsAuthWait) {
    await AuthState.syncCurrentUser();
  } else {
    AuthState.syncCurrentUser().catch(() => {});
  }

  // Route current page (keeps clean URLs like /deals intact for canonical & indexing)
  router();
  updateCategoryStrip();

  // Delegated product detail prefetch on hover/touch for instant navigation
  let prefetchTimer = null;
  const triggerPrefetchFromLink = (anchor) => {
    const href = anchor?.getAttribute('href') || '';
    if (!href.startsWith('#/product')) return;
    const raw = href.slice(2);
    let pid = '';
    const q = Object.create(null);
    const assign = (k, v) => {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') q[k] = v;
    };
    if (raw.startsWith('product/')) {
      const rest = raw.slice('product/'.length);
      const qi = rest.indexOf('?');
      pid = decodeRoute(qi !== -1 ? rest.slice(0, qi) : rest);
      if (qi !== -1) new URLSearchParams(rest.slice(qi + 1)).forEach((v, k) => assign(k, v));
    } else if (raw.includes('?')) {
      new URLSearchParams(raw.slice(raw.indexOf('?') + 1)).forEach((v, k) => assign(k, v));
      pid = q.id || q.productId || '';
    }
    if (pid) prefetchProductDetail(pid, q);
  };

  document.addEventListener('pointerover', (e) => {
    const anchor = e.target?.closest?.('a[href^="#/product"]');
    if (!anchor) return;
    if (prefetchTimer) clearTimeout(prefetchTimer);
    prefetchTimer = setTimeout(() => triggerPrefetchFromLink(anchor), 100);
  }, { passive: true });

  document.addEventListener('pointerout', (e) => {
    if (e.target?.closest?.('a[href^="#/product"]') && prefetchTimer) {
      clearTimeout(prefetchTimer);
      prefetchTimer = null;
    }
  }, { passive: true });

  document.addEventListener('touchstart', (e) => {
    const anchor = e.target?.closest?.('a[href^="#/product"]');
    if (anchor) triggerPrefetchFromLink(anchor);
  }, { passive: true });
});

// Listen to URL hash change
window.addEventListener('hashchange', () => {
  const pm = document.getElementById('allPlatformsMenu');
  const pb = document.getElementById('allPlatformsBtn');
  if (pm && !pm.hidden) { pm.hidden = true; pb?.setAttribute('aria-expanded', 'false'); }
  const cm = document.getElementById('compareMenu');
  const cb = document.getElementById('compareMenuBtn');
  if (cm && !cm.hidden) { cm.hidden = true; cb?.setAttribute('aria-expanded', 'false'); }
  router();
  updateCategoryStrip();
});