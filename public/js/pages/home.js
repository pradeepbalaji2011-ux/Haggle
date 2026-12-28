/**
 * public/js/pages/home.js — Haggle Price Comparison Homepage
 *
 * Clean, retail-first homepage: authoritative hero search, quiet popular links,
 * subtle trust strip, live featured deals grid (/api/featured), SVG category
 * directory, and 12 verified Indian retailers index.
 */

import { fetchFeaturedProducts, fetchCatalogStats } from '../api.js';
import { escapeHtml } from '../product-card.js';
import { formatPrice } from '../config.js';
import { proxyImg, decodeEntities, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from '../img.js';

let currentProducts = [];
let currentPage = 0;
const SEEN_FEATURED_STORAGE_KEY = 'hg_seen_featured_v1';

function readSeenFeaturedKeys() {
  try {
    const raw = sessionStorage.getItem(SEEN_FEATURED_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 60) : [];
  } catch {
    return [];
  }
}

function writeSeenFeaturedKeys(keys, reset = false) {
  try {
    const next = reset
      ? [...new Set(keys)].slice(0, 60)
      : [...new Set([...keys, ...readSeenFeaturedKeys()])].slice(0, 60);
    sessionStorage.setItem(SEEN_FEATURED_STORAGE_KEY, JSON.stringify(next));
  } catch {}
}

function sanitizeImageUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  return isValidProductImageUrl(trimmed) ? trimmed : '';
}

function buildProductDetailUrl(p) {
  const prodId = p.productId || p.id || encodeURIComponent(p.name || 'product');
  const cleanName = decodeEntities(p.name || '');
  const cleanBrand = decodeEntities(p.brand || '');
  const cleanImg = sanitizeImageUrl(p.image);
  return `#/product/${encodeURIComponent(prodId)}?title=${encodeURIComponent(cleanName)}&image=${encodeURIComponent(cleanImg)}&price=${encodeURIComponent(p.price || '')}&store=${encodeURIComponent(p.store || '')}&brand=${encodeURIComponent(cleanBrand)}&rating=${encodeURIComponent(p.rating || '')}&pageToken=${encodeURIComponent(p.pageToken || '')}&buyUrl=${encodeURIComponent(p.buyUrl || '')}`;
}

const CATEGORY_ITEMS = [
  {
    label: 'Mobiles',
    href: '#/search/smartphone%205G',
    icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 18h.01"/></svg>'
  },
  {
    label: 'Laptops',
    href: '#/search/laptop',
    icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/></svg>'
  },
  {
    label: 'Audio',
    href: '#/search/wireless%20headphones',
    icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>'
  },
  {
    label: 'Watches',
    href: '#/search/smartwatch',
    icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="6"/><polyline points="12 10 12 12 13.5 13.5"/><path d="M9 2h6M9 22h6"/></svg>'
  },
  {
    label: 'TV & Appliances',
    href: '#/search/smart%20tv',
    icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>'
  },
  {
    label: 'Fashion & Shoes',
    href: '#/search/running%20shoes',
    icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M20.38 3.46L16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/></svg>'
  },
  {
    label: 'Cameras',
    href: '#/search/camera',
    icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>'
  },
  {
    label: 'Beauty',
    href: '#/search/beauty',
    icon: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l1 7H8L9 3z"/><path d="M7 10h10v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9z"/></svg>'
  }
];

const RETAILER_ITEMS = [
  { id: 'amazon', name: 'Amazon India', color: '#FF9900' },
  { id: 'flipkart', name: 'Flipkart', color: '#2874F0' },
  { id: 'myntra', name: 'Myntra', color: '#FF3F6C' },
  { id: 'ajio', name: 'AJIO', color: '#2C4152' },
  { id: 'tatacliq', name: 'Tata CLiQ', color: '#0F172A' },
  { id: 'jiomart', name: 'JioMart', color: '#0078AD' },
  { id: 'nykaa', name: 'Nykaa', color: '#FC2779' },
  { id: 'meesho', name: 'Meesho', color: '#9F2089' },
  { id: 'shopsy', name: 'Shopsy', color: '#7C3AED' },
  { id: 'snapdeal', name: 'Snapdeal', color: '#E40046' },
  { id: 'firstcry', name: 'FirstCry', color: '#FF6F61' },
  { id: 'indiamart', name: 'IndiaMART', color: '#00A699' }
];

