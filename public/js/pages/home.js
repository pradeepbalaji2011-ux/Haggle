/**
 * public/js/pages/home.js — Haggle Editorial Retail Homepage
 *
 * Deep forest emerald & warm linen editorial storefront design housing every
 * real Haggle feature: interactive hero carousel, circular category links,
 * live featured deals carousel (/api/featured) with honest savings & ratings,
 * 3 editorial feature promos, 12 verified Indian stores with live catalog counts,
 * dark emerald price-tracking search banner, and 4-column trust strip.
 */

import { fetchFeaturedProducts, fetchCatalogStats } from '../api.js';
import { escapeHtml } from '../product-card.js?v=2';
import { formatPrice } from '../config.js';
import { proxyImg, decodeEntities, isValidProductImageUrl, IMG_FALLBACK, IMG_PERF_ATTRS, PRODUCT_NO_IMG_HTML } from '../img.js';
import { attachPredictiveSearch } from '../predictive-search.js?v=2';
import { buildCardSeoMicrodata, updateListJsonLd } from '../seo-client.js';

let currentProducts = [];
let currentPage = 0;
let activeSlide = 0;
let slideTimer = null;
const SEEN_FEATURED_STORAGE_KEY = 'hg_seen_featured_v1';

function readSeenFeaturedKeys() {
  try {
    const raw = sessionStorage.getItem(SEEN_FEATURED_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 60) : [];
  } catch {
    return [];
  }
}

function writeSeenFeaturedKeys(keys, reset = false) {
  try {
    const next = reset
      ? [...new Set(keys)].slice(0, 60)
      : [...new Set([...keys, ...readSeenFeaturedKeys()])].slice(0, 60);
    sessionStorage.setItem(SEEN_FEATURED_STORAGE_KEY, JSON.stringify(next));
  } catch {}
}

function sanitizeImageUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  return isValidProductImageUrl(trimmed) ? trimmed : '';
}

function buildProductDetailUrl(p) {
  const prodId = p.productId || p.id || encodeURIComponent(p.name || 'product');
  const cleanName = decodeEntities(p.name || '');
  const cleanBrand = decodeEntities(p.brand || '');
  const cleanImg = sanitizeImageUrl(p.image);
  return `#/product/${encodeURIComponent(prodId)}?title=${encodeURIComponent(cleanName)}&image=${encodeURIComponent(cleanImg)}&price=${encodeURIComponent(p.price || '')}&store=${encodeURIComponent(p.store || '')}&brand=${encodeURIComponent(cleanBrand)}&rating=${encodeURIComponent(p.rating || '')}&pageToken=${encodeURIComponent(p.pageToken || '')}&buyUrl=${encodeURIComponent(p.buyUrl || '')}`;
}

const HERO_SLIDES = [
  {
    headline: 'Compare Smarter,\nPay Less',
    subtitle: 'Discover verified live prices across top Indian stores — real history and drop alerts built for smart shoppers.',
    ctaLabel: 'Explore Deals',
    ctaHref: '#/deals',
    badgeTop: 'TOP STORES',
    badgeBig: 'LIVE',
    badgeBot: 'REAL PRICES',
    image: '/images/editorial/hero-lifestyle.jpg',
    alt: 'Curated lifestyle essentials on warm linen background'
  },
  {
    headline: 'Track Every\nPrice Drop',
    subtitle: 'Set exact target prices or quick percentage drops on any product and get notified when retailers lower their offer.',
    ctaLabel: 'Set Drop Alerts',
    ctaHref: '#/alerts',
    badgeTop: 'REAL',
    badgeBig: 'HISTORY',
    badgeBot: 'NO FAKE MRP',
    image: '/images/editorial/promo-home.jpg',
    alt: 'Minimalist cream armchair and olive vase on warm sand background'
  },
  {
    headline: 'Compare Right\non Store Pages',
    subtitle: 'Install the Haggle Chrome Companion extension to see cheaper stores and sync fresh live prices while you browse.',
    ctaLabel: 'Get Extension',
    ctaHref: '#/extension',
    badgeTop: 'COMPANION',
    badgeBig: 'v1.2.3',
    badgeBot: 'FREE TOOL',
    image: '/images/editorial/promo-tech.jpg',
    alt: 'Modern matte smartwatch with forest green band'
  }
];

