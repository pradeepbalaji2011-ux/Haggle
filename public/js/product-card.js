/**
 * public/js/product-card.js — Product Card & Glass Dashboard Hover-Reveal Component
 *
 * Features:
 * - Mobile-first product card (photo, name, lowest price in INR, store count, rating)
 * - Glassmorphism hover-reveal dashboard triggered by 80px cursor proximity
 *   (single delegated mousemove listener on grid container, 60fps rAF + transform/opacity)
 * - 3D cursor-tracking tilt (max 6deg) + specular spotlight (--mx / --my)
 * - Tap-to-toggle on touch devices, prefers-reduced-motion support
 * - Staggered rows: thumbnail+name+wishlist, best price+discount, seller bar chart,
 *   price range + avg marker, rating+reviews+stock, "Start Haggling" & "Compare Sellers" CTAs
 */

import { formatPrice as formatInr } from './config.js';
import { Wishlist } from './wishlist.js';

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
  [/tata/i,     '#0F172A'],
  [/indiamart/i,'#00A699']
];

export function storeColor(storeName = '') {
  for (const [re, color] of STORE_COLORS) {
    if (re.test(storeName)) return color;
  }
  return '#22D3EE';
}

export function decodeEntities(str = '') {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function buildDetailUrl(product, prodId) {
  return `#/product/${encodeURIComponent(prodId)}?title=${encodeURIComponent(product.name || '')}&image=${encodeURIComponent(product.image || '')}&price=${encodeURIComponent(product.price || '')}&store=${encodeURIComponent(product.store || '')}&brand=${encodeURIComponent(product.brand || '')}&rating=${encodeURIComponent(product.rating || '')}&pageToken=${encodeURIComponent(product.pageToken || '')}&buyUrl=${encodeURIComponent(product.buyUrl || '')}`;
}

function heartSvg(filled = false) {
  return filled
    ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>'
    : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>';
}

function getSellerOffers(product, primaryStore, lowestPrice) {
  if (Array.isArray(product.stores) && product.stores.length > 0) {
    const valid = product.stores
      .filter(s => s && Number.isFinite(Number(s.price)) && Number(s.price) > 0)
      .map(s => ({ store: s.store || 'Store', price: Number(s.price) }))
      .sort((a, b) => a.price - b.price);
    if (valid.length > 0) return valid;
  }
  if (Number.isFinite(Number(lowestPrice)) && Number(lowestPrice) > 0) {
    return [{ store: primaryStore || 'Verified Store', price: Number(lowestPrice) }];
  }
  return [];
}

/**
 * Creates HTML string for a product card with Glass Dashboard overlay
 *
 * @param {object} product - Product object
 * @returns {string} HTML string
 */
export function renderProductCard(product) {
  const prodId = product.productId || product.id || encodeURIComponent(product.name);
  const detailUrl = buildDetailUrl(product, prodId);

  const safeImg = (typeof product.image === 'string' && (product.image.startsWith('https://') || product.image.startsWith('/')))
    ? product.image
    : '';

  const imageSrc = safeImg
    ? `<img src="${escapeHtml(safeImg)}" alt="${escapeHtml(product.name)}" class="card-img" loading="lazy" referrerpolicy="no-referrer" onerror="this.onerror=null; this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22200%22 viewBox=%220 0 200 200%22><rect fill=%22%231A1A20%22 width=%22200%22 height=%22200%22/><text fill=%22%239A9AA8%22 font-family=%22sans-serif%22 font-size=%2214%22 dy=%2210.5%22 font-weight=%22bold%22 x=%2250%25%22 y=%2250%25%22 text-anchor=%22middle%22>No Image</text></svg>';">`
    : `<div class="card-img-placeholder" aria-hidden="true">\uD83D\uDECD\uFE0F</div>`;

  const thumbHtml = safeImg
    ? `<img src="${escapeHtml(safeImg)}" alt="" class="gd-thumb" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';">`
    : `<span class="gd-thumb gd-thumb-fallback" aria-hidden="true">H</span>`;

  const lowestPrice = product.lowestPrice ?? product.price;
  const primaryStore = product.store || (product.stores && product.stores[0]?.store) || 'Verified Retailer';
  const sellerOffers = getSellerOffers(product, primaryStore, lowestPrice);
  const storeCount = Math.max(product.storeCount || 0, sellerOffers.length || 1);
  const storeCountText = storeCount > 1 ? `${storeCount} store offers` : primaryStore;

  const prices = sellerOffers.map(o => o.price);
  const minP = prices.length > 0 ? Math.min(...prices) : Number(lowestPrice || 0);
  const maxP = prices.length > 0 ? Math.max(...prices) : minP;
  const avgP = prices.length > 0 ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : minP;

  const listPrice = Number(product.originalPrice || product.mrp || 0) || (product.savings > 0 && minP > 0 ? minP + Number(product.savings) : 0);
  const discountPct = listPrice > minP && minP > 0 ? Math.round(((listPrice - minP) / listPrice) * 100) : 0;
  const discountBadgeHtml = discountPct > 0
    ? `<span class="gd-discount-badge">-${discountPct}%</span>`
    : (product.savings > 0 ? `<span class="gd-discount-badge">Save ${formatPrice(product.savings)}</span>` : '');

  // Mini seller bar chart (up to 4 sellers)
  const topOffers = sellerOffers.slice(0, 4);
  const barMax = maxP > 0 ? maxP : 1;
  const barsHtml = topOffers.length > 0
    ? topOffers.map((o, idx) => {
        const pct = Math.max(22, Math.round((o.price / barMax) * 100));
        const isCheapest = idx === 0;
        const shortStore = escapeHtml(o.store.split(' ')[0].slice(0, 9));
        return `
          <div class="gd-bar-col ${isCheapest ? 'is-cheapest' : ''}" title="${escapeHtml(o.store)}: ${formatPrice(o.price)}">
            <div class="gd-bar-track">
              <div class="gd-bar-fill" style="height: ${pct}%"></div>
            </div>
            <span class="gd-bar-label">${shortStore}</span>
          </div>
        `;
      }).join('')
    : '<div class="gd-bar-empty">Live seller offers loaded on detail view</div>';

  // Average marker position on price range track
  const rangeSpan = maxP - minP;
  const avgMarkerPct = rangeSpan > 0 ? Math.max(8, Math.min(92, Math.round(((avgP - minP) / rangeSpan) * 100))) : 50;

  const ratingHtml = product.rating
    ? `<span class="card-rating">\u2605 ${Number(product.rating).toFixed(1)}${product.reviews ? ` <span class="card-reviews">(${Number(product.reviews).toLocaleString('en-IN')})</span>` : ''}</span>`
    : `<span class="card-rating-na">Ratings at checkout</span>`;

  const gdRatingHtml = product.rating
    ? `<span class="gd-rating">\u2605 ${Number(product.rating).toFixed(1)}${product.reviews ? ` <em>(${Number(product.reviews).toLocaleString('en-IN')})</em>` : ''}</span>`
    : `<span class="gd-rating gd-rating-muted">Verified listing</span>`;

  const isAvailable = product.inStock !== false && product.outOfStock !== true;
  const stockBadge = isAvailable
    ? `<span class="stock-badge in-stock">\u25CF In stock</span>`
    : `<span class="stock-badge out-of-stock">\u25CB Not available</span>`;

  const gdStockBadge = isAvailable
    ? `<span class="gd-stock in-stock">\u25CF In stock</span>`
    : `<span class="gd-stock out-of-stock">\u25CB Out of stock</span>`;

  return `
    <article class="product-card" data-product-id="${escapeHtml(prodId)}">
      <div class="gd-specular" aria-hidden="true"></div>
      <a href="${detailUrl}" class="card-link" aria-label="View details for ${escapeHtml(product.name)}">
        <div class="card-image-wrap">
          ${imageSrc}
          <div class="card-badge-row">
            ${stockBadge}
            ${product.savings > 0 ? `<span class="card-savings-badge">Save ${formatPrice(product.savings)}</span>` : ''}
          </div>
        </div>
        <div class="card-content">
          <div class="card-meta-top">
            <span class="card-brand">${escapeHtml(product.brand || 'Electronics')}</span>
            <span class="card-store-count">${escapeHtml(storeCountText)}</span>
          </div>
          <h3 class="card-title" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</h3>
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

      <!-- Frosted Glass Hover-Reveal Dashboard -->
      <div class="glass-dashboard" role="region" aria-label="Quick comparison for ${escapeHtml(product.name)}">
        <div class="gd-row gd-head" style="--stagger: 0">
          <div class="gd-title-wrap">
            ${thumbHtml}
            <span class="gd-name" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</span>
          </div>
          <button type="button" class="gd-wishlist-btn" data-product-id="${escapeHtml(prodId)}" aria-label="Toggle wishlist" title="Save to wishlist">
            ${heartSvg(false)}
          </button>
        </div>

        <div class="gd-row gd-price-row" style="--stagger: 1">
          <div class="gd-price-main">
            <span class="gd-best-price">${formatPrice(minP || lowestPrice)}</span>
            <span class="gd-sellers-count">across ${storeCount} seller${storeCount === 1 ? '' : 's'}</span>
          </div>
          ${discountBadgeHtml}
        </div>

        <div class="gd-row gd-chart-row" style="--stagger: 2">
          <div class="gd-bars">${barsHtml}</div>
        </div>

        <div class="gd-row gd-range-row" style="--stagger: 3">
          <div class="gd-range-labels">
            <span>${formatPrice(minP)}</span>
            <span class="gd-avg-label">Avg ${formatPrice(avgP)}</span>
            <span>${formatPrice(maxP)}</span>
          </div>
          <div class="gd-range-track">
            <div class="gd-range-fill"></div>
            <span class="gd-avg-marker" style="left: ${avgMarkerPct}%" title="Market avg: ${formatPrice(avgP)}"></span>
          </div>
        </div>

        <div class="gd-row gd-meta-row" style="--stagger: 4">
          ${gdRatingHtml}
          ${gdStockBadge}
        </div>

        <div class="gd-row gd-cta-row" style="--stagger: 5">
          <a href="${detailUrl}" class="gd-cta-primary">Start Haggling</a>
          <a href="${detailUrl}" class="gd-cta-secondary">Compare Sellers</a>
        </div>
      </div>
    </article>
  `;
}

/**
 * Attaches a single delegated cursor-proximity + 3D tilt + touch-tap controller
 * to a product card grid container (60fps rAF, no per-card mousemove listeners).
 *
 * @param {HTMLElement} gridEl
 * @param {{ products?: Array }} options
 */
export function initGlassDashboardGrid(gridEl, options = {}) {
  if (!gridEl) return;

  // Clean up previous controller if re-initialized on the same grid node
  if (typeof gridEl._gdCleanup === 'function') {
    gridEl._gdCleanup();
  }

  const productMap = new Map();
  (options.products || []).forEach(p => {
    const id = String(p.productId || p.id || encodeURIComponent(p.name));
    productMap.set(id, p);
  });

  // Sync wishlist saved state on visible cards
  Wishlist.getItems().then(items => {
    const savedIds = new Set((items || []).map(i => String(i.productId || i.id)));
    gridEl.querySelectorAll('.gd-wishlist-btn').forEach(btn => {
      const pid = btn.getAttribute('data-product-id');
      const isSaved = savedIds.has(String(pid));
      btn.classList.toggle('saved', isSaved);
      btn.innerHTML = heartSvg(isSaved);
    });
  }).catch(() => {});

  const PROXIMITY_RADIUS = 80;
  const MAX_TILT_DEG = 6;
  const mqReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const isTouchDevice = () => window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches;

  let rafId = null;
  let lastX = -9999;
  let lastY = -9999;

  const resetAllCards = () => {
    gridEl.querySelectorAll('.product-card').forEach(card => {
      card.style.setProperty('--prox', '0');
      card.style.setProperty('--rx', '0deg');
      card.style.setProperty('--ry', '0deg');
      card.classList.remove('is-active', 'is-proximate', 'is-hovered');
    });
  };

  const updateProximity = () => {
    rafId = null;
    if (isTouchDevice()) return;

    const cards = gridEl.querySelectorAll('.product-card');
    const reduced = mqReduce.matches;

    cards.forEach(card => {
      const rect = card.getBoundingClientRect();
      const dx = Math.max(rect.left - lastX, 0, lastX - rect.right);
      const dy = Math.max(rect.top - lastY, 0, lastY - rect.bottom);
      const dist = Math.hypot(dx, dy);

      if (dist >= PROXIMITY_RADIUS) {
        card.style.setProperty('--prox', '0');
        card.style.setProperty('--rx', '0deg');
        card.style.setProperty('--ry', '0deg');
        card.classList.remove('is-active', 'is-proximate', 'is-hovered');
        return;
      }

      const prox = dist === 0 ? 1 : Math.max(0, Math.min(1, 1 - dist / PROXIMITY_RADIUS));
      card.style.setProperty('--prox', prox.toFixed(3));
      card.classList.toggle('is-proximate', prox > 0.02);

      // Spotlight coordinates inside card
      const mx = Math.max(0, Math.min(rect.width, lastX - rect.left));
      const my = Math.max(0, Math.min(rect.height, lastY - rect.top));
      card.style.setProperty('--mx', `${mx.toFixed(1)}px`);
      card.style.setProperty('--my', `${my.toFixed(1)}px`);

      if (dist === 0) {
        card.classList.add('is-active', 'is-hovered');
        if (!reduced && rect.width > 0 && rect.height > 0) {
          const normX = ((lastX - rect.left) / rect.width) * 2 - 1;  // -1..1
          const normY = ((lastY - rect.top) / rect.height) * 2 - 1;  // -1..1
          const rx = (-normY * MAX_TILT_DEG).toFixed(2);
          const ry = (normX * MAX_TILT_DEG).toFixed(2);
          card.style.setProperty('--rx', `${rx}deg`);
          card.style.setProperty('--ry', `${ry}deg`);
        } else {
          card.style.setProperty('--rx', '0deg');
          card.style.setProperty('--ry', '0deg');
        }
      } else {
        card.classList.remove('is-hovered');
        // Keep panel materialized when very close (> 0.65), fade smoothly otherwise
        card.classList.toggle('is-active', prox > 0.65);
        card.style.setProperty('--rx', '0deg');
        card.style.setProperty('--ry', '0deg');
      }
    });
  };

  const onMouseMove = (e) => {
    if (isTouchDevice()) return;
    lastX = e.clientX;
    lastY = e.clientY;
    if (!rafId) {
      rafId = requestAnimationFrame(updateProximity);
    }
  };

  const onMouseLeave = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    resetAllCards();
  };

  // Delegated click for wishlist toggle & touch tap-to-toggle
  const onClick = async (e) => {
    const wishBtn = e.target.closest('.gd-wishlist-btn');
    if (wishBtn) {
      e.preventDefault();
      e.stopPropagation();
      const pid = wishBtn.getAttribute('data-product-id');
      if (!pid) return;

      const isSaved = wishBtn.classList.contains('saved');
      if (isSaved) {
        await Wishlist.remove(pid);
        wishBtn.classList.remove('saved');
        wishBtn.innerHTML = heartSvg(false);
      } else {
        const prod = productMap.get(String(pid)) || { id: pid, productId: pid, name: 'Product' };
        await Wishlist.add({
          id: pid,
          productId: pid,
          name: prod.name || 'Product',
          price: prod.lowestPrice ?? prod.price,
          addedPrice: prod.lowestPrice ?? prod.price,
          store: prod.store || 'Verified Store',
          image: prod.image || '',
          buyUrl: prod.buyUrl || ''
        });
        wishBtn.classList.add('saved');
        wishBtn.innerHTML = heartSvg(true);
      }
      return;
    }

    // Touch devices: first tap reveals the glass dashboard; tapping CTA links navigates
    if (isTouchDevice()) {
      const ctaLink = e.target.closest('.gd-cta-primary, .gd-cta-secondary');
      if (ctaLink) return; // allow navigation

      const card = e.target.closest('.product-card');
      if (!card) return;

      if (!card.classList.contains('is-active')) {
        e.preventDefault();
        gridEl.querySelectorAll('.product-card.is-active').forEach(c => {
          if (c !== card) {
            c.classList.remove('is-active');
            c.style.setProperty('--prox', '0');
          }
        });
        card.classList.add('is-active');
        card.style.setProperty('--prox', '1');
      } else {
        // Second tap outside CTAs closes panel
        e.preventDefault();
        card.classList.remove('is-active');
        card.style.setProperty('--prox', '0');
      }
    }
  };

  gridEl.addEventListener('mousemove', onMouseMove, { passive: true });
  gridEl.addEventListener('mouseleave', onMouseLeave);
  gridEl.addEventListener('click', onClick);

  gridEl._gdCleanup = () => {
    if (rafId) cancelAnimationFrame(rafId);
    gridEl.removeEventListener('mousemove', onMouseMove);
    gridEl.removeEventListener('mouseleave', onMouseLeave);
    gridEl.removeEventListener('click', onClick);
  };
}
