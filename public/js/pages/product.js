import { productAttributes, attributeKeywords } from '../product-attributes.js';
/**
 * public/js/pages/product.js — Dedicated Product Comparison & Intelligence Page (#/product/<id>)
 *
 * Clean, honest, ad-free comparison experience:
 * 1. Sticky gallery photo + thumbnail strip + Wishlist & Share controls.
 * 2. Primary price decision block with real MRP / cross-store savings & high-contrast Buy CTA.
 * 3. Deduplicated Compare Prices table (every store once, explicit "% cheaper" vs highest).
 * 4. Transparent Deal Meter & itemized Score Breakup from real observed data (never fake AI scores).
 * 5. Inline Price History Chart (7D / 30D / 90D / 180D / 1Y) + optional expanded glass dashboard.
 * 6. Real Key Features, Product Summary & grouped 2-column Specifications table.
 * 7. Native accessible Buying FAQs accordion grounded strictly in real observed facts.
 * 8. Compact inline Price Drop Alert with quick -5% to -20% drop presets.
 * 9. Deduplicated Similar & Recommended products + Recently Viewed strip.
 */

import { fetchProductDetail, hasCachedProductDetail, searchProducts, buildAffiliateGoUrl } from '../api.js';
import { Wishlist } from '../wishlist.js';
import { PriceAlerts } from '../alerts.js';
import { escapeHtml, decodeEntities, renderProductCard, initGlassDashboardGrid } from '../product-card.js?v=2';
import { photoCandidates, proxyImg, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from '../img.js';
import { formatPrice } from '../config.js';
import { recordRecentlyViewed, renderRecentlyViewedStrip } from '../recently-viewed.js';
import { computePriceVerdict, computeDropTargetPrice, DROP_PRESETS } from '../price-verdict.js';
import { buildRealPriceChartSeries } from '../chart-series.js';
import {
  extractSpecsFromListing,
  dedupeAndAnnotateStores,
  computeDealBreakdown,
  buildProductFaqs
} from '../product-insights.js';
import {
  PLATFORM_PROFILES,
  filterOffersByPlatformEligibility,
  getPlatformCoverageSummary
} from '../platform-eligibility.js?v=1';

let selectedDays = 90;
let inlineChartInstance = null;
let modalChartInstance = null;
let activePhKeyDown = null;
let activeProductRenderSeq = 0;
export function cancelProductRender() {
  activeProductRenderSeq++;
}

// SVG Icons (currentColor, aria-hidden="true" for accessible themes)
const ICONS = {
  heart: (filled = false) => filled
    ? `<svg class="icon-heart filled" width="17" height="17" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`
    : `<svg class="icon-heart" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
  starBadge: `<svg class="icon-star-badge" width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" aria-hidden="true" style="display:inline-block; vertical-align:-1px; margin-right:3px;"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  topRated: `<svg class="icon-toprated" width="11" height="11" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1" aria-hidden="true" style="display:inline-block; vertical-align:-1px; margin-right:3px;"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  arrowBuy: `<span aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block; vertical-align:-1px; margin-left:3px;"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg></span>`,
  bell: `<svg class="icon-bell" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  share: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`,
  back: `<svg class="icon-back" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:inline-block; vertical-align:-2px; margin-right:6px;"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`,
  warning: `<svg class="icon-warning" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  info: `<svg class="icon-info" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,
  chartFallback: `<svg class="icon-chart-empty" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
  chevron: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`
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
  snapdeal: (q) => `https://www.snapdeal.com/search?keyword=${encodeURIComponent(q)}`,
  vijaysales: (q) => `https://www.vijaysales.com/search-listing?q=${encodeURIComponent(q)}`,
  bigbasket: (q) => `https://www.bigbasket.com/ps/?q=${encodeURIComponent(q)}`,
  vivo: (q) => `https://shop.vivo.com/in/search?keyword=${encodeURIComponent(q)}`,
  snapmint: (q) => `https://snapmint.com/search?q=${encodeURIComponent(q)}`,
  paiinternational: (q) => `https://www.paiinternational.in/search?q=${encodeURIComponent(q)}`,
  poorvika: (q) => `https://www.poorvika.com/s?q=${encodeURIComponent(q)}`,
  sangeetha: (q) => `https://www.sangeethamobiles.com/search?q=${encodeURIComponent(q)}`
};

// All 19 approved Indian platforms sourced from shared platform-eligibility.js
const ALL_PLATFORM_PROFILES = PLATFORM_PROFILES;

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

  if (pid && PLATFORM_SEARCH_URLS[pid]) return PLATFORM_SEARCH_URLS[pid](query);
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
  if (lower.includes('vijay sales') || lower.includes('vijaysales')) return PLATFORM_SEARCH_URLS.vijaysales(query);
  if (lower.includes('bigbasket') || lower.includes('big basket')) return PLATFORM_SEARCH_URLS.bigbasket(query);
  if (lower.includes('snapmint')) return PLATFORM_SEARCH_URLS.snapmint(query);
  if (lower.includes('pai international') || lower.includes('paiinternational')) return PLATFORM_SEARCH_URLS.paiinternational(query);
  if (lower.includes('poorvika')) return PLATFORM_SEARCH_URLS.poorvika(query);
  if (lower.includes('sangeetha')) return PLATFORM_SEARCH_URLS.sangeetha(query);
  if (lower === 'vivo' || lower.includes('vivo store') || lower.includes('vivo india') || lower.includes('shop.vivo')) return PLATFORM_SEARCH_URLS.vivo(query);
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
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(name)) return `https://${name}/`;
  if (/^https?:\/\//i.test(direct)) return direct;
  return `https://www.amazon.in/s?k=${encodeURIComponent(query)}`;
}

