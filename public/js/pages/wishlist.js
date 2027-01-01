/**
 * public/js/pages/wishlist.js — Dedicated Saved Wishlist Page (#/wishlist)
 *
 * Shows ONLY saved wishlist items for both guests (localStorage) and logged-in
 * users (synced server account). Alerts and account details live on their own pages.
 */

import { AuthState } from '../auth.js';
import { buildAffiliateGoUrl } from '../api.js';
import { Wishlist } from '../wishlist.js';
import { escapeHtml, formatPrice } from '../product-card.js?v=2';
import { proxyImg, decodeEntities, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from '../img.js';
import { buildCardSeoMicrodata } from '../seo-client.js';

const ICONS = {
  heart: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>',
  search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
  trash: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>'
};

function safeExternalUrl(url) {
  if (typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function renderWishlistCards(items, filterText = '') {
  if (!items || items.length === 0) {
    if (filterText) {
      return `
        <div class="wishlist-empty-box">
          <span class="empty-icon" aria-hidden="true">${ICONS.search}</span>
          <h3>No matching saved items</h3>
          <p>Nothing in your wishlist matched “${escapeHtml(filterText)}”.</p>
        </div>
      `;
    }
    return `
      <div class="wishlist-empty-box">
        <span class="empty-icon" aria-hidden="true">${ICONS.heart}</span>
        <h3>Your wishlist is empty</h3>
        <p>Tap the heart icon on any product page to save it here and compare price changes later.</p>
        <a href="#/" class="browse-link">Explore Products →</a>
      </div>
    `;
  }

  return items.map(item => {
    const prodId = item.id || item.productId;
    const cleanName = decodeEntities(item.name || 'Product');
    const detailUrl = `#/product/${encodeURIComponent(prodId)}?title=${encodeURIComponent(cleanName)}&price=${encodeURIComponent(item.price || '')}&store=${encodeURIComponent(item.store || '')}&image=${encodeURIComponent(item.image || '')}`;

    const currentP = Number(item.price);
    const addedP = Number(item.addedPrice ?? item.price);
    let diffText = '';
    if (Number.isFinite(currentP) && Number.isFinite(addedP) && addedP > 0 && currentP > 0) {
      if (currentP < addedP) {
        diffText = `<span class="hg-saved-diff is-drop">Dropped ${formatPrice(addedP - currentP)} since added</span>`;
      } else if (currentP > addedP) {
        diffText = `<span class="hg-saved-diff">Added at ${formatPrice(addedP)}</span>`;
      } else {
        diffText = `<span class="hg-saved-diff">Unchanged since added</span>`;
      }
    }

    const safeBuyUrl = safeExternalUrl(item.buyUrl);
    const trackedBuyUrl = safeBuyUrl ? (buildAffiliateGoUrl(safeBuyUrl, item.platformId || '') || safeBuyUrl) : '';
    const buyBtn = trackedBuyUrl
      ? `<a href="${escapeHtml(trackedBuyUrl)}" target="_blank" rel="noopener sponsored" class="wishlist-buy-link">
           <span>Buy at ${escapeHtml(item.store || 'Store')}</span>
           <span aria-hidden="true">↗</span>
         </a>`
      : `<a href="${detailUrl}" class="wishlist-buy-link"><span>Compare Prices</span><span aria-hidden="true">→</span></a>`;

    const imgUrl = isValidProductImageUrl(item.image) ? proxyImg(item.image) : '';
    const seo = buildCardSeoMicrodata({
      product: item,
      prodId,
      name: cleanName,
      brand: decodeEntities(item.brand || ''),
      store: item.store || 'Verified Store',
      price: currentP,
      image: isValidProductImageUrl(item.image) ? item.image : '',
      inStock: item.inStock !== false
    });
    const savedDate = item.savedAt
      ? new Date(item.savedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
      : '';

    return `
      <article class="wishlist-item-card hg-dedicated-item" data-item-id="${escapeHtml(prodId)}" itemscope itemtype="https://schema.org/Product" ${seo.dataAttrs}>
        ${seo.microdataHtml}
        <a href="${detailUrl}" class="wishlist-thumb-link" title="${escapeHtml(seo.altText)}">
          ${imgUrl
            ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(seo.altText)}" title="${escapeHtml(seo.altText)}" itemprop="image" class="wishlist-item-img" ${IMG_PERF_ATTRS} width="96" height="96" referrerpolicy="no-referrer" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />`
            : PRODUCT_NO_IMG_HTML}
        </a>
        <div class="wishlist-item-info">
          <div class="hg-dedicated-meta">
            <span>${escapeHtml(item.store || 'Verified Store')}</span>
            ${savedDate ? `<span aria-hidden="true">·</span><span>Saved ${escapeHtml(savedDate)}</span>` : ''}
          </div>
          <a href="${detailUrl}" class="wishlist-item-title-link">
            <h3 class="wishlist-item-name" title="${escapeHtml(cleanName)}">${escapeHtml(cleanName)}</h3>
          </a>
          <div class="wishlist-price-block">
            <span class="wishlist-current-price">${currentP > 0 ? formatPrice(currentP) : 'Check live price'}</span>
            ${diffText}
          </div>
        </div>
        <div class="wishlist-item-actions">
          ${buyBtn}
          <a href="${detailUrl}" class="hg-secondary-action-link">Details</a>
          <button type="button" class="remove-wishlist-btn" data-id="${escapeHtml(prodId)}" aria-label="Remove ${escapeHtml(cleanName)} from wishlist">
            ${ICONS.trash}<span>Remove</span>
          </button>
        </div>
      </article>
    `;
  }).join('');
}

export async function renderWishlistPage(container) {
  if (!container) return;

  container.innerHTML = `
    <div class="profile-page-loading">
      <div class="spinner"></div>
      <p>Loading your wishlist...</p>
    </div>
  `;

  const user = AuthState.getCurrentUser() || await AuthState.syncCurrentUser();
  const allItems = await Wishlist.getItems();
  let filterText = '';
  let sortMode = 'recent';

  const getVisibleItems = () => {
    const q = filterText.trim().toLowerCase();
    const filtered = q
      ? allItems.filter(it => `${it.name || ''} ${it.store || ''}`.toLowerCase().includes(q))
      : [...allItems];
    if (sortMode === 'price-asc') {
      filtered.sort((a, b) => (Number(a.price) || Infinity) - (Number(b.price) || Infinity));
    } else if (sortMode === 'price-desc') {
      filtered.sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
    }
    return filtered;
  };

  container.innerHTML = `
    <div class="hg-dedicated-page">
      <header class="hg-dedicated-header">
        <div>
          <h1 class="hg-dedicated-title">Saved Wishlist</h1>
          <p class="hg-dedicated-subtitle">
            <span>${allItems.length} saved item${allItems.length === 1 ? '' : 's'}</span>
            <span aria-hidden="true">·</span>
            <span>${user ? 'Synced to your account' : 'Saved on this device'}</span>
          </p>
        </div>
        <div class="hg-dedicated-header-links">
          <a href="#/alerts" class="hg-subtle-nav-link">Price Alerts →</a>
        </div>
      </header>

      ${!user ? `
      <div class="wishlist-guest-banner hg-sync-banner">
        <div>
          <strong>Keep your wishlist across devices</strong>
          <p>Sign in with Google anytime to sync saved items and price history.</p>
        </div>
        <a href="#/profile" class="header-login-btn" style="text-decoration:none;">Sign In →</a>
      </div>
      ` : ''}

      ${allItems.length >= 2 ? `
      <div class="hg-dedicated-toolbar">
        <label class="hg-toolbar-search">
          ${ICONS.search}
          <input type="search" id="wishlistFilterInput" placeholder="Filter saved items..." autocomplete="off" />
        </label>
        <label class="hg-toolbar-sort">
          <span>Sort</span>
          <select id="wishlistSortSelect" aria-label="Sort wishlist items">
            <option value="recent">Recently saved</option>
            <option value="price-asc">Price: Low to High</option>
            <option value="price-desc">Price: High to Low</option>
          </select>
        </label>
      </div>
      ` : ''}

      <section class="profile-wishlist-panel hg-dedicated-panel" aria-label="Saved wishlist items">
        <div id="wishlistListHost" class="wishlist-cards-list">
          ${renderWishlistCards(getVisibleItems(), filterText)}
        </div>
      </section>
    </div>
  `;

  const host = container.querySelector('#wishlistListHost');
  const wireRemove = () => {
    host?.querySelectorAll('.remove-wishlist-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const pid = btn.getAttribute('data-id');
        if (!pid) return;
        btn.disabled = true;
        await Wishlist.remove(pid);
        await renderWishlistPage(container);
      });
    });
  };
  wireRemove();

  const rerenderList = () => {
    if (!host) return;
    host.innerHTML = renderWishlistCards(getVisibleItems(), filterText);
    wireRemove();
  };

  container.querySelector('#wishlistFilterInput')?.addEventListener('input', (e) => {
    filterText = e.target.value || '';
    rerenderList();
  });
  container.querySelector('#wishlistSortSelect')?.addEventListener('change', (e) => {
    sortMode = e.target.value || 'recent';
    rerenderList();
  });
}
