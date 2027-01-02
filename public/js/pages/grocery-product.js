/**
 * public/js/pages/grocery-product.js — Dedicated Grocery Product Detail & Comparison Page
 * Route: #/grocery/item/<id>?name=...&unit=...&category=...&query=...
 *
 * Designed to match Haggle's main Product Comparison page (product.js):
 *   1. Sticky product photo + Grocery List & Share controls.
 *   2. Decision header (Brand, Pack size, Best live price or Direct Compare, Primary CTA).
 *   3. Compare Prices table strictly across Zepto, Blinkit, and Swiggy Instamart.
 *   4. Price History panel (real observed snapshots only — never fabricated).
 *   5. Product Details & Specifications (Brand, Pack size, Nutri-Score, Highlights, Ingredients).
 *   6. More in this category clickable grocery cards.
 */

import { refreshGroceryResults, fetchGroceryItemDetail } from '../api.js?v=grocery2';
import { escapeHtml } from '../product-card.js?v=2';
import { GROCERY_STORES } from '../grocery-stores.js';
import { formatPrice } from '../config.js';
import { categoryIllustration, proxyImg, isValidProductImageUrl, IMG_FALLBACK } from '../img.js';

import { bindLocation, locationControl, readPincode, showArea, areaMessage } from '../grocery-location.js';
const LIST_STORAGE_KEY = 'haggle_grocery_list';

let latestDetailSeq = 0;