function normalizeRecKey(p) {
  return String(p?.name || p?.title || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join(' ');
}

function buildSeedProductData(productId, queryParams = {}) {
  const title = decodeEntities(String(queryParams.title || '').trim());
  if (!title) return null;

  const rawPrice = queryParams.price != null ? Number(String(queryParams.price).replace(/[^\d.]/g, '')) : NaN;
  const price = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
  const rawRating = queryParams.rating != null ? Number(queryParams.rating) : NaN;
  const rating = Number.isFinite(rawRating) && rawRating > 0 && rawRating <= 5 ? rawRating : null;
  const rawReviews = queryParams.reviews != null ? Number(queryParams.reviews) : NaN;
  const reviewsCount = Number.isFinite(rawReviews) && rawReviews > 0 ? Math.floor(rawReviews) : null;
  const storeName = String(queryParams.store || '').trim();
  const buyUrl = String(queryParams.buyUrl || '').trim();
  const image = String(queryParams.image || '').trim();
  const brand = String(queryParams.brand || '').trim();
  const platformId = storeName
    ? (ALL_PLATFORM_PROFILES.find(p => storeName.toLowerCase().includes(p.id) || p.name.toLowerCase() === storeName.toLowerCase())?.id || '')
    : '';

  const stores = [];
  if (storeName && (buyUrl || price != null)) {
    stores.push({
      id: `${productId}-seed`,
      store: storeName,
      platformId,
      title,
      price,
      currency: 'INR',
      buyUrl,
      delivery: 'Check at store',
      fromCard: true,
      rating,
      reviews: reviewsCount,
      inStock: true
    });
  }

  return {
    productId,
    title,
    brand,
    description: '',
    features: [],
    specs: [],
    thumbnails: (image && (isValidProductImageUrl(image) || image.startsWith('/'))) ? [image] : [],
    lowestPrice: price,
    highestPrice: price,
    avgPrice: price,
    savings: 0,
    currency: 'INR',
    rating,
    reviewsCount,
    stores,
    priceHistory: { hasData: false, allPoints: [] }
  };
}

export async function renderProductPage(container, productId, queryParams = {}) {
  if (!container) return;
  const seq = ++activeProductRenderSeq;
  let initialProduct;
  let effectiveParams = { ...(queryParams || {}) };
  try {
    const ssrScript = document.getElementById('haggleInitialProduct');
    if (ssrScript && !effectiveParams.title) {
      const ssrProd = JSON.parse(ssrScript.textContent || 'null');
      const ssrId = String(ssrProd?.id || ssrProd?.productId || '').toLowerCase();
      if (ssrProd && ssrId && ssrId === String(productId || '').toLowerCase()) {
        initialProduct = ssrProd;
        effectiveParams = {
          ...effectiveParams,
          title: effectiveParams.title || ssrProd.name || ssrProd.title || '',
          price: effectiveParams.price || (ssrProd.price ?? ''),
          store: effectiveParams.store || ssrProd.store || '',
          brand: effectiveParams.brand || (ssrProd.brand && ssrProd.brand !== 'Other / Unknown' ? ssrProd.brand : ''),
          image: effectiveParams.image || ssrProd.image || '',
          rating: effectiveParams.rating || ssrProd.rating || '',
          buyUrl: effectiveParams.buyUrl || ssrProd.buyUrl || ''
        };
      }
      ssrScript.remove();
    }
  } catch {}
  queryParams = effectiveParams;
  const seedData = buildSeedProductData(productId, queryParams);

  if (initialProduct && seedData) {
    for (const store of seedData.stores) store.lastUpdatedAt = initialProduct.lastUpdatedAt;
    if (initialProduct.inStock === false) {
      for (const store of seedData.stores) store.inStock = false;
    }
    seedData.thumbnails = photoCandidates(initialProduct);
    seedData.specs = initialProduct.specs || [];
    seedData.categoryLabel = initialProduct.seo?.category;
    seedData.description = initialProduct.description || '';
  }

  // Instant paint (< 50ms) from real clicked-card metadata while live store offers hydrate
  const alreadyCached = hasCachedProductDetail(productId, queryParams);
  let seedShown = false;
  if (seedData && !alreadyCached) {
    seedShown = true;
    renderProductContent(container, seedData, productId, { hydrating: true, seq });
  } else if (!alreadyCached) {
    container.innerHTML = `
      <div class="product-page-loading">
        <div class="spinner"></div>
        <p>Loading live price comparison across verified Indian stores...</p>
      </div>
    `;
  }

  try {
    const data = await fetchProductDetail(productId, queryParams);
    if (seq !== activeProductRenderSeq) return;
    const prevScrollY = seedShown ? window.scrollY : 0;
    const current = container.querySelector('#mainProductPhoto');
    const image = current?.naturalWidth && current.src.includes('/api/img?')
      ? new URL(current.src).searchParams.get('u') : '';
    const photos = photoCandidates({ image, thumbnails: [...photoCandidates(data), ...(seedData?.thumbnails || [])] });
    await renderProductContent(container, { ...data, image: photos[0], thumbnails: photos }, productId, { hydrating: false, seq });
    if (prevScrollY > 0 && seq === activeProductRenderSeq) {
      window.scrollTo({ top: prevScrollY, behavior: 'instant' });
    }
  } catch (err) {
    if (seq !== activeProductRenderSeq) return;
    console.error('Failed to load product page:', err);
    if (seedShown) {
      const note = container.querySelector('#pdpHydrateStatus');
      if (note) {
        note.innerHTML = 'Live store check unavailable right now · <button type="button" id="productRetryBtn" class="pdp-inline-retry">Retry</button>';
        note.classList.add('is-error');
        note.querySelector('#productRetryBtn')?.addEventListener('click', () => {
          renderProductPage(container, productId, queryParams);
        });
      }
      return;
    }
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

async function renderProductContent(container, data, productId, opts = {}) {
  const hydrating = opts.hydrating === true;
  const seq = opts.seq ?? activeProductRenderSeq;
  const title = decodeEntities(data.title || 'Product Details');
  document.title = `${title} — Compare Prices & Specs | Haggle`;
  const rawBrand = decodeEntities(data.brand || '').trim();
  const brand = (!rawBrand || /^other\s*\/\s*unknown$/i.test(rawBrand))
    ? (title.trim().split(/\s+/)[0] || 'Product')
    : rawBrand;
  const thumbnails = photoCandidates(data);
  let activeImage = thumbnails[0] || '';

  // Strictly deduplicate store offers and filter out specialty platforms that don't sell this product
  const rawDedupedStores = dedupeAndAnnotateStores(Array.isArray(data.stores) ? data.stores : []);
  const eligibilityContext = {
    name: title,
    brand,
    category: data.category || ''
  };
  const stores = dedupeAndAnnotateStores(
    filterOffersByPlatformEligibility(rawDedupedStores, eligibilityContext)
  );
  const coverage = getPlatformCoverageSummary(stores, eligibilityContext, ALL_PLATFORM_PROFILES);
  const missingTop12Platforms = coverage.missingPlatforms;
  const top12MatchedCount = coverage.matchedCount;
  const totalPlatforms = coverage.total;
  const resolvedCategoryLabel = data.categoryLabel || coverage.categoryLabel || 'this product';
  const inStockCount = stores.filter(s => s.inStock !== false).length;
  const outOfStockCount = Math.max(0, stores.length - inStockCount);

  const validPrices = stores.filter(s => s.inStock !== false).map(s => s.price).filter(p => Number.isFinite(p) && p > 0);
  const lowestPrice = validPrices.length > 0 ? Math.min(...validPrices) : null;
  const highestPrice = validPrices.length > 0 ? Math.max(...validPrices) : null;
  const avgPrice = validPrices.length > 0
    ? Math.round(validPrices.reduce((a, b) => a + b, 0) / validPrices.length)
    : null;
  const maxSavings = (lowestPrice != null && highestPrice != null && highestPrice > lowestPrice)
    ? (highestPrice - lowestPrice)
    : 0;
  const maxSavingsPct = (maxSavings > 0 && highestPrice > 0)
    ? Math.round((maxSavings / highestPrice) * 100)
    : 0;

  const rawMrp = Number(data.mrp ?? data.originalPrice);
  const realMrp = (Number.isFinite(rawMrp) && lowestPrice != null && rawMrp > lowestPrice) ? rawMrp : null;
  const mrpDiscountPct = realMrp ? Math.round(((realMrp - lowestPrice) / realMrp) * 100) : 0;

  // Full SEO tags & JSON-LD @graph are injected after real specs & FAQs are computed below.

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

  const [isSavedInWishlist, alertsList] = await Promise.all([
    Wishlist.has(productId),
    PriceAlerts.getAlerts()
  ]);
  if (seq !== activeProductRenderSeq) return;
  const existingAlert = alertsList.find(a => String(a.productId || a.id) === String(productId));

  const lowestStoreObj = lowestPrice == null ? null : stores.find(s => s.inStock !== false && Number(s.price) === lowestPrice);
  const lowestStoreBuyUrl = lowestStoreObj ? resolveStoreBuyUrl(lowestStoreObj, title) : '';

  // Real verdict & transparent Deal Score breakup (strictly observed data)
  const verdict = lowestPrice == null
    ? { tier: 'neutral', label: hydrating ? 'Checking prices…' : 'No verified price yet' }
    : computePriceVerdict({
    lowestPrice,
    avgPrice,
    highestPrice,
    priceHistory: data.priceHistory
  });
  const dealBreakdown = computeDealBreakdown({
    lowestPrice,
    highestPrice,
    avgPrice,
    mrp: realMrp,
    stores,
    priceHistory: data.priceHistory
  });

  // Real extracted specifications, highlights & summary
  const listingInsights = extractSpecsFromListing({
    title,
    brand,
    categoryLabel: data.categoryLabel || '',
    store: lowestStoreObj?.store || '',
    delivery: lowestStoreObj?.delivery || '',
    mrp: realMrp,
    price: lowestPrice,
    rating: data.rating,
    reviews: data.reviewsCount,
    specs: data.specs,
    features: data.features,
    description: data.description
  });

  const faqs = buildProductFaqs({
    title,
    brand,
    stores,
    lowestPrice,
    highestPrice,
    avgPrice,
    mrp: realMrp,
    verdict,
    specs: listingInsights.specs,
    priceHistory: data.priceHistory
  });

  // Complete per-product SEO tags & Schema.org JSON-LD @graph (strictly verified data)
  try {
    const cleanBrand = brand && brand !== 'Other / Unknown' ? brand : '';
    const categoryLabel = String(data.categoryLabel || '').trim();
    const primaryStoreName = String(lowestStoreObj?.store || stores[0]?.store || 'Indian Retailers').trim();
    const primaryPlatformId = String(lowestStoreObj?.platformId || stores[0]?.platformId || '').toLowerCase().trim();
    const canonicalProductUrl = `${window.location.origin}/product/${encodeURIComponent(productId)}`;
    const productImageUrl = activeImage && /^https?:\/\//i.test(activeImage)
      ? activeImage
      : `${window.location.origin}/images/haggle-logo.jpg?v=2`;
    const allProductImages = [...new Set(
      [activeImage, ...(Array.isArray(data.images) ? data.images : [])]
        .filter(u => typeof u === 'string' && /^https?:\/\//i.test(u))
    )];
    const shortTitle = title.length > 52 ? `${title.slice(0, 51).trim()}…` : title;
    const seoTitle = lowestPrice != null
      ? `${shortTitle} — ${formatPrice(lowestPrice)} | Haggle`
      : `${shortTitle} — Compare Prices | Haggle`;
    const seoDesc = lowestPrice != null
      ? `Compare ${title}${cleanBrand ? ` by ${cleanBrand}` : ''} prices starting at ${formatPrice(lowestPrice)} across ${stores.length || 1} verified Indian store${stores.length === 1 ? '' : 's'}. Track price history & set drop alerts on Haggle.`
      : `Compare live offers, specs, and observed price history for ${title} across top Indian stores on Haggle.`;
    const storeNames = [...new Set(stores.map(s => s?.store).filter(Boolean))];
    const stopWords = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'pack', 'pcs', 'set', 'new', 'best', 'only', 'all']);
    const titleTokens = title.replace(/[^\w\s+-]/g, ' ').split(/\s+/).filter(t => t.length >= 3 && !stopWords.has(t.toLowerCase())).slice(0, 8);
    const seoKeywords = [...new Set([
      ...attributeKeywords(data),
      title,
      `${title} price in India`,
      `${title} price history`,
      `${title} lowest price`,
      ...(cleanBrand ? [cleanBrand, `${cleanBrand} India price`] : []),
      ...(categoryLabel ? [categoryLabel] : []),
      ...storeNames.slice(0, 6).map(s => `${s} price`),
      ...titleTokens,
      'price comparison India',
      'price drop alert',
      'Haggle'
    ].filter(Boolean))].slice(0, 24).join(', ');
    const imageAlt = `${title}${lowestPrice != null ? ` — ${formatPrice(lowestPrice)} on ${primaryStoreName}` : ''}`.slice(0, 125);
    const anyInStock = stores.some(s => s.inStock !== false);

    document.title = seoTitle;

    const upsertMeta = (attrName, attrVal, content) => {
      if (content === undefined || content === null || content === '') return;
      let el = document.querySelector(`meta[${attrName}="${attrVal}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(attrName, attrVal);
        if (attrVal.startsWith('product:') || attrVal.startsWith('twitter:label') || attrVal.startsWith('twitter:data') || attrVal === 'og:image:secure_url') {
          el.setAttribute('data-haggle-product-meta', '1');
        }
        document.head.appendChild(el);
      }
      el.setAttribute('content', String(content));
    };

    document.querySelectorAll('meta[data-haggle-product-meta="1"]').forEach(el => el.remove());

    upsertMeta('name', 'description', seoDesc.slice(0, 165));
    upsertMeta('name', 'keywords', seoKeywords);
    upsertMeta('name', 'robots', 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1');
    upsertMeta('property', 'og:type', 'product');
    upsertMeta('property', 'og:title', seoTitle);
    upsertMeta('property', 'og:description', seoDesc.slice(0, 200));
    upsertMeta('property', 'og:image', productImageUrl);
    if (productImageUrl.startsWith('https://')) {
      upsertMeta('property', 'og:image:secure_url', productImageUrl);
    }
    upsertMeta('property', 'og:image:alt', imageAlt);
    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', seoTitle);
    upsertMeta('name', 'twitter:description', seoDesc.slice(0, 200));
    upsertMeta('name', 'twitter:image', productImageUrl);
    upsertMeta('name', 'twitter:image:alt', imageAlt);
    if (lowestPrice != null) {
      upsertMeta('property', 'product:price:amount', String(lowestPrice));
      upsertMeta('property', 'product:price:currency', 'INR');
      upsertMeta('name', 'twitter:label1', 'Price');
      upsertMeta('name', 'twitter:data1', formatPrice(lowestPrice));
    }
    if (primaryStoreName) {
      upsertMeta('name', 'twitter:label2', 'Store');
      upsertMeta('name', 'twitter:data2', primaryStoreName);
    }
    for (const [key, value] of Object.entries(productAttributes(data))) upsertMeta('property', 'product:' + key, value);
    if (cleanBrand) upsertMeta('property', 'product:brand', cleanBrand);
    if (stores.length) upsertMeta('property', 'product:availability', anyInStock ? 'in stock' : 'out of stock');
    upsertMeta('property', 'product:condition', 'new');
    upsertMeta('property', 'product:retailer_item_id', String(productId));
    if (categoryLabel) upsertMeta('property', 'product:category', categoryLabel);

    const canonEl = document.getElementById('canonicalLink');
    const ogUrlEl = document.getElementById('ogUrlMeta');
    if (canonEl) canonEl.setAttribute('href', canonicalProductUrl);
    if (ogUrlEl) ogUrlEl.setAttribute('content', canonicalProductUrl);

    const existingLd = document.getElementById('haggleProductJsonLd');
    if (existingLd) existingLd.remove();
    if (title && (lowestPrice != null || stores.length > 0)) {
      const priceValidUntil = data.priceValidUntil;
      const pricedStores = stores.filter(s => s.inStock !== false && Number.isFinite(Number(s.price)) && Number(s.price) > 0);
      const offersList = pricedStores.map(s => ({
        '@type': 'Offer',
        priceCurrency: 'INR',
        price: Number(s.price),
        availability: s.inStock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
        itemCondition: 'https://schema.org/NewCondition',
        ...(priceValidUntil ? { priceValidUntil } : {}),
        seller: { '@type': 'Organization', name: String(s.store || primaryStoreName) },
        ...(s.buyUrl && /^https?:\/\//i.test(s.buyUrl) ? { url: s.buyUrl } : { url: canonicalProductUrl })
      }));

      const additionalProperty = (Array.isArray(listingInsights?.specs) ? listingInsights.specs : [])
        .filter(sp => sp && sp.label && sp.value)
        .slice(0, 20)
        .map(sp => ({
          '@type': 'PropertyValue',
          name: String(sp.label).trim(),
          value: String(sp.value).trim()
        }));

      const productNode = {
        '@type': 'Product',
        '@id': `${canonicalProductUrl}#product`,
        name: title,
        url: canonicalProductUrl,
        sku: String(productId),
        keywords: seoKeywords,
        ...productAttributes(data),
        ...(cleanBrand ? { brand: { '@type': 'Brand', name: cleanBrand } } : {}),
        ...(categoryLabel ? { category: categoryLabel } : {}),
        image: allProductImages.length > 1 ? allProductImages : productImageUrl,
        description: data.description && !/with live multi-platform price comparison/i.test(data.description)
          ? String(data.description).slice(0, 400)
          : seoDesc,
        ...(additionalProperty.length > 0 ? { additionalProperty } : {}),
        ...(data.rating != null && data.reviewsCount != null && Number(data.reviewsCount) > 0
          ? {
              aggregateRating: {
                '@type': 'AggregateRating',
                ratingValue: Number(Number(data.rating).toFixed(1)),
                reviewCount: Math.floor(Number(data.reviewsCount)),
                bestRating: 5,
                worstRating: 1
              }
            }
          : {})
      };

      if (offersList.length > 1) {
        productNode.offers = {
          '@type': 'AggregateOffer',
          url: canonicalProductUrl,
          priceCurrency: 'INR',
          lowPrice: Number(lowestPrice),
          highPrice: Number(highestPrice),
          offerCount: offersList.length,
          offers: offersList
        };
      } else if (offersList.length === 1) {
        productNode.offers = offersList[0];
      }

      const breadcrumbItems = [
        { '@type': 'ListItem', position: 1, name: 'Home', item: `${window.location.origin}/` }
      ];
      if (primaryPlatformId && /^[a-z0-9-]+$/i.test(primaryPlatformId)) {
        breadcrumbItems.push({
          '@type': 'ListItem',
          position: 2,
          name: primaryStoreName,
          item: `${window.location.origin}/platform/${encodeURIComponent(primaryPlatformId)}`
        });
      }
      breadcrumbItems.push({
        '@type': 'ListItem',
        position: breadcrumbItems.length + 1,
        name: title.slice(0, 80),
        item: canonicalProductUrl
      });

      const graph = [
        productNode,
        {
          '@type': 'BreadcrumbList',
          '@id': `${canonicalProductUrl}#breadcrumb`,
          itemListElement: breadcrumbItems
        }
      ];
      if (Array.isArray(faqs) && faqs.length > 0) {
        graph.push({
          '@type': 'FAQPage',
          '@id': `${canonicalProductUrl}#faq`,
          mainEntity: faqs.map(f => ({
            '@type': 'Question',
            name: String(f.question || f.q || '').trim(),
            acceptedAnswer: {
              '@type': 'Answer',
              text: String(f.answer || f.a || '').trim()
            }
          })).filter(f => f.name && f.acceptedAnswer.text)
        });
      }

      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.id = 'haggleProductJsonLd';
      script.textContent = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph });
      document.head.appendChild(script);
    }
  } catch {}

  // Build deduplicated price comparison table rows (with explicit "% cheaper" column/tag)
  const buildStoreRowsHtml = (list) => list.map(store => {
    const isLowest = Boolean(store.isBestPrice);
    const isTopRated = Boolean(store.isTopRated && !isLowest);
    const buyUrl = resolveStoreBuyUrl(store, title);
    const trackedBuyUrl = buildAffiliateGoUrl(buyUrl, store?.platformId || '') || buyUrl;
    const isOutOfStock = store.inStock === false;
    const hasPrice = store.price != null && Number.isFinite(Number(store.price)) && Number(store.price) > 0;
    const actionLabel = hasPrice && !isOutOfStock && store.buyUrl ? `Buy at ${escapeHtml(store.store)}` : `Check ${escapeHtml(store.store)}`;

    const observed = store.lastUpdatedAt && Number.isFinite(Date.parse(store.lastUpdatedAt))
      ? new Date(store.lastUpdatedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
      : '';
    const cheaperNote = store.pctCheaperVsHighest > 0
      ? `<span class="pdp-cheaper-note">${store.pctCheaperVsHighest}% cheaper</span>`
      : '';

    const statusTag = isLowest
      ? `<span class="pdp-row-tag best">Best price</span>`
      : (isTopRated ? `<span class="pdp-row-tag">${ICONS.topRated}Top rated</span>` : '');

    const stockLabel = isOutOfStock
      ? '<span class="v4-stock oos">Out of stock</span>'
      : '<span class="v4-stock in">In stock</span>';

    return `
      <tr class="store-price-row ${isLowest ? 'highlight-row' : ''} ${isOutOfStock ? 'out-of-stock-row' : ''}">
        <td class="store-col">
          <div class="store-identity">
            <span class="store-name">${escapeHtml(store.store)}</span>
            ${statusTag}
          </div>
        </td>
        <td class="price-col">
          <div class="pdp-price-cell">
            <span class="store-price-val ${isLowest ? 'is-best' : ''}">${hasPrice ? formatPrice(store.price) : 'Check price'}</span>
            ${observed ? `<small>Recorded ${escapeHtml(observed)}</small>` : ''}
            ${cheaperNote}
          </div>
        </td>
        <td class="delivery-col"><span class="v4-delivery">${escapeHtml(store.delivery || 'As per platform')}</span></td>
        <td class="stock-col">${stockLabel}</td>
        <td class="action-col">
          <a href="${escapeHtml(trackedBuyUrl)}" target="_blank" rel="noopener sponsored" class="buy-btn" title="${isOutOfStock ? `Visit ${escapeHtml(store.store)} (currently out of stock)` : actionLabel}">
            <span>${actionLabel}</span>
            ${ICONS.arrowBuy}
          </a>
        </td>
      </tr>
    `;
  }).join('');

  const missingTop12Html = missingTop12Platforms.length > 0
    ? `
      <section class="pdp-section-card pdp-availability-card" aria-label="Check remaining relevant platforms">
        <div class="pdp-section-head">
          <div>
            <h2 class="pdp-section-title">Check availability on other stores</h2>
            <p class="pdp-section-sub">${top12MatchedCount} of ${totalPlatforms} relevant ${escapeHtml(resolvedCategoryLabel.toLowerCase())} stores matched · showing only stores that sell this category</p>
          </div>
        </div>
        <div class="top12-coverage-grid">
          ${missingTop12Platforms.map(p => {
            const urlFn = PLATFORM_SEARCH_URLS[p.id];
            const rawSearchUrl = urlFn ? urlFn(title) : '';
            const searchUrl = rawSearchUrl ? (buildAffiliateGoUrl(rawSearchUrl, p.id) || rawSearchUrl) : '#';
            return `
              <a href="${escapeHtml(searchUrl)}" target="_blank" rel="noopener sponsored" class="top12-check-link">
                <span class="top12-check-name">${escapeHtml(p.name)}</span>
                <span class="top12-check-action">Search ↗</span>
              </a>
            `;
          }).join('')}
        </div>
      </section>
    `
    : '';

  const priceTableHtml = stores.length === 0
    ? `
      <div class="no-offers-alert">
        <span class="alert-icon">${ICONS.info}</span>
        <div class="alert-text">
          <strong>Currently not available on any platform</strong>
          <p>No verified direct product links match the approved Indian platforms right now.</p>
        </div>
      </div>
    `
    : `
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
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody id="storePriceTableBody">
            ${buildStoreRowsHtml(stores)}
          </tbody>
        </table>
      </div>
    `;

  const thumbsHtml = thumbnails.length > 1
    ? thumbnails.map((img, i) => `
        <button type="button" class="gallery-thumb-btn ${i === 0 ? 'active' : ''}" data-src="${escapeHtml(img)}" aria-label="View photo ${i + 1}">
          <img src="${escapeHtml(proxyImg(img))}" alt="" class="thumb-img" ${IMG_PERF_ATTRS} width="60" height="60" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />
        </button>
      `).join('')
    : '';

  const initialAlertVal = existingAlert?.targetPrice
    ? formatPrice(existingAlert.targetPrice)
    : (lowestPrice ? formatPrice(Math.round(lowestPrice * 0.9)) : '');

  // Deal Score / Assessment Card (transparent math — never black-box AI!)
  const dealScoreHtml = `
    <section class="pdp-section-card pdp-deal-card" aria-label="Price assessment and score breakdown">
      <div class="pdp-section-head">
        <div>
          <h2 class="pdp-section-title">Price Assessment</h2>
          <p class="pdp-section-sub">${escapeHtml(dealBreakdown.summary)}</p>
        </div>
        ${dealBreakdown.hasScore
          ? `<div class="pdp-score-readout tier-${escapeHtml(dealBreakdown.tier)}">
               <span class="pdp-score-num">${dealBreakdown.score}</span>
               <span class="pdp-score-denom">/100 · ${escapeHtml(dealBreakdown.label)}</span>
             </div>`
          : `<span class="pdp-score-tracking">${escapeHtml(dealBreakdown.label)}</span>`}
      </div>
      ${dealBreakdown.hasScore ? `
        <div class="pdp-score-track" role="img" aria-label="Deal score ${dealBreakdown.score} out of 100">
          <div class="pdp-score-fill tier-${escapeHtml(dealBreakdown.tier)}" style="width:${Math.max(4, dealBreakdown.score)}%"></div>
        </div>
      ` : ''}
      <div class="pdp-breakup-list">
        ${dealBreakdown.rows.map(row => `
          <div class="pdp-breakup-row">
            <div class="pdp-breakup-info">
              <span class="pdp-breakup-factor">${escapeHtml(row.factor)}</span>
              <span class="pdp-breakup-note">${escapeHtml(row.note)}</span>
            </div>
            <span class="pdp-breakup-pts">${row.points != null ? `${row.points} / ${row.maxPoints}` : 'Pending'}</span>
          </div>
        `).join('')}
      </div>
    </section>
  `;

  // Specifications & Key Features Card
  const specsHtml = (listingInsights.summary || listingInsights.highlights.length > 0 || listingInsights.groupedSpecs.length > 0)
    ? `
      <section class="pdp-section-card pdp-specs-card" aria-label="Product details and specifications">
        <div class="pdp-section-head">
          <div>
            <h2 class="pdp-section-title">Product Details &amp; Specifications</h2>
            <p class="pdp-section-sub">Key attributes from verified store listings. Confirm final variant options at checkout.</p>
          </div>
        </div>
        ${listingInsights.summary ? `<p class="pdp-summary-prose">${escapeHtml(listingInsights.summary)}</p>` : ''}
        ${listingInsights.highlights.length > 0 ? `
          <div class="pdp-highlights-block">
            <h3 class="pdp-subhead">Key Highlights</h3>
            <ul class="pdp-highlights-list">
              ${listingInsights.highlights.map(h => `<li>${escapeHtml(h)}</li>`).join('')}
            </ul>
          </div>
        ` : ''}
        ${listingInsights.groupedSpecs.length > 0 ? `
          <div class="pdp-spec-groups">
            ${listingInsights.groupedSpecs.map(g => `
              <div class="pdp-spec-group">
                <h3 class="pdp-subhead">${escapeHtml(g.group)}</h3>
                <dl class="pdp-spec-table">
                  ${g.items.map(item => `
                    <div class="pdp-spec-row">
                      <dt>${escapeHtml(item.label)}</dt>
                      <dd>${escapeHtml(item.value)}</dd>
                    </div>
                  `).join('')}
                </dl>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </section>
    `
    : '';

  // Native accessible FAQs accordion
  const faqsHtml = faqs.length > 0
    ? `
      <section class="pdp-section-card pdp-faq-card" aria-label="Quick buying questions">
        <div class="pdp-section-head">
          <div>
            <h2 class="pdp-section-title">Quick Answers</h2>
            <p class="pdp-section-sub">Grounded directly in observed store offers, specs, and price history.</p>
          </div>
        </div>
        <div class="pdp-faq-list">
          ${faqs.map((f, idx) => `
            <details class="pdp-faq-item" ${idx === 0 ? 'open' : ''}>
              <summary class="pdp-faq-q">
                <span>${escapeHtml(f.q)}</span>
                <span class="pdp-faq-chev" aria-hidden="true">${ICONS.chevron}</span>
              </summary>
              <div class="pdp-faq-a">${escapeHtml(f.a)}</div>
            </details>
          `).join('')}
        </div>
      </section>
    `
    : '';

  const TIME_WINDOWS = [
    { days: 7, label: '7D' },
    { days: 30, label: '30D' },
    { days: 90, label: '90D' },
    { days: 180, label: '180D' },
    { days: 365, label: '1Y' }
  ];

  const statsLineItems = [];
  if (verdict.pctBelowHigh > 0 && verdict.maxRecorded) {
    statsLineItems.push(`${verdict.pctBelowHigh}% below highest observed (${formatPrice(verdict.maxRecorded)})`);
  }
  if (verdict.awayFromAtl > 0 && verdict.minRecorded) {
    statsLineItems.push(`${formatPrice(verdict.awayFromAtl)} above all-time low (${formatPrice(verdict.minRecorded)})`);
  } else if (verdict.isAllTimeLow && verdict.historyCount >= 2) {
    statsLineItems.push(`Lowest in ${verdict.historyCount} recorded checks`);
  }

  container.innerHTML = `
    <div class="product-page product-cockpit-layout pdp-upgraded">
      <nav class="v4-pd-back" aria-label="Breadcrumb">
        <a href="#/" class="v4-back-link">Home</a>
        <span class="pdp-bc-sep" aria-hidden="true">/</span>
        <a href="#/search/${encodeURIComponent(brand)}" class="v4-back-link">${escapeHtml(brand)}</a>
        <span class="pdp-bc-sep" aria-hidden="true">/</span>
        <span class="pdp-bc-current">${escapeHtml(title.slice(0, 64))}${title.length > 64 ? '…' : ''}</span>
      </nav>

      <div class="product-main-grid pdp-main-grid">
        <!-- Left Column: Photo Gallery + Quick Alert + Product Details + Quick Answers -->
        <div class="product-gallery-panel pdp-left-col">
          <div class="main-image-viewport pdp-image-frame">
            ${activeImage
              ? `<img id="mainProductPhoto" fetchpriority="high" src="${escapeHtml(proxyImg(activeImage))}" alt="${escapeHtml(title)}" class="main-product-photo" ${IMG_PERF_ATTRS} onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />`
              : PRODUCT_NO_IMG_HTML}
            <button type="button" id="toggleWishlistBtn" class="product-wishlist-btn ${isSavedInWishlist ? 'saved' : ''}" aria-label="Save to Wishlist" title="Save to Wishlist">
              <span class="heart-icon">${ICONS.heart(isSavedInWishlist)}</span>
            </button>
          </div>
          ${thumbsHtml ? `<div class="gallery-thumbs-row">${thumbsHtml}</div>` : ''}

          <!-- Compact Price Drop Alert Card -->
          <div class="product-alert-card compact-alert-card">
            <div class="alert-card-header">
              <span class="alert-bell-icon" aria-hidden="true">${ICONS.bell}</span>
              <div>
                <h3 class="alert-card-title">Price Drop Alert</h3>
                <p class="alert-card-desc">Get notified when a lower verified price is observed.</p>
              </div>
            </div>
            <form id="priceAlertForm" class="price-alert-form">
              ${lowestPrice ? `
              <div class="alert-preset-row" role="group" aria-label="Quick percentage drop alerts">
                <span class="alert-preset-label">Drop by:</span>
                ${DROP_PRESETS.map(pct => {
                  const presetTarget = computeDropTargetPrice(lowestPrice, pct);
                  const isActivePreset = existingAlert?.alertMode === 'percent' && Number(existingAlert?.dropPercent) === pct;
                  return `<button type="button" class="alert-preset-btn ${isActivePreset ? 'active' : ''}" data-drop-pct="${pct}" title="Target ${formatPrice(presetTarget)}">-${pct}%</button>`;
                }).join('')}
              </div>` : ''}
              <div class="alert-input-wrap">
                <span class="currency-prefix">₹</span>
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
              <div id="alertModeHint" class="alert-mode-hint">${existingAlert?.alertMode === 'percent' && existingAlert?.dropPercent ? `Active: notify at -${Number(existingAlert.dropPercent)}% (${formatPrice(existingAlert.targetPrice)})` : (lowestPrice ? 'Choose a % drop or enter an exact target price.' : '')}</div>
              <div id="alertFeedbackMsg" class="alert-feedback-msg" style="display: none;"></div>
            </form>
          </div>

          <!-- Real Product Details, Highlights & Specifications (Parallel to right column) -->
          ${specsHtml}

          <!-- Grounded Buying FAQs (Quick Answers) -->
          ${faqsHtml}
        </div>

        <!-- Right Scrollable Column: Decision, Compare, Deal Score, Inline Chart, Specs, FAQs -->
        <div class="product-info-panel pdp-content-col">
          <div class="v4-pd-info pdp-header-block">
            <div class="pdp-kicker-line">
              <span class="v4-pd-brandname">${escapeHtml(brand)}</span>
              ${data.categoryLabel ? `<span aria-hidden="true">·</span><span class="pdp-kicker-cat">${escapeHtml(data.categoryLabel)}</span>` : ''}
              ${stores.length > 0 ? `<span aria-hidden="true">·</span><span>${stores.length} store${stores.length === 1 ? '' : 's'} checked</span>` : ''}
            </div>

            <h1 class="v4-pd-title">${escapeHtml(title)}</h1>

            ${(data.rating != null && Number(data.rating) > 0) ? `
            <div class="pdp-rating-line">
              <span class="pdp-rating-val">${ICONS.starBadge}${Number(data.rating).toFixed(1)}</span>
              ${data.reviewsCount != null && Number(data.reviewsCount) > 0
                ? `<span class="pdp-rating-count">${Number(data.reviewsCount).toLocaleString('en-IN')} verified ratings</span>`
                : ''}
            </div>` : ''}

            <div class="v4-pd-price-block pdp-price-hero">
              <div class="pdp-price-line">
                <span class="v4-pd-price">${lowestPrice != null ? formatPrice(lowestPrice) : 'Check price'}</span>
                ${realMrp ? `<span class="pdp-mrp-strike">${formatPrice(realMrp)}</span><span class="pdp-mrp-off">${mrpDiscountPct}% off MRP</span>` : ''}
              </div>
              <div class="pdp-verdict-inline tier-${escapeHtml(verdict.tier)}">
                <span class="pdp-verdict-label">${escapeHtml(verdict.label)}</span>
                ${verdict.sentence ? `<span aria-hidden="true">·</span><span class="pdp-verdict-desc">${escapeHtml(verdict.sentence)}</span>` : ''}
              </div>
              ${statsLineItems.length > 0 ? `<div class="pdp-stats-meta">${statsLineItems.map(s => escapeHtml(s)).join(' · ')}</div>` : ''}
              ${maxSavings > 0 ? `
              <div class="pdp-savings-callout">
                Save <strong>${formatPrice(maxSavings)}</strong> (${maxSavingsPct}%) choosing ${escapeHtml(lowestStoreObj?.store || 'lowest store')} vs highest (${formatPrice(highestPrice)})
              </div>` : ''}
            </div>

            <div class="v4-pd-actions">
              ${lowestStoreObj ? `
              <a id="v4BuyNowBtn" class="v4-buy-btn" href="${escapeHtml(buildAffiliateGoUrl(lowestStoreBuyUrl, lowestStoreObj.platformId || '') || lowestStoreBuyUrl)}" target="_blank" rel="noopener sponsored">
                <span>${lowestStoreObj.buyUrl ? 'Buy on' : 'Check'} ${escapeHtml(lowestStoreObj.store)}</span>
                <span aria-hidden="true">↗</span>
              </a>` : ''}
              <button type="button" id="v4WishBtn" class="v4-ghost-btn ${isSavedInWishlist ? 'active' : ''}">
                ${ICONS.heart(isSavedInWishlist)}<span>${isSavedInWishlist ? 'Saved' : 'Wishlist'}</span>
              </button>
              <button type="button" id="v4AlertBtn" class="v4-ghost-btn">
                ${ICONS.bell}<span>Alert</span>
              </button>
              <button type="button" id="v4ShareBtn" class="v4-ghost-btn" title="Share this product comparison">
                ${ICONS.share}<span>Share</span>
              </button>
              <button type="button" id="v4AskAiBtn" class="v4-ghost-btn v4-ai-btn" title="Ask Haggle Assistant about this product">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                <span>Ask Assistant</span>
              </button>
            </div>
            <div id="shareFeedbackMsg" class="share-feedback-msg" style="display:none;"></div>
          </div>

          <!-- Compare Prices Table (Deduplicated, "% cheaper") -->
          <section class="store-comparison-section pdp-section-card" aria-label="Compare store prices">
            <div class="section-title-bar pdp-section-head">
              <div>
                <h2 class="pdp-section-title">Compare Prices</h2>
                <p id="pdpHydrateStatus" class="pdp-section-sub ${hydrating ? 'is-hydrating' : ''}">${
                  hydrating
                    ? 'Checking live prices across top Indian stores…'
                    : data.stale ? 'Showing saved prices while stores refresh. Confirm the price at checkout.'
                    : `${top12MatchedCount} top Indian stores matched · one best offer per store`
                }</p>
              </div>
            </div>
            ${priceTableHtml}
          </section>

          <!-- Check Availability on Other Stores -->
          ${missingTop12Html}

          <!-- Transparent Price Assessment & Breakup -->
          ${dealScoreHtml}

          <!-- Inline Price History Chart (Always Visible on Product Page) -->
          <section class="pdp-section-card pdp-history-card" aria-label="Price history chart">
            <div class="pdp-history-head">
              <div>
                <h2 class="pdp-section-title">Price History</h2>
                <p class="pdp-section-sub">Real observed prices tracked across Indian retailers</p>
              </div>
              <div class="pdp-history-controls">
                <div class="days-toggle-group" role="group" aria-label="Time range">
                  ${TIME_WINDOWS.map(w => `
                    <button type="button" class="days-btn ${selectedDays === w.days ? 'active' : ''}" data-days="${w.days}">${w.label}</button>
                  `).join('')}
                </div>
                <button type="button" id="openPriceHistoryBtn" class="pdp-expand-btn" aria-haspopup="dialog" aria-controls="priceHistoryModalBackdrop">
                  Expand <span aria-hidden="true">&#8599;</span>
                </button>
              </div>
            </div>
            ${(() => {
              const rawPts = Array.isArray(data.priceHistory?.allPoints)
                ? data.priceHistory.allPoints
                : (Array.isArray(data.priceHistory) ? data.priceHistory : []);
              const histVals = rawPts.map(p => Number(p?.price)).filter(n => Number.isFinite(n) && n > 0);
              if (!histVals.length) return '<p class="pdp-section-sub">No price history recorded yet.</p>';
              const allObs = histVals;
              const hLow = allObs.length > 0 ? Math.min(...allObs) : lowestPrice;
              const hHigh = allObs.length > 0 ? Math.max(...allObs) : highestPrice;
              const hAvg = allObs.length > 0 ? Math.round(allObs.reduce((a, b) => a + b, 0) / allObs.length) : avgPrice;
              const hCur = lowestPrice != null ? lowestPrice : (histVals.length > 0 ? histVals[histVals.length - 1] : null);
              const diffPct = (hCur != null && hAvg != null && hAvg > 0)
                ? Math.round(((hCur - hAvg) / hAvg) * 100)
                : 0;
              const curNote = (hCur != null && hLow != null && hCur <= hLow && allObs.length > 1 && hHigh > hLow)
                ? '<span class="pdp-hmetric-delta is-low">At lowest</span>'
                : diffPct < 0
                  ? `<span class="pdp-hmetric-delta is-low">${Math.abs(diffPct)}% below avg</span>`
                  : diffPct > 0
                    ? `<span class="pdp-hmetric-delta is-high">${diffPct}% above avg</span>`
                    : '';
              return `
            <div class="pdp-history-metrics pdp-history-metrics-4">
              <div class="pdp-hmetric">
                <span class="pdp-hmetric-lbl">Current</span>
                <span class="pdp-hmetric-val is-current">${hCur != null ? formatPrice(hCur) : '—'}</span>
                ${curNote}
              </div>
              <div class="pdp-hmetric">
                <span class="pdp-hmetric-lbl">Lowest</span>
                <span class="pdp-hmetric-val is-low">${hLow != null ? formatPrice(hLow) : '—'}</span>
                <span class="pdp-hmetric-sub">Observed floor</span>
              </div>
              <div class="pdp-hmetric">
                <span class="pdp-hmetric-lbl">Average</span>
                <span class="pdp-hmetric-val">${hAvg != null ? formatPrice(hAvg) : '—'}</span>
                <span class="pdp-hmetric-sub">${rawPts.length > 0 ? `${rawPts.length} check${rawPts.length === 1 ? '' : 's'}` : `${stores.length} store${stores.length === 1 ? '' : 's'}`}</span>
              </div>
              <div class="pdp-hmetric">
                <span class="pdp-hmetric-lbl">Highest</span>
                <span class="pdp-hmetric-val is-high">${hHigh != null ? formatPrice(hHigh) : '—'}</span>
                <span class="pdp-hmetric-sub">Observed peak</span>
              </div>
            </div>`;
            })()}
            <div id="inlinePriceChartContainer" class="chart-svg-container pdp-inline-chart"></div>
          </section>

        </div>
      </div>

      <!-- Full-Width Below Columns: Similar Products & Recently Viewed -->
      <section id="recommendedProductsSection" class="recommended-section pdp-below-grid" style="display:none;" aria-label="Recommended similar products">
        <div class="recommended-header">
          <h2>Similar Products</h2>
          <a href="#/search/${encodeURIComponent(brand && brand !== 'Other / Unknown' ? brand : title.split(/\s+/).slice(0, 2).join(' '))}" class="recommended-more-link">Explore more →</a>
        </div>
        <div id="recommendedGrid" class="search-results-grid recommended-grid"></div>
      </section>

      <section id="productRecentlyViewed" class="rv-host pdp-below-grid" style="display:none;" aria-label="Recently viewed products"></section>
    </div>

    <!-- Expanded Price History Dashboard Modal -->
    <div id="priceHistoryModalBackdrop" class="ph-glass-backdrop" style="display:none;" role="dialog" aria-modal="true" aria-labelledby="phGlassTitle">
      <div class="ph-glass-dashboard">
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
              ${TIME_WINDOWS.map(w => `
                <button type="button" class="days-btn ${selectedDays === w.days ? 'active' : ''}" data-days="${w.days}">${w.label}</button>
              `).join('')}
            </div>
          </div>
        </div>

        <div class="ph-bento-grid">
          <div class="ph-bento-card ph-bento-main">
            <div class="ph-card-head">
              <span class="ph-card-title">Price History Trend</span>
            </div>
            <div id="priceChartContainer" class="chart-svg-container ph-glass-chart-container"></div>
            <div class="ph-bar-footer">
              ${stores.slice(0, 3).map(s => `
                <div class="ph-legend-row">
                  <span class="ph-legend-sq" style="background:${escapeHtml(s.badgeColor || '#0D3028')};"></span>
                  <span class="ph-legend-name">${escapeHtml(s.store)}</span>
                  <span class="ph-legend-price">${s.price != null ? formatPrice(s.price) : 'Check'}</span>
                </div>
              `).join('')}
            </div>
          </div>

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
                    : `<div class="ph-hero-delta neutral">Tracked across ${stores.length} store${stores.length === 1 ? '' : 's'}</div>`}
              <div class="ph-progress-track" title="Position between lowest and highest price">
                <div class="ph-progress-fill" style="width:${(lowestPrice && highestPrice && highestPrice > lowestPrice) ? Math.max(12, Math.min(100, Math.round((lowestPrice / highestPrice) * 100))) : 100}%;"></div>
              </div>
            </div>

            <div class="ph-bento-card ph-bento-list">
              <div class="ph-card-title">Top Platform Offers</div>
              <div class="ph-mini-list">
                ${stores.slice(0, 3).map(s => `
                  <div class="ph-mini-row">
                    <span class="ph-mini-sq" style="background:${escapeHtml(s.badgeColor || '#0D3028')};"></span>
                    <span class="ph-mini-name">${escapeHtml(s.store)}</span>
                    <span class="ph-mini-val">${s.price != null ? formatPrice(s.price) : 'Check'}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          </div>

          <div class="ph-bento-col">
            <div class="ph-bento-card ph-bento-range">
              <div class="ph-card-title">Price Spread</div>
              <div class="ph-range-pair">
                <div>
                  <span class="ph-range-lbl">Average</span>
                  <div class="ph-range-val">${avgPrice != null ? formatPrice(avgPrice) : '—'}</div>
                </div>
                <div>
                  <span class="ph-range-lbl">Highest</span>
                  <div class="ph-range-val high">${highestPrice != null ? formatPrice(highestPrice) : '—'}</div>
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

  // Render Recently Viewed
  renderRecentlyViewedStrip(container.querySelector('#productRecentlyViewed'), { excludeId: productId });

  // Store table sorting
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

  // Share button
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
          shareMsg.textContent = 'Comparison link copied to clipboard.';
          shareMsg.style.display = 'block';
          setTimeout(() => { shareMsg.style.display = 'none'; }, 2800);
        }
      }
    } catch {}
  });

  // Ask Assistant button
  container.querySelector('#v4AskAiBtn')?.addEventListener('click', () => {
    const fab = document.querySelector('button.chat-fab');
    const panel = document.querySelector('.chat-panel');
    if (!fab || !panel) return;
    if (!panel.classList.contains('open')) fab.click();
    setTimeout(() => {
      const input = document.querySelector('#chatInput');
      const sendBtn = document.querySelector('#chatSendBtn');
      if (input && sendBtn) {
        input.value = lowestPrice != null
          ? `Is ${title} a good buy at ${formatPrice(lowestPrice)}?`
          : `Tell me about ${title} and its prices`;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        sendBtn.click();
      }
    }, 180);
  });

  // Render inline Price History chart immediately on load
  const inlineChartEl = container.querySelector('#inlinePriceChartContainer');
  if (inlineChartEl) {
    renderChartJsOrSvg(inlineChartEl, data.priceHistory, selectedDays, stores, lowestPrice, highestPrice, 'inline');
  }

  // Gallery thumbnail switching
  const mainPhoto = container.querySelector('#mainProductPhoto');
  mainPhoto?.addEventListener('load', () => {
    if (mainPhoto.src.includes('/api/img?')) activeImage = new URL(mainPhoto.src).searchParams.get('u') || activeImage;
  });
  container.querySelectorAll('.gallery-thumb-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('.gallery-thumb-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const src = btn.getAttribute('data-src');
      if (mainPhoto && src) mainPhoto.src = proxyImg(src);
    });
  });

  // Wishlist toggle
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
      if (text) text.textContent = isSaved ? 'Saved in Wishlist' : 'Add to Wishlist';
    }
    if (v4Btn) {
      v4Btn.classList.toggle('active', isSaved);
      v4Btn.innerHTML = `${ICONS.heart(isSaved)}<span>${isSaved ? 'Saved' : 'Wishlist'}</span>`;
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

  // Alert button scrolls to alert card
  container.querySelector('#v4AlertBtn')?.addEventListener('click', () => {
    const alertCard = container.querySelector('.product-alert-card');
    if (alertCard) {
      alertCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => container.querySelector('#targetPriceInput')?.focus({ preventScroll: true }), 350);
    }
  });

  // Alert form & % presets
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
      if (alertModeHint) alertModeHint.textContent = `Drops ${pct}% from ${formatPrice(lowestPrice)} → ${formatPrice(computed)}`;
    });
  });

  targetPriceInput?.addEventListener('focus', () => {
    const digits = targetPriceInput.value.replace(/[^0-9]/g, '');
    if (digits) targetPriceInput.value = digits;
  });

  targetPriceInput?.addEventListener('input', () => {
    if (selectedDropPercent !== null) {
      selectedDropPercent = null;
      updatePresetUi(null);
      if (alertModeHint) alertModeHint.textContent = 'Custom target price mode.';
    }
  });

  targetPriceInput?.addEventListener('blur', () => {
    const digits = targetPriceInput.value.replace(/[^0-9]/g, '');
    if (digits && Number(digits) > 0) targetPriceInput.value = formatPrice(Number(digits));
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
      await PriceAlerts.setAlert({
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
      });
      if (alertFeedback) {
        alertFeedback.textContent = selectedDropPercent
          ? `Drop alert saved for -${selectedDropPercent}% (${formatPrice(targetPrice)}).`
          : `Price alert saved for ${formatPrice(targetPrice)}.`;
        alertFeedback.className = 'alert-feedback-msg success';
        alertFeedback.style.display = 'block';
      }
      if (setAlertBtn) {
        setAlertBtn.innerHTML = '<span>Update</span>';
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

  // Expanded modal open/close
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
    if (e.key === 'Escape' && phBackdrop && phBackdrop.style.display !== 'none') closePhModal();
  };
  openPhBtn?.addEventListener('click', () => {
    if (!phBackdrop) return;
    phBackdrop.style.display = 'flex';
    requestAnimationFrame(() => phBackdrop.classList.add('open'));
    document.body.style.overflow = 'hidden';
    const modalChartBox = container.querySelector('#priceChartContainer');
    if (modalChartBox) {
      renderChartJsOrSvg(modalChartBox, data.priceHistory, selectedDays, stores, lowestPrice, highestPrice, 'modal');
    }
    if (activePhKeyDown) document.removeEventListener('keydown', activePhKeyDown);
    activePhKeyDown = onPhKeyDown;
    document.addEventListener('keydown', onPhKeyDown);
  });
  closePhBtn?.addEventListener('click', closePhModal);
  phBackdrop?.addEventListener('click', (e) => {
    if (e.target === phBackdrop) closePhModal();
  });

  // Synced Time Window Toggles (inline + modal)
  container.querySelectorAll('.days-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedDays = Number(btn.getAttribute('data-days'));
      container.querySelectorAll('.days-btn').forEach(b => {
        b.classList.toggle('active', Number(b.getAttribute('data-days')) === selectedDays);
      });
      if (inlineChartEl) {
        renderChartJsOrSvg(inlineChartEl, data.priceHistory, selectedDays, stores, lowestPrice, highestPrice, 'inline');
      }
      const modalChartBox = container.querySelector('#priceChartContainer');
      if (modalChartBox && phBackdrop && phBackdrop.style.display !== 'none') {
        renderChartJsOrSvg(modalChartBox, data.priceHistory, selectedDays, stores, lowestPrice, highestPrice, 'modal');
      }
    });
  });

  // Defer Similar Products until after live details settle so it never competes for bandwidth
  const recSection = container.querySelector('#recommendedProductsSection');
  const recGrid = container.querySelector('#recommendedGrid');
  if (!hydrating && recSection && recGrid) {
    const recQuery = (brand && brand !== 'Other / Unknown' && brand.length >= 2)
      ? `${brand} ${title.split(/\s+/).slice(1, 3).join(' ')}`.trim()
      : title.split(/\s+/).slice(0, 3).join(' ');
    if (recQuery) {
      const loadSimilar = () => {
        if (seq !== activeProductRenderSeq || !document.body.contains(recGrid)) return;
        searchProducts(recQuery).then(res => {
          if (seq !== activeProductRenderSeq || !document.body.contains(recGrid)) return;
          const currentKey = normalizeRecKey({ name: title });
          const seenKeys = new Set([currentKey]);
          const recs = [];
          for (const p of (res?.products || [])) {
            const pid = String(p.productId || p.id || '');
            const rKey = normalizeRecKey(p);
            if (pid === String(productId) || !rKey || seenKeys.has(rKey)) continue;
            seenKeys.add(rKey);
            recs.push(p);
            if (recs.length >= 4) break;
          }
          if (recs.length > 0) {
            recGrid.innerHTML = recs.map(renderProductCard).join('');
            initGlassDashboardGrid(recGrid, { products: recs });
            recSection.style.display = 'block';
          }
        }).catch(() => {});
      };
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(loadSimilar, { timeout: 500 });
      } else {
        setTimeout(loadSimilar, 220);
      }
    }
  }
}

