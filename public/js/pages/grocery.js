/**
 * public/js/pages/grocery.js — Quick-Commerce Grocery Compare (#/grocery)
 *
 * Strictly compares the 3 quick-commerce stores requested:
 *   Zepto · Blinkit · Swiggy Instamart
 *
 * Never displays fabricated prices. Live observed prices highlight the cheapest
 * store automatically; when quick-commerce WAF/quota blocks server lookups,
 * items display honest direct one-tap compare links for all 3 stores.
 */

import { buildCardSeoMicrodata } from '../seo-client.js';
import { refreshGroceryResults, fetchGroceryMeta, searchGrocery } from '../api.js?v=grocery2';
import { escapeHtml } from '../product-card.js?v=2';
import { formatPrice } from '../config.js';
import { proxyImg, isValidProductImageUrl, IMG_FALLBACK } from '../img.js';

const PINCODE_STORAGE_KEY = 'haggle_grocery_pincode';
const LIST_STORAGE_KEY = 'haggle_grocery_list';

const PINCODE_PRESETS = [
  { pin: '560102', city: 'Bengaluru (HSR)' },
  { pin: '400001', city: 'Mumbai' },
  { pin: '110001', city: 'New Delhi' },
  { pin: '500034', city: 'Hyderabad' },
  { pin: '600001', city: 'Chennai' }
];

const GROCERY_ICONS = {
  carrot: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2.27 21.7s9.87-3.5 12.73-6.36a4.5 4.5 0 0 0-6.36-6.37C5.77 11.84 2.27 21.7 2.27 21.7z"/><path d="M8.64 14l-2.05-2.04"/><path d="M15.34 15l-2.46-2.46"/><path d="M22 9s-1.33-2-3.5-2C16.86 7 15 9 15 9s1.33 2 3.5 2S22 9 22 9z"/><path d="M15 2s-2 1.33-2 3.5S15 9 15 9s2-1.84 2-3.5C17 3.33 15 2 15 2z"/></svg>',
  apple: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.94c1.5 0 2.75 1.06 4 1.06 3 0 6-8 6-12.22A4.91 4.91 0 0 0 17 5c-2.22 0-4 1.44-5 2-1-.56-2.78-2-5-2a4.9 4.9 0 0 0-5 4.78C2 14 5 22 8 22c1.25 0 2.5-1.06 4-1.06Z"/><path d="M10 2c1 .5 2 2 2 5"/></svg>',
  milk: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2h8"/><path d="M9 2v2.789a4 4 0 0 1-.672 2.219l-.656.984A4 4 0 0 0 7 10.212V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-9.789a4 4 0 0 0-.672-2.219l-.656-.984A4 4 0 0 1 15 4.788V2"/><path d="M7 15a6.472 6.472 0 0 1 5 0 6.47 6.47 0 0 0 5 0"/></svg>',
  wheat: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 22 16 8"/><path d="M3.47 12.53 5 11l1.53 1.53a3.5 3.5 0 0 1 0 4.94L5 19l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M7.47 8.53 9 7l1.53 1.53a3.5 3.5 0 0 1 0 4.94L9 15l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M11.47 4.53 13 3l1.53 1.53a3.5 3.5 0 0 1 0 4.94L13 11l-1.53-1.53a3.5 3.5 0 0 1 0-4.94Z"/><path d="M20 2h2v2a4 4 0 0 1-4 4h-2V6a4 4 0 0 1 4-4Z"/></svg>',
  oil: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>',
  snack: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
  drink: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m6 8 1.75 12.28a2 2 0 0 0 2 1.72h4.54a2 2 0 0 0 2-1.72L18 8"/><path d="M5 8h14"/><path d="M7 15a6.47 6.47 0 0 1 5 0 6.47 6.47 0 0 0 5 0"/><path d="m12 8 1-6h2"/></svg>',
  cup: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" y1="2" x2="6" y2="4"/><line x1="10" y1="2" x2="10" y2="4"/><line x1="14" y1="2" x2="14" y2="4"/></svg>',
  bowl: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11h16a1 1 0 0 1 1 1 8 8 0 0 1-8 8h-2a8 8 0 0 1-8-8 1 1 0 0 1 1-1Z"/><path d="M12 11V7"/><path d="M8 7c0-1.5 1-2.5 1-2.5"/></svg>',
  cookie: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5"/><path d="M8.5 8.5v.01"/><path d="M16 15.5v.01"/><path d="M12 12v.01"/><path d="M11 17v.01"/><path d="M7 14v.01"/></svg>',
  sweet: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m7 11 4.08 10.35a1 1 0 0 0 1.84 0L17 11"/><path d="M17 7A5 5 0 0 0 7 7"/><path d="M17 7a2 2 0 0 1 0 4H7a2 2 0 0 1 0-4"/></svg>',
  noodle: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16a8 8 0 0 1-16 0Z"/><path d="M8 12V5"/><path d="M12 12V4"/><path d="M16 12V6"/></svg>',
  sparkle: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>',
  drop: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z"/><path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97"/></svg>'
};

