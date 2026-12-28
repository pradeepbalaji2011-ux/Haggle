/**
 * public/js/pages/product.js — Dedicated Product Page (#/product/<id>)
 *
 * Implements:
 * 1. Large product photo & image gallery.
 * 2. Product name & brand.
 * 3. "Compared across N of 12 platforms" note.
 * 4. Price table with one row per store (price, store rating, Buy button).
 *    Sortable, with clear Lowest Price and Top-Rated badges using SVG icons.
 *    Always provides a clickable Buy button for every platform with a valid
 *    product link, regardless of in-stock or out-of-stock status.
 *    If no valid offers at all, shows "Currently not available on any platform".
 *    Buy buttons open with target="_blank" rel="noopener sponsored".
 * 5. Interactive price history chart (one line per store, 30/90/180/365 days)
 *    with highest, lowest, and average price summary metrics formatted in INR currency.
 */

import { fetchProductDetail, searchProducts, buildAffiliateGoUrl } from '../api.js';
import { Wishlist } from '../wishlist.js';
import { PriceAlerts } from '../alerts.js';
import { escapeHtml, decodeEntities, renderProductCard, initGlassDashboardGrid } from '../product-card.js';
import { proxyImg, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from '../img.js';
import { formatPrice } from '../config.js';
import { recordRecentlyViewed, renderRecentlyViewedStrip } from '../recently-viewed.js';
import { computePriceVerdict, computeDropTargetPrice, DROP_PRESETS } from '../price-verdict.js';
import { buildRealPriceChartSeries } from '../chart-series.js';

let selectedDays = 90;
let currentChartInstance = null;
let activePhKeyDown = null;

// SVG Icons (currentColor, aria-hidden="true" for accessible themes)
const ICONS = {
  heart: (filled = false) => filled
    ? `<svg class="icon-heart filled" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`
    : `<svg class="icon-heart" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
  star: `<svg class="icon-star" width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" aria-hidden="true" style="display:inline-block; vertical-align:-1px; margin-right:3px;"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  starBadge: `<svg class="icon-star-badge" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" aria-hidden="true" style="display:inline-block; vertical-align:-2px; margin-right:4px;"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  lowestPrice: `<svg class="icon-lowest" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline-block; vertical-align:-1px; margin-right:4px;"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`,
  topRated: `<svg class="icon-toprated" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" aria-hidden="true" style="display:inline-block; vertical-align:-1px; margin-right:4px;"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  arrowBuy: `<span aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block; vertical-align:-1px; margin-left:3px;"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg></span>`,
  bell: `<svg class="icon-bell" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  compare: `<svg class="icon-compare" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline-block; vertical-align:-2px; margin-right:4px;"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
  back: `<svg class="icon-back" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline-block; vertical-align:-2px; margin-right:6px;"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`,
  warning: `<svg class="icon-warning" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  info: `<svg class="icon-info" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
  chartFallback: `<svg class="icon-chart-empty" width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`
};

const PLATFORM_SEARCH_URLS = {
  amazon: (q) => `https://www.amazon.in/s?k=${encodeURIComponent(q)}`,
  flipkart: (q) => `https://www.flipkart.com/search?q=${encodeURIComponent(q)}`,
  meesho: (q) => `https://www.meesho.com/search?q=${encodeURIComponent(q)}`,
  shopsy: (q) => `https://www.shopsy.in/search?q=${encodeURIComponent(q)}`,
  indiamart: (q) => `https://dir.indiamart.com/search.mp?ss=${encodeURIComponent(q)}`,
  myntra: (q) => `https://www.myntra.com/${encodeURIComponent(q.toLowerCase().replace(/\s+/g, '-'))}`,
  ajio: (q) => `https://www.ajio.com/search/?text=${encodeURIComponent(q)}`,
  nykaa: (q) => `https://www.nykaa.com/search/result/?q=${encodeURIComponent(q)}`,
  tatacliq: (q) => `https://www.tatacliq.com/search/?searchCategory=all&text=${encodeURIComponent(q)}`,
  jiomart: (q) => `https://www.jiomart.com/search/${encodeURIComponent(q)}`,
  firstcry: (q) => `https://www.firstcry.com/search?q=${encodeURIComponent(q)}`,
  snapdeal: (q) => `https://www.snapdeal.com/search?keyword=${encodeURIComponent(q)}`
};

const TOP_12_PLATFORMS = [
  { id: 'amazon', name: 'Amazon India', badgeColor: '#FF9900' },
  { id: 'flipkart', name: 'Flipkart', badgeColor: '#2874F0' },
  { id: 'meesho', name: 'Meesho', badgeColor: '#E91E63' },
  { id: 'shopsy', name: 'Shopsy', badgeColor: '#7C3AED' },
  { id: 'indiamart', name: 'IndiaMART', badgeColor: '#00A699' },
  { id: 'myntra', name: 'Myntra', badgeColor: '#FF3F6C' },
  { id: 'ajio', name: 'AJIO', badgeColor: '#2C4152' },
  { id: 'nykaa', name: 'Nykaa', badgeColor: '#FC2779' },
  { id: 'tatacliq', name: 'Tata CLiQ', badgeColor: '#0F172A' },
  { id: 'jiomart', name: 'JioMart', badgeColor: '#0078AD' },
  { id: 'firstcry', name: 'FirstCry', badgeColor: '#FF6F61' },
  { id: 'snapdeal', name: 'Snapdeal', badgeColor: '#E40046' }
];

function isGoogleUrl(urlStr) {
  try {
    const h = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, '');
    return h === 'google.com' || h.endsWith('.google.com') || h.startsWith('google.');
  } catch {
    return false;
  }
}