function formatAxisInr(value) {
  const n = Math.round(Number(value) || 0);
  if (n >= 100000) return `₹${(n / 100000).toFixed(n % 100000 === 0 ? 0 : 1)}L`;
  if (n >= 10000) return `₹${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k`;
  return `₹${n.toLocaleString('en-IN')}`;
}

/**
 * Monotone cubic interpolation (Fritsch-Carlson) so smooth curves never
 * overshoot observed real prices.
 */
function buildMonotonePath(coords) {
  const n = coords.length;
  if (n === 0) return '';
  if (n === 1) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  if (n === 2) {
    return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)} L ${coords[1].x.toFixed(1)} ${coords[1].y.toFixed(1)}`;
  }

  const dx = [];
  const dy = [];
  const m = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(coords[i + 1].x - coords[i].x || 1e-6);
    dy.push(coords[i + 1].y - coords[i].y);
    m.push(dy[i] / dx[i]);
  }

  const tangents = new Array(n);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (m[i - 1] + m[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        tangents[i] = tau * a * m[i];
        tangents[i + 1] = tau * b * m[i];
      }
    }
  }

  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const c1x = coords[i].x + h;
    const c1y = coords[i].y + tangents[i] * h;
    const c2x = coords[i + 1].x - h;
    const c2y = coords[i + 1].y - tangents[i + 1] * h;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${coords[i + 1].x.toFixed(1)} ${coords[i + 1].y.toFixed(1)}`;
  }
  return d;
}

