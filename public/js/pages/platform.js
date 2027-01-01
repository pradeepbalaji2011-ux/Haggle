/**
 * public/js/pages/platform.js — Dedicated Retailer Storefront View (#/platform/<id>)
 *
 * Shows real, verified listings strictly from the selected Indian retailer,
 * with an in-platform search bar, tailored category chips, sorting, price
 * filters, and quick switching across all 12 connected retailers.
 */

import { fetchPlatformProducts } from '../api.js';
import { renderProductCard, initGlassDashboardGrid, escapeHtml } from '../product-card.js?v=2';
import { updateListJsonLd } from '../seo-client.js';

export const PLATFORM_META = [
  { id: 'amazon', name: 'Amazon India', domain: 'amazon.in', category: 'General Marketplace', color: '#FF9900', chips: ['Smartphones', 'Laptops', 'Headphones', 'Smartwatches', 'Smart TVs'] },
  { id: 'flipkart', name: 'Flipkart', domain: 'flipkart.com', category: 'General Marketplace', color: '#2874F0', chips: ['Smartphones', 'Laptops', 'Earbuds', 'Smart TVs', 'Washing Machines'] },
  { id: 'myntra', name: 'Myntra', domain: 'myntra.com', category: 'Fashion & Apparel', color: '#FF3F6C', chips: ['Running Shoes', 'T-Shirts', 'Kurtas', 'Jeans', 'Dresses'] },
  { id: 'ajio', name: 'AJIO', domain: 'ajio.com', category: 'Fashion & Lifestyle', color: '#2C4152', chips: ['Sneakers', 'T-Shirts', 'Jeans', 'Jackets', 'Dresses'] },
  { id: 'tatacliq', name: 'Tata CLiQ', domain: 'tatacliq.com', category: 'Multi-category & Electronics', color: '#0F172A', chips: ['Headphones', 'Smartwatches', 'Smartphones', 'Sneakers', 'Perfumes'] },
  { id: 'jiomart', name: 'JioMart', domain: 'jiomart.com', category: 'Groceries & Electronics', color: '#0078AD', chips: ['Smartphones', 'Mixer Grinder', 'Earbuds', 'Smart TVs', 'Home Appliances'] },
  { id: 'nykaa', name: 'Nykaa', domain: 'nykaa.com', category: 'Beauty & Cosmetics', color: '#FC2779', chips: ['Lipstick', 'Face Serum', 'Moisturizer', 'Sunscreen', 'Perfume'] },
  { id: 'meesho', name: 'Meesho', domain: 'meesho.com', category: 'Social Commerce & Fashion', color: '#9F2089', chips: ['Kurtas', 'Sarees', 'Dresses', 'Shoes', 'Watches'] },
  { id: 'shopsy', name: 'Shopsy', domain: 'shopsy.in', category: 'Budget Marketplace', color: '#7C3AED', chips: ['Earbuds', 'Smartwatches', 'Shoes', 'Kurtas', 'Backpacks'] },
  { id: 'snapdeal', name: 'Snapdeal', domain: 'snapdeal.com', category: 'Value Marketplace', color: '#E40046', chips: ['Smartwatches', 'Running Shoes', 'Earbuds', 'Trimmers', 'Jackets'] },
  { id: 'firstcry', name: 'FirstCry', domain: 'firstcry.com', category: 'Baby, Kids & Toys', color: '#FF6F61', chips: ['Baby Toys', 'Strollers', 'Diapers', 'Kids Wear', 'Feeding Bottles'] },
  { id: 'indiamart', name: 'IndiaMART', domain: 'indiamart.com', category: 'B2B Marketplace', color: '#00A699', chips: ['Mixer Grinder', 'LED Light', 'Water Purifier', 'Power Tools', 'Solar Panel'] },
  { id: 'vijaysales', name: 'Vijay Sales', domain: 'vijaysales.com', category: 'Electronics & Appliances', color: '#E11D48', chips: ['Smartphones', 'Laptops', 'Smart TVs', 'ACs', 'Washing Machines'] },
  { id: 'bigbasket', name: 'BigBasket', domain: 'bigbasket.com', category: 'Groceries & Electronics', color: '#689F38', chips: ['Smartphones', 'Cooking Oil', 'Coffee', 'Detergent', 'Personal Care'] },
  { id: 'vivo', name: 'Vivo', domain: 'shop.vivo.com', category: 'Official Brand Store', color: '#415FFF', chips: ['Vivo X200', 'Vivo V40', 'Vivo T3', 'Vivo Y200', 'Earbuds'] },
  { id: 'snapmint', name: 'Snapmint', domain: 'snapmint.com', category: 'Electronics & EMI Store', color: '#16A34A', chips: ['Smartphones', 'Smartwatches', 'Earbuds', 'Speakers', 'Tablets'] },
  { id: 'paiinternational', name: 'Pai International', domain: 'paiinternational.in', category: 'Electronics & Appliances', color: '#DC2626', chips: ['Smartphones', 'Smart TVs', 'Refrigerators', 'Laptops', 'Kitchen Appliances'] },
  { id: 'poorvika', name: 'Poorvika Mobiles', domain: 'poorvika.com', category: 'Mobiles & Electronics', color: '#EA580C', chips: ['Smartphones', 'Tablets', 'Laptops', 'Smartwatches', 'Earbuds'] },
  { id: 'sangeetha', name: 'Sangeetha Mobiles', domain: 'sangeethamobiles.com', category: 'Mobiles & Electronics', color: '#0F172A', chips: ['Smartphones', 'Accessories', 'Smartwatches', 'Earbuds', 'Tablets'] }
];