const CATEGORY_ITEMS = [
  {
    label: 'Mobiles',
    href: '#/search/smartphone%205G',
    tint: 'tint-sky',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 18h.01"/></svg>'
  },
  {
    label: 'Fashion',
    href: '#/search/fashion%20shoes',
    tint: 'tint-peach',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M20.38 3.46L16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/></svg>'
  },
  {
    label: 'Home & Living',
    href: '#/search/kitchen%20appliances',
    tint: 'tint-sand',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/><path d="M9 21v-6h6v6"/></svg>'
  },
  {
    label: 'Beauty',
    href: '#/search/beauty',
    tint: 'tint-rose',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l1 7H8L9 3z"/><path d="M7 10h10v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9z"/></svg>'
  },
  {
    label: 'Audio',
    href: '#/search/wireless%20headphones',
    tint: 'tint-mist',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>'
  },
  {
    label: 'Laptops',
    href: '#/search/laptop',
    tint: 'tint-sage',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/></svg>'
  },
  {
    label: 'Watches',
    href: '#/search/smartwatch',
    tint: 'tint-cream',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="6"/><polyline points="12 10 12 12 13.5 13.5"/><path d="M9 2h6M9 22h6"/></svg>'
  },
  {
    label: 'Kids & Baby',
    href: '#/platform/firstcry',
    tint: 'tint-blush',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>'
  },
  {
    label: 'All Deals',
    href: '#/deals',
    tint: 'tint-neutral',
    icon: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/></svg>'
  }
];

const RETAILER_ITEMS = [
  { id: 'amazon', name: 'Amazon India', short: 'AZ', color: '#FF9900' },
  { id: 'flipkart', name: 'Flipkart', short: 'FK', color: '#2874F0' },
  { id: 'myntra', name: 'Myntra', short: 'MY', color: '#E11D48' },
  { id: 'ajio', name: 'AJIO', short: 'AJ', color: '#2C4152' },
  { id: 'tatacliq', name: 'Tata CLiQ', short: 'TC', color: '#0F172A' },
  { id: 'jiomart', name: 'JioMart', short: 'JM', color: '#0078AD' },
  { id: 'nykaa', name: 'Nykaa', short: 'NY', color: '#DB2777' },
  { id: 'meesho', name: 'Meesho', short: 'ME', color: '#9F2089' },
  { id: 'shopsy', name: 'Shopsy', short: 'SH', color: '#6D28D9' },
  { id: 'snapdeal', name: 'Snapdeal', short: 'SD', color: '#DC2626' },
  { id: 'firstcry', name: 'FirstCry', short: 'FC', color: '#EA580C' },
  { id: 'indiamart', name: 'IndiaMART', short: 'IM', color: '#0D9488' },
  { id: 'vijaysales', name: 'Vijay Sales', short: 'VS', color: '#E11D48' },
  { id: 'bigbasket', name: 'BigBasket', short: 'BB', color: '#689F38' },
  { id: 'vivo', name: 'Vivo', short: 'VV', color: '#415FFF' },
  { id: 'snapmint', name: 'Snapmint', short: 'SM', color: '#16A34A' },
  { id: 'paiinternational', name: 'Pai International', short: 'PI', color: '#DC2626' },
  { id: 'poorvika', name: 'Poorvika Mobiles', short: 'PM', color: '#EA580C' },
  { id: 'sangeetha', name: 'Sangeetha Mobiles', short: 'SG', color: '#0F172A' }
];

const POPULAR_QUERIES = [
  { label: 'iPhone 16', query: 'iPhone 16' },
  { label: 'Sony XM5', query: 'Sony WH-1000XM5' },
  { label: 'Samsung S25', query: 'Samsung Galaxy S25' },
  { label: 'MacBook Air M3', query: 'MacBook Air M3' }
];

function getPageSize() {
  if (typeof window === 'undefined') return 5;
  if (window.innerWidth < 640) return 4;
  if (window.innerWidth < 1080) return 3;
  return 5;
}

function renderStars(rating) {
  const r = Number(rating);
  if (!Number.isFinite(r) || r <= 0) return '';
  const rounded = Math.round(r);
  let stars = '';
  for (let i = 1; i <= 5; i++) {
    stars += i <= rounded ? '&#9733;' : '&#9734;';
  }
  return stars;
}

