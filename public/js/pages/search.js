/**
 * public/js/pages/search.js — Search Results Page (#/search/<query>)
 *
 * Dedicated search results page displaying:
 * - Query header and result count
 * - Product cards with photo, name, lowest price, store count, and rating
 * - Loading skeletons, empty states, and error handling
 */

import { searchProducts } from '../api.js';
import { renderProductCard, initGlassDashboardGrid, escapeHtml, buildDetailUrl } from '../product-card.js?v=2';
import { renderRecentlyViewedStrip } from '../recently-viewed.js';
import { proxyImg, decodeEntities, isValidProductImageUrl, IMG_FALLBACK, PRODUCT_NO_IMG_HTML } from '../img.js';
import { formatPrice } from '../config.js';
import { attachPredictiveSearch } from '../predictive-search.js?v=2';
import { updateListJsonLd } from '../seo-client.js';

let latestSearchRequestId = 0;

export async function renderSearchPage(container, query) {
  if (!container) return;

  const requestId = ++latestSearchRequestId;
  const decodedQuery = decodeURIComponent(query || '').trim();

  container.innerHTML = `
    <div class="search-page-container">
      <!-- Search Page Header -->
      <div class="search-page-top">
        <div class="search-breadcrumbs">
          <a href="#/" class="breadcrumb-link">← Home</a>
          <span class="breadcrumb-sep">/</span>
          <span class="breadcrumb-current">Search Results</span>
        </div>

        <!-- Inline search bar to quickly refine query -->
        <form id="searchPageForm" class="search-page-bar">
          <input
            type="search"
            id="searchPageInput"
            value="${escapeHtml(decodedQuery)}"
            placeholder="Search products..."
            required
            autocomplete="off"
          />
          <button type="submit" class="search-page-submit">Search</button>
        </form>
        <div id="recentSearchesRow" class="recent-searches-row"></div>

        <div class="search-heading-row">
          <h1 class="search-title">Results for <span class="query-highlight">“${escapeHtml(decodedQuery)}”</span></h1>
          <p id="searchStatusText" class="search-status-text">Fetching verified offers across top platforms...</p>
        </div>
      </div>

      <!-- Results Grid Container -->
      <div id="searchGridContainer" class="search-results-grid">
        <!-- Loading skeletons -->
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
        <div class="skeleton-card"></div>
      </div>

      <!-- Recently Viewed Strip -->
      <section id="searchRecentlyViewed" class="rv-host" style="display:none;" aria-label="Recently viewed products"></section>
    </div>

    <!-- Floating Quick Compare Tray -->
    <div id="compareTray" class="compare-tray" style="display:none;" role="region" aria-label="Quick product comparison tray"></div>
    <div id="compareModalBackdrop" class="compare-modal-backdrop" style="display:none;" role="dialog" aria-modal="true" aria-label="Side-by-side product comparison"></div>
  `;

  renderRecentlyViewedStrip(container.querySelector('#searchRecentlyViewed'));

  // Save & render recent searches
  const RECENT_KEY = 'haggle_recent_searches';
  try {
    let recent = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    if (!Array.isArray(recent)) recent = [];
    if (decodedQuery) {
      recent = [decodedQuery, ...recent.filter(q => q.toLowerCase() !== decodedQuery.toLowerCase())].slice(0, 6);
      localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
    }
    const recentRow = container.querySelector('#recentSearchesRow');
    const otherRecent = recent.filter(q => q.toLowerCase() !== decodedQuery.toLowerCase());
    if (recentRow && otherRecent.length > 0) {
      recentRow.innerHTML = `<span class="recent-label">Recent:</span>` +
        otherRecent.map(q => `<a href="#/search/${encodeURIComponent(q)}" class="recent-search-chip">${escapeHtml(q)}</a>`).join('');
    }
  } catch {}

  // Search input handler
  const form = container.querySelector('#searchPageForm');
  const input = container.querySelector('#searchPageInput');
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const newQuery = input?.value.trim();
    if (newQuery) {
      window.location.hash = `#/search/${encodeURIComponent(newQuery)}`;
    }
  });
  attachPredictiveSearch({
    input,
    form,
    dropdownId: 'searchPagePredictive'
  });

  const gridContainer = container.querySelector('#searchGridContainer');
  const statusText = container.querySelector('#searchStatusText');

  if (!decodedQuery) {
    if (gridContainer) {
      gridContainer.innerHTML = `
        <div class="search-empty-box">
          <span class="empty-icon">⌕</span>
          <h3>Enter a product name</h3>
          <p>Search for any smartphone, laptop, gadget, or appliance to compare prices.</p>
        </div>
      `;
    }
    if (statusText) statusText.textContent = '';
    return;
  }

  try {
    const data = await searchProducts(decodedQuery);
    if (requestId !== latestSearchRequestId) return;
    const products = Array.isArray(data.products) ? data.products : [];

    if (!gridContainer) return;

    if (products.length === 0) {
      container.querySelector('#searchFilterBar')?.remove();
      if (statusText) statusText.textContent = '0 products found';
      gridContainer.innerHTML = `
        <div class="search-empty-box">
          <span class="empty-icon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
          </span>
          <h3>No matching products found</h3>
          <p>We could not find verified offers matching “${escapeHtml(decodedQuery)}”.</p>
          <p class="empty-tip">Tip: Try searching for a brand and model name (e.g. “iPhone 16” or “Sony WH-1000XM5”).</p>
          <a href="#/" class="back-home-btn">← Back to Home</a>
        </div>
      `;
      return;
    }

    const TOP_12_NAMES = new Set([
      'Amazon India', 'Flipkart', 'Meesho', 'Shopsy', 'IndiaMART', 'Myntra',
      'AJIO', 'Nykaa', 'Tata CLiQ', 'JioMart', 'FirstCry', 'Snapdeal',
      'Vijay Sales', 'BigBasket', 'Vivo', 'Snapmint', 'Pai International',
      'Poorvika Mobiles', 'Sangeetha Mobiles'
    ]);

    // Extract unique stores from current products
    const storeSet = new Set();
    products.forEach(p => {
      if (p.store) storeSet.add(p.store);
      if (Array.isArray(p.stores)) {
        p.stores.forEach(s => { if (s.store) storeSet.add(s.store); });
      }
    });
    const storeOptions = Array.from(storeSet).sort();
    const top12Stores = storeOptions.filter(s => TOP_12_NAMES.has(s));
    const otherStores = storeOptions.filter(s => !TOP_12_NAMES.has(s));
    const matchedTop12Count = data.top12Coverage?.matchedCount ?? top12Stores.length;
    const totalTop12 = data.top12Coverage?.total ?? TOP_12_NAMES.size;

    if (statusText) {
      const baseText = matchedTop12Count > 0
        ? `Found ${products.length} product${products.length === 1 ? '' : 's'} · ${matchedTop12Count} top platform${matchedTop12Count === 1 ? '' : 's'} matched`
        : `Found ${products.length} product${products.length === 1 ? '' : 's'} across verified Indian retailers`;
      if (data.fromCatalog) {
        const ageMin = data.updatedAt ? Math.max(0, Math.round((Date.now() - new Date(data.updatedAt).getTime()) / 60000)) : null;
        const ageLabel = ageMin == null || !Number.isFinite(ageMin)
          ? ''
          : (ageMin < 1 ? 'just now' : ageMin < 60 ? `${ageMin}m ago` : ageMin < 1440 ? `${Math.round(ageMin / 60)}h ago` : `${Math.round(ageMin / 1440)}d ago`);
        statusText.textContent = `${baseText} (from Haggle catalog${ageLabel ? `, updated ${ageLabel}` : ''} · live refresh unavailable)`;
      } else {
        statusText.textContent = baseText;
      }
    }

    const storeOptionsHtml = (top12Stores.length > 0 && otherStores.length > 0)
      ? `<optgroup label="Top Platforms (${top12Stores.length})">
           ${top12Stores.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
         </optgroup>
         <optgroup label="Other Retailers">
           ${otherStores.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('')}
         </optgroup>`
      : storeOptions.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');

    // Insert Sort and Filter Bar
    const filterBarHtml = `
      <div class="search-filter-bar">
        <div class="filter-controls-left">
          <div class="filter-group">
            <label for="sortSelect" class="filter-label">Sort by:</label>
            <select id="sortSelect" class="filter-select">
              <option value="relevance">Relevance</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="rating_desc">Highest Rated</option>
              <option value="stores_desc">Most Store Offers</option>
            </select>
          </div>

          <div class="filter-group">
            <label for="storeSelect" class="filter-label">Filter Store:</label>
            <select id="storeSelect" class="filter-select">
              <option value="all">All Stores (${storeOptions.length})</option>
              ${storeOptionsHtml}
            </select>
          </div>

          <div class="filter-group">
            <label for="priceRangeSelect" class="filter-label">Price:</label>
            <select id="priceRangeSelect" class="filter-select">
              <option value="all">All Prices</option>
              <option value="under_1000">Under ₹1,000</option>
              <option value="1000_10000">₹1,000 – ₹10,000</option>
              <option value="10000_50000">₹10,000 – ₹50,000</option>
              <option value="over_50000">Above ₹50,000</option>
            </select>
          </div>

          <label class="filter-checkbox-label">
            <input type="checkbox" id="inStockCheckbox">
            <span>In stock only</span>
          </label>

          <button type="button" id="clearFiltersBtn" class="clear-filters-btn" style="display:none;">Clear Filters</button>
        </div>

        <div class="filter-results-count" id="filterCount">
          Showing ${products.length} of ${products.length}
        </div>
      </div>
    `;

    // Append filter bar before gridContainer
    const topSection = container.querySelector('.search-page-top');
    if (topSection && !container.querySelector('.search-filter-bar')) {
      topSection.insertAdjacentHTML('afterend', filterBarHtml);
    }

    let activeSort = 'relevance';
    let activeStore = 'all';
    let activePriceRange = 'all';
    let onlyInStock = false;

    const clearFiltersBtn = container.querySelector('#clearFiltersBtn');

    function applyFiltersAndRender() {
      let filtered = [...products];

      // Store filter
      if (activeStore !== 'all') {
        filtered = filtered.filter(p => {
          if (p.store === activeStore) return true;
          if (Array.isArray(p.stores) && p.stores.some(s => s.store === activeStore)) return true;
          return false;
        });
      }

      // Price range filter
      if (activePriceRange !== 'all') {
        filtered = filtered.filter(p => {
          const price = Number(p.price ?? p.lowestPrice);
          if (!Number.isFinite(price) || price <= 0) return false;
          if (activePriceRange === 'under_1000') return price < 1000;
          if (activePriceRange === '1000_10000') return price >= 1000 && price <= 10000;
          if (activePriceRange === '10000_50000') return price > 10000 && price <= 50000;
          if (activePriceRange === 'over_50000') return price > 50000;
          return true;
        });
      }

      // In stock filter
      if (onlyInStock) {
        filtered = filtered.filter(p => p.inStock !== false && p.outOfStock !== true);
      }

      if (clearFiltersBtn) {
        const hasFilters = activeSort !== 'relevance' || activeStore !== 'all' || activePriceRange !== 'all' || onlyInStock;
        clearFiltersBtn.style.display = hasFilters ? 'inline-flex' : 'none';
      }

      // Sort
      if (activeSort === 'price_asc') {
        filtered.sort((a, b) => (Number(a.price ?? a.lowestPrice) || 0) - (Number(b.price ?? b.lowestPrice) || 0));
      } else if (activeSort === 'price_desc') {
        filtered.sort((a, b) => (Number(b.price ?? b.lowestPrice) || 0) - (Number(a.price ?? a.lowestPrice) || 0));
      } else if (activeSort === 'rating_desc') {
        filtered.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
      } else if (activeSort === 'stores_desc') {
        filtered.sort((a, b) => ((b.storeCount || b.stores?.length || 1) - (a.storeCount || a.stores?.length || 1)));
      }

      const countEl = container.querySelector('#filterCount');
      if (countEl) countEl.textContent = `Showing ${filtered.length} of ${products.length}`;

      if (filtered.length === 0) {
        gridContainer.innerHTML = `
          <div class="search-empty-box" style="grid-column: 1 / -1;">
            <span class="empty-icon" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
            </span>
            <h3>No products match these filters</h3>
            <p>Try resetting the store filter or showing all items.</p>
          </div>
        `;
      } else {
        gridContainer.innerHTML = filtered.map(renderProductCard).join('');
        initGlassDashboardGrid(gridContainer, { products: filtered });
        attachQuickCompareButtons(gridContainer, filtered);
        updateListJsonLd(filtered, { listName: `Search results for ${decodedQuery}`, pagePath: `/` });
      }
    }

    // Quick Side-by-Side Compare Tray (select up to 3 products)
    const selectedCompare = new Map();
    const compareTray = container.querySelector('#compareTray');
    const compareBackdrop = container.querySelector('#compareModalBackdrop');

    function openCompareModal() {
      const items = Array.from(selectedCompare.values());
      if (items.length < 2 || !compareBackdrop) return;
      const prices = items.map(p => Number(p.price ?? p.lowestPrice)).filter(n => Number.isFinite(n) && n > 0);
      const minPrice = prices.length ? Math.min(...prices) : null;

      compareBackdrop.innerHTML = `
        <div class="compare-modal">
          <div class="compare-modal-head">
            <h3>Compare ${items.length} products</h3>
            <button type="button" class="compare-modal-close" id="closeCompareModalBtn" aria-label="Close comparison">✕</button>
          </div>
          <div class="compare-modal-grid">
            ${items.map(p => {
              const price = Number(p.price ?? p.lowestPrice);
              const isCheapest = minPrice != null && Number.isFinite(price) && price === minPrice;
              const storesCount = p.storeCount || p.stores?.length || 1;
              return `
                <div class="compare-col ${isCheapest ? 'is-winner' : ''}">
                  ${isCheapest ? '<span class="compare-winner-badge">LOWEST PRICE</span>' : ''}
                  <div class="compare-col-img">
                    ${isValidProductImageUrl(p.image)
                      ? `<img src="${escapeHtml(proxyImg(p.image))}" alt="${escapeHtml(decodeEntities(p.name || ''))}" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />`
                      : PRODUCT_NO_IMG_HTML}
                  </div>
                  <div class="compare-col-title">${escapeHtml(decodeEntities(p.name || ''))}</div>
                  <div class="compare-col-price">${Number.isFinite(price) && price > 0 ? formatPrice(price) : 'Check price'}</div>
                  <div class="compare-col-meta">
                    <div><span>Store</span><strong>${escapeHtml(p.store || 'Multiple')}</strong></div>
                    <div><span>Platforms</span><strong>${storesCount}</strong></div>
                    <div><span>Rating</span><strong>${p.rating != null ? `★ ${Number(p.rating).toFixed(1)}` : '—'}</strong></div>
                    <div><span>Stock</span><strong>${p.inStock === false ? 'Out' : 'In stock'}</strong></div>
                  </div>
                  <a href="${escapeHtml(buildDetailUrl(p))}" class="compare-col-link">View All Stores ↗</a>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
      compareBackdrop.style.display = 'flex';
      const close = () => {
        compareBackdrop.style.display = 'none';
        compareTray.querySelector('#openCompareNowBtn')?.focus();
      };
      const closeButton = compareBackdrop.querySelector('#closeCompareModalBtn');
      closeButton.addEventListener('click', close);
      closeButton.focus();
      compareBackdrop.onclick = e => { if (e.target === compareBackdrop) close(); };
      compareBackdrop.onkeydown = e => { if (e.key === 'Escape') close(); };
    }

    function renderCompareTray() {
      if (!compareTray) return;
      const items = Array.from(selectedCompare.values());
      if (items.length === 0) {
        compareTray.style.display = 'none';
        compareTray.innerHTML = '';
        return;
      }
      compareTray.style.display = 'flex';
      compareTray.innerHTML = `
        <div class="compare-tray-items">
          ${items.map(p => `
            <div class="compare-tray-chip">
              <span class="compare-tray-name">${escapeHtml(String(p.name || '').slice(0, 26))}</span>
              <button type="button" class="compare-tray-remove" data-remove-compare="${escapeHtml(String(p.id || p.productId || p.name))}" aria-label="Remove ${escapeHtml(p.name || 'product')}">×</button>
            </div>
          `).join('')}
        </div>
        <div class="compare-tray-actions">
          <button type="button" class="compare-clear-btn" id="clearCompareTrayBtn">Clear</button>
          <button type="button" class="compare-now-btn" id="openCompareNowBtn" ${items.length < 2 ? 'disabled' : ''}>Compare (${items.length})</button>
        </div>
      `;
      compareTray.querySelectorAll('[data-remove-compare]').forEach(btn => {
        btn.addEventListener('click', () => {
          const key = btn.getAttribute('data-remove-compare');
          selectedCompare.delete(key);
          syncCompareButtonStates();
          renderCompareTray();
        });
      });
      compareTray.querySelector('#clearCompareTrayBtn')?.addEventListener('click', () => {
        selectedCompare.clear();
        syncCompareButtonStates();
        renderCompareTray();
      });
      compareTray.querySelector('#openCompareNowBtn')?.addEventListener('click', openCompareModal);
    }

    function syncCompareButtonStates() {
      gridContainer.querySelectorAll('[data-compare-key]').forEach(btn => {
        const key = btn.getAttribute('data-compare-key');
        const active = selectedCompare.has(key);
        btn.classList.toggle('active', active);
        btn.textContent = active ? '✓ Added' : '+ Compare';
      });
    }

    function attachQuickCompareButtons(gridEl, list) {
      const cards = gridEl.querySelectorAll('.product-card, .glass-dashboard-card');
      cards.forEach((card, idx) => {
        const item = list[idx];
        if (!item || card.querySelector('.quick-compare-btn')) return;
        const key = String(item.id || item.productId || item.name);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `quick-compare-btn ${selectedCompare.has(key) ? 'active' : ''}`;
        btn.setAttribute('data-compare-key', key);
        btn.textContent = selectedCompare.has(key) ? '✓ Added' : '+ Compare';
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (selectedCompare.has(key)) {
            selectedCompare.delete(key);
          } else if (selectedCompare.size < 3) {
            selectedCompare.set(key, item);
          }
          syncCompareButtonStates();
          renderCompareTray();
        });
        card.style.position = card.style.position || 'relative';
        card.appendChild(btn);
      });
    }

    // Attach filter event listeners
    const sortSelect = container.querySelector('#sortSelect');
    const storeSelect = container.querySelector('#storeSelect');
    const priceRangeSelect = container.querySelector('#priceRangeSelect');
    const inStockCb = container.querySelector('#inStockCheckbox');

    sortSelect?.addEventListener('change', (e) => {
      activeSort = e.target.value;
      applyFiltersAndRender();
    });

    storeSelect?.addEventListener('change', (e) => {
      activeStore = e.target.value;
      applyFiltersAndRender();
    });

    priceRangeSelect?.addEventListener('change', (e) => {
      activePriceRange = e.target.value;
      applyFiltersAndRender();
    });

    inStockCb?.addEventListener('change', (e) => {
      onlyInStock = e.target.checked;
      applyFiltersAndRender();
    });

    clearFiltersBtn?.addEventListener('click', () => {
      activeSort = 'relevance';
      activeStore = 'all';
      activePriceRange = 'all';
      onlyInStock = false;
      if (sortSelect) sortSelect.value = 'relevance';
      if (storeSelect) storeSelect.value = 'all';
      if (priceRangeSelect) priceRangeSelect.value = 'all';
      if (inStockCb) inStockCb.checked = false;
      applyFiltersAndRender();
    });

    applyFiltersAndRender();

  } catch (err) {
    console.error('Search error:', err);
    if (gridContainer) {
      gridContainer.innerHTML = `
        <div class="search-error-box">
          <span class="error-icon" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          </span>
          <h3>Could not complete search</h3>
          <p>${escapeHtml(err.message || 'Network problem or API quota exceeded. Please try again.')}</p>
          <button type="button" id="searchRetryBtn" class="retry-btn">Try Again</button>
        </div>
      `;
      gridContainer.querySelector('#searchRetryBtn')?.addEventListener('click', () => {
        renderSearchPage(container, query);
      });
    }
    if (statusText) statusText.textContent = 'Search failed';
  }
}