const STORE_META = [
  { id: 'zepto', name: 'Zepto', short: 'Z', logo: '/images/stores/zepto.png', color: '#5B21B6', bg: '#F3E8FF' },
  { id: 'blinkit', name: 'Blinkit', short: 'B', logo: '/images/stores/blinkit.png', color: '#854D0E', bg: '#FEF08A' },
  { id: 'instamart', name: 'Swiggy Instamart', short: 'IM', logo: '/images/stores/instamart.png', color: '#C2410C', bg: '#FFEDD5' }
];

function storeLogoUrl(store) {
  return store?.logo || `/images/stores/${store?.id || 'zepto'}.png`;
}

let cachedMeta = null;
let latestReqId = 0;

function readPincode() {
  try {
    const raw = localStorage.getItem(PINCODE_STORAGE_KEY) || '';
    if (/^\d{6}$/.test(raw)) return raw;
  } catch {}
  return '560102';
}

function writePincode(pin) {
  try {
    if (/^\d{6}$/.test(pin)) localStorage.setItem(PINCODE_STORAGE_KEY, pin);
  } catch {}
}

function cityForPin(pin) {
  return PINCODE_PRESETS.find(p => p.pin === pin)?.city || `India · ${pin}`;
}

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
    const parsed = new URL(String(raw || ''));
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {}
  return '';
}

function renderStorePill(store, priceObj, isCheapest) {
  if (!priceObj) return '';
  const url = safeExternalUrl(priceObj.buyUrl);
  const hasPrice = Number.isFinite(Number(priceObj.price)) && Number(priceObj.price) > 0;
  const priceText = hasPrice ? formatPrice(Number(priceObj.price)) : 'Check price';
  const subLabel = hasPrice
    ? (isCheapest ? 'Cheapest' : store.name.replace('Swiggy ', ''))
    : `${store.name.replace('Swiggy ', '')} ↗`;

  return `
    <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"
       class="groc-store-pill ${isCheapest ? 'is-cheapest' : ''} ${hasPrice ? 'has-price' : 'is-direct'}"
       style="--groc-accent:${store.color}; --groc-tint:${store.bg};"
       aria-label="${escapeHtml(store.name)}: ${escapeHtml(priceText)}">
      <span class="groc-store-dot is-logo" aria-hidden="true">
        <img src="${escapeHtml(storeLogoUrl(store))}" alt="${escapeHtml(store.name)}" class="groc-store-logo" decoding="async" />
      </span>
      <span class="groc-store-pill-copy">
        <strong class="groc-store-price">${escapeHtml(priceText)}</strong>
        <span class="groc-store-name">${escapeHtml(subLabel)}</span>
      </span>
    </a>
  `;
}

function buildGroceryItemHref(item) {
  if (item.directory) return '/grocery/item/' + encodeURIComponent(item.id);
  const params = new URLSearchParams();
  if (item.name) params.set('name', item.name);
  if (item.unit) params.set('unit', item.unit);
  if (item.category) params.set('category', item.category);
  if (item.query || item.name) params.set('query', item.query || item.name);
  return `#/grocery/item/${encodeURIComponent(item.id)}?${params.toString()}`;
}