export async function renderHomePage(container) {
  if (!container) return;

  currentPage = 0;
  activeSlide = 0;
  if (slideTimer) {
    clearInterval(slideTimer);
    slideTimer = null;
  }

  container.innerHTML = `
    <div class="home-page hg-ed-home">
      <!-- 1. Editorial Rounded Hero Banner Carousel -->
      <section class="hg-ed-hero-wrap" aria-label="Featured Haggle highlights">
        <div class="hg-ed-container">
          <div class="hg-ed-hero-card" id="heroCard">
            <div class="hg-ed-hero-media" aria-hidden="true">
              <img id="heroSlideImg" src="${HERO_SLIDES[0].image}" alt="${escapeHtml(HERO_SLIDES[0].alt)}" class="hg-ed-hero-img" />
              <div class="hg-ed-hero-fade"></div>
            </div>

            <div class="hg-ed-hero-badge" id="heroCornerBadge" aria-hidden="true">
              <span class="hg-hb-top">${HERO_SLIDES[0].badgeTop}</span>
              <span class="hg-hb-big">${HERO_SLIDES[0].badgeBig}</span>
              <span class="hg-hb-bot">${HERO_SLIDES[0].badgeBot}</span>
            </div>

            <div class="hg-ed-hero-copy">
              <h1 class="hg-ed-hero-title" id="heroSlideTitle">${escapeHtml(HERO_SLIDES[0].headline).replace(/\n/g, '<br>')}</h1>
              <p class="hg-ed-hero-sub" id="heroSlideSub">${escapeHtml(HERO_SLIDES[0].subtitle)}</p>

              <div class="hg-ed-hero-cta-row">
                <a href="${HERO_SLIDES[0].ctaHref}" id="heroSlideCta" class="hg-ed-btn-primary">
                  <span>${escapeHtml(HERO_SLIDES[0].ctaLabel)}</span>
                  <span aria-hidden="true">&rarr;</span>
                </a>
                <button type="button" id="heroQuickSearchBtn" class="hg-ed-btn-quiet">Search a product</button>
              </div>

              <div class="hg-ed-hero-popular" aria-label="Popular searches">
                <span class="hg-pop-lbl">Popular:</span>
                ${POPULAR_QUERIES.map((q, idx) => `
                  ${idx > 0 ? '<span class="hg-pop-dot" aria-hidden="true">&middot;</span>' : ''}
                  <button type="button" class="trend-pill hg-pop-link" data-query="${escapeHtml(q.query)}">${escapeHtml(q.label)}</button>
                `).join('')}
              </div>

              <div class="hg-ed-hero-trust">
                <span class="hg-ht-item">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>
                  Verified Links
                </span>
                <span class="hg-ht-item">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
                  Real History
                </span>
                <span class="hg-ht-item">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                  Free Drop Alerts
                </span>
              </div>
            </div>

            <div class="hg-ed-hero-dots" role="tablist" aria-label="Hero slides">
              ${HERO_SLIDES.map((_, i) => `
                <button type="button" class="hg-hero-dot ${i === 0 ? 'active' : ''}" data-slide="${i}" role="tab" aria-selected="${i === 0}" aria-label="Slide ${i + 1}"></button>
              `).join('')}
            </div>
          </div>
        </div>
      </section>

      <!-- 2. Circular Pastel Category Strip -->
      <section class="hg-ed-categories" aria-label="Browse by category">
        <div class="hg-ed-container">
          <div class="hg-ed-cat-row">
            ${CATEGORY_ITEMS.map(cat => `
              <a href="${cat.href}" class="hg-ed-cat-item">
                <span class="hg-ed-cat-circle ${cat.tint}" aria-hidden="true">${cat.icon}</span>
                <span class="hg-ed-cat-label">${escapeHtml(cat.label)}</span>
              </a>
            `).join('')}
          </div>
        </div>
      </section>

      <!-- 3. Top Picks For You (Live Featured Deals) -->
      <section class="hg-ed-section" id="homeLiveDeals" aria-label="Top picks for you">
        <div class="hg-ed-container">
          <div class="hg-ed-sec-head">
            <h2 class="hg-ed-sec-title">Top Picks For You</h2>
            <div class="hg-ed-sec-actions">
              <button type="button" id="shuffleRefreshBtn" class="hg-ed-icon-ctrl" aria-label="Shuffle deals" title="Load a fresh cross-category mix">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/></svg>
              </button>
              <button type="button" id="shufflePrevBtn" class="hg-ed-icon-ctrl" aria-label="Previous deals">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
              </button>
              <a href="#/deals" class="hg-ed-see-all">See All Deals <span aria-hidden="true">&rarr;</span></a>
            </div>
          </div>

          <div class="hg-ed-carousel-shell">
            <div id="homeShuffleViewport" class="hg-ed-deals-viewport" tabindex="0">
              <div class="hg-ed-deals-grid">
                <div class="hg-deal-skeleton"></div>
                <div class="hg-deal-skeleton"></div>
                <div class="hg-deal-skeleton"></div>
                <div class="hg-deal-skeleton"></div>
                <div class="hg-deal-skeleton"></div>
              </div>
            </div>
            <button type="button" id="shuffleNextBtn" class="hg-ed-float-next" aria-label="Next deals">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
            </button>
          </div>
        </div>
      </section>

      <!-- 4. Three Editorial Feature Promo Cards -->
      <section class="hg-ed-promos" aria-label="Explore Haggle features">
        <div class="hg-ed-container">
          <div class="hg-ed-promo-grid">
            <a href="#/deals" class="hg-ed-promo-card promo-sage">
              <img src="/images/editorial/promo-fashion.jpg" alt="Forest green leather handbag on soft sage background" loading="lazy" class="hg-ed-promo-bg" />
              <div class="hg-ed-promo-copy">
                <span class="hg-ed-promo-kicker">Fresh Deals</span>
                <h3 class="hg-ed-promo-title">Verified Savings<br>Right Now</h3>
                <span class="hg-ed-promo-link">See Deals &rarr;</span>
              </div>
            </a>

            <a href="#/alerts" class="hg-ed-promo-card promo-sand">
              <img src="/images/editorial/promo-home.jpg" alt="Minimalist cream armchair on warm sand background" loading="lazy" class="hg-ed-promo-bg" />
              <div class="hg-ed-promo-copy">
                <span class="hg-ed-promo-kicker">Price Tracking</span>
                <h3 class="hg-ed-promo-title">Buy When the<br>Price Drops</h3>
                <span class="hg-ed-promo-link">Set Alerts &rarr;</span>
              </div>
            </a>

            <a href="#/extension" class="hg-ed-promo-card promo-mist">
              <img src="/images/editorial/promo-tech.jpg" alt="Sleek modern smartwatch on sky mist background" loading="lazy" class="hg-ed-promo-bg" />
              <div class="hg-ed-promo-copy">
                <span class="hg-ed-promo-kicker">Chrome Companion</span>
                <h3 class="hg-ed-promo-title">Compare Right<br>on Store Pages</h3>
                <span class="hg-ed-promo-link">Get Extension &rarr;</span>
              </div>
            </a>
          </div>
        </div>
      </section>

      <!-- 5. Top Connected Indian Retailers (Honest Verified Directory) -->
      <section class="hg-ed-section hg-ed-retailers-sec" aria-label="Top connected Indian stores">
        <div class="hg-ed-container">
          <div class="hg-ed-sec-head">
            <h2 class="hg-ed-sec-title">Top Connected Retailers</h2>
            <div class="hg-ed-verified-meta">
              <span class="hg-vm-bold" id="homeTotalCatalogStat">Live Indexed Catalog</span>
              <span class="hg-vm-sub">Click any store to browse verified listings</span>
            </div>
          </div>

          <div class="hg-ed-retailer-grid">
            ${RETAILER_ITEMS.map(store => `
              <a href="#/platform/${encodeURIComponent(store.id)}" class="hg-ed-retailer-card" data-platform-id="${escapeHtml(store.id)}">
                <span class="hg-ed-store-mono" style="--store-tint:${store.color}" aria-hidden="true">${escapeHtml(store.short)}</span>
                <span class="hg-ed-store-info">
                  <span class="hg-ed-store-name">${escapeHtml(store.name)}</span>
                  <span class="hg-ed-store-count" data-count-for="${escapeHtml(store.id)}">Verified store</span>
                </span>
                <svg class="hg-ed-store-arrow" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
              </a>
            `).join('')}
          </div>
        </div>
      </section>

      <!-- 6. Deep Forest Emerald Price Tracking Banner -->
      <section class="hg-ed-banner-sec" aria-label="Quick price comparison">
        <div class="hg-ed-container">
          <div class="hg-ed-forest-banner">
            <div class="hg-ed-banner-icon" aria-hidden="true">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
            </div>
            <div class="hg-ed-banner-copy">
              <h2 class="hg-ed-banner-title">Never Miss a Price Drop</h2>
              <p class="hg-ed-banner-sub">Enter any product name to compare live prices across top stores or set a target drop alert.</p>
            </div>
            <div class="hg-ed-banner-form-wrap">
              <form id="homeSearchForm" class="hg-ed-banner-form" role="search">
                <input
                  id="homeSearchInput"
                  type="search"
                  class="hg-ed-banner-input"
                  placeholder="Enter product name (e.g. iPhone 16)"
                  autocomplete="off"
                  required
                  aria-label="Search product to track price"
                />
                <button type="submit" class="hg-ed-banner-submit">Compare Now</button>
              </form>
              <span class="hg-ed-banner-note">Free forever &middot; Direct retailer links &middot; Real observed price history</span>
            </div>
          </div>
        </div>
      </section>

      <!-- 7. Four-Column Trust & Value Bar -->
      <section class="hg-ed-trust-bar-sec" aria-label="Why shoppers use Haggle">
        <div class="hg-ed-container">
          <div class="hg-ed-trust-bar">
            <div class="hg-ed-tb-item">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
              <div>
                <strong>Top Indian Stores</strong>
                <span>One unified live search</span>
              </div>
            </div>
            <div class="hg-ed-tb-item">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
              <div>
                <strong>Real Price History</strong>
                <span>Observed checks only</span>
              </div>
            </div>
            <div class="hg-ed-tb-item">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
              <div>
                <strong>Google Sign-In</strong>
                <span>Sync alerts &amp; wishlist</span>
              </div>
            </div>
            <a href="#/contact" class="hg-ed-tb-item hg-ed-tb-link">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>
              <div>
                <strong>Haggle Support</strong>
                <span>haggledeals26@gmail.com</span>
              </div>
            </a>
          </div>
        </div>
      </section>
    </div>
  `;

  // Hero carousel controls
  const titleEl = container.querySelector('#heroSlideTitle');
  const subEl = container.querySelector('#heroSlideSub');
  const ctaEl = container.querySelector('#heroSlideCta');
  const imgEl = container.querySelector('#heroSlideImg');
  const badgeEl = container.querySelector('#heroCornerBadge');
  const dotBtns = container.querySelectorAll('.hg-hero-dot');

  const applySlide = (index) => {
    const idx = ((index % HERO_SLIDES.length) + HERO_SLIDES.length) % HERO_SLIDES.length;
    activeSlide = idx;
    const s = HERO_SLIDES[idx];
    if (titleEl) titleEl.innerHTML = escapeHtml(s.headline).replace(/\n/g, '<br>');
    if (subEl) subEl.textContent = s.subtitle;
    if (ctaEl) {
      ctaEl.setAttribute('href', s.ctaHref);
      const sp = ctaEl.querySelector('span');
      if (sp) sp.textContent = s.ctaLabel;
    }
    if (imgEl) {
      imgEl.src = s.image;
      imgEl.alt = s.alt;
    }
    if (badgeEl) {
      badgeEl.innerHTML = `<span class="hg-hb-top">${escapeHtml(s.badgeTop)}</span><span class="hg-hb-big">${escapeHtml(s.badgeBig)}</span><span class="hg-hb-bot">${escapeHtml(s.badgeBot)}</span>`;
    }
    dotBtns.forEach((btn, i) => {
      const isAct = i === idx;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    });
  };

  dotBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const next = Number(btn.getAttribute('data-slide') || 0);
      applySlide(next);
    });
  });

  // Auto-advance calmly only if motion allowed & user still on home
  const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!prefersReduced) {
    slideTimer = setInterval(() => {
      if (!document.body.contains(titleEl)) {
        clearInterval(slideTimer);
        slideTimer = null;
        return;
      }
      applySlide(activeSlide + 1);
    }, 7500);
  }

  // Quick search button focuses top pill search bar
  container.querySelector('#heroQuickSearchBtn')?.addEventListener('click', () => {
    const headerInput = document.getElementById('headerSearchInput') || container.querySelector('#homeSearchInput');
    if (headerInput) {
      headerInput.focus();
      headerInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  // Bottom emerald banner search form handler
  const form = container.querySelector('#homeSearchForm');
  const input = container.querySelector('#homeSearchInput');
  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const query = input?.value.trim();
    if (query) {
      window.location.hash = `#/search/${encodeURIComponent(query)}`;
    }
  });
  attachPredictiveSearch({
    input,
    form,
    dropdownId: 'homePredictiveSearch'
  });

  container.querySelectorAll('.trend-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-query');
      if (q) window.location.hash = `#/search/${encodeURIComponent(q)}`;
    });
  });

  // Hydrate real indexed catalog counts
  hydrateRetailerCounts(container);

  // Load unique cross-category featured deals
  const viewport = container.querySelector('#homeShuffleViewport');
  const refreshBtn = container.querySelector('#shuffleRefreshBtn');
  const prevBtn = container.querySelector('#shufflePrevBtn');
  const nextBtn = container.querySelector('#shuffleNextBtn');

  const totalPages = () => Math.max(1, Math.ceil(currentProducts.length / getPageSize()));
  const updatePagerState = () => {
    const multi = totalPages() > 1;
    if (prevBtn) prevBtn.disabled = !multi;
    if (nextBtn) nextBtn.disabled = !multi;
  };

  async function loadUniqueBatch(isManualShuffle = false) {
    if (!viewport) return;
    if (refreshBtn) refreshBtn.disabled = true;
    try {
      const exclude = readSeenFeaturedKeys();
      const data = await fetchFeaturedProducts({ exclude, count: 15, fresh: isManualShuffle });
      currentProducts = Array.isArray(data.products) && data.products.length > 0 ? data.products : [];
      currentPage = 0;

      if (Array.isArray(data.uniqueKeys) && data.uniqueKeys.length > 0) {
        writeSeenFeaturedKeys(data.uniqueKeys, Boolean(data.poolExhausted));
      }

      if (currentProducts.length === 0) {
        viewport.innerHTML = `
          <div class="hg-empty-state">
            <p>Live prices are temporarily unavailable. Use the search bar above to fetch real-time offers across stores.</p>
          </div>
        `;
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
        return;
      }

      renderDealsGrid(viewport);
      updatePagerState();
    } catch {
      if (currentProducts.length === 0) {
        viewport.innerHTML = `
          <div class="hg-empty-state">
            <p>Live prices are temporarily unavailable. Please try again shortly.</p>
          </div>
        `;
        if (prevBtn) prevBtn.disabled = true;
        if (nextBtn) nextBtn.disabled = true;
      }
    } finally {
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }

  refreshBtn?.addEventListener('click', () => loadUniqueBatch(true));

  prevBtn?.addEventListener('click', () => {
    const pages = totalPages();
    currentPage = (currentPage - 1 + pages) % pages;
    renderDealsGrid(viewport);
  });

  nextBtn?.addEventListener('click', () => {
    const pages = totalPages();
    currentPage = (currentPage + 1) % pages;
    renderDealsGrid(viewport);
  });

  // Re-slice deals grid cleanly if viewport crosses desktop/tablet/mobile breakpoints
  let lastPageSize = getPageSize();
  let resizeTimer = null;
  const onResize = () => {
    if (!document.body.contains(viewport)) {
      window.removeEventListener('resize', onResize);
      return;
    }
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const nextSize = getPageSize();
      if (nextSize !== lastPageSize && currentProducts.length > 0) {
        lastPageSize = nextSize;
        currentPage = 0;
        renderDealsGrid(viewport);
        updatePagerState();
      }
    }, 150);
  };
  window.addEventListener('resize', onResize, { passive: true });

  await loadUniqueBatch(false);
}