function resolveStoreBuyUrl(store, productTitle) {
  const direct = typeof store?.buyUrl === 'string' ? store.buyUrl.trim() : '';
  if (/^https?:\/\//i.test(direct) && !isGoogleUrl(direct)) return direct;

  const query = String(store?.title || productTitle || '').trim();
  const pid = String(store?.platformId || '').toLowerCase().trim();
  const name = String(store?.store || '').trim();
  const lower = name.toLowerCase();

  if (pid && PLATFORM_SEARCH_URLS[pid]) {
    return PLATFORM_SEARCH_URLS[pid](query);
  }
  if (lower.includes('amazon')) return PLATFORM_SEARCH_URLS.amazon(query);
  if (lower.includes('flipkart')) return PLATFORM_SEARCH_URLS.flipkart(query);
  if (lower.includes('meesho')) return PLATFORM_SEARCH_URLS.meesho(query);
  if (lower.includes('shopsy')) return PLATFORM_SEARCH_URLS.shopsy(query);
  if (lower.includes('indiamart')) return PLATFORM_SEARCH_URLS.indiamart(query);
  if (lower.includes('myntra')) return PLATFORM_SEARCH_URLS.myntra(query);
  if (lower.includes('ajio')) return PLATFORM_SEARCH_URLS.ajio(query);
  if (lower.includes('nykaa')) return PLATFORM_SEARCH_URLS.nykaa(query);
  if (lower.includes('tatacliq') || lower.includes('tata cliq')) return PLATFORM_SEARCH_URLS.tatacliq(query);
  if (lower.includes('jiomart') || lower.includes('jio mart')) return PLATFORM_SEARCH_URLS.jiomart(query);
  if (lower.includes('firstcry') || lower.includes('first cry')) return PLATFORM_SEARCH_URLS.firstcry(query);
  if (lower.includes('snapdeal')) return PLATFORM_SEARCH_URLS.snapdeal(query);
  if (lower.includes('desertcart')) {
    const host = /^[a-z0-9.-]*desertcart\.[a-z.]+$/i.test(name) ? name : 'www.desertcart.in';
    return `https://${host}/search?q=${encodeURIComponent(query)}`;
  }
  if (lower.includes('ubuy')) {
    const host = /^[a-z0-9.-]*ubuy\.[a-z.]+$/i.test(name) ? name : 'www.ubuy.co.in';
    return `https://${host}/search/?q=${encodeURIComponent(query)}`;
  }
  if (lower.includes('asus')) {
    return `https://in.store.asus.com/catalogsearch/result/?q=${encodeURIComponent(query)}`;
  }

  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(name)) {
    return `https://${name}/`;
  }
  if (/^https?:\/\//i.test(direct)) return direct;
  return `https://www.amazon.in/s?k=${encodeURIComponent(query)}`;
}

export async function renderProductPage(container, productId, queryParams = {}) {
  if (!container) return;

  container.innerHTML = `
    <div class="product-page-loading">
      <div class="spinner"></div>
      <p>Loading real-time price comparison across approved Indian platforms...</p>
    </div>
  `;

  try {
    const data = await fetchProductDetail(productId, queryParams);
    renderProductContent(container, data, productId);
  } catch (err) {
    console.error('Failed to load product page:', err);
    container.innerHTML = `
      <div class="product-error-container">
        <span class="error-icon">${ICONS.warning}</span>
        <h2>Could not load product comparison</h2>
        <p>${escapeHtml(err.message || 'The product details could not be retrieved.')}</p>
        <div class="error-actions">
          <a href="#/" class="secondary-btn">${ICONS.back}Back to Home</a>
          <button type="button" id="productRetryBtn" class="primary-btn">Retry</button>
        </div>
      </div>
    `;
    container.querySelector('#productRetryBtn')?.addEventListener('click', () => {
      renderProductPage(container, productId, queryParams);
    });
  }
}

async function renderProductContent(container, data, productId) {
  const title = decodeEntities(data.title || 'Product Details');
  document.title = `${title} — Compare Prices | Haggle`;
  const rawBrand = decodeEntities(data.brand || 'Electronics').trim();
  const brand = (!rawBrand || /^other\s*\/\s*unknown$/i.test(rawBrand))
    ? (title.trim().split(/\s+/)[0] || 'Product')
    : rawBrand;
  const rawThumbs = Array.isArray(data.thumbnails) ? data.thumbnails : [];
  const thumbnails = rawThumbs.filter(u => isValidProductImageUrl(u) || (typeof u === 'string' && u.startsWith('/')));
  const activeImage = thumbnails[0] || '';

  const stores = Array.isArray(data.stores) ? data.stores : [];
  const matchedTop12Set = new Set(stores.map(s => s.platformId).filter(Boolean));
  const missingTop12Platforms = TOP_12_PLATFORMS.filter(p => !matchedTop12Set.has(p.id));
  const top12MatchedCount = TOP_12_PLATFORMS.length - missingTop12Platforms.length;
  const totalPlatforms = TOP_12_PLATFORMS.length;
  const inStockCount = stores.filter(s => s.inStock !== false).length;
  const outOfStockCount = Math.max(0, stores.length - inStockCount);

  const validPrices = stores.map(s => s.price).filter(p => Number.isFinite(p) && p > 0);
  const lowestPrice = data.lowestPrice ?? (validPrices.length > 0 ? Math.min(...validPrices) : null);
  const highestPrice = data.highestPrice ?? (validPrices.length > 0 ? Math.max(...validPrices) : lowestPrice);
  const avgPrice = data.avgPrice ?? (validPrices.length > 0 ? Math.round(validPrices.reduce((a, b) => a + b, 0) / validPrices.length) : lowestPrice);
  const maxSavings = (lowestPrice != null && highestPrice != null && highestPrice > lowestPrice)
    ? (highestPrice - lowestPrice)
    : 0;
  const maxSavingsPct = (maxSavings > 0 && highestPrice > 0)
    ? Math.round((maxSavings / highestPrice) * 100)
    : 0;

  // Dynamic Product JSON-LD (strictly real verified offers & prices; omit aggregateRating if absent)
  try {
    const existingLd = document.getElementById('haggleProductJsonLd');
    if (existingLd) existingLd.remove();
    if (title && (lowestPrice != null || stores.length > 0)) {
      const ld = {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name: title,
        ...(brand && brand !== 'Other / Unknown' ? { brand: { '@type': 'Brand', name: brand } } : {}),
        ...(activeImage ? { image: activeImage } : {}),
        ...(data.rating != null && data.reviewsCount != null && Number(data.reviewsCount) > 0
          ? {
              aggregateRating: {
                '@type': 'AggregateRating',
                ratingValue: Number(Number(data.rating).toFixed(1)),
                reviewCount: Math.floor(Number(data.reviewsCount))
              }
            }
          : {})
      };
      const pricedStores = stores.filter(s => Number.isFinite(Number(s.price)) && Number(s.price) > 0);
      if (pricedStores.length > 1) {
        ld.offers = {
          '@type': 'AggregateOffer',
          priceCurrency: 'INR',
          lowPrice: Number(lowestPrice),
          highPrice: Number(highestPrice),
          offerCount: pricedStores.length
        };
      } else if (pricedStores.length === 1) {
        ld.offers = {
          '@type': 'Offer',
          priceCurrency: 'INR',
          price: Number(pricedStores[0].price),
          availability: pricedStores[0].inStock === false
            ? 'https://schema.org/OutOfStock'
            : 'https://schema.org/InStock',
          ...(pricedStores[0].buyUrl ? { url: pricedStores[0].buyUrl } : {})
        };
      }
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.id = 'haggleProductJsonLd';
      script.textContent = JSON.stringify(ld);
      document.head.appendChild(script);
    }
  } catch {}

  // Update dynamic meta description & OG tags with verified product info
  try {
    const desc = lowestPrice != null
      ? `Compare live prices for ${title} starting at ${formatPrice(lowestPrice)} across ${stores.length || 1} verified Indian store${stores.length === 1 ? '' : 's'} on Haggle.`
      : `Compare live offers and observed price history for ${title} across 12 Indian stores on Haggle.`;
    const setMeta = (sel, val) => { const el = document.querySelector(sel); if (el) el.setAttribute('content', val); };
    setMeta('meta[name="description"]', desc);
    setMeta('meta[property="og:title"]', `${title} — Compare Prices | Haggle`);
    setMeta('meta[property="og:description"]', desc);
    setMeta('meta[name="twitter:title"]', `${title} — Compare Prices | Haggle`);
    setMeta('meta[name="twitter:description"]', desc);
  } catch {}

  // Record in Recently Viewed (localStorage)
  recordRecentlyViewed({
    id: productId,
    title,
    brand,
    price: lowestPrice,
    store: stores[0]?.store || '',
    image: activeImage,
    url: window.location.hash || `#/product/${encodeURIComponent(productId)}`
  });

  // Determine top rated store
  let topRatedStore = null;
  let maxRating = -1;
  for (const s of stores) {
    if (s.rating && Number(s.rating) > maxRating) {
      maxRating = Number(s.rating);
      topRatedStore = s.store;
    }
  }

  const isSavedInWishlist = await Wishlist.has(productId);
  const alertsList = await PriceAlerts.getAlerts();
  const existingAlert = alertsList.find(a => String(a.productId || a.id) === String(productId));

  // Lowest store (powers the primary "Buy on X" button)
  const lowestStoreObj = stores.find(s => Number(s.price) === Number(lowestPrice)) || stores[0] || null;
  const lowestStoreBuyUrl = lowestStoreObj ? resolveStoreBuyUrl(lowestStoreObj, title) : '';

  // Price verdict vs recorded history & average (real numbers only)
  const verdict = computePriceVerdict({
    lowestPrice,
    avgPrice,
    highestPrice,
    priceHistory: data.priceHistory
  });
  const verdictClass = `v4-pd-verdict-pill tier-${verdict.tier}`;
  const verdictHtml = `<span class="v4-pd-verdict ${escapeHtml(verdict.tier)}" aria-hidden="true">${escapeHtml(verdict.icon)}</span><span>${escapeHtml(verdict.label)}</span>`;
  const compareSentence = verdict.sentence
    ? `${verdict.sentence}${verdict.effectiveAvg ? ` (Avg: ${formatPrice(verdict.effectiveAvg)})` : ''}`
    : '';
  const statsItems = [];
  if (verdict.pctBelowHigh > 0 && verdict.maxRecorded) {
    statsItems.push(`<span class="v4-pd-stat good">▼ ${verdict.pctBelowHigh}% below highest (${formatPrice(verdict.maxRecorded)})</span>`);
  }
  if (verdict.awayFromAtl > 0 && verdict.minRecorded) {
    statsItems.push(`<span class="v4-pd-stat watch">${formatPrice(verdict.awayFromAtl)} above all-time low (${formatPrice(verdict.minRecorded)})</span>`);
  } else if (verdict.isAllTimeLow && verdict.historyCount >= 2) {
    statsItems.push(`<span class="v4-pd-stat atl">Lowest in ${verdict.historyCount} recorded checks</span>`);
  }
  const priceStatsHtml = statsItems.length > 0
    ? `<div class="v4-pd-stats-row">${statsItems.join('')}</div>`
    : '';

  // Helper to build sorted price table rows HTML
  const buildStoreRowsHtml = (list) => list.map(store => {
    const isLowest = store.price != null && store.price === lowestPrice;
    const isTopRated = store.store === topRatedStore && maxRating >= 4.0;
    const buyUrl = resolveStoreBuyUrl(store, title);
    const trackedBuyUrl = buildAffiliateGoUrl(buyUrl, store?.platformId || '') || buyUrl;
    const isOutOfStock = store.inStock === false;

    let badgeHtml = '';
    if (isLowest) {
      badgeHtml += `<span class="store-badge-pill lowest">BEST PRICE</span>`;
    }
    if (isTopRated && !isLowest) {
      badgeHtml += `<span class="store-badge-pill toprated">${ICONS.topRated}Top Rated</span>`;
    }

    const hasPrice = store.price != null && Number.isFinite(Number(store.price)) && Number(store.price) > 0;
    const actionLabel = hasPrice ? `Buy at ${escapeHtml(store.store)}` : `Check on ${escapeHtml(store.store)}`;
    const buyButton = `<a href="${escapeHtml(trackedBuyUrl)}" target="_blank" rel="noopener sponsored" class="buy-btn" title="${isOutOfStock ? `Visit ${escapeHtml(store.store)} (currently out of stock)` : actionLabel}">
           <span>${actionLabel}</span>
           ${ICONS.arrowBuy}
         </a>`;

    const stockLabel = isOutOfStock
      ? '<span class="v4-stock oos">○ Out</span>'
      : '<span class="v4-stock in">✓ In stock</span>';

    return `
      <tr class="store-price-row ${isLowest ? 'highlight-row' : ''} ${isOutOfStock ? 'out-of-stock-row' : ''}">
        <td class="store-col">
          <div class="store-identity">
            <span class="platform-dot" style="background-color: ${escapeHtml(store.badgeColor || '#0F52BA')};"></span>
            <span class="store-name">${escapeHtml(store.store)}</span>
            ${badgeHtml}
          </div>
        </td>
        <td class="price-col">
          <div class="store-price-val ${isLowest ? 'is-best' : ''}">${hasPrice ? formatPrice(store.price) : 'Check price'}</div>
        </td>
        <td class="delivery-col"><span class="v4-delivery">${escapeHtml(store.delivery || 'As per platform')}</span></td>
        <td class="stock-col">${stockLabel}</td>
        <td class="action-col">
          ${buyButton}
        </td>
      </tr>
    `;
  }).join('');

  const missingTop12Html = missingTop12Platforms.length > 0
    ? `
      <div class="top12-coverage-box" aria-label="Check remaining Top 12 platforms">
        <div class="top12-coverage-head">
          <span class="top12-coverage-title">Check availability on other Top 12 platforms</span>
          <span class="top12-coverage-meta">${top12MatchedCount} of ${totalPlatforms} matched live</span>
        </div>
        <div class="top12-coverage-grid">
          ${missingTop12Platforms.map(p => {
            const urlFn = PLATFORM_SEARCH_URLS[p.id];
            const rawSearchUrl = urlFn ? urlFn(title) : '';
            const searchUrl = rawSearchUrl ? (buildAffiliateGoUrl(rawSearchUrl, p.id) || rawSearchUrl) : '#';
            return `
              <a href="${escapeHtml(searchUrl)}" target="_blank" rel="noopener sponsored" class="top12-check-link">
                <span class="platform-dot" style="background-color: ${escapeHtml(p.badgeColor)};"></span>
                <span class="top12-check-name">${escapeHtml(p.name)}</span>
                <span class="top12-check-action">Search ↗</span>
              </a>
            `;
          }).join('')}
        </div>
      </div>
    `
    : '';

  // Build Price Table rows (all platforms with active Buy button regardless of stock)
  let priceTableHtml = '';
  if (stores.length === 0) {
    priceTableHtml = `
      <div class="no-offers-alert">
        <span class="alert-icon">${ICONS.info}</span>
        <div class="alert-text">
          <strong>Currently not available on any platform</strong>
          <p>No verified direct product links match the approved Indian platforms right now.</p>
        </div>
      </div>
    `;
  } else {
    priceTableHtml = `
      <div class="store-sort-bar" role="group" aria-label="Sort store offers">
        <button type="button" class="store-sort-pill active" data-store-sort="price_asc">Lowest Price</button>
        <button type="button" class="store-sort-pill" data-store-sort="price_desc">Highest Price</button>
        <button type="button" class="store-sort-pill" data-store-sort="in_stock">In Stock First</button>
        <button type="button" class="store-sort-pill" data-store-sort="name_asc">Platform A–Z</button>
        <span class="store-stock-summary">${inStockCount} in stock · ${outOfStockCount} out</span>
      </div>
      <div class="price-table-wrapper">
        <table class="price-table" aria-label="Prices across available stores">
          <thead>
            <tr>
              <th scope="col">Platform</th>
              <th scope="col">Price</th>
              <th scope="col">Delivery</th>
              <th scope="col">Stock</th>
              <th scope="col">Buy</th>
            </tr>
          </thead>
          <tbody id="storePriceTableBody">
            ${buildStoreRowsHtml(stores)}
          </tbody>
        </table>
      </div>
    `;
  }

  // Thumbnails HTML
  const thumbsHtml = thumbnails.length > 1
    ? thumbnails.map((img, i) => `
        <button type="button" class="gallery-thumb-btn ${i === 0 ? 'active' : ''}" data-src="${escapeHtml(img)}" aria-label="View photo ${i + 1}">
          <img src="${escapeHtml(proxyImg(img))}" alt="" class="thumb-img" ${IMG_PERF_ATTRS} width="60" height="60" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />
        </button>
      `).join('')
    : '';

  // Calculate default price alert value
  const initialAlertVal = existingAlert?.targetPrice
    ? formatPrice(existingAlert.targetPrice)
    : (lowestPrice ? formatPrice(Math.round(lowestPrice * 0.9)) : '');

  container.innerHTML = `
    <div class="product-page product-cockpit-layout">
      <!-- Back link (demo style) -->
      <nav class="v4-pd-back" aria-label="Breadcrumb">
        <a href="#/search/${encodeURIComponent(brand)}" class="v4-back-link">← Back to ${escapeHtml(brand)}</a>
      </nav>

      <!-- Main Showcase Grid -->
      <div class="product-main-grid">
        <!-- Left: Image Gallery & Price Alert Command Box -->
        <div class="product-gallery-panel">
          <div class="main-image-viewport">
            ${activeImage
              ? `<img id="mainProductPhoto" src="${escapeHtml(proxyImg(activeImage))}" alt="${escapeHtml(title)}" class="main-product-photo" ${IMG_PERF_ATTRS} onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />`
              : PRODUCT_NO_IMG_HTML}
            <button type="button" id="toggleWishlistBtn" class="product-wishlist-btn ${isSavedInWishlist ? 'saved' : ''}" aria-label="Save to Wishlist" title="Save to Wishlist">
              <span class="heart-icon">${ICONS.heart(isSavedInWishlist)}</span>
            </button>
          </div>
          ${thumbsHtml ? `<div class="gallery-thumbs-row">${thumbsHtml}</div>` : ''}

          <!-- Quick Action Wishlist Pill -->
          <div class="gallery-action-box">
            <button type="button" id="addToWishlistActionBtn" class="wishlist-action-btn ${isSavedInWishlist ? 'saved' : ''}">
              <span class="wishlist-action-icon">${ICONS.heart(isSavedInWishlist)}</span>
              <span class="wishlist-action-text">${isSavedInWishlist ? 'Saved in Your Wishlist' : 'Add to Wishlist'}</span>
            </button>
          </div>

          <!-- About this listing (demo style) -->
          <div class="v4-pd-about">
            <h3>About this listing</h3>
            <p>This product was matched from live listings across ${stores.length || 1} verified store${stores.length === 1 ? '' : 's'} (checked against ${totalPlatforms} supported Indian platforms). Full details, variants and the current price are on the store pages — use the buttons below to open them directly.</p>
          </div>

          <!-- Set Price Alert Card (Compact on Left) -->
          <div class="product-alert-card compact-alert-card">
            <div class="alert-card-header">
              <span class="alert-bell-icon" aria-hidden="true">${ICONS.bell}</span>
              <div>
                <h3 class="alert-card-title">Set Price Drop Alert</h3>
                <p class="alert-card-desc">Tracks Indian stores 24/7. Get alerted when price hits target.</p>
              </div>
            </div>
            <form id="priceAlertForm" class="price-alert-form">
              ${lowestPrice ? `
              <div class="alert-preset-row" role="group" aria-label="Quick percentage drop alerts">
                <span class="alert-preset-label">Notify on drop:</span>
                ${DROP_PRESETS.map(pct => {
                  const presetTarget = computeDropTargetPrice(lowestPrice, pct);
                  const isActivePreset = existingAlert?.alertMode === 'percent' && Number(existingAlert?.dropPercent) === pct;
                  return `<button type="button" class="alert-preset-btn ${isActivePreset ? 'active' : ''}" data-drop-pct="${pct}" title="Target ${formatPrice(presetTarget)}">-${pct}%</button>`;
                }).join('')}
              </div>` : ''}
              <div class="alert-input-wrap">
                <span class="currency-prefix">\u20B9</span>
                <input
                  type="text"
                  inputmode="numeric"
                  id="targetPriceInput"
                  class="target-price-input"
                  placeholder="e.g. ${lowestPrice ? formatPrice(Math.round(lowestPrice * 0.9)) : '₹70,000'}"
                  value="${escapeHtml(initialAlertVal)}"
                  required
                  aria-label="Target price in rupees"
                />
                <button type="submit" id="setAlertBtn" class="set-alert-submit-btn">
                  <span>${existingAlert ? 'Update' : 'Set Alert'}</span>
                </button>
              </div>
              <div id="alertModeHint" class="alert-mode-hint">${existingAlert?.alertMode === 'percent' && existingAlert?.dropPercent ? `Active: notify at -${Number(existingAlert.dropPercent)}% (${formatPrice(existingAlert.targetPrice)})` : (lowestPrice ? 'Pick a % drop above or enter an exact target price.' : '')}</div>
              <div id="alertFeedbackMsg" class="alert-feedback-msg" style="display: none;"></div>
            </form>
          </div>
        </div>

        <!-- Right: Demo info panel -->
        <div class="product-info-panel">
          <div class="v4-pd-info">
            <div class="v4-pd-meta">
              <span class="v4-pd-brandname">${escapeHtml(brand)}</span>
            </div>
            <h1 class="v4-pd-title">${escapeHtml(title)}</h1>
            ${(data.rating != null) ? `
            <div class="product-rating-badge">
              <span class="rating-stars">${ICONS.starBadge}${Number(data.rating).toFixed(1)}</span>
              ${data.reviewsCount != null && Number(data.reviewsCount) > 0 ? `<span class="reviews-count">(${Number(data.reviewsCount).toLocaleString('en-IN')})</span>` : ''}
            </div>` : ''}

            <div class="${verdictClass}">${verdictHtml}</div>

            <div class="v4-pd-price-block">
              <span class="v4-pd-bestlabel">BEST PRICE ACROSS ${stores.length || totalPlatforms} STORES</span>
              <span class="v4-pd-price">${lowestPrice != null ? formatPrice(lowestPrice) : 'See price'}</span>
              ${compareSentence ? `<span class="v4-pd-compare">${escapeHtml(compareSentence)}</span>` : ''}
              ${priceStatsHtml}
              ${maxSavings > 0 ? `
              <div class="deal-savings-banner">
                <span>Save up to <strong>${formatPrice(maxSavings)}</strong> (${maxSavingsPct}%) by choosing the lowest platform vs highest (${formatPrice(highestPrice)})</span>
              </div>` : ''}
            </div>

            <div class="v4-pd-actions">
              ${lowestStoreObj ? `
              <a id="v4BuyNowBtn" class="v4-buy-btn" href="${escapeHtml(buildAffiliateGoUrl(lowestStoreBuyUrl, lowestStoreObj.platformId || '') || lowestStoreBuyUrl)}" target="_blank" rel="noopener sponsored">
                <span>Buy on ${escapeHtml(lowestStoreObj.store)}</span>
                <span aria-hidden="true">↗</span>
              </a>` : ''}
              <button type="button" id="v4WishBtn" class="v4-ghost-btn ${isSavedInWishlist ? 'active' : ''}">
                ${ICONS.heart(isSavedInWishlist)}<span>Wishlist</span>
              </button>
              <button type="button" id="v4AlertBtn" class="v4-ghost-btn">
                ${ICONS.bell}<span>Price alert</span>
              </button>
              <button type="button" id="v4ShareBtn" class="v4-ghost-btn" title="Share this product comparison">
                <span aria-hidden="true">↗</span><span>Share</span>
              </button>
              <button type="button" id="v4AskAiBtn" class="v4-ghost-btn v4-ai-btn" title="Ask Haggle Assistant about this product">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                <span>Ask Assistant</span>
              </button>
            </div>
            <div id="shareFeedbackMsg" class="share-feedback-msg" style="display:none;"></div>
          </div>

          <!-- Price Table Section -->
          <div class="store-comparison-section">
            <div class="section-title-bar">
              <h2>All store offers</h2>
              <span class="section-subtitle">${top12MatchedCount} of ${totalPlatforms} top platforms · ${stores.length} store${stores.length === 1 ? '' : 's'}</span>
            </div>
            ${priceTableHtml}
            ${missingTop12Html}
          </div>

          <!-- Simple Price History Graph Trigger Button -->
          <div class="price-history-trigger-wrap">
            <button type="button" id="openPriceHistoryBtn" class="price-history-trigger-btn" aria-haspopup="dialog" aria-controls="priceHistoryModalBackdrop">
              <span class="ph-trigger-left">
                <span class="ph-trigger-icon" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>
                </span>
                <span class="ph-trigger-text">
                  <strong>Price History Graph</strong>
                  <small>Open glass dashboard · ${lowestPrice != null ? `${formatPrice(lowestPrice)} low` : 'Live price trends'}</small>
                </span>
              </span>
              <span class="ph-trigger-arrow" aria-hidden="true">↗</span>
            </button>
          </div>

          <!-- Similar & Recommended Products -->
          <section id="recommendedProductsSection" class="recommended-section" style="display:none;" aria-label="Recommended similar products">
            <div class="recommended-header">
              <h2>Similar &amp; Recommended Products</h2>
              <a href="#/search/${encodeURIComponent(brand && brand !== 'Other / Unknown' ? brand : title.split(/\s+/).slice(0, 2).join(' '))}" class="recommended-more-link">Explore more →</a>
            </div>
            <div id="recommendedGrid" class="search-results-grid recommended-grid"></div>
          </section>

          <!-- Recently Viewed Strip -->
          <section id="productRecentlyViewed" class="rv-host" style="display:none;" aria-label="Recently viewed products"></section>
        </div>
      </div>
    </div>

    <!-- Glassmorphism Price History Dashboard Modal (Reference Bento Glass Design) -->
    <div id="priceHistoryModalBackdrop" class="ph-glass-backdrop" style="display:none;" role="dialog" aria-modal="true" aria-labelledby="phGlassTitle">
      <div class="ph-glass-dashboard">
        <!-- Top corner Back button + title + timeframe pills -->
        <div class="ph-glass-topbar">
          <button type="button" id="closePriceHistoryBtn" class="ph-glass-back-btn" aria-label="Back to product">
            <span aria-hidden="true">←</span>
            <span>Back</span>
          </button>
          <div class="ph-glass-title-wrap">
            <h2 id="phGlassTitle">${escapeHtml(title)}</h2>
            <p class="ph-glass-subtitle">Price History · Real observed prices</p>
          </div>
          <div class="ph-glass-pill-bar">
            <div class="days-toggle-group ph-glass-days" role="group" aria-label="Historical time window">
              <button type="button" class="days-btn ${selectedDays === 30 ? 'active' : ''}" data-days="30">30D</button>
              <button type="button" class="days-btn ${selectedDays === 90 ? 'active' : ''}" data-days="90">90D</button>
              <button type="button" class="days-btn ${selectedDays === 180 ? 'active' : ''}" data-days="180">180D</button>
              <button type="button" class="days-btn ${selectedDays === 365 ? 'active' : ''}" data-days="365">1Y</button>
            </div>
          </div>
        </div>

        <!-- Bento Glass Grid matching reference -->
        <div class="ph-bento-grid">
          <!-- Left Tall Card: Main Price History Graph -->
          <div class="ph-bento-card ph-bento-main">
            <div class="ph-card-head">
              <span class="ph-card-title">Price History Trend</span>
            </div>
            <div id="priceChartContainer" class="chart-svg-container ph-glass-chart-container">
              <!-- Rendered when glass dashboard opens -->
            </div>
            <div class="ph-bar-footer">
              ${stores.slice(0, 3).map(s => `
                <div class="ph-legend-row">
                  <span class="ph-legend-sq" style="background:${escapeHtml(s.badgeColor || '#0F52BA')};"></span>
                  <span class="ph-legend-name">${escapeHtml(s.store)}</span>
                  <span class="ph-legend-price">${formatPrice(s.price)}</span>
                </div>
              `).join('')}
            </div>
          </div>

          <!-- Center Column: Stacked Hero Price + Store Snapshot -->
          <div class="ph-bento-col">
            <div class="ph-bento-card ph-bento-hero">
              <div class="ph-hero-value">${lowestPrice != null ? formatPrice(lowestPrice) : '—'}</div>
              <div class="ph-hero-label">${verdict.isAllTimeLow ? 'All-Time Low Price' : 'Lowest Observed Price'}</div>
              ${verdict.isAllTimeLow
                ? `<div class="ph-hero-delta atl">All-time low across ${verdict.historyCount} checks</div>`
                : (avgPrice && lowestPrice && lowestPrice < avgPrice)
                  ? `<div class="ph-hero-delta good">▼ ${Math.round(((avgPrice - lowestPrice) / avgPrice) * 100)}% below avg</div>`
                  : (verdict.pctAboveAvg > 0)
                    ? `<div class="ph-hero-delta high">▲ ${verdict.pctAboveAvg}% above avg</div>`
                    : `<div class="ph-hero-delta neutral">● Tracked across ${stores.length} store${stores.length === 1 ? '' : 's'}</div>`}
              <div class="ph-progress-track" title="Position between lowest and highest price">
                <div class="ph-progress-fill" style="width:${(lowestPrice && highestPrice && highestPrice > lowestPrice) ? Math.max(12, Math.min(100, Math.round((lowestPrice / highestPrice) * 100))) : 100}%;"></div>
              </div>
            </div>

            <div class="ph-bento-card ph-bento-list">
              <div class="ph-card-title">Top Platform Offers</div>
              <div class="ph-mini-list">
                ${stores.slice(0, 3).map(s => `
                  <div class="ph-mini-row">
                    <span class="ph-mini-sq" style="background:${escapeHtml(s.badgeColor || '#0F52BA')};"></span>
                    <span class="ph-mini-name">${escapeHtml(s.store)}</span>
                    <span class="ph-mini-val">${formatPrice(s.price)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          </div>

          <!-- Right Column: Avg/High Metrics + Stock Donut -->
          <div class="ph-bento-col">
            <div class="ph-bento-card ph-bento-range">
              <div class="ph-card-title">Price Spread</div>
              <div class="ph-range-pair">
                <div>
                  <span class="ph-range-lbl">Average</span>
                  <div class="ph-range-val">${formatPrice(avgPrice)}</div>
                </div>
                <div>
                  <span class="ph-range-lbl">Highest</span>
                  <div class="ph-range-val high">${formatPrice(highestPrice)}</div>
                </div>
              </div>
              <div class="ph-spread-bar">
                <span class="ph-spread-dot low"></span>
                <span class="ph-spread-line"></span>
                <span class="ph-spread-dot high"></span>
              </div>
              <div class="ph-spread-note">${maxSavings > 0 ? `Save up to ${formatPrice(maxSavings)} (${maxSavingsPct}%)` : 'Single price observed'}</div>
            </div>

            <div class="ph-bento-card ph-bento-donut-card">
              <div class="ph-donut-legend">
                <div class="ph-card-title">Availability</div>
                <div class="ph-donut-item"><span class="ph-mini-sq" style="background:#047857;"></span><span>In Stock: <strong>${inStockCount}</strong></span></div>
                <div class="ph-donut-item"><span class="ph-mini-sq" style="background:#CBD5E1;"></span><span>Out: <strong>${outOfStockCount}</strong></span></div>
                <div class="ph-donut-item"><span class="ph-mini-sq" style="background:#0F52BA;"></span><span>Total: <strong>${stores.length}</strong></span></div>
              </div>
              ${(() => {
                const total = Math.max(1, stores.length);
                const r = 34;
                const circ = 2 * Math.PI * r;
                const inDash = (inStockCount / total) * circ;
                return `
                  <svg class="ph-donut-svg" viewBox="0 0 90 90" aria-label="Platform stock distribution">
                    <circle cx="45" cy="45" r="${r}" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="14"/>
                    <circle cx="45" cy="45" r="${r}" fill="none" stroke="#047857" stroke-width="14" stroke-dasharray="${inDash.toFixed(1)} ${circ.toFixed(1)}" transform="rotate(-90 45 45)" stroke-linecap="butt"/>
                  </svg>
                `;
              })()}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  // Render Recently Viewed (excluding current item)
  renderRecentlyViewedStrip(container.querySelector('#productRecentlyViewed'), { excludeId: productId });

  // Interactive Store Table Sorting
  const storeTableBody = container.querySelector('#storePriceTableBody');
  container.querySelectorAll('[data-store-sort]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!storeTableBody) return;
      container.querySelectorAll('[data-store-sort]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const mode = btn.getAttribute('data-store-sort');
      const sorted = [...stores];
      if (mode === 'price_asc') {
        sorted.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
      } else if (mode === 'price_desc') {
        sorted.sort((a, b) => (b.price ?? -Infinity) - (a.price ?? -Infinity));
      } else if (mode === 'in_stock') {
        sorted.sort((a, b) => {
          const sa = a.inStock === false ? 1 : 0;
          const sb = b.inStock === false ? 1 : 0;
          if (sa !== sb) return sa - sb;
          return (a.price ?? Infinity) - (b.price ?? Infinity);
        });
      } else if (mode === 'name_asc') {
        sorted.sort((a, b) => String(a.store || '').localeCompare(String(b.store || '')));
      }
      storeTableBody.innerHTML = buildStoreRowsHtml(sorted);
    });
  });

  // Share Deal button (native share on mobile, clipboard copy on desktop)
  const shareBtn = container.querySelector('#v4ShareBtn');
  const shareMsg = container.querySelector('#shareFeedbackMsg');
  shareBtn?.addEventListener('click', async () => {
    const shareUrl = window.location.href;
    const shareText = lowestPrice != null
      ? `Check out ${title} — lowest price ${formatPrice(lowestPrice)} across ${stores.length} platforms on Haggle`
      : `Compare prices for ${title} across ${stores.length} platforms on Haggle`;
    try {
      if (navigator.share) {
        await navigator.share({ title, text: shareText, url: shareUrl });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        if (shareMsg) {
          shareMsg.textContent = '✓ Product comparison link copied to clipboard!';
          shareMsg.style.display = 'block';
          setTimeout(() => { shareMsg.style.display = 'none'; }, 2800);
        }
      }
    } catch {
      // User dismissed share dialog or clipboard unavailable
    }
  });

  // Ask Haggle AI button — opens assistant and submits contextual question
  const askAiBtn = container.querySelector('#v4AskAiBtn');
  askAiBtn?.addEventListener('click', () => {
    const fab = document.querySelector('button[aria-label="Open Haggle Assistant"]');
    const panel = document.querySelector('.chat-panel');
    if (fab && panel && !panel.classList.contains('open')) {
      fab.click();
    }
    setTimeout(() => {
      const input = document.querySelector('#chatInput');
      const sendBtn = document.querySelector('#chatSendBtn');
      if (input && sendBtn) {
        const prompt = lowestPrice != null
          ? `Is ${title} a good buy at ${formatPrice(lowestPrice)}?`
          : `Tell me about ${title} and its prices`;
        input.value = prompt;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        sendBtn.click();
      }
    }, 180);
  });

  // Initial Chart Render
  const chartContainer = container.querySelector('#priceChartContainer');
  if (chartContainer) {
    renderChartJsOrSvg(chartContainer, data.priceHistory, selectedDays, stores, lowestPrice, highestPrice);
  }

  // Gallery Thumbnail Click Handler
  const mainPhoto = container.querySelector('#mainProductPhoto');
  container.querySelectorAll('.gallery-thumb-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.gallery-thumb-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const src = btn.getAttribute('data-src');
      if (mainPhoto && src) mainPhoto.src = proxyImg(src);
    });
  });

  // Wishlist Toggle Function
  const updateWishlistUI = (isSaved) => {
    const heartBtn = container.querySelector('#toggleWishlistBtn');
    const actionBtn = container.querySelector('#addToWishlistActionBtn');
    const v4Btn = container.querySelector('#v4WishBtn');
    if (heartBtn) {
      heartBtn.classList.toggle('saved', isSaved);
      const icon = heartBtn.querySelector('.heart-icon');
      if (icon) icon.innerHTML = ICONS.heart(isSaved);
    }
    if (actionBtn) {
      actionBtn.classList.toggle('saved', isSaved);
      const icon = actionBtn.querySelector('.wishlist-action-icon');
      const text = actionBtn.querySelector('.wishlist-action-text');
      if (icon) icon.innerHTML = ICONS.heart(isSaved);
      if (text) text.textContent = isSaved ? 'Saved in Your Wishlist' : 'Add to Wishlist';
    }
    if (v4Btn) {
      v4Btn.classList.toggle('active', isSaved);
      v4Btn.innerHTML = `${ICONS.heart(isSaved)}<span>${isSaved ? 'Wishlisted' : 'Wishlist'}</span>`;
    }
  };

  const handleToggleWishlist = async () => {
    const isCurrentlySaved = await Wishlist.has(productId);
    if (isCurrentlySaved) {
      await Wishlist.remove(productId);
      updateWishlistUI(false);
    } else {
      await Wishlist.add({
        id: productId,
        productId,
        name: title,
        price: lowestPrice,
        addedPrice: lowestPrice,
        store: stores[0]?.store || brand,
        image: activeImage,
        buyUrl: stores[0]?.buyUrl || ''
      });
      updateWishlistUI(true);
    }
  };

  container.querySelector('#toggleWishlistBtn')?.addEventListener('click', handleToggleWishlist);
  container.querySelector('#addToWishlistActionBtn')?.addEventListener('click', handleToggleWishlist);
  container.querySelector('#v4WishBtn')?.addEventListener('click', handleToggleWishlist);

  // Price alert button scrolls to the alert card and focuses the input
  container.querySelector('#v4AlertBtn')?.addEventListener('click', () => {
    const alertCard = container.querySelector('.product-alert-card');
    if (alertCard) {
      alertCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => container.querySelector('#targetPriceInput')?.focus({ preventScroll: true }), 350);
    }
  });

  // Price Alert Form Submit Handler & Formatting (supports fixed target + % drop presets)
  const alertForm = container.querySelector('#priceAlertForm');
  const targetPriceInput = container.querySelector('#targetPriceInput');
  const alertFeedback = container.querySelector('#alertFeedbackMsg');
  const setAlertBtn = container.querySelector('#setAlertBtn');
  const alertModeHint = container.querySelector('#alertModeHint');
  const presetBtns = Array.from(container.querySelectorAll('.alert-preset-btn'));
  let selectedDropPercent = (existingAlert?.alertMode === 'percent' && existingAlert?.dropPercent)
    ? Number(existingAlert.dropPercent)
    : null;

  const updatePresetUi = (pct) => {
    presetBtns.forEach(btn => {
      const bPct = Number(btn.getAttribute('data-drop-pct'));
      btn.classList.toggle('active', pct !== null && bPct === pct);
    });
  };

  presetBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const pct = Number(btn.getAttribute('data-drop-pct'));
      const computed = computeDropTargetPrice(lowestPrice, pct);
      if (!computed) return;
      selectedDropPercent = pct;
      updatePresetUi(pct);
      if (targetPriceInput) targetPriceInput.value = formatPrice(computed);
      if (alertModeHint) {
        alertModeHint.textContent = `Drops ${pct}% from ${formatPrice(lowestPrice)} → ${formatPrice(computed)}`;
      }
    });
  });

  targetPriceInput?.addEventListener('focus', () => {
    const digits = targetPriceInput.value.replace(/[^0-9]/g, '');
    if (digits) targetPriceInput.value = digits;
  });

  targetPriceInput?.addEventListener('input', () => {
    // Manual typing switches back to exact target mode
    if (selectedDropPercent !== null) {
      selectedDropPercent = null;
      updatePresetUi(null);
      if (alertModeHint) {
        alertModeHint.textContent = 'Custom target price mode.';
      }
    }
  });

  targetPriceInput?.addEventListener('blur', () => {
    const digits = targetPriceInput.value.replace(/[^0-9]/g, '');
    if (digits && Number(digits) > 0) {
      targetPriceInput.value = formatPrice(Number(digits));
    }
  });

  alertForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawVal = targetPriceInput?.value.replace(/[^0-9]/g, '');
    const targetPrice = parseFloat(rawVal);
    if (!targetPrice || targetPrice <= 0) {
      if (alertFeedback) {
        alertFeedback.textContent = 'Please enter a valid target price.';
        alertFeedback.className = 'alert-feedback-msg error';
        alertFeedback.style.display = 'block';
      }
      return;
    }

    if (setAlertBtn) setAlertBtn.disabled = true;

    try {
      const payload = {
        productId,
        name: title,
        currentPrice: lowestPrice,
        baselinePrice: lowestPrice,
        targetPrice,
        alertMode: selectedDropPercent ? 'percent' : 'target',
        dropPercent: selectedDropPercent || null,
        store: stores[0]?.store || brand,
        image: activeImage,
        buyUrl: stores[0]?.buyUrl || ''
      };
      await PriceAlerts.setAlert(payload);

      if (alertFeedback) {
        alertFeedback.textContent = selectedDropPercent
          ? `\u2713 Drop alert saved! We will notify you on a ${selectedDropPercent}% drop (${formatPrice(targetPrice)}).`
          : `\u2713 Price alert saved! We will notify you when price drops to ${formatPrice(targetPrice)}.`;
        alertFeedback.className = 'alert-feedback-msg success';
        alertFeedback.style.display = 'block';
      }
      if (alertModeHint && selectedDropPercent) {
        alertModeHint.textContent = `Active: notify at -${selectedDropPercent}% (${formatPrice(targetPrice)})`;
      }
      if (setAlertBtn) {
        setAlertBtn.innerHTML = '<span>Update Alert</span>';
        setAlertBtn.disabled = false;
      }
      targetPriceInput.value = formatPrice(targetPrice);
    } catch (err) {
      if (alertFeedback) {
        alertFeedback.textContent = err.message || 'Could not save alert. Please try again.';
        alertFeedback.className = 'alert-feedback-msg error';
        alertFeedback.style.display = 'block';
      }
      if (setAlertBtn) setAlertBtn.disabled = false;
    }
  });

  // Glassmorphism Price History Dashboard Modal open/close
  const phBackdrop = container.querySelector('#priceHistoryModalBackdrop');
  const openPhBtn = container.querySelector('#openPriceHistoryBtn');
  const closePhBtn = container.querySelector('#closePriceHistoryBtn');
  const closePhModal = () => {
    if (!phBackdrop) return;
    phBackdrop.classList.remove('open');
    phBackdrop.style.display = 'none';
    document.body.style.overflow = '';
    if (activePhKeyDown) {
      document.removeEventListener('keydown', activePhKeyDown);
      activePhKeyDown = null;
    }
  };
  if (activePhKeyDown) {
    document.removeEventListener('keydown', activePhKeyDown);
    activePhKeyDown = null;
  }
  const onPhKeyDown = (e) => {
    if (e.key === 'Escape' && phBackdrop && phBackdrop.style.display !== 'none') {
      closePhModal();
    }
  };
  openPhBtn?.addEventListener('click', () => {
    if (!phBackdrop) return;
    phBackdrop.style.display = 'flex';
    requestAnimationFrame(() => phBackdrop.classList.add('open'));
    document.body.style.overflow = 'hidden';
    const chartBox = container.querySelector('#priceChartContainer');
    if (chartBox) {
      renderChartJsOrSvg(chartBox, data.priceHistory, selectedDays, stores, lowestPrice, highestPrice);
    }
    if (activePhKeyDown) document.removeEventListener('keydown', activePhKeyDown);
    activePhKeyDown = onPhKeyDown;
    document.addEventListener('keydown', onPhKeyDown);
  });
  closePhBtn?.addEventListener('click', closePhModal);
  phBackdrop?.addEventListener('click', (e) => {
    if (e.target === phBackdrop) closePhModal();
  });

  // Time Window Toggle (30/90/180/365 Days)
  container.querySelectorAll('.days-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.days-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectedDays = Number(btn.getAttribute('data-days'));

      const chartBox = container.querySelector('#priceChartContainer');
      if (chartBox) {
        renderChartJsOrSvg(chartBox, data.priceHistory, selectedDays, stores, lowestPrice, highestPrice);
      }
    });
  });

  // Load Similar & Recommended Products asynchronously (non-blocking)
  const recSection = container.querySelector('#recommendedProductsSection');
  const recGrid = container.querySelector('#recommendedGrid');
  if (recSection && recGrid) {
    const recQuery = (brand && brand !== 'Other / Unknown' && brand.length >= 2)
      ? `${brand} ${title.split(/\s+/).slice(1, 3).join(' ')}`.trim()
      : title.split(/\s+/).slice(0, 3).join(' ');
    if (recQuery) {
      searchProducts(recQuery).then(res => {
        if (!document.body.contains(recGrid)) return;
        const currentLower = title.toLowerCase();
        const recs = (res?.products || [])
          .filter(p => {
            const pid = String(p.productId || p.id || '');
            const pname = String(p.name || p.title || '').toLowerCase();
            return pid !== String(productId) && pname !== currentLower;
          })
          .slice(0, 4);
        if (recs.length > 0) {
          recGrid.innerHTML = recs.map(renderProductCard).join('');
          initGlassDashboardGrid(recGrid, { products: recs });
          recSection.style.display = 'block';
        }
      }).catch(() => {});
    }
  }
}

