/**
 * public/js/recently-viewed.js — LocalStorage-backed Recently Viewed Products strip
 */
import { escapeHtml } from './product-card.js?v=2';
import { proxyImg, decodeEntities, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from './img.js';
import { formatPrice } from './config.js';

const STORAGE_KEY = 'haggle_recently_viewed';
const MAX_ITEMS = 8;

function sanitizeHashUrl(rawUrl, fallbackId) {
  const s = String(rawUrl || '').trim();
  if (s.startsWith('#/')) return s;
  return `#/product/${encodeURIComponent(String(fallbackId || ''))}`;
}

export function getRecentlyViewed() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function recordRecentlyViewed(item) {
  if (!item || !item.id || !item.title) return;
  try {
    const id = String(item.id);
    const next = [
      {
        id,
        title: decodeEntities(item.title).slice(0, 140),
        brand: decodeEntities(item.brand || '').slice(0, 60),
        price: Number.isFinite(Number(item.price)) && Number(item.price) > 0 ? Number(item.price) : null,
        store: decodeEntities(item.store || '').slice(0, 60),
        image: isValidProductImageUrl(item.image) ? item.image.trim() : '',
        url: sanitizeHashUrl(item.url || window.location.hash, id)
      },
      ...getRecentlyViewed().filter(x => String(x.id) !== id)
    ].slice(0, MAX_ITEMS);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearRecentlyViewed() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

export function renderRecentlyViewedStrip(container, { excludeId = null } = {}) {
  if (!container) return;
  const items = getRecentlyViewed().filter(x => !excludeId || String(x.id) !== String(excludeId));
  if (items.length === 0) {
    container.innerHTML = '';
    container.style.display = 'none';
    return;
  }

  container.style.display = 'block';
  container.innerHTML = `
    <div class="rv-section">
      <div class="rv-header">
        <h3>Recently Viewed</h3>
        <button type="button" class="rv-clear-btn" data-rv-clear>Clear</button>
      </div>
      <div class="rv-strip">
        ${items.map(item => {
          const safeTitle = escapeHtml(decodeEntities(item.title));
          const safeUrl = escapeHtml(sanitizeHashUrl(item.url, item.id));
          const imgSrc = isValidProductImageUrl(item.image) ? proxyImg(item.image) : '';
          return `
          <a href="${safeUrl}" class="rv-card" title="${safeTitle}">
            <div class="rv-thumb-wrap">
              ${imgSrc
                ? `<img src="${escapeHtml(imgSrc)}" alt="${safeTitle}" class="rv-thumb" ${IMG_PERF_ATTRS} onerror="this.onerror=null; this.src='${IMG_FALLBACK}';" />`
                : PRODUCT_NO_IMG_HTML}
            </div>
            <div class="rv-meta">
              <div class="rv-title">${safeTitle}</div>
              <div class="rv-price">${item.price != null ? formatPrice(item.price) : 'Check price'}</div>
            </div>
          </a>`;
        }).join('')}
      </div>
    </div>
  `;

  container.querySelector('[data-rv-clear]')?.addEventListener('click', () => {
    clearRecentlyViewed();
    container.innerHTML = '';
    container.style.display = 'none';
  });
}
