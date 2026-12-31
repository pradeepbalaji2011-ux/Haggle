/**
 * public/js/pages/deals.js — Cross-Store Matched Deals & Observed Price Drops (#/deals)
 *
 * Groups identical products across connected Indian retailers using verified
 * catalog + live listings, showing real savings, multi-store matches, and
 * observed historical price drops.
 */

import { fetchCrossStoreDeals } from '../api.js';
import { renderProductCard, initGlassDashboardGrid, escapeHtml } from '../product-card.js?v=2';
import { formatPrice } from '../config.js';
import { PLATFORM_META } from './platform.js?v=2';

let activeTab = 'all';
let activeStore = 'all';
let activeSort = 'diverse';
let cachedPayload = null;
let latestDealsReqId = 0;

function readInitialDealsPayload() {
  try {
    const el = document.getElementById('haggleInitialDeals');
    if (!el || !el.textContent) return null;
    const parsed = JSON.parse(el.textContent);
    if (parsed && parsed.ok && Array.isArray(parsed.allDeals) && parsed.allDeals.length > 0) {
      return parsed;
    }
  } catch {}
  return null;
}

function getItemsForTab(payload, tab) {
  if (!payload) return [];
  if (tab === 'multistore') return Array.isArray(payload.multiStoreDeals) ? payload.multiStoreDeals : [];
  if (tab === 'drops') return Array.isArray(payload.priceDrops) ? payload.priceDrops : [];
  return Array.isArray(payload.allDeals) ? payload.allDeals : [];
}

function itemHasStore(item, storeId) {
  if (storeId === 'all') return true;
  if (item.platformId === storeId) return true;
  if (Array.isArray(item.stores)) {
    return item.stores.some(s => s.platformId === storeId);
  }
  return false;
}

function renderDealsList(container) {
  const gridEl = container.querySelector('#dealsGrid');
  const countEl = container.querySelector('#dealsResultCount');
  if (!gridEl || !cachedPayload) return;

  let items = [...getItemsForTab(cachedPayload, activeTab)];
  if (activeStore !== 'all') {
    items = items.filter(item => itemHasStore(item, activeStore));
  }

  if (activeSort === 'price_asc') {
    items.sort((a, b) => (a.lowestPrice ?? a.price ?? Infinity) - (b.lowestPrice ?? b.price ?? Infinity));
  } else if (activeSort === 'stores') {
    items.sort((a, b) => {
      const diff = (b.storeCount || b.stores?.length || 1) - (a.storeCount || a.stores?.length || 1);
      if (diff !== 0) return diff;
      return (b.savings || 0) - (a.savings || 0);
    });
  } else if (activeSort === 'drop_pct') {
    items.sort((a, b) => (b.dropPercent || 0) - (a.dropPercent || 0));
  } else if (activeSort === 'savings') {
    items.sort((a, b) => {
      if ((b.savings || 0) !== (a.savings || 0)) return (b.savings || 0) - (a.savings || 0);
      if ((b.hasMultipleOffers ? 1 : 0) !== (a.hasMultipleOffers ? 1 : 0)) {
        return (b.hasMultipleOffers ? 1 : 0) - (a.hasMultipleOffers ? 1 : 0);
      }
      return (a.lowestPrice ?? a.price ?? Infinity) - (b.lowestPrice ?? b.price ?? Infinity);
    });
  }
  // 'diverse' preserves the server's unique category-interleaved order

  if (countEl) {
    countEl.textContent = `${items.length} ${items.length === 1 ? 'listing' : 'listings'}`;
  }

  if (items.length === 0) {
    const emptyMsg = activeTab === 'multistore'
      ? 'No cross-store matches yet for this filter. As you search or browse the same product on 2+ Indian retailers, Haggle automatically pairs them here and highlights the savings.'
      : activeTab === 'drops'
        ? 'No observed price drops yet for this filter. Haggle records real prices as you search and browse with the extension, and surfaces drops here automatically.'
        : 'No verified deals match the selected store filter right now.';
    gridEl.innerHTML = `
      <div class="search-empty-box deals-empty">
        <h3>No matching listings yet</h3>
        <p>${escapeHtml(emptyMsg)}</p>
        <div class="deals-empty-actions">
          <button type="button" class="back-home-btn deals-reset-btn">Show all deals</button>
          <a href="#/" class="deals-link-btn">Search products</a>
        </div>
      </div>
    `;
    gridEl.querySelector('.deals-reset-btn')?.addEventListener('click', () => {
      activeTab = 'all';
      activeStore = 'all';
      syncControlState(container);
      renderDealsList(container);
    });
    return;
  }

  if (activeTab === 'drops') {
    gridEl.innerHTML = `<div class="search-results-grid">${items.map(p => {
      const card = renderProductCard(p);
      const dropBadge = p.oldPrice > p.price && p.dropPercent > 0
        ? `<div class="deals-drop-note">Down ${escapeHtml(String(p.dropPercent))}% from ${escapeHtml(formatPrice(p.oldPrice))}</div>`
        : '';
      return `<div class="deals-card-wrap">${dropBadge}${card}</div>`;
    }).join('')}</div>`;
  } else {
    gridEl.innerHTML = `<div class="search-results-grid">${items.map(p => renderProductCard(p)).join('')}</div>`;
  }
  initGlassDashboardGrid(gridEl);
}