/**
 * Generates an SVG chart with one line per store across the selected time period
 */
function generateStorePriceChartSvg(priceHistory = [], daysLimit = 90, stores = [], lowestPrice = 0, highestPrice = 0) {
  const width = 800;
  const height = 260;
  const paddingX = 60;
  const paddingY = 35;

  let filteredHistory = (priceHistory || []).filter(h => (h.daysAgo == null || h.daysAgo <= daysLimit));
  if (filteredHistory.length === 0) {
    filteredHistory = priceHistory || [];
  }

  // Group by store
  const storeGroups = new Map();
  for (const point of filteredHistory) {
    const sName = point.store || 'Retailer';
    if (!storeGroups.has(sName)) {
      storeGroups.set(sName, []);
    }
    storeGroups.get(sName).push(point);
  }

  const allPrices = filteredHistory.map(p => p.price).filter(p => Number.isFinite(p) && p > 0);
  const minP = allPrices.length > 0 ? Math.min(...allPrices) * 0.95 : 1000;
  const maxP = allPrices.length > 0 ? Math.max(...allPrices) * 1.05 : 10000;
  const priceRange = maxP - minP || 1;

  const STORE_COLORS = ['#0F52BA', '#047857', '#B45309', '#475569', '#6D28D9'];

  let storeIndex = 0;
  let pathsHtml = '';
  let legendHtml = '';

  for (const [storeName, points] of storeGroups.entries()) {
    const color = STORE_COLORS[storeIndex % STORE_COLORS.length];
    storeIndex++;

    // Sort chronologically (largest daysAgo to 0)
    points.sort((a, b) => (b.daysAgo || 0) - (a.daysAgo || 0));

    const coords = points.map((pt, i) => {
      const dayOffset = pt.daysAgo != null ? (daysLimit - pt.daysAgo) : i;
      const x = paddingX + (dayOffset / Math.max(1, daysLimit)) * (width - paddingX * 2);
      const y = height - paddingY - ((pt.price - minP) / priceRange) * (height - paddingY * 2);
      return { x, y, price: pt.price, date: pt.date || pt.displayDate, store: storeName };
    });

    if (coords.length > 0) {
      const pathD = coords.reduce((acc, c, i) => `${acc} ${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`, '');

      const circles = coords.map(c => `
        <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="${color}" stroke="#fff" stroke-width="2">
          <title>${escapeHtml(storeName)}: ${formatPrice(c.price)} (${escapeHtml(String(c.date || ''))})</title>
        </circle>
      `).join('');

      pathsHtml += `
        <path d="${pathD}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
        ${circles}
      `;

      legendHtml += `
        <span class="chart-legend-item">
          <span class="legend-color-dot" style="background-color: ${color};"></span>
          <span>${escapeHtml(storeName)}</span>
        </span>
      `;
    }
  }

  return `
    <div class="chart-svg-wrapper">
      <div class="chart-legend-row">${legendHtml}</div>
      <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" class="price-chart-svg">
        <!-- Horizontal grid lines -->
        <line x1="${paddingX}" y1="${paddingY}" x2="${width - paddingX}" y2="${paddingY}" stroke="var(--border)" stroke-dasharray="3,3" />
        <line x1="${paddingX}" y1="${height / 2}" x2="${width - paddingX}" y2="${height / 2}" stroke="var(--border)" stroke-dasharray="3,3" />
        <line x1="${paddingX}" y1="${height - paddingY}" x2="${width - paddingX}" y2="${height - paddingY}" stroke="var(--border)" />

        <!-- Price axis labels -->
        <text x="${paddingX - 10}" y="${paddingY + 4}" font-size="11" fill="var(--text-muted)" text-anchor="end">${formatPrice(maxP)}</text>
        <text x="${paddingX - 10}" y="${height / 2 + 4}" font-size="11" fill="var(--text-muted)" text-anchor="end">${formatPrice((maxP + minP) / 2)}</text>
        <text x="${paddingX - 10}" y="${height - paddingY + 4}" font-size="11" fill="var(--text-muted)" text-anchor="end">${formatPrice(minP)}</text>

        <!-- Time axis labels -->
        <text x="${paddingX}" y="${height - 10}" font-size="11" fill="var(--text-muted)">${daysLimit} Days Ago</text>
        <text x="${width - paddingX}" y="${height - 10}" font-size="11" fill="var(--text-muted)" text-anchor="end">Today</text>

        <!-- Plot paths & circles -->
        ${pathsHtml}
      </svg>
    </div>
  `;
}

