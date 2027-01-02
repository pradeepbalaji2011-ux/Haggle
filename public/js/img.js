/**
 * public/js/img.js — Image Speed Layer (client side)
 *
 * Routes every remote product image through the Haggle image accelerator
 * (/api/img), which:
 *   - Bypasses retailer hotlink protection (fixes missing images)
 *   - Serves from a server-side disk + memory cache with immutable headers
 *   - Keeps the browser on same-origin connections (HTTP/2 multiplexed)
 *
 * Usage:
 *   <img src="${proxyImg(product.image)}" ...>
 *
 * Data-URLs, blob-URLs and local paths are passed through untouched, so the
 * raw original URL is still what gets stored in wishlists / detail links.
 */

import { normalizePhotoUrl } from './photo-url.js';

const PROXY_PATH = '/api/img?u=';

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '—',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  hellip: '...'
};

const NON_PRODUCT_IMAGE_RE = /\.svg(\?|$|#)|filled-star|empty-star|\/general\/components\/img\/|\/pdp\/components\/img\/|\/icons?\/|via\.placeholder\.com|placeholder\.(?:png|jpe?g|gif|webp)|sprite|1x1|no[-_]?image|default[-_]?(?:img|image|prod)|blank\.gif|pixel\.gif/i;

/**
 * Decodes HTML entities safely (e.g. &amp; -> &, &quot; -> ").
 */
export function decodeEntities(raw) {
  if (raw == null) return '';
  let str = String(raw);
  for (let pass = 0; pass < 2; pass++) {
    const next = str.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      const lower = entity.toLowerCase();
      if (lower.startsWith('#x')) {
        const code = parseInt(lower.slice(2), 16);
        if (Number.isFinite(code) && code >= 32 && code <= 0x10ffff) {
          try { return String.fromCodePoint(code); } catch { return match; }
        }
        return match;
      }
      if (lower.startsWith('#')) {
        const code = parseInt(lower.slice(1), 10);
        if (Number.isFinite(code) && code >= 32 && code <= 0x10ffff) {
          try { return String.fromCodePoint(code); } catch { return match; }
        }
        return match;
      }
      return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, lower)
        ? HTML_ENTITIES[lower]
        : match;
    });
    if (next === str) break;
    str = next;
  }
  return str;
}

/**
 * Returns true only when a URL looks like a real product photo (preserves
 * legitimate Flipkart/Shopsy "-enriched-transparent-" PNGs while rejecting
 * storefront UI SVGs, rating stars, arrows, and placeholder domains).
 */
export function isValidProductImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const u = url.trim();
  if (!u || !/^https?:\/\//i.test(u)) return false;
  return !NON_PRODUCT_IMAGE_RE.test(u);
}

/**
 * Returns the original URL if valid for a product photo, otherwise empty string.
 */
export function safeProductImg(url) {
  return isValidProductImageUrl(url) ? url.trim() : '';
}

/**
 * Maps a remote image URL to the cached same-origin proxy URL.
 * Local/inline URLs are returned unchanged; rejected UI icons return ''.
 * @param {string} url
 * @returns {string}
 */
export function proxyImg(url) {
  if (!url) return '';
  const u = normalizePhotoUrl(String(url));

  // Inline data, blob, or already-local → no proxying needed
  if (!u || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('#')) return u;
  if (u.startsWith('/')) return u;

  // Reject non-product SVGs, star icons, and placeholder domains
  if (!isValidProductImageUrl(u)) return '';

  return `${PROXY_PATH}${encodeURIComponent(u)}`;
}

/**
 * Universal neutral "image unavailable" fallback — crisp inline SVG shopping mark.
 * Works cleanly in both light and dark themes.
 */