function renderGroceryRow(item, activeStores, listIds, idx = 0) {
  const safeImg = (typeof item.image === 'string' && isValidProductImageUrl(item.image)) ? proxyImg(item.image) : '';
  const detailHref = buildGroceryItemHref(item);
  const seller = activeStores.find(st => st.id === item.cheapestStoreId);
  const seo = buildCardSeoMicrodata({
    product: { ...item, groceryPath: detailHref }, prodId: item.id,
    name: [item.name, item.unit].filter(Boolean).join(' '), brand: item.brand,
    category: 'Grocery', image: item.image, price: item.lowestPrice, store: seller?.name
  });
  const loadAttr = idx < 6 ? 'loading="eager"' : 'loading="lazy"';
  const imgHtml = safeImg
    ? `<img src="${escapeHtml(safeImg)}" alt="${escapeHtml(item.name)}" class="groc-item-img" ${loadAttr} decoding="async" referrerpolicy="no-referrer" onerror="this.onerror=null; this.src='${IMG_FALLBACK}';">`
    : `<span class="groc-item-fallback" aria-hidden="true">${GROCERY_ICONS.bowl}</span>`;

  const pillsHtml = activeStores.map(st => {
    const pObj = item.prices?.[st.id];
    const isCheapest = item.hasLivePrice && item.cheapestStoreId === st.id && pObj?.price != null;
    return renderStorePill(st, pObj, isCheapest);
  }).join('');

  const inList = listIds.has(item.id);
  const savingsBadge = item.hasLivePrice && item.savings > 0
    ? `<span class="groc-savings-tag">Save ${formatPrice(item.savings)}</span>`
    : '';
  const metaParts = [item.brand, item.unit || 'Standard pack'].filter(Boolean).join(' · ');

  return `
    <article class="groc-item-row" itemscope itemtype="https://schema.org/Product" ${seo.dataAttrs} data-groc-id="${escapeHtml(item.id)}">
      ${seo.microdataHtml}
      <a href="${escapeHtml(detailHref)}" class="groc-item-media groc-item-link" aria-label="View details and price comparison for ${escapeHtml(item.name)}">${imgHtml}</a>
      <div class="groc-item-main">
        <div class="groc-item-head">
          <h3 class="groc-item-title"><a href="${escapeHtml(detailHref)}" class="groc-item-title-link">${escapeHtml(item.name)}</a></h3>
          ${savingsBadge}
        </div>
        <div class="groc-item-unit">${escapeHtml(metaParts)} · <a href="${escapeHtml(detailHref)}" class="groc-detail-link">View details &amp; compare →</a></div>
        <div class="groc-item-pills">
          ${pillsHtml}
        </div>
      </div>
      <div class="groc-item-actions">
        <button type="button"
                class="groc-list-btn ${inList ? 'is-added' : ''}"
                data-toggle-list="${escapeHtml(item.id)}"
                data-item-name="${escapeHtml(item.name)}"
                data-item-unit="${escapeHtml(item.unit || '')}"
                data-item-query="${escapeHtml(item.name)}">
          ${inList ? 'In Basket ✓' : '+ Add to List'}
        </button>
      </div>
    </article>
  `;
}