function readGroceryList() {
  try {
    const parsed = JSON.parse(localStorage.getItem(LIST_STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function writeGroceryList(list) {
  try {
    localStorage.setItem(LIST_STORAGE_KEY, JSON.stringify(list.slice(0, 30)));
  } catch {}
}

function safeExternalUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {}
  return '#';
}

function buildItemHref(item) {
  if (item.directory) return '/grocery/item/' + encodeURIComponent(item.id);
  const p = new URLSearchParams();
  if (item.name) p.set('name', item.name);
  if (item.unit) p.set('unit', item.unit);
  if (item.category) p.set('category', item.category);
  if (item.query || item.name) p.set('query', item.query || item.name);
  return `#/grocery/item/${encodeURIComponent(item.id)}?${p.toString()}`;
}

function renderPriceHistoryBlock(history) {
  const points = Array.isArray(history) ? history.filter(p => Number.isFinite(Number(p.price)) && Number(p.price) > 0) : [];
  if (points.length === 0) {
    return `
      <div class="gpdp-history-empty">
        <div class="gpdp-history-icon" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>
        </div>
        <div>
          <strong>No historical snapshots observed yet</strong>
          <p>Haggle records real price history only when live prices are observed from Zepto, Blinkit, or Swiggy Instamart. Once live tracking syncs for this item, trends appear here automatically.</p>
        </div>
      </div>
    `;
  }
  const prices = points.map(p => Number(p.price));
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const avgP = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
  return `
    <div class="gpdp-history-metrics">
      <div class="gpdp-metric"><span>Lowest Seen</span><strong>${formatPrice(minP)}</strong></div>
      <div class="gpdp-metric"><span>Average Seen</span><strong>${formatPrice(avgP)}</strong></div>
      <div class="gpdp-metric"><span>Highest Seen</span><strong>${formatPrice(maxP)}</strong></div>
      <div class="gpdp-metric"><span>Snapshots</span><strong>${points.length}</strong></div>
    </div>
    <div class="gpdp-history-table-wrap">
      <table class="price-table">
        <thead><tr><th>Observed On</th><th>Store</th><th>Price</th></tr></thead>
        <tbody>
          ${points.slice(-8).reverse().map(p => `
            <tr>
              <td>${escapeHtml(new Date(p.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }))}</td>
              <td>${escapeHtml(p.store)}</td>
              <td><strong>${formatPrice(Number(p.price))}</strong></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

export async function renderGroceryProductPage(container, itemId, queryParams = {}) {
  if (!container) return;
  const seq = ++latestDetailSeq;
  const pincode = readPincode();

  // Render the directory snapshot or clicked product before making any network
  // request. Search links stay usable even when the price service times out.
  let initial;
  try {
    const snapshot = JSON.parse(document.getElementById('haggleInitialProduct')?.textContent || 'null');
    if (snapshot?.grocery && snapshot.id === itemId) initial = snapshot;
  } catch {}
  const name = initial?.itemName || queryParams.name || queryParams.query || 'Grocery item';
  const unit = initial?.unit || queryParams.unit || '';
  const query = [name, unit].filter(Boolean).join(' ');
  const preview = {
    id: itemId, name, unit, query, image: initial?.image,
    stores: GROCERY_STORES.map(store => ({
      storeId: store.id, store: store.name, logo: store.logo,
      buyUrl: store.searchUrl(query), delivery: 'Check at store', price: null
    }))
  };
  container.innerHTML = `<div class="gpdp-page">${locationControl()}<div class="gpdp-content"></div></div>`;
  const content = container.querySelector('.gpdp-content');
  bindLocation(container, () => renderGroceryProductPage(container, itemId, queryParams));
  draw({ ...preview, refreshing: true });

  const route = location.href;
  const load = poll => fetchGroceryItemDetail(itemId, {
      poll,
      name: queryParams.name || '',
      unit: queryParams.unit || '',
      category: queryParams.category || '',
      query: queryParams.query || '',
      pincode
    });
  let data;
  try {
    data = await load(false);
  } catch (err) {
    if (seq !== latestDetailSeq || route !== location.href) return;
    draw({ ...preview, failed: true });
    container.querySelector('#retryGrocery')?.addEventListener('click', () => {
      renderGroceryProductPage(container, itemId, queryParams);
    });
    return;
  }
  if (seq !== latestDetailSeq || route !== location.href) return;

  void refreshGroceryResults(data, load, draw, () => location.href !== route || seq !== latestDetailSeq || !container.isConnected);

  function draw(data) {
    document.title = `${data.name} ${data.unit || ""} — Grocery Price Comparison | Haggle`;

    if (data.area && data.area.stores.every(s => ['unknown', 'unavailable'].includes(s.status))) {
      content.innerHTML = `<h1 class="gpdp-title">${escapeHtml(data.name)}</h1><p>${escapeHtml(areaMessage(data.area))}</p>`;
      showArea(container, data.area);
      return;
    }
    const stores = Array.isArray(data.stores) ? data.stores : [];
    const safeImg = (typeof data.image === 'string' && (data.image.startsWith('/images/grocery/') || isValidProductImageUrl(data.image))) ? proxyImg(data.image) : '';
    const bestStore = stores.find(s => s.isBestPrice) || stores.find(s => s.reference) || stores[0] || null;
    const list = readGroceryList();
    const isInList = list.some(x => x.id === data.id);
    const backCatHref = data.category ? `#/grocery?category=${encodeURIComponent(data.category.slug)}` : '#/grocery';

    const specs = [
      { label: 'Product', value: data.name },
      { label: 'Pack Size', value: data.unit || 'Standard pack' },
      data.brand ? { label: 'Brand', value: data.brand } : null,
      data.category?.name ? { label: 'Category', value: data.category.name } : null,
      data.nutriscore ? { label: 'Nutri-Score', value: data.nutriscore } : null,
      { label: 'Delivery Pincode', value: pincode },
      { label: 'Compared Stores', value: stores.map(s => s.store).join(', ') }
    ].filter(Boolean);

    const highlights = Array.isArray(data.highlights) && data.highlights.length > 0
      ? data.highlights
      : ['Side-by-side comparison strictly across Zepto, Blinkit & Swiggy Instamart', 'Direct one-tap links to check live stock & delivery ETA for your pincode'];

    const related = Array.isArray(data.related) ? data.related : [];

    showArea(container, data.area);
    content.innerHTML = `
      <div>
        <nav class="gpdp-crumbs" aria-label="Breadcrumb">
          <a href="#/">Home</a>
          <span aria-hidden="true">/</span>
          <a href="#/grocery">Grocery Compare</a>
          ${data.category ? `<span aria-hidden="true">/</span><a href="${escapeHtml(backCatHref)}">${escapeHtml(data.category.name)}</a>` : ''}
          <span aria-hidden="true">/</span>
          <span>${escapeHtml(data.name)}</span>
        </nav>

        <div class="gpdp-top-grid">
          <div class="gpdp-gallery-card">
            <div class="gpdp-image-stage">
              ${safeImg
                ? `<img src="${escapeHtml(safeImg)}" alt="${escapeHtml(data.name)}" class="gpdp-main-img" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';">`
                : categoryIllustration(data.category?.slug, 'gpdp-main-img') || `<img src="${IMG_FALLBACK}" alt="${escapeHtml(data.name)}"  class="gpdp-main-img">`
              }
            </div>
            ${data.nutriscore ? `<span class="gpdp-nutri-badge is-score-${escapeHtml(data.nutriscore.toLowerCase())}">Nutri-Score ${escapeHtml(data.nutriscore)}</span>` : ''}
          </div>

          <div class="gpdp-summary-card">
            ${data.brand ? `<div class="gpdp-brand">${escapeHtml(data.brand)}</div>` : ''}
            <h1 class="gpdp-title">${escapeHtml(data.name)}</h1>
            <div class="gpdp-unit">${escapeHtml(data.unit || 'Standard pack')} · Quick-Commerce Compare</div>

            <div class="gpdp-price-box">
              ${data.failed ? '<p role="status">Price refresh unavailable. Check each store below or <button type="button" id="retryGrocery">try again</button>.</p>' : ''}
              ${data.refreshing ? '<p role="status">Checking store prices…</p>' : ''}
              ${data.liveAvailable && data.lowestPrice != null ? `
                <div class="gpdp-price-label">Lowest observed price</div>
                <div class="gpdp-price-row">
                  <strong class="gpdp-best-price">${formatPrice(data.lowestPrice)}</strong>
                  ${data.savings > 0 ? `<span class="groc-savings-tag">Save ${formatPrice(data.savings)}</span>` : ''}
                </div>
                <div class="gpdp-price-sub">Lowest observed on <strong>${escapeHtml(bestStore?.store || 'Quick Commerce')}</strong> · ${escapeHtml(bestStore?.delivery || '10–20 min delivery')}</div>
              ` : bestStore?.reference ? `
                <div class="gpdp-price-label">${escapeHtml(bestStore.store)} · ${escapeHtml(bestStore.reference.city)} listing</div>
                <div class="gpdp-price-row">
                  <strong class="gpdp-best-price">${formatPrice(bestStore.reference.price)}</strong>
                </div>
                <div class="gpdp-price-sub">${escapeHtml(bestStore.reference.unit)} · City reference only. Confirm the price for ${escapeHtml(pincode)} at checkout.</div>
              ` : `
                <div class="gpdp-price-label">Direct Quick-Commerce Compare</div>
                <div class="gpdp-price-row">
                  <strong class="gpdp-best-price is-direct">Check live prices</strong>
                </div>
                <div class="gpdp-price-sub">${!data.refreshing && !data.failed ? 'No confirmed local price yet. ' : ''}Check the stores below for availability in <strong>${escapeHtml(pincode)}</strong>.</div>
              `}
            </div>

            <div class="gpdp-cta-row">
              ${bestStore ? `
                <a href="${escapeHtml(safeExternalUrl(bestStore.reference?.buyUrl || bestStore.buyUrl))}" target="_blank" rel="noopener noreferrer" class="gpdp-primary-btn">
                  ${bestStore.price != null ? `Buy at ${escapeHtml(bestStore.store)} ↗` : `Check on ${escapeHtml(bestStore.store)} ↗`}
                </a>
              ` : ''}
              <button type="button" id="gpdpListBtn" class="gpdp-secondary-btn ${isInList ? 'is-added' : ''}">
                ${isInList ? 'In Grocery List ✓' : '+ Add to Grocery List'}
              </button>
              <button type="button" id="gpdpShareBtn" class="gpdp-icon-btn" aria-label="Share product link" title="Copy link">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
              </button>
            </div>
            <span id="gpdpShareToast" class="gpdp-share-toast" hidden>Link copied</span>

            ${data.description ? `<p class="gpdp-desc">${escapeHtml(data.description)}</p>` : ''}
          </div>
        </div>

        <section class="pdp-section-card gpdp-compare-card" aria-label="Compare prices across Zepto, Blinkit, and Swiggy Instamart">
          <div class="pdp-section-head">
            <div>
              <h2 class="pdp-section-title">Compare Prices</h2>
              <p class="pdp-section-sub">City listings are for reference only. Confirm delivery to ${escapeHtml(pincode)}</p>
            </div>
          </div>
          <div class="price-table-wrapper">
            <table class="price-table" aria-label="Quick-commerce store comparison">
              <thead>
                <tr>
                  <th scope="col">Platform</th>
                  <th scope="col">Price</th>
                  <th scope="col">Delivery</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                ${stores.map(st => {
                  const hasPrice = st.price != null && Number.isFinite(Number(st.price)) && Number(st.price) > 0;
                  const ref = st.reference;
                  const actionLabel = `Check ${st.store}`;
                  const area = !st.pincode ? 'Location unconfirmed' : st.approximate ? 'Approximate area' : st.pincode;
                  return `
                    <tr class="store-price-row ${st.isBestPrice ? 'highlight-row' : ''}">
                      <td class="store-col">
                        <div class="store-identity">
                          <span class="groc-store-dot is-logo" aria-hidden="true">
                            <img src="${escapeHtml(st.logo || `/images/stores/${st.storeId || 'zepto'}.png`)}" alt="${escapeHtml(st.store)}" class="groc-store-logo" decoding="async" />
                          </span>
                          <span class="store-name">${escapeHtml(st.store)}</span>
                          ${st.isBestPrice ? '<span class="pdp-row-tag best">Best price</span>' : ''}
                        </div>
                      </td>
                      <td class="price-col">
                        <div class="pdp-price-cell">
                          <span class="store-price-val ${st.isBestPrice ? 'is-best' : ''}">${hasPrice ? formatPrice(st.price) : ref ? formatPrice(ref.price) : 'Check price'}</span>
                          ${hasPrice ? `<small>${escapeHtml(area)}</small>` : ref ? `<small>${escapeHtml(ref.city)} listing · ${escapeHtml(ref.unit)}</small>` : ''}
                          ${st.pctCheaperVsHighest > 0 ? `<span class="pdp-cheaper-note">${st.pctCheaperVsHighest}% cheaper</span>` : ''}
                        </div>
                      </td>
                      <td class="delivery-col"><span class="v4-delivery">${escapeHtml(st.delivery || '10–20 min')}</span></td>
                      <td class="stock-col"><span class="v4-stock in">${(hasPrice && st.updatedAt) || ref ? escapeHtml(new Date(st.updatedAt || ref.updatedAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Kolkata' })) + ' IST' : 'Direct link'}</span></td>
                      <td class="action-col">
                        <a href="${escapeHtml(safeExternalUrl(ref?.buyUrl || st.buyUrl))}" target="_blank" rel="noopener noreferrer" class="buy-btn">
                          <span>${escapeHtml(actionLabel)}</span>
                          <span aria-hidden="true">↗</span>
                        </a>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section class="pdp-section-card" aria-label="Observed price history">
          <div class="pdp-section-head">
            <div>
              <h2 class="pdp-section-title">Price History</h2>
              <p class="pdp-section-sub">Real observed snapshots from Zepto, Blinkit &amp; Swiggy Instamart</p>
            </div>
          </div>
          ${renderPriceHistoryBlock(data.priceHistory)}
        </section>

        <section class="pdp-section-card" aria-label="Product details and specifications">
          <div class="pdp-section-head">
            <div>
              <h2 class="pdp-section-title">Product Details &amp; Specifications</h2>
              <p class="pdp-section-sub">Pack information and key details</p>
            </div>
          </div>
          <div class="gpdp-details-grid">
            <div class="gpdp-specs-box">
              <table class="gpdp-specs-table">
                <tbody>
                  ${specs.map(s => `<tr><th>${escapeHtml(s.label)}</th><td>${escapeHtml(s.value)}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>
            <div class="gpdp-highlights-box">
              <h3>Key Highlights</h3>
              <ul>
                ${highlights.map(h => `<li>${escapeHtml(h)}</li>`).join('')}
              </ul>
              ${data.ingredients ? `<div class="gpdp-ingredients"><h4>Ingredients</h4><p>${escapeHtml(data.ingredients)}</p></div>` : ''}
            </div>
          </div>
        </section>

        ${related.length > 0 ? `
          <section class="gpdp-related" aria-label="More in this category">
            <div class="pdp-section-head">
              <div>
                <h2 class="pdp-section-title">More in ${escapeHtml(data.category?.name || 'Grocery')}</h2>
                <p class="pdp-section-sub">Compare similar essentials across Zepto, Blinkit &amp; Swiggy Instamart</p>
              </div>
              <a href="${escapeHtml(backCatHref)}" class="gpdp-view-all">View all →</a>
            </div>
            <div class="gpdp-related-grid">
              ${related.map(r => {
                const rImg = (typeof r.image === 'string' && (r.image.startsWith('/images/grocery/') || isValidProductImageUrl(r.image))) ? proxyImg(r.image) : IMG_FALLBACK;
                return `
                  <a href="${escapeHtml(buildItemHref(r))}" class="gpdp-rel-card">
                    <div class="gpdp-rel-media">
                      <img src="${escapeHtml(rImg)}" alt="${escapeHtml(r.name)}" loading="lazy" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';">
                    </div>
                    <div class="gpdp-rel-copy">
                      <strong>${escapeHtml(r.name)}</strong>
                      <span>${escapeHtml(r.unit || 'Standard pack')}</span>
                      <small>Compare 3 stores →</small>
                    </div>
                  </a>
                `;
              }).join('')}
            </div>
          </section>
        ` : ''}
      </div>
    `;

    // Toggle Grocery List
    const listBtn = container.querySelector('#gpdpListBtn');
    listBtn?.addEventListener('click', () => {
      const cur = readGroceryList();
      const idx = cur.findIndex(x => x.id === data.id);
      if (idx >= 0) {
        cur.splice(idx, 1);
        listBtn.classList.remove('is-added');
        listBtn.textContent = '+ Add to Grocery List';
      } else {
        cur.push({ id: data.id, name: data.name, unit: data.unit || '', query: data.query || data.name });
        listBtn.classList.add('is-added');
        listBtn.textContent = 'In Grocery List ✓';
      }
      writeGroceryList(cur);
    });

    // Share button
    const shareBtn = container.querySelector('#gpdpShareBtn');
    const toast = container.querySelector('#gpdpShareToast');
    shareBtn?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        if (toast) {
          toast.hidden = false;
          setTimeout(() => { toast.hidden = true; }, 2200);
        }
      } catch {}
    });
  }
}