export const IMG_FALLBACK =
  "data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22240%22 height=%22240%22 viewBox=%220 0 240 240%22>" +
  "<rect fill=%22none%22 width=%22240%22 height=%22240%22/>" +
  "<path d=%22M84 90h72l-7 66H91z%22 fill=%22none%22 stroke=%22%238a96a8%22 stroke-width=%224.5%22 stroke-linejoin=%22round%22/>" +
  "<path d=%22M102 90a18 18 0 0 1 36 0%22 fill=%22none%22 stroke=%22%238a96a8%22 stroke-width=%224.5%22/>" +
  "<text fill=%22%237c8798%22 font-family=%22sans-serif%22 font-size=%2211.5%22 font-weight=%22500%22 letter-spacing=%220.2%22 x=%2250%25%22 y=%22186%22 text-anchor=%22middle%22>Photo unavailable</text>" +
  "</svg>";

/**
 * Inline SVG markup for missing-image product card containers (theme-aware via currentColor).
 */
export const PRODUCT_NO_IMG_HTML =
  '<div class="product-no-img" role="img" aria-label="Product photo unavailable">' +
  '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/>' +
  '<line x1="3" y1="6" x2="21" y2="6"/>' +
  '<path d="M16 10a4 4 0 0 1-8 0"/>' +
  '</svg>' +
  '<span>Photo unavailable</span>' +
  '</div>';

/**
 * Standard performance attributes for product <img> tags.
 * - decoding="async" keeps scrolling smooth while images decode
 * - referrerpolicy="no-referrer" as second layer of hotlink protection
 */
export const IMG_PERF_ATTRS = 'decoding="async" referrerpolicy="no-referrer"';

// Keep the full product gallery available on a card and during detail hydration.
export function photoCandidates(product = {}) {
  const sources = [product.image, product.thumbnail, product.thumbnails, product.images,
    ...(Array.isArray(product.stores) ? product.stores.map(s => s?.image) : [])];
  const valid = sources.flat().map(x => typeof x === 'string' ? decodeEntities(x.trim()) : '')
    .map(normalizePhotoUrl)
    .filter(x => /^\/(?![/\\])/.test(x) || isValidProductImageUrl(x));
  return [...new Set(valid)].slice(0, 8);
}

// Use another photograph before retrying a blocked CDN through our image cache.
// Capture runs before inline placeholder handlers, including for cached errors.
if (typeof document !== 'undefined') document.addEventListener('error', event => {
  const img = event.target;
  if (img.tagName !== 'IMG' || !img.src.startsWith(location.origin + PROXY_PATH)) return;
  const url = new URL(img.src);
  const gallery = img.closest('.pdp-left-col');
  if (img.id === 'mainProductPhoto' && gallery) {
    const buttons = [...gallery.querySelectorAll('.gallery-thumb-btn')];
    const failed = buttons.find(b => b.dataset.src === url.searchParams.get('u'));
    failed?.setAttribute('hidden', '');
    const next = buttons.find(b => !b.hidden && b.dataset.src !== url.searchParams.get('u'));
    if (next) {
      event.stopImmediatePropagation();
      buttons.forEach(b => b.classList.toggle('active', b === next));
      img.src = proxyImg(next.dataset.src);
      return;
    }
  }
  if (img.classList.contains('thumb-img')) {
    img.closest('button')?.setAttribute('hidden', '');
    return;
  }
  if (img.dataset.alternates) {
    const rest = JSON.parse(img.dataset.alternates);
    if (rest.length) {
      event.stopImmediatePropagation();
      img.src = proxyImg(rest.shift());
      img.dataset.alternates = JSON.stringify(rest);
      return;
    }
  }
  if (!url.searchParams.has('proxy')) {
    event.stopImmediatePropagation();
    url.searchParams.set('proxy', '1');
    img.src = url.href;
  }
}, true);

// Category illustrations are labelled and never emitted as product metadata.
export function categoryIllustration(slug, className) {
  if (!/^[a-z-]+$/.test(slug || '')) return '';
  return `<span class="category-illustration"><img class="${className}" alt="" loading="lazy" src="/images/small/${slug}.webp"><small>Category</small></span>`;
}