const PLATFORM_MAP = new Map(PLATFORM_META.map(p => [p.id, p]));
let latestPlatformReqId = 0;

function safeRetailerHomeUrl(domain) {
  const clean = String(domain || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(clean)) return '#/';
  return `https://www.${clean}`;
}

export async function renderPlatformPage(container, platformId, query = '') {
  if (!container) return;

  const requestId = ++latestPlatformReqId;
  const cleanId = String(platformId || '').toLowerCase().trim();
  const cleanQuery = String(query || '').trim();
  const meta = PLATFORM_MAP.get(cleanId);

  if (!meta) {
    container.innerHTML = `
      <div class="search-page-container">
        <div class="search-empty-box">
          <h3>Retailer not found</h3>
          <p>Select one of Haggle’s top connected Indian retailers to browse live products.</p>
          <a href="#/" class="back-home-btn">← Back to Home</a>
        </div>
      </div>
    `;
    return;
  }

  document.title = cleanQuery
    ? `${cleanQuery} on ${meta.name} | Haggle`
    : `${meta.name} Products | Haggle`;

  const officialUrl = safeRetailerHomeUrl(meta.domain);
  const otherPlatforms = PLATFORM_META.filter(p => p.id !== meta.id);

  container.innerHTML = `
    <div class="search-page-container platform-page">
      <div class="search-page-top">
        <div class="search-breadcrumbs">
          <a href="#/" class="breadcrumb-link">← Home</a>
          <span class="breadcrumb-sep">/</span>
          <span class="breadcrumb-current">Connected Retailers</span>
          <span class="breadcrumb-sep">/</span>
          <span class="breadcrumb-current">${escapeHtml(meta.name)}</span>
        </div>

        <section class="platform-hero-card" aria-label="${escapeHtml(meta.name)} storefront">
          <div class="platform-hero-main">
            <div class="platform-identity">
              <div>
                <h1 class="platform-title">${escapeHtml(meta.name)}</h1>
                <div class="platform-meta-line">
                  <span>${escapeHtml(meta.category)}</span>
                  <span class="hg-meta-dot" aria-hidden="true">\u00b7</span>
                  <span class="platform-domain">${escapeHtml(meta.domain)}</span>
                </div>
              </div>
            </div>
            <a href="${escapeHtml(officialUrl)}" target="_blank" rel="noopener noreferrer" class="platform-official-link">
              Visit ${escapeHtml(meta.domain)}
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>
            </a>
          </div>

          <form id="platformSearchForm" class="search-page-bar platform-search-bar" role="search">
            <input
              type="search"
              id="platformSearchInput"
              value="${escapeHtml(cleanQuery)}"
              placeholder="Search products on ${escapeHtml(meta.name)}..."
              autocomplete="off"
              aria-label="Search within ${escapeHtml(meta.name)}"
            />
            ${cleanQuery ? `<a href="#/platform/${encodeURIComponent(meta.id)}" class="platform-clear-search">Reset</a>` : ''}
            <button type="submit" class="search-page-submit">Search ${escapeHtml(meta.name)}</button>
          </form>

          <div class="platform-chips-row" aria-label="Popular categories on ${escapeHtml(meta.name)}">
            <a href="#/platform/${encodeURIComponent(meta.id)}" class="platform-chip ${!cleanQuery ? 'is-active' : ''}">All popular</a>
            ${meta.chips.map(chip => {
              const isActive = cleanQuery.toLowerCase() === chip.toLowerCase();
              return `<a href="#/platform/${encodeURIComponent(meta.id)}?q=${encodeURIComponent(chip)}" class="platform-chip ${isActive ? 'is-active' : ''}">${escapeHtml(chip)}</a>`;
            }).join('')}
          </div>
        </section>

        <div class="search-heading-row platform-status-row">
          <p id="platformStatusText" class="search-status-text">
            ${cleanQuery
              ? `Loading verified listings for “${escapeHtml(cleanQuery)}” on ${escapeHtml(meta.name)}...`
              : `Loading live verified products from ${escapeHtml(meta.name)}...`}
          </p>
        </div>
      </div>

      <div id="platformGridContainer" class="search-results-grid">
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
      </div>

      <section class="platform-switcher" aria-label="Browse other connected retailers">
        <div class="platform-switcher-head">
          <h2>Browse other connected retailers</h2>
          <a href="#/" class="hg-text-link">Back to home</a>
        </div>
        <div class="platform-switcher-grid">
          ${otherPlatforms.map(p => `
            <a href="#/platform/${encodeURIComponent(p.id)}" class="hg-retailer-tile">
              <span class="hg-retailer-dot" style="background-color:${p.color};" aria-hidden="true"></span>
              <span class="hg-retailer-name">${escapeHtml(p.name)}</span>
            </a>
          `).join('')}
        </div>
      </section>
    </div>
  `;

  const form = container.querySelector('#platformSearchForm');
  const input = container.querySelector('#platformSearchInput');
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const term = input?.value.trim() || '';
    window.location.hash = term
      ? `#/platform/${encodeURIComponent(meta.id)}?q=${encodeURIComponent(term)}`
      : `#/platform/${encodeURIComponent(meta.id)}`;
  });

  const gridContainer = container.querySelector('#platformGridContainer');
  const statusText = container.querySelector('#platformStatusText');

  try {
    const data = await fetchPlatformProducts(meta.id, cleanQuery);
    if (requestId !== latestPlatformReqId) return;

    const products = Array.isArray(data.products) ? data.products : [];
    if (!gridContainer) return;

    if (products.length === 0) {
      if (statusText) statusText.textContent = `0 cached listings for ${meta.name} right now`;
      const chipsHtml = (meta.chips || []).map(chip =>
        `<a href="#/search/${encodeURIComponent(chip)}" class="platform-chip">${escapeHtml(chip)}</a>`
      ).join('');
      gridContainer.innerHTML = `
        <div class="search-empty-box" style="grid-column: 1 / -1;">
          <h3>Live catalog sync pending for ${escapeHtml(meta.name)}</h3>
          <p>${cleanQuery
            ? `We couldn’t fetch live matches for “${escapeHtml(cleanQuery)}” directly from ${escapeHtml(meta.name)} right now.`
            : `${escapeHtml(meta.name)} currently limits automated server requests until live search sync is active.`} You can compare the same categories across other connected stores right now, visit ${escapeHtml(meta.name)} directly, or browse it with the Haggle Extension to sync real prices from your browser.</p>
          <div class="platform-empty-actions">
            ${cleanQuery
              ? `<a href="#/search/${encodeURIComponent(cleanQuery)}" class="back-home-btn">Compare “${escapeHtml(cleanQuery)}” across all stores</a>`
              : `<a href="#/extension" class="back-home-btn">Sync ${escapeHtml(meta.name)} via Extension</a>`}
            <a href="${escapeHtml(officialUrl)}" target="_blank" rel="noopener noreferrer" class="platform-official-link">Visit ${escapeHtml(meta.name)} ↗</a>
          </div>
          ${chipsHtml ? `
            <div style="margin-top: 18px;">
              <div style="font-size: 0.82rem; color: var(--text-muted); margin-bottom: 8px;">Compare popular ${escapeHtml(meta.name)} categories across other stores:</div>
              <div class="platform-chips-row" style="justify-content: center;">${chipsHtml}</div>
            </div>
          ` : ''}
        </div>
      `;
      return;
    }

    const pricedCount = products.filter(p => Number(p.price) > 0).length;
    if (statusText) {
      const formatAge = (iso) => {
        if (!iso) return '';
        const diffMin = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
        if (!Number.isFinite(diffMin)) return '';
        if (diffMin < 1) return 'just now';
        if (diffMin < 60) return `${diffMin}m ago`;
        const diffHr = Math.round(diffMin / 60);
        if (diffHr < 24) return `${diffHr}h ago`;
        return `${Math.round(diffHr / 24)}d ago`;
      };
      if (data.fromCatalog) {
        const age = formatAge(data.updatedAt);
        statusText.textContent = `Showing ${products.length} previously verified listing${products.length === 1 ? '' : 's'} from Haggle’s catalog${age ? ` · Last updated ${age}` : ''} · Live refresh unavailable right now`;
      } else {
        const prefix = cleanQuery ? `Showing ${products.length} listing${products.length === 1 ? '' : 's'} for “${cleanQuery}”` : `Showing ${products.length} live listing${products.length === 1 ? '' : 's'}`;
        statusText.textContent = pricedCount > 0 && pricedCount < products.length
          ? `${prefix} on ${meta.name} · ${pricedCount} with live prices`
          : `${prefix} verified on ${meta.name}`;
      }
    }

    const filterBarHtml = `
      <div class="search-filter-bar" id="platformFilterBar">
        <div class="filter-controls-left">
          <div class="filter-group">
            <label for="platformSortSelect" class="filter-label">Sort by:</label>
            <select id="platformSortSelect" class="filter-select">
              <option value="featured">Featured</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="rating_desc">Highest Rated</option>
            </select>
          </div>

          <div class="filter-group">
            <label for="platformPriceSelect" class="filter-label">Price:</label>
            <select id="platformPriceSelect" class="filter-select">
              <option value="all">All Prices</option>
              <option value="priced_only">With Live Price Only</option>
              <option value="under_1000">Under ₹1,000</option>
              <option value="1000_10000">₹1,000 – ₹10,000</option>
              <option value="10000_50000">₹10,000 – ₹50,000</option>
              <option value="over_50000">Above ₹50,000</option>
            </select>
          </div>

          <button type="button" id="platformClearFiltersBtn" class="clear-filters-btn" style="display:none;">Clear Filters</button>
        </div>

        <div class="filter-results-count" id="platformFilterCount">
          Showing ${products.length} of ${products.length}
        </div>
      </div>
    `;

    const topSection = container.querySelector('.search-page-top');
    if (topSection && !container.querySelector('#platformFilterBar')) {
      topSection.insertAdjacentHTML('afterend', filterBarHtml);
    }

    let activeSort = 'featured';
    let activePrice = 'all';

    const sortSelect = container.querySelector('#platformSortSelect');
    const priceSelect = container.querySelector('#platformPriceSelect');
    const clearBtn = container.querySelector('#platformClearFiltersBtn');
    const countEl = container.querySelector('#platformFilterCount');

    function applyFiltersAndRender() {
      let filtered = [...products];

      if (activePrice !== 'all') {
        filtered = filtered.filter(p => {
          const price = Number(p.lowestPrice ?? p.price);
          const hasPrice = Number.isFinite(price) && price > 0;
          if (activePrice === 'priced_only') return hasPrice;
          if (!hasPrice) return false;
          if (activePrice === 'under_1000') return price < 1000;
          if (activePrice === '1000_10000') return price >= 1000 && price <= 10000;
          if (activePrice === '10000_50000') return price > 10000 && price <= 50000;
          if (activePrice === 'over_50000') return price > 50000;
          return true;
        });
      }

      if (activeSort === 'price_asc') {
        filtered.sort((a, b) => {
          const ap = Number(a.lowestPrice ?? a.price);
          const bp = Number(b.lowestPrice ?? b.price);
          const av = Number.isFinite(ap) && ap > 0 ? ap : Number.POSITIVE_INFINITY;
          const bv = Number.isFinite(bp) && bp > 0 ? bp : Number.POSITIVE_INFINITY;
          return av - bv;
        });
      } else if (activeSort === 'price_desc') {
        filtered.sort((a, b) => {
          const ap = Number(a.lowestPrice ?? a.price);
          const bp = Number(b.lowestPrice ?? b.price);
          const av = Number.isFinite(ap) && ap > 0 ? ap : -1;
          const bv = Number.isFinite(bp) && bp > 0 ? bp : -1;
          return bv - av;
        });
      } else if (activeSort === 'rating_desc') {
        filtered.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
      }

      if (clearBtn) {
        clearBtn.style.display = (activeSort !== 'featured' || activePrice !== 'all') ? 'inline-flex' : 'none';
      }
      if (countEl) {
        countEl.textContent = `Showing ${filtered.length} of ${products.length}`;
      }

      if (filtered.length === 0) {
        gridContainer.innerHTML = `
          <div class="search-empty-box" style="grid-column: 1 / -1;">
            <h3>No products match these filters</h3>
            <p>Reset the price filter to view all ${products.length} listings from ${escapeHtml(meta.name)}.</p>
          </div>
        `;
      } else {
        gridContainer.innerHTML = filtered.map(renderProductCard).join('');
        initGlassDashboardGrid(gridContainer, { products: filtered });
        updateListJsonLd(filtered, { listName: `${meta.name} Live Products`, pagePath: `/platform/${encodeURIComponent(meta.id)}` });
      }
    }

    sortSelect?.addEventListener('change', (e) => {
      activeSort = e.target.value;
      applyFiltersAndRender();
    });

    priceSelect?.addEventListener('change', (e) => {
      activePrice = e.target.value;
      applyFiltersAndRender();
    });

    clearBtn?.addEventListener('click', () => {
      activeSort = 'featured';
      activePrice = 'all';
      if (sortSelect) sortSelect.value = 'featured';
      if (priceSelect) priceSelect.value = 'all';
      applyFiltersAndRender();
    });

    applyFiltersAndRender();
  } catch (err) {
    if (requestId !== latestPlatformReqId) return;
    if (statusText) statusText.textContent = `Could not load ${meta.name} products`;
    if (gridContainer) {
      gridContainer.innerHTML = `
        <div class="search-error-box" style="grid-column: 1 / -1;">
          <h3>Could not load listings from ${escapeHtml(meta.name)}</h3>
          <p>${escapeHtml(err.message || 'Please try again in a moment.')}</p>
          <div class="platform-empty-actions">
            <button type="button" id="platformRetryBtn" class="retry-btn">Try Again</button>
            <a href="${escapeHtml(officialUrl)}" target="_blank" rel="noopener noreferrer" class="platform-official-link">Visit ${escapeHtml(meta.name)} ↗</a>
          </div>
        </div>
      `;
      gridContainer.querySelector('#platformRetryBtn')?.addEventListener('click', () => {
        renderPlatformPage(container, meta.id, cleanQuery);
      });
    }
  }
}