function computeNiceAxis(rawMin, rawMax, targetTicks = 4) {
  let lo = Math.max(0, rawMin);
  let hi = rawMax;
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1000, ticks: [0, 500, 1000] };
  if (hi === lo) {
    const pad = Math.max(50, Math.round(hi * 0.08));
    lo = Math.max(0, hi - pad);
    hi = hi + pad;
  } else {
    const pad = (hi - lo) * 0.14;
    lo = Math.max(0, lo - pad);
    hi = hi + pad * 0.85;
  }
  const roughStep = (hi - lo) / Math.max(1, targetTicks - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, roughStep))));
  const norm = roughStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = Math.max(1, niceNorm * mag);
  const minTick = Math.max(0, Math.floor(lo / step) * step);
  const maxTick = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = minTick; v <= maxTick + step * 0.001; v += step) {
    ticks.push(Math.round(v));
    if (ticks.length >= 6) break;
  }
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}

function renderEmptyHistoryState(chartContainer, trackingSince, currentPrice, message) {
  const sinceDate = trackingSince ? new Date(trackingSince) : new Date();
  const sinceStr = escapeHtml(sinceDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }));
  const shortDate = escapeHtml(sinceDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
  const hasCur = Number.isFinite(Number(currentPrice)) && Number(currentPrice) > 0;
  const curLabel = hasCur ? formatPrice(Number(currentPrice)) : '';

  chartContainer.innerHTML = `
    <div class="ph-pro-empty">
      <div class="ph-pro-empty-canvas" aria-hidden="true">
        <svg viewBox="0 0 680 156" preserveAspectRatio="none" class="ph-pro-empty-svg">
          <defs>
            <linearGradient id="phEmptyGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--ph-c0, #0D3028)" stop-opacity="0.14" />
              <stop offset="100%" stop-color="var(--ph-c0, #0D3028)" stop-opacity="0" />
            </linearGradient>
          </defs>
          <line x1="20" y1="30" x2="660" y2="30" stroke="var(--border)" stroke-dasharray="3,4" />
          <line x1="20" y1="78" x2="660" y2="78" stroke="var(--border)" stroke-dasharray="3,4" />
          <line x1="20" y1="126" x2="660" y2="126" stroke="var(--border)" />
          <path d="M 20 82 L 540 82 L 540 126 L 20 126 Z" fill="url(#phEmptyGrad)" />
          <line x1="20" y1="82" x2="540" y2="82" stroke="var(--ph-c0, #0D3028)" stroke-width="2" stroke-dasharray="5,5" opacity="0.5" />
          <circle cx="540" cy="82" r="11" fill="var(--ph-c0, #0D3028)" fill-opacity="0.14" />
          <circle cx="540" cy="82" r="5" fill="var(--ph-c0, #0D3028)" stroke="var(--bg-surface, #fff)" stroke-width="2" />
          ${hasCur ? `<text x="540" y="61" text-anchor="middle" font-family="var(--font-mono)" font-size="11.5" font-weight="600" fill="var(--text-main)">${escapeHtml(curLabel)}</text>` : ''}
          <text x="540" y="145" text-anchor="middle" font-family="var(--font-sans)" font-size="10.5" fill="var(--text-muted)">${shortDate}</text>
        </svg>
      </div>
      <div class="ph-pro-empty-copy">
        <p class="pdp-chart-empty-title">Tracking active since ${sinceStr}</p>
        <p class="pdp-chart-empty-sub">${escapeHtml(message)}</p>
      </div>
    </div>
  `;
}