async function hydrateRetailerCounts(container) {
  try {
    const stats = await fetchCatalogStats();
    const byPlatform = stats && typeof stats.byPlatform === 'object' ? stats.byPlatform : null;
    if (!byPlatform) return;

    const total = Number(stats.totalProducts || 0);
    const totalEl = container.querySelector('#homeTotalCatalogStat');
    if (totalEl && total > 0) {
      totalEl.textContent = `${total.toLocaleString('en-IN')}+ Priced Listings`;
    }

    container.querySelectorAll('.hg-ed-store-count[data-count-for]').forEach(el => {
      const id = el.getAttribute('data-count-for');
      const count = Number(byPlatform[id] || 0);
      if (count > 0) {
        el.textContent = `${count.toLocaleString('en-IN')} live product${count === 1 ? '' : 's'}`;
        const tile = el.closest('.hg-ed-retailer-card');
        if (tile) tile.title = `${count.toLocaleString('en-IN')} indexed listings on this store`;
      } else {
        el.textContent = 'Search live';
      }
    });
  } catch {
    // Progressive enhancement only
  }
}

function renderDealsGrid(viewport) {
  if (!viewport || currentProducts.length === 0) return;

  const pageSize = getPageSize();
  const totalPages = Math.max(1, Math.ceil(currentProducts.length / pageSize));
  const safePage = currentPage % totalPages;
  const start = safePage * pageSize;
  const slice = [];

  for (let i = 0; i < Math.min(pageSize, currentProducts.length); i++) {
    slice.push(currentProducts[(start + i) % currentProducts.length]);
  }

  const cardsHtml = slice.map(p => {
    const detailUrl = buildProductDetailUrl(p);
    const safeImg = sanitizeImageUrl(p.image);
    const title = escapeHtml(decodeEntities(p.name || 'Product'));
    const store = escapeHtml(decodeEntities(p.store || 'Verified Store'));
    const currentPriceNum = Number(p.lowestPrice ?? p.price);
    const price = formatPrice(currentPriceNum);
    const rawMrp = Number(p.mrp ?? p.originalPrice);
    const hasRealMrp = Number.isFinite(rawMrp) && Number.isFinite(currentPriceNum) && currentPriceNum > 0 && rawMrp > currentPriceNum;
    const discountPct = hasRealMrp
      ? Math.round(((rawMrp - currentPriceNum) / rawMrp) * 100)
      : (p.savings > 0 && Number.isFinite(currentPriceNum) && currentPriceNum > 0
          ? Math.round((Number(p.savings) / (currentPriceNum + Number(p.savings))) * 100)
          : 0);
    const ratingNum = Number(p.rating);
    const hasRating = Number.isFinite(ratingNum) && ratingNum > 0;
    const proxiedImg = safeImg ? proxyImg(safeImg) : '';
    const prodId = p.productId || p.id || '';
    const rawName = decodeEntities(p.name || 'Product');
    const rawStore = decodeEntities(p.store || 'Verified Store');
    const seo = buildCardSeoMicrodata({
      product: p,
      prodId,
      name: rawName,
      brand: decodeEntities(p.brand || ''),
      store: rawStore,
      price: currentPriceNum,
      image: safeImg.startsWith('http') ? safeImg : '',
      inStock: p.inStock !== false && p.outOfStock !== true,
      rating: ratingNum,
      reviews: p.reviews
    });

    return `
      <a href="${detailUrl}" class="hg-ed-prod-card" itemscope itemtype="https://schema.org/Product" ${seo.dataAttrs} title="${escapeHtml(seo.altText)}" aria-label="${escapeHtml(`Compare prices for ${seo.altText}`)}">
        ${seo.microdataHtml}
        <div class="hg-ed-prod-media">
          ${discountPct >= 2 ? `<span class="hg-ed-discount-pill">-${discountPct}%</span>` : ''}
          ${proxiedImg
            ? `<img src="${escapeHtml(proxiedImg)}" alt="${escapeHtml(seo.altText)}" title="${escapeHtml(seo.altText)}" itemprop="image" loading="lazy" ${IMG_PERF_ATTRS} onerror="this.onerror=null; this.src='${IMG_FALLBACK}';">`
            : PRODUCT_NO_IMG_HTML}
        </div>
        <div class="hg-ed-prod-body">
          <h3 class="hg-ed-prod-title" title="${title}">${title}</h3>
          <div class="hg-ed-prod-meta">
            <span class="hg-ed-prod-store">${store}</span>
            ${hasRating ? `<span class="hg-ed-prod-stars" aria-label="${ratingNum.toFixed(1)} out of 5 stars">${renderStars(ratingNum)} <span>(${ratingNum.toFixed(1)})</span></span>` : ''}
          </div>
          <div class="hg-ed-prod-foot">
            <div class="hg-ed-prod-prices">
              <span class="hg-ed-prod-price">${price}</span>
              ${hasRealMrp ? `<span class="hg-ed-prod-mrp">${formatPrice(rawMrp)}</span>` : ''}
            </div>
            <span class="hg-ed-prod-go" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="7" y1="17" x2="17" y2="7"/><polyline points="7 7 17 7 17 17"/></svg>
            </span>
          </div>
        </div>
      </a>
    `;
  }).join('');

  viewport.innerHTML = `<div class="hg-ed-deals-grid">${cardsHtml}</div>`;
  updateListJsonLd(slice, { listName: 'Featured Deals', pagePath: '/' });
}
