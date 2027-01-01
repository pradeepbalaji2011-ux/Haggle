/**
 * public/js/predictive-search.js — Reusable E-Commerce Predictive Search Dropdown
 *
 * Shows real matching products (thumbnail, store, brand, INR price), matching
 * Indian stores, brands, categories, recent searches, and text suggestions as
 * the user types — backed by zero-credit GET /api/products/suggest.
 */

import { fetchSearchSuggestions } from './api.js';
import { escapeHtml, formatPrice } from './product-card.js?v=2';
import { proxyImg, decodeEntities, isValidProductImageUrl, IMG_FALLBACK } from './img.js';

const RECENT_KEY = 'haggle_recent_searches';
const DEBOUNCE_MS = 150;
const clientSuggestCache = new Map();

const ICONS = {
  search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
  history: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>',
  tag: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>',
  grid: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>',
  store: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9l2-5h14l2 5"/><path d="M4 9v11h16V9"/><path d="M9 20v-6h6v6"/></svg>',
  box: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>'
};

function readRecentSearches() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter(s => typeof s === 'string' && s.trim()).slice(0, 4) : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(q) {
  const clean = String(q || '').trim();
  if (!clean) return;
  try {
    const next = [clean, ...readRecentSearches().filter(s => s.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {}
}

function highlightMatch(text, query) {
  const raw = String(text || '');
  const q = String(query || '').trim();
  if (!q) return escapeHtml(raw);
  const idx = raw.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return escapeHtml(raw);
  return `${escapeHtml(raw.slice(0, idx))}<mark class="hg-ps-hl">${escapeHtml(raw.slice(idx, idx + q.length))}</mark>${escapeHtml(raw.slice(idx + q.length))}`;
}

function buildProductHref(p) {
  const pid = p.productId || p.id || p.name || 'product';
  const cleanName = decodeEntities(p.name || 'Product');
  const qs = new URLSearchParams({
    title: cleanName,
    price: p.price != null ? String(p.price) : '',
    store: p.store || '',
    image: p.image || '',
    buyUrl: p.buyUrl || ''
  });
  return `#/product/${encodeURIComponent(pid)}?${qs.toString()}`;
}

function renderDropdownMarkup(data, typedQuery, recentList) {
  const q = String(typedQuery || '').trim();
  const suggestions = Array.isArray(data?.suggestions) ? data.suggestions : [];
  const brands = Array.isArray(data?.brands) ? data.brands : [];
  const categories = Array.isArray(data?.categories) ? data.categories : [];
  const stores = Array.isArray(data?.stores) ? data.stores : [];
  const products = Array.isArray(data?.products) ? data.products : [];

  const leftSections = [];

  if (!q && recentList.length > 0) {
    leftSections.push(`
      <div class="hg-ps-group">
        <div class="hg-ps-group-label">Recent Searches</div>
        ${recentList.map(term => `
          <a href="#/search/${encodeURIComponent(term)}" class="hg-ps-row" role="option" data-ps-item data-ps-query="${escapeHtml(term)}">
            <span class="hg-ps-row-icon">${ICONS.history}</span>
            <span class="hg-ps-row-text">${escapeHtml(term)}</span>
          </a>
        `).join('')}
      </div>
    `);
  }

  if (suggestions.length > 0) {
    leftSections.push(`
      <div class="hg-ps-group">
        <div class="hg-ps-group-label">${q ? 'Suggestions' : 'Trending Searches'}</div>
        ${suggestions.map(term => `
          <a href="#/search/${encodeURIComponent(term)}" class="hg-ps-row" role="option" data-ps-item data-ps-query="${escapeHtml(term)}">
            <span class="hg-ps-row-icon">${ICONS.search}</span>
            <span class="hg-ps-row-text">${highlightMatch(term, q)}</span>
          </a>
        `).join('')}
      </div>
    `);
  }

  if (stores.length > 0) {
    leftSections.push(`
      <div class="hg-ps-group">
        <div class="hg-ps-group-label">Stores</div>
        ${stores.map(s => `
          <a href="#/platform/${encodeURIComponent(s.id)}" class="hg-ps-row" role="option" data-ps-item>
            <span class="hg-ps-row-icon">${ICONS.store}</span>
            <span class="hg-ps-row-text">${highlightMatch(s.name, q)}</span>
            <span class="hg-ps-row-meta">Store</span>
          </a>
        `).join('')}
      </div>
    `);
  }

  if (brands.length > 0) {
    leftSections.push(`
      <div class="hg-ps-group">
        <div class="hg-ps-group-label">Brands</div>
        ${brands.map(b => `
          <a href="#/search/${encodeURIComponent(b.name)}" class="hg-ps-row" role="option" data-ps-item data-ps-query="${escapeHtml(b.name)}">
            <span class="hg-ps-row-icon">${ICONS.tag}</span>
            <span class="hg-ps-row-text">${highlightMatch(b.name, q)}</span>
            ${b.count > 0 ? `<span class="hg-ps-row-meta">${b.count} item${b.count === 1 ? '' : 's'}</span>` : ''}
          </a>
        `).join('')}
      </div>
    `);
  }

  if (categories.length > 0) {
    leftSections.push(`
      <div class="hg-ps-group">
        <div class="hg-ps-group-label">Categories</div>
        ${categories.map(c => {
          const href = c.route || `#/search/${encodeURIComponent(c.query || c.name)}`;
          return `
            <a href="${escapeHtml(href)}" class="hg-ps-row" role="option" data-ps-item>
              <span class="hg-ps-row-icon">${ICONS.grid}</span>
              <span class="hg-ps-row-text">${highlightMatch(c.name, q)}</span>
            </a>
          `;
        }).join('')}
      </div>
    `);
  }

  const productsHtml = products.length > 0
    ? `
      <div class="hg-ps-products-col">
        <div class="hg-ps-group-label">${q ? 'Matching Products' : 'Popular Products'}</div>
        <div class="hg-ps-product-list">
          ${products.map(p => {
            const cleanName = decodeEntities(p.name || 'Product');
            const imgUrl = isValidProductImageUrl(p.image) ? proxyImg(p.image) : '';
            const metaParts = [p.brand, p.store].filter(Boolean);
            return `
              <a href="${escapeHtml(buildProductHref(p))}" class="hg-ps-product" role="option" data-ps-item>
                <span class="hg-ps-prod-thumb">
                  ${imgUrl
                    ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(cleanName)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />`
                    : ICONS.box}
                </span>
                <span class="hg-ps-prod-body">
                  <span class="hg-ps-prod-title">${highlightMatch(cleanName, q)}</span>
                  <span class="hg-ps-prod-meta">${escapeHtml(metaParts.join(' · ') || 'Indian Store')}</span>
                </span>
                ${p.price != null && Number(p.price) > 0
                  ? `<span class="hg-ps-prod-price">${formatPrice(p.price)}</span>`
                  : `<span class="hg-ps-prod-price is-muted">View</span>`}
              </a>
            `;
          }).join('')}
        </div>
      </div>
    `
    : '';

  const hasLeft = leftSections.length > 0;
  const hasProducts = products.length > 0;

  if (!hasLeft && !hasProducts) {
    if (!q) return '';
    return `
      <div class="hg-ps-empty">
        No quick matches yet for <strong>“${escapeHtml(q)}”</strong>
      </div>
      <a href="#/search/${encodeURIComponent(q)}" class="hg-ps-footer-cta" role="option" data-ps-item data-ps-query="${escapeHtml(q)}">
        <span>Search live prices for “${escapeHtml(q)}”</span>
        <span aria-hidden="true">→</span>
      </a>
    `;
  }

  return `
    <div class="hg-ps-layout ${hasLeft && hasProducts ? 'is-split' : 'is-single'}">
      ${hasLeft ? `<div class="hg-ps-text-col">${leftSections.join('')}</div>` : ''}
      ${productsHtml}
    </div>
    ${q ? `
      <a href="#/search/${encodeURIComponent(q)}" class="hg-ps-footer-cta" role="option" data-ps-item data-ps-query="${escapeHtml(q)}">
        <span>View all results for “${escapeHtml(q)}”</span>
        <span aria-hidden="true">→</span>
      </a>
    ` : ''}
  `;
}

/**
 * Attaches predictive search dropdown behavior to an input/form pair.
 * Safe to call repeatedly — skips already-bound inputs.
 */
export function attachPredictiveSearch({ input, form, dropdownId, inHeader = false } = {}) {
  if (!input || !form || input.dataset.psAttached === '1') return;
  input.dataset.psAttached = '1';

  const id = dropdownId || `ps-panel-${Math.random().toString(36).slice(2, 8)}`;
  const panel = document.createElement('div');
  panel.id = id;
  panel.className = `hg-ps-panel${inHeader ? ' is-header' : ''}`;
  panel.setAttribute('role', 'listbox');
  panel.setAttribute('aria-label', 'Search suggestions');
  panel.hidden = true;

  form.classList.add('hg-ps-host');
  form.appendChild(panel);

  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', id);

  let debounceTimer = null;
  let activeAbort = null;
  let activeIndex = -1;
  let isOpen = false;
  let lastRenderedQuery = null;

  const topbar = inHeader ? document.querySelector('.topbar') : null;
  const syncOpenState = (open) => {
    isOpen = open;
    panel.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    form.classList.toggle('is-ps-open', open);
    if (topbar) {
      const anyHeaderOpen = open
        || (document.getElementById('allPlatformsMenu') && !document.getElementById('allPlatformsMenu').hidden)
        || (document.getElementById('compareMenu') && !document.getElementById('compareMenu').hidden);
      topbar.classList.toggle('has-open-menu', Boolean(anyHeaderOpen));
    }
    if (!open) activeIndex = -1;
  };

  const close = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    syncOpenState(false);
  };

  const updateActiveItem = (nextIdx) => {
    const items = Array.from(panel.querySelectorAll('[data-ps-item]'));
    if (items.length === 0) return;
    if (nextIdx < 0) nextIdx = items.length - 1;
    if (nextIdx >= items.length) nextIdx = 0;
    items.forEach((el, i) => {
      const active = i === nextIdx;
      el.classList.toggle('is-active', active);
      el.setAttribute('aria-selected', String(active));
      if (active) el.scrollIntoView({ block: 'nearest' });
    });
    activeIndex = nextIdx;
  };

  const renderForQuery = async (rawQ) => {
    const q = String(rawQ || '').trim();
    const cacheKey = q.toLowerCase();
    const cached = clientSuggestCache.get(cacheKey);
    const recent = readRecentSearches();

    if (cached && (Date.now() - cached.time) < 60 * 1000) {
      const html = renderDropdownMarkup(cached.data, q, recent);
      if (html) {
        panel.innerHTML = html;
        lastRenderedQuery = q;
        activeIndex = -1;
        syncOpenState(true);
      } else {
        close();
      }
      return;
    }

    if (activeAbort) activeAbort.abort();
    const controller = new AbortController();
    activeAbort = controller;

    if (!isOpen && (q || recent.length > 0)) {
      panel.innerHTML = `<div class="hg-ps-loading">Finding matches...</div>`;
      syncOpenState(true);
    }

    try {
      const data = await fetchSearchSuggestions(q, { signal: controller.signal });
      if (controller.signal.aborted || document.activeElement !== input) return;
      if (clientSuggestCache.size >= 80) {
        const oldest = clientSuggestCache.keys().next().value;
        if (oldest !== undefined) clientSuggestCache.delete(oldest);
      }
      clientSuggestCache.set(cacheKey, { data, time: Date.now() });

      const html = renderDropdownMarkup(data, q, recent);
      if (html) {
        panel.innerHTML = html;
        lastRenderedQuery = q;
        activeIndex = -1;
        syncOpenState(true);
      } else {
        close();
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (q) {
        panel.innerHTML = `
          <a href="#/search/${encodeURIComponent(q)}" class="hg-ps-footer-cta" role="option" data-ps-item data-ps-query="${escapeHtml(q)}">
            <span>Search prices for “${escapeHtml(q)}”</span>
            <span aria-hidden="true">→</span>
          </a>
        `;
        syncOpenState(true);
      } else {
        close();
      }
    } finally {
      if (activeAbort === controller) activeAbort = null;
    }
  };

  const scheduleFetch = (immediate = false) => {
    if (debounceTimer) clearTimeout(debounceTimer);
    if (immediate) {
      renderForQuery(input.value);
    } else {
      debounceTimer = setTimeout(() => renderForQuery(input.value), DEBOUNCE_MS);
    }
  };

  input.addEventListener('focus', () => {
    if (lastRenderedQuery === input.value.trim() && panel.innerHTML.trim()) {
      syncOpenState(true);
      return;
    }
    scheduleFetch(true);
  });

  input.addEventListener('input', () => {
    scheduleFetch(false);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      if (!isOpen) {
        scheduleFetch(true);
      } else {
        e.preventDefault();
        updateActiveItem(activeIndex + 1);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      if (isOpen) {
        e.preventDefault();
        updateActiveItem(activeIndex - 1);
      }
      return;
    }
    if (e.key === 'Escape') {
      if (isOpen) {
        e.stopPropagation();
        close();
      }
      return;
    }
    if (e.key === 'Enter' && isOpen && activeIndex >= 0) {
      const items = panel.querySelectorAll('[data-ps-item]');
      const activeEl = items[activeIndex];
      if (activeEl) {
        e.preventDefault();
        const qAttr = activeEl.getAttribute('data-ps-query');
        if (qAttr) {
          saveRecentSearch(qAttr);
          input.value = qAttr;
        }
        close();
        const href = activeEl.getAttribute('href');
        if (href) window.location.hash = href;
      }
    }
  });

  panel.addEventListener('click', (e) => {
    const link = e.target?.closest?.('[data-ps-item]');
    if (!link) return;
    const qAttr = link.getAttribute('data-ps-query');
    if (qAttr) {
      saveRecentSearch(qAttr);
      input.value = qAttr;
    }
    close();
  });

  form.addEventListener('submit', () => {
    const q = input.value.trim();
    if (q) saveRecentSearch(q);
    close();
  });

  document.addEventListener('click', (e) => {
    if (!isOpen) return;
    if (!form.contains(e.target)) {
      close();
    }
  });

  window.addEventListener('hashchange', close);
}