export async function renderGroceryPage(container, queryParams = {}) {
  if (!container) return;
  const reqId = ++latestReqId;

  const query = String(queryParams.q || '').trim();
  const category = String(queryParams.category || '').trim().toLowerCase();
  const storeFilter = ['zepto', 'blinkit', 'instamart'].includes(String(queryParams.store || '').toLowerCase())
    ? String(queryParams.store).toLowerCase()
    : 'all';
  const pincode = readPincode();

  if (!cachedMeta) {
    try {
      cachedMeta = await fetchGroceryMeta();
    } catch {
      cachedMeta = { stores: STORE_META, categories: [] };
    }
  }
  if (reqId !== latestReqId) return;

  const stores = Array.isArray(cachedMeta?.stores) && cachedMeta.stores.length > 0 ? cachedMeta.stores : STORE_META;
  const categories = Array.isArray(cachedMeta?.categories) ? cachedMeta.categories : [];
  const hasFilter = Boolean(query || category);

  const buildHash = ({ q = query, cat = category, st = storeFilter } = {}) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (cat) p.set('category', cat);
    if (st && st !== 'all') p.set('store', st);
    const qs = p.toString();
    return qs ? `#/grocery?${qs}` : '#/grocery';
  };

  container.innerHTML = `
    <div class="groc-page">
      <section class="groc-hero" aria-label="Grocery comparison">
        <div class="groc-hero-top">
          <div class="groc-breadcrumbs">
            <a href="#/">Home</a>
            <span aria-hidden="true">/</span>
            <span>Grocery Compare</span>
          </div>
          <div class="groc-pin-control">
            <button type="button" id="grocPinBtn" class="groc-pin-btn" aria-expanded="false" aria-controls="grocPinPanel">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
              <span>Deliver to: <strong id="grocPinLabel">${escapeHtml(cityForPin(pincode))}</strong></span>
              <span aria-hidden="true">▾</span>
            </button>
            <div id="grocPinPanel" class="groc-pin-panel" hidden>
              <form id="grocPinForm" class="groc-pin-form">
                <input id="grocPinInput" type="text" inputmode="numeric" maxlength="6" pattern="\\d{6}" value="${escapeHtml(pincode)}" placeholder="6-digit pincode" aria-label="Enter 6-digit Indian pincode" />
                <button type="submit">Apply</button>
              </form>
              <div class="groc-pin-presets">
                ${PINCODE_PRESETS.map(p => `<button type="button" class="groc-pin-preset" data-pin="${p.pin}">${escapeHtml(p.city)}</button>`).join('')}
              </div>
            </div>
          </div>
        </div>

        <p class="groc-eyebrow">Quick-Commerce Price Comparison</p>
        <h1 class="groc-title">Compare &amp; Buy Grocery<br>at the Cheapest Price</h1>
        <p class="groc-sub">Side-by-side comparison strictly across <strong>Zepto</strong>, <strong>Blinkit</strong>, and <strong>Swiggy Instamart</strong>.</p>

        <form id="grocSearchForm" class="groc-search-bar" role="search">
          <svg class="groc-search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="search" id="grocSearchInput" value="${escapeHtml(query)}" placeholder="Search milk, onions, atta, chips across Zepto, Blinkit &amp; Instamart..." autocomplete="off" aria-label="Search groceries" />
          <button type="submit" class="groc-search-submit">Compare</button>
        </form>

        <div class="groc-store-chips" role="group" aria-label="Filter quick-commerce store">
          <a href="${buildHash({ st: 'all' })}" class="groc-chip ${storeFilter === 'all' ? 'is-active' : ''}">All 3 Stores</a>
          ${stores.map(s => `
            <a href="${buildHash({ st: s.id })}" class="groc-chip ${storeFilter === s.id ? 'is-active' : ''}">
              <span class="groc-chip-dot is-logo" aria-hidden="true">
                <img src="${escapeHtml(storeLogoUrl(s))}" alt="${escapeHtml(s.name)}" class="groc-chip-logo" decoding="async" />
              </span>
              ${escapeHtml(s.name)}
            </a>
          `).join('')}
          <button type="button" id="grocBasketBtn" class="groc-basket-btn">
            Shopping List <span id="grocBasketCount" class="groc-basket-count">${readGroceryList().length}</span>
          </button>
        </div>
      </section>

      <div id="grocBody"></div>
    </div>

    <div id="grocBasketModal" class="groc-modal-backdrop" hidden>
      <div class="groc-modal" role="dialog" aria-modal="true" aria-labelledby="grocModalTitle">
        <div class="groc-modal-head">
          <h2 id="grocModalTitle">Your Grocery List</h2>
          <button type="button" id="grocModalClose" class="groc-modal-close" aria-label="Close list">✕</button>
        </div>
        <div id="grocModalBody" class="groc-modal-body"></div>
      </div>
    </div>
  `;

  // Bind pincode selector
  const pinBtn = container.querySelector('#grocPinBtn');
  const pinPanel = container.querySelector('#grocPinPanel');
  const pinForm = container.querySelector('#grocPinForm');
  const pinInput = container.querySelector('#grocPinInput');
  const pinLabel = container.querySelector('#grocPinLabel');

  pinBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = pinPanel.hidden;
    pinPanel.hidden = !open;
    pinBtn.setAttribute('aria-expanded', String(open));
  });
  pinForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const nextPin = String(pinInput?.value || '').replace(/\D/g, '');
    if (/^\d{6}$/.test(nextPin)) {
      writePincode(nextPin);
      if (pinLabel) pinLabel.textContent = cityForPin(nextPin);
      pinPanel.hidden = true;
      pinBtn?.setAttribute('aria-expanded', 'false');
    }
  });
  container.querySelectorAll('.groc-pin-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const nextPin = btn.getAttribute('data-pin');
      if (nextPin) {
        writePincode(nextPin);
        if (pinInput) pinInput.value = nextPin;
        if (pinLabel) pinLabel.textContent = cityForPin(nextPin);
        pinPanel.hidden = true;
        pinBtn?.setAttribute('aria-expanded', 'false');
      }
    });
  });

  // Search submit
  container.querySelector('#grocSearchForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = container.querySelector('#grocSearchInput')?.value.trim() || '';
    if (val) {
      window.location.hash = buildHash({ q: val, cat: '' });
    } else {
      window.location.hash = '#/grocery';
    }
  });

  // Basket drawer logic
  const basketModal = container.querySelector('#grocBasketModal');
  const basketBody = container.querySelector('#grocModalBody');
  const basketCountEl = container.querySelector('#grocBasketCount');
  const syncBasketCount = () => {
    if (basketCountEl) basketCountEl.textContent = String(readGroceryList().length);
  };
  const renderBasketContents = () => {
    const list = readGroceryList();
    syncBasketCount();
    if (!basketBody) return;
    if (list.length === 0) {
      basketBody.innerHTML = `<p class="groc-empty-list">Your grocery list is empty. Add items from any category to open and compare them quickly on Zepto, Blinkit, and Swiggy Instamart.</p>`;
      return;
    }
    basketBody.innerHTML = `
      <div class="groc-list-rows">
        ${list.map(it => {
          const qText = encodeURIComponent(it.query || it.name);
          return `
            <div class="groc-list-row">
              <div>
                <strong>${escapeHtml(it.name)}</strong>
                ${it.unit ? `<span class="groc-list-unit">${escapeHtml(it.unit)}</span>` : ''}
                <div class="groc-list-links">
                  <a href="https://www.zeptonow.com/search?query=${qText}" target="_blank" rel="noopener noreferrer">Zepto ↗</a>
                  <a href="https://blinkit.com/s/?q=${qText}" target="_blank" rel="noopener noreferrer">Blinkit ↗</a>
                  <a href="https://www.swiggy.com/instamart/search?custom_back=true&query=${qText}" target="_blank" rel="noopener noreferrer">Instamart ↗</a>
                </div>
              </div>
              <button type="button" class="groc-remove-btn" data-remove-id="${escapeHtml(it.id)}" aria-label="Remove ${escapeHtml(it.name)}">Remove</button>
            </div>
          `;
        }).join('')}
      </div>
      <div class="groc-modal-foot">
        <button type="button" id="grocClearListBtn" class="groc-clear-btn">Clear List</button>
      </div>
    `;
    basketBody.querySelectorAll('[data-remove-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const rid = btn.getAttribute('data-remove-id');
        writeGroceryList(readGroceryList().filter(x => x.id !== rid));
        renderBasketContents();
        container.querySelectorAll(`[data-toggle-list="${CSS.escape(rid)}"]`).forEach(el => {
          el.classList.remove('is-added');
          el.textContent = '+ Add to List';
        });
      });
    });
    basketBody.querySelector('#grocClearListBtn')?.addEventListener('click', () => {
      writeGroceryList([]);
      renderBasketContents();
      container.querySelectorAll('[data-toggle-list]').forEach(el => {
        el.classList.remove('is-added');
        el.textContent = '+ Add to List';
      });
    });
  };
  container.querySelector('#grocBasketBtn')?.addEventListener('click', () => {
    renderBasketContents();
    if (basketModal) basketModal.hidden = false;
  });
  container.querySelector('#grocModalClose')?.addEventListener('click', () => {
    if (basketModal) basketModal.hidden = true;
  });
  basketModal?.addEventListener('click', (e) => {
    if (e.target === basketModal) basketModal.hidden = true;
  });

  const bodyEl = container.querySelector('#grocBody');
  if (!bodyEl) return;

  // Default Browse Categories View
  if (!hasFilter) {
    bodyEl.innerHTML = `
      <section class="groc-cats-sec" aria-label="Browse grocery categories">
        <div class="groc-sec-head">
          <h2>Browse Categories</h2>
          <p>Tap any category to compare essentials across Zepto, Blinkit &amp; Instamart</p>
        </div>
        <div class="groc-cat-grid">
          ${categories.map((cat, idx) => {
            const catImg = cat.image || `/images/grocery-cats/${encodeURIComponent(cat.slug)}.jpg`;
            return `
            <a href="#/grocery?category=${encodeURIComponent(cat.slug)}${storeFilter !== 'all' ? `&store=${encodeURIComponent(storeFilter)}` : ''}" class="groc-cat-card" style="--cat-tint:${cat.tint}; --cat-color:${cat.color};">
              <div class="groc-cat-media">
                <img src="${escapeHtml(catImg)}" alt="${escapeHtml(cat.name)}" class="groc-cat-img" ${idx < 6 ? 'loading="eager"' : 'loading="lazy"'} decoding="async" onerror="this.onerror=null; this.style.display='none'; this.parentElement.classList.add('is-fallback');" />
                <span class="groc-cat-fallback-icon" aria-hidden="true">${GROCERY_ICONS[cat.icon] || GROCERY_ICONS.bowl}</span>
              </div>
              <div class="groc-cat-copy">
                <span class="groc-cat-name">${escapeHtml(cat.name)}</span>
                <span class="groc-cat-meta">${cat.itemCount} essentials →</span>
              </div>
            </a>
          `;
          }).join('')}
        </div>
      </section>
    `;
    return;
  }

  // Results View (category or search)
  bodyEl.innerHTML = `<div class="groc-loading">Checking Zepto, Blinkit &amp; Swiggy Instamart…</div>`;

  const route = location.href;
  const load = poll => searchGrocery({ poll, q: query, category, store: storeFilter, pincode });
  let data;
  try {
    data = await load(false);
  } catch (err) {
    if (reqId !== latestReqId) return;
    bodyEl.innerHTML = `<div class="search-empty-box"><h3>Could not load grocery comparison</h3><p>${escapeHtml(err?.message || 'Please try again shortly.')}</p><a href="#/grocery" class="back-home-btn">← Browse Categories</a></div>`;
    return;
  }
  if (reqId !== latestReqId) return;

  void refreshGroceryResults(data, load, draw, () => location.href !== route || reqId !== latestReqId || !bodyEl.isConnected);

  function draw(data) {
    const activeStores = Array.isArray(data.stores) && data.stores.length > 0 ? data.stores : stores;
    const items = Array.isArray(data.items) ? data.items : [];
    const listIds = new Set(readGroceryList().map(x => x.id));
    const heading = query ? `Results for “${query}”` : (data.category?.name || 'Grocery Essentials');

    const noticeHtml = data.liveAvailable
      ? `<div class="groc-notice is-live">Showing <strong>${data.liveCount}</strong> observed price match${data.liveCount === 1 ? '' : 'es'} across Zepto, Blinkit &amp; Swiggy Instamart.</div>`
      : `
        <div class="groc-notice is-direct">
          <div>
            <strong>Check store prices</strong>
            <span>No matching prices yet. Check the stores below for availability in <strong>${escapeHtml(pincode)}</strong>.</span>
          </div>
          <div class="groc-notice-links">
            ${activeStores.map(st => `<a href="${escapeHtml(safeExternalUrl(st.searchUrl))}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(storeLogoUrl(st))}" alt="" class="groc-notice-logo" decoding="async" />Open ${escapeHtml(st.name.replace('Swiggy ', ''))} ↗</a>`).join('')}
          </div>
        </div>
      `;

    bodyEl.innerHTML = `
      <div class="groc-results-layout">
        <aside class="groc-sidebar" aria-label="Grocery categories">
          <a href="#/grocery" class="groc-side-link groc-side-all">← All Categories</a>
          ${categories.map(cat => `
            <a href="${buildHash({ q: '', cat: cat.slug })}" class="groc-side-link ${category === cat.slug && !query ? 'is-active' : ''}">
              ${escapeHtml(cat.name)}
            </a>
          `).join('')}
        </aside>
        <div class="groc-results-main">
          <div class="groc-results-head">
            <h2>${escapeHtml(heading)}</h2>
            <span class="groc-results-meta">${items.length} item${items.length === 1 ? '' : 's'} · Comparing ${activeStores.length} quick-commerce store${activeStores.length === 1 ? '' : 's'}</span>
          </div>
          ${noticeHtml}
          ${data.refreshing ? '<p role="status">Checking for more prices…</p>' : ''}
          <div class="groc-items-list">
            ${items.map((it, idx) => renderGroceryRow(it, activeStores, listIds, idx)).join('')}
          </div>
        </div>
      </div>
    `;

    // Wire "+ Add to List" buttons
    bodyEl.querySelectorAll('[data-toggle-list]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-toggle-list');
        const name = btn.getAttribute('data-item-name') || 'Item';
        const unit = btn.getAttribute('data-item-unit') || '';
        const qVal = btn.getAttribute('data-item-query') || name;
        const list = readGroceryList();
        const idx = list.findIndex(x => x.id === id);
        if (idx >= 0) {
          list.splice(idx, 1);
          btn.classList.remove('is-added');
          btn.textContent = '+ Add to List';
        } else {
          list.push({ id, name, unit, query: qVal });
          btn.classList.add('is-added');
          btn.textContent = 'In Basket ✓';
        }
        writeGroceryList(list);
        syncBasketCount();
      });
    });
  }
}