const POPULAR_QUERIES = [
  { label: 'iPhone 16', query: 'iPhone 16' },
  { label: 'Sony WH-1000XM5', query: 'Sony WH-1000XM5' },
  { label: 'Samsung S25', query: 'Samsung Galaxy S25' },
  { label: 'MacBook Air M3', query: 'MacBook Air M3' },
  { label: '55" Smart TV', query: 'Smart TV 55 Inch' }
];

function getPageSize() {
  if (typeof window !== 'undefined' && window.innerWidth < 640) return 2;
  return 4;
}

export async function renderHomePage(container) {
  if (!container) return;

  currentPage = 0;

  container.innerHTML = `
    <div class="home-page hg-home">
      <!-- 1. Hero Search Band -->
      <section class="hg-hero" aria-label="Search and compare prices across India">
        <div class="hg-container hg-hero-inner">
          <h1 class="hg-hero-title">Compare real prices across 12 Indian stores</h1>
          <p class="hg-hero-subtitle">One search returns live retailer prices, price history, and direct links — no fabricated deals or sponsored clutter.</p>

          <form id="homeSearchForm" class="hg-search-form" role="search">
            <div class="hg-search-field">
              <span class="hg-search-icon" aria-hidden="true">
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
              </span>
              <input
                id="homeSearchInput"
                type="search"
                class="hg-search-input"
                placeholder="Search a product, brand, or model (e.g. iPhone 16, Sony XM5)"
                autocomplete="off"
                required
                aria-label="Search products"
              />
              <button type="button" id="homeSearchClear" class="hg-search-clear" aria-label="Clear search" style="display:none;">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
              </button>
            </div>
            <button type="submit" class="hg-search-submit">Compare prices</button>
          </form>

          <div class="hg-popular-row" aria-label="Popular searches">
            <span class="hg-popular-label">Popular:</span>
            ${POPULAR_QUERIES.map((item, idx) => `
              ${idx > 0 ? '<span class="hg-meta-dot" aria-hidden="true">\u00b7</span>' : ''}
              <button type="button" class="trend-pill hg-popular-link" data-query="${escapeHtml(item.query)}">${escapeHtml(item.label)}</button>
            `).join('')}
          </div>

          <div class="hg-trust-row">
            <div class="hg-trust-item">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
              <span>Direct official retailer links</span>
            </div>
            <div class="hg-trust-item">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
              <span>Real observed price history</span>
            </div>
            <div class="hg-trust-item">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
              <span>Target price drop alerts</span>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. Live Featured Deals Grid -->
      <section class="hg-section" id="homeLiveDeals" aria-label="Live featured deals">
        <div class="hg-container">
          <div class="hg-section-head">
            <div>
              <h2 class="hg-section-title">Live featured deals</h2>
              <p class="hg-section-sub">Current lowest prices verified across connected retailers.</p>
            </div>
            <div class="hg-section-actions">
              <a href="#/deals" class="hg-text-link">View all deals</a>
              <div class="hg-pager">
                <button type="button" id="shuffleRefreshBtn" class="hg-pager-btn" aria-label="Shuffle unique deals" title="Load a new mix from different categories">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>
                </button>
                <button type="button" id="shufflePrevBtn" class="hg-pager-btn" aria-label="Previous deals">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                </button>
                <button type="button" id="shuffleNextBtn" class="hg-pager-btn" aria-label="Next deals">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                </button>
              </div>
            </div>
          </div>

          <div id="homeShuffleViewport" class="hg-deals-viewport" tabindex="0">
            <div class="hg-deals-grid">
              <div class="hg-deal-skeleton"></div>
              <div class="hg-deal-skeleton"></div>
              <div class="hg-deal-skeleton"></div>
              <div class="hg-deal-skeleton"></div>
            </div>
          </div>
        </div>
      </section>

      <!-- 3. Browse by Category -->
      <section class="hg-section hg-section-muted" aria-label="Browse by category">
        <div class="hg-container">
          <div class="hg-section-head">
            <div>
              <h2 class="hg-section-title">Browse by category</h2>
              <p class="hg-section-sub">Jump directly into price comparisons for popular categories.</p>
            </div>
          </div>

          <div class="hg-category-grid">
            ${CATEGORY_ITEMS.map(cat => `
              <a href="${cat.href}" class="hg-category-tile">
                <span class="hg-category-icon" aria-hidden="true">${cat.icon}</span>
                <span class="hg-category-name">${escapeHtml(cat.label)}</span>
                <svg class="hg-category-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
              </a>
            `).join('')}
          </div>
        </div>
      </section>

      <!-- 4. Connected Retailers Directory -->
      <section class="hg-section" aria-label="Connected retailers">
        <div class="hg-container">
          <div class="hg-section-head">
            <div>
              <h2 class="hg-section-title">12 connected Indian retailers</h2>
              <p class="hg-section-sub">Click any store to browse live products directly from that platform.</p>
            </div>
          </div>

          <div class="hg-retailer-grid">
            ${RETAILER_ITEMS.map(store => `
              <a href="#/platform/${encodeURIComponent(store.id)}" class="hg-retailer-tile" data-platform-id="${escapeHtml(store.id)}">
                <span class="hg-retailer-name">${escapeHtml(store.name)}</span>
                <span class="hg-retailer-count" data-count-for="${escapeHtml(store.id)}"></span>
              </a>
            `).join('')}
          </div>
        </div>
      </section>
    </div>
  `;

  // Search form handlers
  const form = container.querySelector('#homeSearchForm');
  const input = container.querySelector('#homeSearchInput');
  const clearBtn = container.querySelector('#homeSearchClear');

  if (input && clearBtn) {
    input.addEventListener('input', () => {
      clearBtn.style.display = input.value.trim() ? 'inline-flex' : 'none';
    });
    clearBtn.addEventListener('click', () => {
      input.value = '';
      clearBtn.style.display = 'none';
      input.focus();
    });
  }

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const query = input?.value.trim();
    if (query) {
      window.location.hash = `#/search/${encodeURIComponent(query)}`;
    }
  });

  container.querySelectorAll('.trend-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-query');
      if (q) {
        window.location.hash = `#/search/${encodeURIComponent(q)}`;
      }
    });
  });

  // Hydrate real indexed product counts on the 12 retailer tiles (non-blocking)
  hydrateRetailerCounts(container);

  // Load unique cross-category featured deals (rotates every load & on Shuffle click)
  const viewport = container.querySelector('#homeShuffleViewport');
  const refreshBtn = container.querySelector('#shuffleRefreshBtn');
  const prevBtn = container.querySelector('#shufflePrevBtn');
  const nextBtn = container.querySelector('#shuffleNextBtn');

  const totalPages = () => Math.max(1, Math.ceil(currentProducts.length / getPageSize()));
  const updatePagerState = () => {
    const multi = totalPages() > 1;
    if (prevBtn) prevBtn.disabled = !multi;
    if (nextBtn) nextBtn.disabled = !multi;
  };

  async function loadUniqueBatch(isManualShuffle = false) {
    if (!viewport) return;
    if (refreshBtn) refreshBtn.disabled = true;
    try {
      const exclude = readSeenFeaturedKeys();
      const data = await fetchFeaturedProducts({ exclude, count: 16, fresh: isManualShuffle });
      currentProducts = Array.isArray(data.products) && data.products.length > 0 ? data.products : [];
      currentPage = 0;

      if (Array.isArray(data.uniqueKeys) && data.uniqueKeys.length > 0) {
        writeSeenFeaturedKeys(data.uniqueKeys, Boolean(data.poolExhausted));
      }

      if (currentProducts.length === 0) {
        viewport.innerHTML = `
          <div class="hg-empty-state">
            <p>Live prices are temporarily unavailable. Use the search bar above to fetch real-time offers across stores.</p>
          </div>
        `;
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
        return;
      }

      renderDealsGrid(viewport);
      updatePagerState();
    } catch {
      if (currentProducts.length === 0) {
        viewport.innerHTML = `
          <div class="hg-empty-state">
            <p>Live prices are temporarily unavailable. Please try again shortly.</p>
          </div>
        `;
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
      }
    } finally {
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }

  refreshBtn?.addEventListener('click', () => {
    loadUniqueBatch(true);
  });

  prevBtn?.addEventListener('click', () => {
    const pages = totalPages();
    currentPage = (currentPage - 1 + pages) % pages;
    renderDealsGrid(viewport);
  });

  nextBtn?.addEventListener('click', () => {
    const pages = totalPages();
    currentPage = (currentPage + 1) % pages;
    renderDealsGrid(viewport);
  });

  await loadUniqueBatch(false);
}