function generateStorePriceChart(chartContainer, priceHistory = [], daysLimit = 90, slot = 'inline') {
  const uid = `ph-${slot}-${Math.random().toString(36).slice(2, 7)}`;
  const width = slot === 'modal' ? 760 : 720;
  const height = slot === 'modal' ? 290 : 256;
  const padL = 62;
  const padR = 24;
  const padT = 26;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  let filtered = (priceHistory || []).filter(h => (h.daysAgo == null || h.daysAgo <= daysLimit));
  if (filtered.length < 2) filtered = (priceHistory || []).slice();

  const valid = filtered.filter(p => Number.isFinite(Number(p.price)) && Number(p.price) > 0);
  if (valid.length < 2) return false;

  const storeGroups = new Map();
  for (const pt of valid) {
    const sName = String(pt.store || 'Retailer').trim();
    if (!storeGroups.has(sName)) storeGroups.set(sName, []);
    storeGroups.get(sName).push({
      ...pt,
      price: Number(pt.price),
      ts: pt.date ? new Date(pt.date).getTime() : Date.now()
    });
  }

  const allTs = valid.map(p => (p.date ? new Date(p.date).getTime() : Date.now()));
  const minTs = Math.min(...allTs);
  const maxTs = Math.max(...allTs);
  const tsRange = maxTs - minTs;

  const allPrices = valid.map(p => Number(p.price));
  const rawMin = Math.min(...allPrices);
  const rawMax = Math.max(...allPrices);
  const avgVal = allPrices.reduce((a, b) => a + b, 0) / allPrices.length;
  const axis = computeNiceAxis(rawMin, rawMax, 4);
  const priceRange = Math.max(1, axis.max - axis.min);

  const yOf = (price) => padT + plotH - ((price - axis.min) / priceRange) * plotH;
  const avgY = yOf(avgVal);

  const paletteVars = [
    'var(--ph-c0, #0D3028)',
    'var(--ph-c1, #B56B27)',
    'var(--ph-c2, #2E6A8F)',
    'var(--ph-c3, #7D538C)',
    'var(--ph-c4, #1E7E63)'
  ];

  const seriesData = [];
  let sIdx = 0;
  let pathsHtml = '';
  let defsHtml = '';
  let legendHtml = '';
  let lowestCoord = null;

  for (const [storeName, points] of storeGroups.entries()) {
    const color = paletteVars[sIdx % paletteVars.length];
    const gradId = `${uid}-g${sIdx}`;
    const isPrimary = sIdx === 0;
    sIdx++;

    points.sort((a, b) => a.ts - b.ts);
    const coords = points.map((pt, i) => {
      const x = tsRange > 0
        ? padL + ((pt.ts - minTs) / tsRange) * plotW
        : padL + (points.length > 1 ? (i / (points.length - 1)) : 0.5) * plotW;
      const y = yOf(pt.price);
      const dateStr = pt.date
        ? new Date(pt.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
        : 'Today';
      return { x, y, price: pt.price, ts: pt.ts, dateStr, store: storeName, color };
    });

    for (const c of coords) {
      if (!lowestCoord || c.price < lowestCoord.price) lowestCoord = c;
    }

    seriesData.push({ store: storeName, color, coords });

    if (coords.length > 1) {
      const lineD = buildMonotonePath(coords);
      if (isPrimary) {
        const last = coords[coords.length - 1];
        const first = coords[0];
        const areaD = `${lineD} L ${last.x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${first.x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
        defsHtml += `
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.22" />
            <stop offset="78%" stop-color="${color}" stop-opacity="0.04" />
            <stop offset="100%" stop-color="${color}" stop-opacity="0" />
          </linearGradient>`;
        pathsHtml += `<path d="${areaD}" fill="url(#${gradId})" />`;
      }
      pathsHtml += `<path d="${lineD}" fill="none" stroke="${color}" stroke-width="${isPrimary ? '2.6' : '2'}" stroke-linecap="round" stroke-linejoin="round" />`;
    }

    const lastPt = coords[coords.length - 1];
    pathsHtml += `
      <circle cx="${lastPt.x.toFixed(1)}" cy="${lastPt.y.toFixed(1)}" r="4.5" fill="${color}" stroke="var(--bg-surface, #fff)" stroke-width="2" />
    `;
    if (coords.length <= 14) {
      for (let i = 0; i < coords.length - 1; i++) {
        const c = coords[i];
        pathsHtml += `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3" fill="${color}" stroke="var(--bg-surface, #fff)" stroke-width="1.5" opacity="0.9" />`;
      }
    }

    legendHtml += `
      <span class="ph-pro-leg-item">
        <span class="ph-pro-leg-dot" style="background:${color};"></span>
        <span>${escapeHtml(storeName)}</span>
        <strong class="ph-pro-leg-val">${formatPrice(lastPt.price)}</strong>
      </span>`;
  }

  // Highlight lowest observed point with subtle halo + legible pill badge when spread exists
  let lowBadgeHtml = '';
  if (lowestCoord && rawMax > rawMin) {
    const labelBelow = lowestCoord.y <= padT + plotH - 32;
    const lx = Math.max(padL + 22, Math.min(width - padR - 22, lowestCoord.x));
    const ly = labelBelow ? lowestCoord.y + 22 : lowestCoord.y - 16;
    lowBadgeHtml = `
      <circle cx="${lowestCoord.x.toFixed(1)}" cy="${lowestCoord.y.toFixed(1)}" r="9" fill="var(--hg-success, #0E6245)" fill-opacity="0.16" />
      <circle cx="${lowestCoord.x.toFixed(1)}" cy="${lowestCoord.y.toFixed(1)}" r="4.8" fill="var(--hg-success, #0E6245)" stroke="var(--bg-surface, #fff)" stroke-width="2" />
      <rect x="${(lx - 17).toFixed(1)}" y="${(ly - 10.5).toFixed(1)}" width="34" height="14" rx="7" fill="var(--bg-surface, #fff)" stroke="var(--hg-success, #0E6245)" stroke-width="1" stroke-opacity="0.55" />
      <text x="${lx.toFixed(1)}" y="${(ly - 0.3).toFixed(1)}" text-anchor="middle" font-family="var(--font-display)" font-size="8.5" font-weight="700" letter-spacing="0.04em" fill="var(--hg-success, #0E6245)">LOW</text>`;
  }

  // Horizontal grid + nice rounded Y-axis ticks
  const gridHtml = axis.ticks.map((tick, idx) => {
    const y = yOf(tick);
    const isBase = idx === 0;
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${width - padR}" y2="${y.toFixed(1)}"
        stroke="var(--border)" stroke-width="1" ${isBase ? '' : 'stroke-dasharray="3,4"'} />
      <text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end"
        font-family="var(--font-mono)" font-size="11" fill="var(--text-muted)">${formatAxisInr(tick)}</text>`;
  }).join('');

  // Subtle dashed Average line
  const avgLineHtml = (rawMax > rawMin) ? `
    <line x1="${padL}" y1="${avgY.toFixed(1)}" x2="${width - padR}" y2="${avgY.toFixed(1)}"
      stroke="var(--text-muted)" stroke-opacity="0.55" stroke-width="1" stroke-dasharray="5,5" />
    <text x="${width - padR}" y="${(avgY - 6).toFixed(1)}" text-anchor="end"
      font-family="var(--font-mono)" font-size="10" fill="var(--text-muted)">Avg ${formatAxisInr(avgVal)}</text>` : '';

  // X-axis date ticks (4 evenly spaced labels on real timestamp span)
  const tickCount = Math.min(slot === 'modal' ? 5 : 4, Math.max(2, valid.length));
  const xTicksHtml = [];
  for (let i = 0; i < tickCount; i++) {
    const frac = tickCount === 1 ? 0.5 : i / (tickCount - 1);
    const x = padL + frac * plotW;
    const t = tsRange > 0 ? minTs + frac * tsRange : maxTs;
    const lbl = i === tickCount - 1 && Math.abs(Date.now() - t) < 36 * 3600 * 1000
      ? 'Today'
      : new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
    const anchor = i === 0 ? 'start' : (i === tickCount - 1 ? 'end' : 'middle');
    xTicksHtml.push(`<text x="${x.toFixed(1)}" y="${height - 10}" text-anchor="${anchor}" font-family="var(--font-sans)" font-size="11" fill="var(--text-muted)">${escapeHtml(lbl)}</text>`);
  }

  chartContainer.innerHTML = `
    <div class="ph-pro-wrap">
      <div class="ph-pro-legend">${legendHtml}</div>
      <div class="ph-pro-stage">
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" class="price-chart-svg ph-pro-svg" role="img" aria-label="Observed price history chart">
          <defs>${defsHtml}</defs>
          ${gridHtml}
          ${avgLineHtml}
          ${pathsHtml}
          ${lowBadgeHtml}
          ${xTicksHtml.join('')}
          <line class="ph-crosshair-line" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--hg-accent-text, #0D3028)" stroke-width="1" stroke-dasharray="3,3" visibility="hidden" />
          <g class="ph-active-dots"></g>
          <rect class="ph-hit-area" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent" />
        </svg>
        <div class="ph-pro-tooltip" hidden></div>
      </div>
    </div>
  `;

  // Wire live crosshair + floating tooltip on pointer/touch move
  const stage = chartContainer.querySelector('.ph-pro-stage');
  const svg = chartContainer.querySelector('.ph-pro-svg');
  const crossLine = chartContainer.querySelector('.ph-crosshair-line');
  const activeDots = chartContainer.querySelector('.ph-active-dots');
  const tooltip = chartContainer.querySelector('.ph-pro-tooltip');
  if (!stage || !svg || !crossLine || !activeDots || !tooltip) return true;

  const flatPoints = seriesData.flatMap(s => s.coords);
  const updateAtClientX = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((clientX - rect.left) / rect.width) * width;
    if (svgX < padL - 10 || svgX > width - padR + 10) {
      crossLine.setAttribute('visibility', 'hidden');
      activeDots.innerHTML = '';
      tooltip.hidden = true;
      return;
    }

    let nearest = flatPoints[0];
    let bestDist = Infinity;
    for (const pt of flatPoints) {
      const dist = Math.abs(pt.x - svgX);
      if (dist < bestDist) {
        bestDist = dist;
        nearest = pt;
      }
    }
    if (!nearest) return;

    crossLine.setAttribute('x1', nearest.x.toFixed(1));
    crossLine.setAttribute('x2', nearest.x.toFixed(1));
    crossLine.setAttribute('visibility', 'visible');

    // Collect closest observation per store around that timestamp/x
    const rowItems = [];
    let dotSvg = '';
    for (const s of seriesData) {
      let sp = s.coords[0];
      let dMin = Infinity;
      for (const c of s.coords) {
        const d = Math.abs(c.x - nearest.x);
        if (d < dMin) {
          dMin = d;
          sp = c;
        }
      }
      if (sp && dMin <= Math.max(48, plotW * 0.16)) {
        rowItems.push(sp);
        dotSvg += `<circle cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" r="6" fill="${sp.color}" stroke="var(--bg-surface, #fff)" stroke-width="2.5" />`;
      }
    }
    activeDots.innerHTML = dotSvg;

    const deltaAvg = Math.round(nearest.price - avgVal);
    const deltaHtml = (rawMax > rawMin && deltaAvg !== 0)
      ? `<span class="ph-tt-delta ${deltaAvg < 0 ? 'is-low' : 'is-high'}">${deltaAvg < 0 ? '▼' : '▲'} ${formatPrice(Math.abs(deltaAvg))} vs avg</span>`
      : '';

    tooltip.innerHTML = `
      <div class="ph-tt-date">${escapeHtml(nearest.dateStr)}</div>
      ${rowItems.map(r => `
        <div class="ph-tt-row">
          <span class="ph-tt-store"><span class="ph-tt-dot" style="background:${r.color};"></span>${escapeHtml(r.store)}</span>
          <strong class="ph-tt-price">${formatPrice(r.price)}</strong>
        </div>
      `).join('')}
      ${deltaHtml}
    `;
    tooltip.hidden = false;

    const leftPct = (nearest.x / width) * 100;
    const placeRight = leftPct < 58;
    tooltip.style.left = placeRight ? `calc(${leftPct.toFixed(1)}% + 14px)` : 'auto';
    tooltip.style.right = placeRight ? 'auto' : `calc(${(100 - leftPct).toFixed(1)}% + 14px)`;
    tooltip.style.top = `${Math.max(4, Math.min(42, (nearest.y / height) * 100 - 20)).toFixed(1)}%`;
  };

  const hideTip = () => {
    crossLine.setAttribute('visibility', 'hidden');
    activeDots.innerHTML = '';
    tooltip.hidden = true;
  };

  stage.addEventListener('pointermove', (e) => updateAtClientX(e.clientX));
  stage.addEventListener('pointerdown', (e) => updateAtClientX(e.clientX));
  stage.addEventListener('pointerleave', hideTip);
  return true;
}

export function renderChartJsOrSvg(chartContainer, priceHistory = [], daysLimit = 90, stores = [], lowestPrice = 0, highestPrice = 0, slot = 'inline') {
  if (!chartContainer) return;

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
    renderEmptyHistoryState(
      chartContainer,
      trackingSince,
      lowestPrice || normalizedPoints[0]?.price,
      'Trend curves appear automatically once at least 2 real price checks are recorded.'
    );
    return;
  }

  // Render our interactive editorial SVG chart directly (zero external CDN weight,
  // full Light/Dark forest emerald parity, live crosshair tooltip).
  const ok = generateStorePriceChart(chartContainer, normalizedPoints, daysLimit, slot);
  if (!ok) {
    renderEmptyHistoryState(
      chartContainer,
      trackingSince,
      lowestPrice || normalizedPoints[0]?.price,
      `No price checks within the last ${daysLimit} days yet — try a wider range above.`
    );
  }
}
