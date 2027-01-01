/**
 * public/js/pages/alerts.js — Dedicated Price Drop Alerts Page (#/alerts)
 *
 * Shows ONLY price drop alerts for both guests (localStorage) and logged-in
 * users (synced account + email alerts). Wishlist and account details live separately.
 */

import { AuthState } from '../auth.js';
import { buildAffiliateGoUrl } from '../api.js';
import { PriceAlerts } from '../alerts.js';
import { escapeHtml, formatPrice } from '../product-card.js?v=2';
import { proxyImg, decodeEntities, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from '../img.js';
import { buildCardSeoMicrodata } from '../seo-client.js';

const ICONS = {
  bell: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  check: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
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

function isTargetReached(alert) {
  const targetP = Number(alert.targetPrice);
  const currentP = Number(alert.currentPrice);
  return Boolean(currentP > 0 && targetP > 0 && currentP <= targetP);
}

function renderAlertsList(alerts, activeTab = 'all') {
  if (!alerts || alerts.length === 0) {
    const msg = activeTab === 'reached'
      ? 'No alerts have hit their target price yet.'
      : activeTab === 'tracking'
        ? 'No alerts are currently waiting on a price drop.'
        : 'Set a target price on any product page and Haggle will track drops across top Indian stores.';
    const heading = activeTab === 'all' ? 'No active price alerts' : 'Nothing in this filter';
    return `
      <div class="alerts-empty-box">
        <span class="empty-icon" aria-hidden="true">${ICONS.bell}</span>
        <h3>${heading}</h3>
        <p>${msg}</p>
        ${activeTab === 'all' ? '<a href="#/" class="browse-link">Find a Product to Track →</a>' : ''}
      </div>
    `;
  }

  return alerts.map(a => {
    const prodId = a.productId || a.id;
    const cleanName = decodeEntities(a.name || 'Product');
    const targetP = Number(a.targetPrice);
    const currentP = Number(a.currentPrice);
    const reached = isTargetReached(a);
    const detailUrl = `#/product/${encodeURIComponent(prodId)}?title=${encodeURIComponent(cleanName)}&price=${encodeURIComponent(a.currentPrice || '')}&store=${encodeURIComponent(a.store || '')}&image=${encodeURIComponent(a.image || '')}`;
    const safeBuy = safeExternalUrl(a.buyUrl);
    const trackedBuy = safeBuy ? (buildAffiliateGoUrl(safeBuy, a.platformId || '') || safeBuy) : '';
    const imgUrl = isValidProductImageUrl(a.image) ? proxyImg(a.image) : '';
    const seo = buildCardSeoMicrodata({
      product: a,
      prodId,
      name: cleanName,
      brand: decodeEntities(a.brand || ''),
      store: a.store || 'Indian Store',
      price: currentP,
      image: isValidProductImageUrl(a.image) ? a.image : '',
      inStock: a.inStock !== false
    });

    return `
      <article class="alert-item-card hg-dedicated-item" data-alert-id="${escapeHtml(prodId)}" itemscope itemtype="https://schema.org/Product" ${seo.dataAttrs}>
        ${seo.microdataHtml}
        <a href="${detailUrl}" class="wishlist-thumb-link" title="${escapeHtml(seo.altText)}">
          ${imgUrl
            ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(seo.altText)}" title="${escapeHtml(seo.altText)}" itemprop="image" class="wishlist-item-img" ${IMG_PERF_ATTRS} width="84" height="84" referrerpolicy="no-referrer" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />`
            : PRODUCT_NO_IMG_HTML}
        </a>
        <div class="alert-item-info">
          <div class="hg-dedicated-meta">
            <span>${escapeHtml(a.store || 'Indian Store')}</span>
            <span aria-hidden="true">·</span>
            <span class="hg-alert-status-text ${reached ? 'is-reached' : 'is-tracking'}">
              ${reached ? `${ICONS.check}<span>Target reached</span>` : 'Tracking price'}
            </span>
            ${a.alertMode === 'percent' && a.dropPercent
              ? `<span aria-hidden="true">·</span><span>−${escapeHtml(String(a.dropPercent))}% target</span>`
              : ''}
          </div>
          <a href="${detailUrl}" class="wishlist-item-title-link">
            <h3 class="alert-product-title" title="${escapeHtml(cleanName)}">${escapeHtml(cleanName)}</h3>
          </a>
          <div class="alert-prices-row">
            <span class="alert-target-label">Target <strong>${targetP > 0 ? formatPrice(targetP) : '—'}</strong></span>
            ${currentP > 0 ? `<span class="hg-meta-dot" aria-hidden="true">·</span><span class="alert-curr-label">Current <strong>${formatPrice(currentP)}</strong></span>` : ''}
          </div>
        </div>
        <div class="alert-item-actions">
          ${trackedBuy
            ? `<a href="${escapeHtml(trackedBuy)}" target="_blank" rel="noopener sponsored" class="alert-buy-btn">Buy at ${escapeHtml(a.store || 'Store')} ↗</a>`
            : `<a href="${detailUrl}" class="alert-buy-btn">View Product →</a>`}
          <button type="button" class="remove-alert-btn" data-id="${escapeHtml(prodId)}">
            ${ICONS.trash}<span>Remove</span>
          </button>
        </div>
      </article>
    `;
  }).join('');
}

export async function renderAlertsPage(container) {
  if (!container) return;

  container.innerHTML = `
    <div class="profile-page-loading">
      <div class="spinner"></div>
      <p>Loading your price drop alerts...</p>
    </div>
  `;

  const user = AuthState.getCurrentUser() || await AuthState.syncCurrentUser();
  const allAlerts = await PriceAlerts.getAlerts();
  const reachedCount = allAlerts.filter(isTargetReached).length;
  const trackingCount = allAlerts.length - reachedCount;
  let activeTab = 'all';

  const getFiltered = () => {
    if (activeTab === 'reached') return allAlerts.filter(isTargetReached);
    if (activeTab === 'tracking') return allAlerts.filter(a => !isTargetReached(a));
    return allAlerts;
  };

  container.innerHTML = `
    <div class="hg-dedicated-page">
      <header class="hg-dedicated-header">
        <div>
          <h1 class="hg-dedicated-title">Price Drop Alerts</h1>
          <p class="hg-dedicated-subtitle">
            <span>${allAlerts.length} active alert${allAlerts.length === 1 ? '' : 's'}</span>
            ${reachedCount > 0 ? `<span aria-hidden="true">·</span><span class="hg-subtitle-highlight">${reachedCount} target reached</span>` : ''}
            <span aria-hidden="true">·</span>
            <span>${user ? 'Email alerts enabled' : 'Saved on this device'}</span>
          </p>
        </div>
        <div class="hg-dedicated-header-links">
          <a href="#/wishlist" class="hg-subtle-nav-link">Saved Wishlist →</a>
        </div>
      </header>

      ${!user ? `
      <div class="wishlist-guest-banner hg-sync-banner">
        <div>
          <strong>Get notified by email when prices drop</strong>
          <p>Sign in with Google to receive email alerts and sync across devices.</p>
        </div>
        <a href="#/profile" class="header-login-btn" style="text-decoration:none;">Sign In →</a>
      </div>
      ` : ''}

      ${allAlerts.length > 0 ? `
      <div class="hg-segmented-tabs" role="tablist" aria-label="Filter alerts">
        <button type="button" class="hg-seg-tab is-active" data-tab="all" role="tab" aria-selected="true">All (${allAlerts.length})</button>
        <button type="button" class="hg-seg-tab" data-tab="reached" role="tab" aria-selected="false">Target Reached (${reachedCount})</button>
        <button type="button" class="hg-seg-tab" data-tab="tracking" role="tab" aria-selected="false">Tracking (${trackingCount})</button>
      </div>
      ` : ''}

      <section class="profile-alerts-panel hg-dedicated-panel" aria-label="Price drop alerts list">
        <div id="alertsListHost" class="alerts-cards-list">
          ${renderAlertsList(getFiltered(), activeTab)}
        </div>
      </section>
    </div>
  `;

  const host = container.querySelector('#alertsListHost');
  const wireRemove = () => {
    host?.querySelectorAll('.remove-alert-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const pid = btn.getAttribute('data-id');
        if (!pid) return;
        btn.disabled = true;
        await PriceAlerts.removeAlert(pid);
        await renderAlertsPage(container);
      });
    });
  };
  wireRemove();

  container.querySelectorAll('.hg-seg-tab').forEach(tabBtn => {
    tabBtn.addEventListener('click', () => {
      activeTab = tabBtn.getAttribute('data-tab') || 'all';
      container.querySelectorAll('.hg-seg-tab').forEach(b => {
        const sel = b === tabBtn;
        b.classList.toggle('is-active', sel);
        b.setAttribute('aria-selected', String(sel));
      });
      if (host) {
        host.innerHTML = renderAlertsList(getFiltered(), activeTab);
        wireRemove();
      }
    });
  });
}