async function hydrateRetailerCounts(container) {
  try {
    const stats = await fetchCatalogStats();
    const byPlatform = stats && typeof stats.byPlatform === 'object' ? stats.byPlatform : null;
    if (!byPlatform) return;

    container.querySelectorAll('.hg-retailer-count[data-count-for]').forEach(el => {
      const id = el.getAttribute('data-count-for');
      const count = Number(byPlatform[id] || 0);
      if (count > 0) {
        el.textContent = count.toLocaleString('en-IN');
        el.classList.add('has-count');
        const tile = el.closest('.hg-retailer-tile');
        if (tile) {
          tile.title = `${count.toLocaleString('en-IN')} indexed listing${count === 1 ? '' : 's'}`;
        }
      } else {
        el.textContent = '';
        el.classList.remove('has-count');
      }
    });
  } catch {
    // Silent: counts are progressive enhancement only
  }
}

function renderDealsGrid(viewport) {
  if (!viewport || currentProducts.length === 0) return;

  const pageSize = getPageSize();
  const totalPages = Math.max(1, Math.ceil(currentProducts.length / pageSize));
  const safePage = currentPage % totalPages;
  const start = safePage * pageSize;
  const slice = [];

  for (let i = 0; i < Math.min(pageSize, currentProducts.length); i++) {
    slice.push(currentProducts[(start + i) % currentProducts.length]);
  }

  const cardsHtml = slice.map(p => {
    const detailUrl = buildProductDetailUrl(p);
    const safeImg = sanitizeImageUrl(p.image);
    const title = escapeHtml(decodeEntities(p.name || 'Product'));
    const store = escapeHtml(decodeEntities(p.store || 'Verified Store'));
    const categoryLabel = p.categoryLabel ? escapeHtml(p.categoryLabel) : '';
    const metaLine = categoryLabel ? `${store} \u00b7 ${categoryLabel}` : store;
    const price = formatPrice(p.lowestPrice ?? p.price);
    const savingsText = p.savings > 0 ? `Save ${formatPrice(p.savings)}` : '';

    const proxiedImg = safeImg ? proxyImg(safeImg) : '';

    return `
      <a href="${detailUrl}" class="hg-deal-card">
        <div class="hg-deal-media">
          ${proxiedImg
            ? `<img src="${escapeHtml(proxiedImg)}" alt="${title}" loading="lazy" ${IMG_PERF_ATTRS} onerror="this.onerror=null; this.src='${IMG_FALLBACK}';">`
            : PRODUCT_NO_IMG_HTML}
        </div>
        <div class="hg-deal-body">
          <div class="hg-deal-store">${metaLine}</div>
          <h3 class="hg-deal-title" title="${title}">${title}</h3>
          <div class="hg-deal-price-row">
            <span class="hg-deal-price">${price}</span>
            ${savingsText ? `<span class="hg-deal-savings">${escapeHtml(savingsText)}</span>` : ''}
          </div>
          <span class="hg-deal-cta">Compare offers</span>
        </div>
      </a>
    `;
  }).join('');

  viewport.innerHTML = `<div class="hg-deals-grid">${cardsHtml}</div>`;
}