function syncControlState(container) {
  container.querySelectorAll('.deals-tab-btn').forEach(btn => {
    const isActive = btn.getAttribute('data-tab') === activeTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  const storeSelect = container.querySelector('#dealsStoreSelect');
  if (storeSelect) storeSelect.value = activeStore;
  const sortSelect = container.querySelector('#dealsSortSelect');
  if (sortSelect) sortSelect.value = activeSort;
}

export async function renderDealsPage(container) {
  if (!container) return;
  const reqId = ++latestDealsReqId;
  activeTab = 'all';
  activeStore = 'all';
  activeSort = 'diverse';
  document.title = 'Cross-Store Deals & Price Drops | Haggle';

  container.innerHTML = `
    <div class="search-page-container deals-page">
      <div class="search-page-top">
        <div class="search-breadcrumbs">
          <a href="#/" class="breadcrumb-link">← Home</a>
          <span class="breadcrumb-sep">/</span>
          <span class="breadcrumb-current">Cross-Store Deals</span>
        </div>

        <section class="deals-hero-card">
          <div>
            <h1 class="platform-title">Cross-Store Deals &amp; Price Drops</h1>
            <p class="deals-subtitle">Real verified listings matched across India’s connected retailers — zero fabricated MRP discounts.</p>
          </div>
          <div class="deals-kpi-row" id="dealsKpiRow">
            <div class="deals-kpi"><span class="deals-kpi-val">—</span><span class="deals-kpi-lbl">Multi-store matches</span></div>
            <div class="deals-kpi"><span class="deals-kpi-val">—</span><span class="deals-kpi-lbl">Observed drops</span></div>
            <div class="deals-kpi"><span class="deals-kpi-val">—</span><span class="deals-kpi-lbl">Indexed products</span></div>
          </div>
        </section>

        <div class="deals-toolbar" role="region" aria-label="Filter and sort deals">
          <div class="deals-tabs" role="tablist">
            <button type="button" class="deals-tab-btn active" role="tab" aria-selected="true" data-tab="all">All deals</button>
            <button type="button" class="deals-tab-btn" role="tab" aria-selected="false" data-tab="multistore">Multi-store matches</button>
            <button type="button" class="deals-tab-btn" role="tab" aria-selected="false" data-tab="drops">Observed price drops</button>
          </div>
          <div class="deals-filters">
            <span id="dealsResultCount" class="deals-result-count"></span>
            <select id="dealsStoreSelect" class="deals-select" aria-label="Filter by store">
              <option value="all">All top stores</option>
              ${PLATFORM_META.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('')}
            </select>
            <select id="dealsSortSelect" class="deals-select" aria-label="Sort deals">
              <option value="diverse">Mixed categories</option>
              <option value="savings">Biggest savings</option>
              <option value="stores">Most stores</option>
              <option value="drop_pct">Highest drop %</option>
              <option value="price_asc">Lowest price</option>
            </select>
          </div>
        </div>
      </div>

      <div id="dealsGrid" class="deals-grid-container">
        <div class="hg-deals-grid">
          <div class="hg-deal-skeleton"></div>
          <div class="hg-deal-skeleton"></div>
          <div class="hg-deal-skeleton"></div>
          <div class="hg-deal-skeleton"></div>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('.deals-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      activeTab = btn.getAttribute('data-tab') || 'all';
      if (activeTab === 'drops') activeSort = 'drop_pct';
      else if (activeTab === 'multistore') activeSort = 'savings';
      else activeSort = 'diverse';
      syncControlState(container);
      renderDealsList(container);
    });
  });

  container.querySelector('#dealsStoreSelect')?.addEventListener('change', (e) => {
    activeStore = e.target.value || 'all';
    renderDealsList(container);
  });

  container.querySelector('#dealsSortSelect')?.addEventListener('change', (e) => {
    activeSort = e.target.value || 'savings';
    renderDealsList(container);
  });

  const applyDealsData = (data) => {
    cachedPayload = data;
    const kpiRow = container.querySelector('#dealsKpiRow');
    if (kpiRow && data?.stats) {
      kpiRow.innerHTML = `
        <div class="deals-kpi"><span class="deals-kpi-val">${Number(data.stats.multiStoreCount || 0).toLocaleString('en-IN')}</span><span class="deals-kpi-lbl">Multi-store matches</span></div>
        <div class="deals-kpi"><span class="deals-kpi-val">${Number(data.stats.dropCount || 0).toLocaleString('en-IN')}</span><span class="deals-kpi-lbl">Observed drops</span></div>
        <div class="deals-kpi"><span class="deals-kpi-val">${Number(data.stats.totalProducts || 0).toLocaleString('en-IN')}</span><span class="deals-kpi-lbl">Indexed products</span></div>
      `;
    }
    renderDealsList(container);
  };

  // Paint immediately from server-embedded catalog snapshot (0ms + works even if crawlers block /api/)
  const embedded = readInitialDealsPayload();
  const hasInitialData = Boolean(embedded || (cachedPayload && Array.isArray(cachedPayload.allDeals) && cachedPayload.allDeals.length > 0));
  if (embedded) {
    applyDealsData(embedded);
  } else if (cachedPayload && Array.isArray(cachedPayload.allDeals) && cachedPayload.allDeals.length > 0) {
    applyDealsData(cachedPayload);
  }

  try {
    const data = await fetchCrossStoreDeals();
    if (reqId !== latestDealsReqId) return;
    if (data && Array.isArray(data.allDeals)) {
      applyDealsData(data);
    }
  } catch {
    if (reqId !== latestDealsReqId) return;
    if (hasInitialData) return; // Keep already-rendered real deals instead of showing an error box
    const gridEl = container.querySelector('#dealsGrid');
    if (gridEl) {
      gridEl.innerHTML = `
        <div class="search-empty-box">
          <h3>Could not load deals right now</h3>
          <p>Please try again in a moment.</p>
          <a href="#/" class="back-home-btn">← Back to Home</a>
        </div>
      `;
    }
  }
}