/**
 * Renders Chart.js line chart or falls back gracefully to pure SVG chart
 */
export function renderChartJsOrSvg(chartContainer, priceHistory = [], daysLimit = 90, stores = [], lowestPrice = 0, highestPrice = 0) {
  if (!chartContainer) return;

  // Normalize priceHistory: support both old array format and new {hasData, trackingSince, allPoints} object
  let historyPoints = [];
  let hasRealData = false;
  let trackingSince = null;

  if (priceHistory && typeof priceHistory === 'object' && !Array.isArray(priceHistory)) {
    hasRealData = priceHistory.hasData === true;
    trackingSince = priceHistory.trackingSince || null;
    historyPoints = Array.isArray(priceHistory.allPoints) ? priceHistory.allPoints : [];
  } else if (Array.isArray(priceHistory)) {
    historyPoints = priceHistory;
    hasRealData = historyPoints.length >= 2;
  }

  // Convert dates to daysAgo and displayDate
  const now = Date.now();
  const normalizedPoints = historyPoints.map(pt => {
    const ts = pt.date ? new Date(pt.date).getTime() : now;
    const daysAgo = Math.round((now - ts) / (24 * 60 * 60 * 1000));
    return {
      ...pt,
      daysAgo: pt.daysAgo ?? daysAgo,
      displayDate: pt.date ? new Date(pt.date).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }) : 'Today'
    };
  });

  if (!hasRealData || normalizedPoints.length < 2) {
    const sinceStr = escapeHtml(trackingSince
      ? new Date(trackingSince).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
      : new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }));
    chartContainer.innerHTML = `
      <div class="chart-pending-notice" style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:200px;gap:10px;text-align:center;padding:20px;">
        ${ICONS.chartFallback}
        <p style="margin:0;font-weight:600;color:var(--text-main);">Tracking started ${sinceStr}, history will appear soon</p>
        <p style="margin:0;font-size:0.82rem;color:var(--text-muted);">Real-time price history chart will render once we collect at least 2 data points.</p>
      </div>
    `;
    return;
  }

  if (typeof window !== 'undefined' && window.Chart) {
    chartContainer.innerHTML = `
      <div class="chartjs-wrapper">
        <canvas id="priceChartCanvas"></canvas>
      </div>
    `;
    const canvas = chartContainer.querySelector('#priceChartCanvas');
    if (canvas) {
      if (currentChartInstance) {
        currentChartInstance.destroy();
        currentChartInstance = null;
      }

      const series = buildRealPriceChartSeries(normalizedPoints, daysLimit, now);
      if (series.labels.length < 2 || series.datasets.length === 0) {
        const sinceStr = escapeHtml(trackingSince
          ? new Date(trackingSince).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
          : new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }));
        chartContainer.innerHTML = `
          <div class="chart-pending-notice" style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:200px;gap:10px;text-align:center;padding:20px;">
            ${ICONS.chartFallback}
            <p style="margin:0;font-weight:600;color:var(--text-main);">Tracking started ${sinceStr}, history will appear soon</p>
            <p style="margin:0;font-size:0.82rem;color:var(--text-muted);">Real-time price history chart will render once we collect at least 2 distinct price observations.</p>
          </div>
        `;
        return;
      }

      const labels = series.labels;
      const STORE_COLORS = ['#0F52BA', '#047857', '#B45309', '#475569', '#6D28D9'];
      let colorIdx = 0;
      const datasets = series.datasets.map(ds => {
        const color = STORE_COLORS[colorIdx % STORE_COLORS.length];
        colorIdx++;
        return {
          label: ds.store,
          data: ds.data,
          borderColor: color,
          backgroundColor: color + '18',
          borderWidth: 2.5,
          tension: 0.25,
          fill: false,
          spanGaps: true,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: color
        };
      });

      try {
        currentChartInstance = new window.Chart(canvas, {
          type: 'line',
          data: { labels, datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              tooltip: {
                callbacks: {
                  label: (ctx) => ` ${ctx.dataset.label}: ${formatPrice(ctx.parsed.y)}`
                }
              },
              legend: {
                labels: {
                  boxWidth: 12,
                  font: { family: 'Plus Jakarta Sans', size: 12 }
                }
              }
            },
            scales: {
              y: {
                ticks: {
                  callback: (val) => formatPrice(val)
                },
                grid: { color: 'rgba(156, 163, 175, 0.15)' }
              },
              x: {
                grid: { display: false },
                ticks: {
                  maxTicksLimit: window.innerWidth < 600 ? 3 : 5,
                  maxRotation: 30
                }
              }
            }
          }
        });
        return;
      } catch (err) {
        console.warn('Chart.js render failed, falling back to SVG:', err);
      }
    }
  }

  // Fallback to pure SVG chart
  chartContainer.innerHTML = generateStorePriceChartSvg(normalizedPoints, daysLimit, stores, lowestPrice, highestPrice);
}
