/**
 * public/js/product-card.js — Product Card Component
 *
 * Clean retail product card: photo, brand, store count, title, lowest price,
 * rating, and availability. Clicking anywhere on the card navigates directly
 * to the product details & store comparison page.
 */

import { formatPrice as formatInr } from './config.js';
import { proxyImg, decodeEntities as sharedDecodeEntities, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from './img.js';
import { buildCardSeoMicrodata } from './seo-client.js';

export function escapeHtml(str = '') {
  return String(str || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

export function formatPrice(value) {
  if (value == null || !Number.isFinite(Number(value))) {
    return 'Price unavailable';
  }
  return formatInr(Number(value));
}

const STORE_COLORS = [
  [/amazon/i,   '#FF9900'],
  [/flipkart/i, '#2874F0'],
  [/myntra/i,   '#FF3F6C'],
  [/ajio/i,     '#2C4152'],
  [/meesho/i,   '#9F2089'],
  [/jiomart/i,  '#0078AD'],
  [/shopsy/i,   '#7C3AED'],
  [/snapdeal/i, '#E40046'],
  [/nykaa/i,    '#FC2779'],
  [/firstcry/i, '#FF6F61'],
  [/tata/i,         '#0F172A'],
  [/indiamart/i,    '#00A699'],
  [/vijay\s*sales/i,'#E11D48'],
  [/bigbasket/i,    '#689F38'],
  [/vivo/i,         '#415FFF'],
  [/snapmint/i,     '#16A34A'],
  [/pai\s*international/i, '#DC2626'],
  [/poorvika/i,     '#EA580C'],
  [/sangeetha/i,    '#0F172A']
];

export function storeColor(storeName = '') {
  for (const [re, color] of STORE_COLORS) {
    if (re.test(storeName)) return color;
  }
  return '#0F52BA';
}

export function decodeEntities(str = '') {
  return sharedDecodeEntities(str);
}

export function buildDetailUrl(product, prodId = product?.id || product?.productId || product?.name || '') {
  if (product.id && product.seo?.canonicalPath === `/product/${encodeURIComponent(product.id)}`) return product.seo.canonicalPath;
  const cleanName = decodeEntities(product.name || '');
  const cleanBrand = decodeEntities(product.brand || '');
  const cleanImg = isValidProductImageUrl(product.image) ? product.image : '';
  return `#/product/${encodeURIComponent(prodId)}?title=${encodeURIComponent(cleanName)}&image=${encodeURIComponent(cleanImg)}&price=${encodeURIComponent(product.price || '')}&store=${encodeURIComponent(product.store || '')}&brand=${encodeURIComponent(cleanBrand)}&rating=${encodeURIComponent(product.rating || '')}&pageToken=${encodeURIComponent(product.pageToken || '')}&buyUrl=${encodeURIComponent(product.buyUrl || '')}`;
}

/**
 * Creates HTML string for a clean clickable product card that opens product details.
 *
 * @param {object} product - Product object
 * @returns {string} HTML string
 */
export function renderProductCard(product) {
  const prodId = product.productId || product.id || encodeURIComponent(product.name);
  const detailUrl = buildDetailUrl(product, prodId);

  const cleanName = decodeEntities(product.name || 'Product');
  const cleanBrand = decodeEntities(product.brand || 'Retail');
  const safeImg = (typeof product.image === 'string' && (product.image.startsWith('/') || isValidProductImageUrl(product.image)))
    ? product.image
    : '';

  const proxiedImg = safeImg ? proxyImg(safeImg) : '';

  const lowestPrice = product.price ?? product.lowestPrice;
  const primaryStore = product.store || (product.stores && product.stores[0]?.store) || 'Verified Retailer';
  const offerCount = Array.isArray(product.stores)
    ? product.stores.filter(s => s && Number.isFinite(Number(s.price)) && Number(s.price) > 0).length
    : 0;
  const storeCount = Math.max(product.storeCount || 0, offerCount || 1);
  const storeCountText = storeCount > 1 ? `${storeCount} store offers` : primaryStore;

  const ratingHtml = product.rating
    ? `<span class="card-rating">\u2605 ${Number(product.rating).toFixed(1)}${product.reviews ? ` <span class="card-reviews">(${Number(product.reviews).toLocaleString('en-IN')})</span>` : ''}</span>`
    : `<span class="card-rating-na">Ratings at checkout</span>`;

  const isAvailable = product.inStock !== false && product.outOfStock !== true;
  const stockBadge = isAvailable
    ? `<span class="stock-badge in-stock">\u25CF In stock</span>`
    : `<span class="stock-badge out-of-stock">\u25CB Not available</span>`;

  const seo = buildCardSeoMicrodata({
    product,
    prodId,
    name: cleanName,
    brand: cleanBrand,
    store: primaryStore,
    price: lowestPrice,
    image: safeImg.startsWith('http') ? safeImg : '',
    inStock: isAvailable,
    rating: product.rating,
    reviews: product.reviews
  });

  const imageSrc = proxiedImg
    ? `<img src="${escapeHtml(proxiedImg)}" alt="${escapeHtml(seo.altText)}" title="${escapeHtml(seo.altText)}" itemprop="image" class="card-img" loading="lazy" ${IMG_PERF_ATTRS} onerror="this.onerror=null; this.src='${IMG_FALLBACK}';">`
    : PRODUCT_NO_IMG_HTML;

  return `
    <article class="product-card" data-product-id="${escapeHtml(prodId)}" itemscope itemtype="https://schema.org/Product" ${seo.dataAttrs}>
      ${seo.microdataHtml}
      <a href="${detailUrl}" class="card-link" title="${escapeHtml(seo.altText)}" aria-label="${escapeHtml(`Compare prices for ${seo.altText}`)}">
        <div class="card-image-wrap">
          ${imageSrc}
          <div class="card-badge-row">
            ${stockBadge}
            ${product.savings > 0 ? `<span class="card-savings-badge">Save ${formatPrice(product.savings)}</span>` : ''}
          </div>
        </div>
        <div class="card-content">
          <div class="card-meta-top">
            <span class="card-brand">${escapeHtml(cleanBrand)}</span>
            <span class="card-store-count">${escapeHtml(storeCountText)}</span>
          </div>
          <h3 class="card-title" title="${escapeHtml(cleanName)}">${escapeHtml(cleanName)}</h3>
          <div class="card-pricing-row">
            <div class="price-stack">
              <span class="card-price-label">Lowest at <strong class="store-highlight">${escapeHtml(primaryStore)}</strong></span>
              <div class="card-price">${formatPrice(lowestPrice)}</div>
            </div>
          </div>
          <div class="card-meta-bottom">
            ${ratingHtml}
            <span class="card-view-btn">Compare Stores \u2197</span>
          </div>
        </div>
      </a>
    </article>
  `;
}

/**
 * Retained as a no-op export for backwards compatibility with existing grid callers.
 * The hover/click glass dashboard overlay has been removed so cards open details directly.
 */
export function initGlassDashboardGrid(gridEl) {
  if (gridEl && typeof gridEl._gdCleanup === 'function') {
    gridEl._gdCleanup();
    gridEl._gdCleanup = null;
  }
}
