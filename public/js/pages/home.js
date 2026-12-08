/**
 * public/js/pages/home.js — Haggle 3D Showcase & Live Price Comparison Home Page
 *
 * Combines the dark-space 3D perspective card ring & browser mockup hero
 * with Haggle's live search bar, trending pills, /api/featured live deals,
 * 12 verified Indian platforms launcher, and dark/light theme support.
 */

import { fetchFeaturedProducts } from '../api.js';
import { escapeHtml } from '../product-card.js';
import { formatPrice } from '../config.js';

let rotationTimer = null;
let ringRafId = null;
let resizeCleanup = null;
let isPaused = false;
let currentProducts = [];
let currentIndex = 0;

// Clean Haggle platform/feature cards shown in the 3D ring before/when live deals load
const HAGGLE_RING_FEATURES = [
  { v: 'platforms', title: '12 PLATFORMS', sub: 'Amazon \u00b7 Flipkart \u00b7 AJIO \u00b7 Myntra', tag: 'LIVE' },
  { v: 'history', title: 'PRICE HISTORY', sub: '30 / 90 / 180 / 365 day charts', tag: 'TRACK' },
  { v: 'alerts', title: 'DROP ALERTS', sub: 'Instant email when target hits', tag: '24/7' },
  { v: 'links', title: 'DIRECT LINKS', sub: 'Official retailer pages only', tag: 'SAFE' },
  { v: 'inr', title: 'VERIFIED \u20B9 INR', sub: 'Real-time scraped prices', tag: 'ZERO FAKE' },
  { v: 'compare', title: 'SMART DEDUPE', sub: 'Same product merged across stores', tag: 'CLEAN' }
];

function sanitizeImageUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('/')) {
    return trimmed;
  }
  return '';
}

function buildProductDetailUrl(p) {
  const prodId = p.productId || p.id || encodeURIComponent(p.name || 'product');
  return `#/product/${encodeURIComponent(prodId)}?title=${encodeURIComponent(p.name || '')}&image=${encodeURIComponent(p.image || '')}&price=${encodeURIComponent(p.price || '')}&store=${encodeURIComponent(p.store || '')}&brand=${encodeURIComponent(p.brand || '')}&rating=${encodeURIComponent(p.rating || '')}`;
}

export async function renderHomePage(container) {
  if (!container) return;

  // Clean up any previous timers, RAF loops, or listeners
  if (rotationTimer) {
    clearInterval(rotationTimer);
    rotationTimer = null;
  }
  if (ringRafId) {
    cancelAnimationFrame(ringRafId);
    ringRafId = null;
  }
  if (resizeCleanup) {
    resizeCleanup();
    resizeCleanup = null;
  }

  container.innerHTML = `
    <div class="home-page">
      <!-- 3D Space Hero Showcase -->
      <section class="vx-hero-stage" aria-label="Haggle Price Comparison Showcase">
        <div class="vx-bg" aria-hidden="true"></div>
        <div class="vx-stars vx-stars-a" id="vxStA" aria-hidden="true"></div>
        <div class="vx-stars vx-stars-b" id="vxStB" aria-hidden="true"></div>

        <div class="vx-hero-inner">
          <div class="vx-badge">
            <span class="vx-badge-icon" aria-hidden="true">
              <svg width="13" height="15" viewBox="5 1 14 22" fill="rgba(16,112,152,.72)" stroke="rgba(190,236,255,.85)" stroke-width="1.6" stroke-linejoin="round">
                <path d="M13.9 1.6 5.5 13.6a.7.7 0 0 0 .6 1.1h4.2l-1 7.7a.7.7 0 0 0 1.25.55l8.3-12.1a.7.7 0 0 0-.6-1.1h-4.2l1-7.7a.7.7 0 0 0-1.25-.55Z"/>
              </svg>
            </span>
            <span class="vx-badge-text">Live across 12 Indian platforms</span>
          </div>

          <h1 class="vx-title">
            <span class="vx-title-line1">Compare real-time</span>
            <span class="vx-title-line2 gradient-text">Prices across India</span>
          </h1>

          <p class="vx-sub">
            <strong>12 verified Indian stores / <span class="nb">Zero fake deals</span></strong> orchestrated with live price tracking, history charts, and instant drop alerts.
          </p>

          <!-- Haggle Main Search Box -->
          <form id="homeSearchForm" class="home-search-bar vx-search-bar" role="search">
            <div class="search-input-container">
              <span class="search-glass-icon" aria-hidden="true">\u2315</span>
              <input
                id="homeSearchInput"
                type="search"
                class="home-search-input"
                placeholder="Search iPhone 16, headphones, smart TV, sneakers..."
                autocomplete="off"
                required
                aria-label="Search products"
              />
              <button type="button" id="homeSearchClear" class="search-clear-btn" aria-label="Clear search" style="display: none;">\u2715</button>
            </div>
            <button type="submit" class="home-search-submit">
              <span>Compare</span>
              <span aria-hidden="true">\u2192</span>
            </button>
          </form>

          <!-- Popular Searches Bar + Signature Glow CTA -->
          <div class="vx-actions-row">
            <div class="home-trending-strip">
              <span class="trending-title">Popular:</span>
              <div class="trending-pills">
                <button type="button" class="trend-pill" data-query="iPhone 16">iPhone 16</button>
                <button type="button" class="trend-pill" data-query="iPhone 16 case">iPhone 16 Case</button>
                <button type="button" class="trend-pill" data-query="Sony WH-1000XM5">Sony Headphones</button>
                <button type="button" class="trend-pill" data-query="Samsung Galaxy S25">Samsung S25</button>
                <button type="button" class="trend-pill" data-query="MacBook Air M3">MacBook Air M3</button>
                <button type="button" class="trend-pill" data-query="Smart TV 55 Inch">55" Smart TV</button>
              </div>
            </div>
            <button type="button" id="vxExploreDealsBtn" class="vx-glow-btn">
              <span>See live deals</span>
            </button>
          </div>
        </div>

        <!-- 3D Perspective Ring + Floating Browser Mockup -->
        <div class="vx-showcase" id="vxShowcase">
          <div class="vx-ring-wrap">
            <div class="vx-ring" id="vxRing" aria-hidden="true"></div>
          </div>

          <div class="vx-browser">
            <div class="vx-bar">
              <div class="vx-dots" aria-hidden="true"><i></i><i></i><i></i></div>
              <div class="vx-omni">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="2.4"/>
                  <path d="M20 20l-3.8-3.8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>
                </svg>
                <span>haggle.in \u2014 Live Price Comparison</span>
              </div>
              <div class="vx-tools" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                  <path d="M12 5v14M5 12h14"/>
                </svg>
              </div>
            </div>

            <div class="vx-page">
              <div class="vx-ann">
                <span>Direct links to 12 verified Indian retailers \u00b7 Real-time \u20B9 INR tracking</span>
              </div>
              <div class="vx-shoplogo">
                <em>HAGGLE</em>
                <i>INDIA PRICE ENGINE</i>
              </div>
              <div class="vx-pagebody">
                <div class="vx-pgsec">
                  <b>Live Featured Deals</b>
                  <a href="#/search/smartphone%205G" class="vx-pgsec-link">Explore all \u2192</a>
                </div>
                <div class="vx-pggrid" id="vxBrowserGrid">
                  <div class="vx-pgcard vx-pgcard-skeleton"></div>
                  <div class="vx-pgcard vx-pgcard-skeleton"></div>
                  <div class="vx-pgcard vx-pgcard-skeleton"></div>
                  <div class="vx-pgcard vx-pgcard-skeleton"></div>
                </div>
                <div class="vx-pgstrip">
                  <span>12 Verified Platforms</span>
                  <span>Price History Charts</span>
                  <span>24/7 Drop Alerts</span>
                  <span>Direct Retailer Links</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- Unified Dual-Panel Dashboard -->
      <div class="home-hub-grid" id="homeLiveDeals">
        <!-- Left: Live Trending Product Deals -->
        <section class="home-shuffle-panel" aria-label="Live Featured Products">
          <div class="shuffle-header-row">
            <div class="shuffle-label">
              <span class="pulse-indicator" aria-hidden="true"></span>
              <h3>Live Trending Deals</h3>
              <span class="shuffle-note">(Autoplays \u00b7 hover to pause)</span>
            </div>
            <div class="shuffle-controls">
              <button type="button" id="shufflePrevBtn" class="shuffle-nav-btn" aria-label="Previous product">\u2190</button>
              <button type="button" id="shuffleNextBtn" class="shuffle-nav-btn" aria-label="Next product">\u2192</button>
            </div>
          </div>

          <div id="homeShuffleViewport" class="shuffle-viewport" tabindex="0">
            <div class="shuffle-loading-skeleton">
              <div class="skeleton-card"></div>
              <div class="skeleton-card"></div>
            </div>
          </div>
        </section>

        <!-- Right: Popular Categories & Top 12 Stores Launcher -->
        <section class="home-launcher-panel" aria-label="Categories and Stores">
          <!-- Categories Block -->
          <div class="launcher-block">
            <div class="launcher-header">
              <h3>Popular Categories</h3>
              <span class="launcher-note">Browse lowest prices</span>
            </div>
            <div class="categories-grid-compact">
              <a href="#/search/smartphone%205G" class="category-card-compact"><span class="cat-icon" aria-hidden="true">\uD83D\uDCF1</span><span>Mobiles</span></a>
              <a href="#/search/laptop" class="category-card-compact"><span class="cat-icon" aria-hidden="true">\uD83D\uDCBB</span><span>Laptops</span></a>
              <a href="#/search/wireless%20headphones" class="category-card-compact"><span class="cat-icon" aria-hidden="true">\uD83C\uDFA7</span><span>Audio</span></a>
              <a href="#/search/smartwatch" class="category-card-compact"><span class="cat-icon" aria-hidden="true">\u231A</span><span>Watches</span></a>
              <a href="#/search/smart%20tv" class="category-card-compact"><span class="cat-icon" aria-hidden="true">\uD83D\uDCFA</span><span>Appliances</span></a>
              <a href="#/search/running%20shoes" class="category-card-compact"><span class="cat-icon" aria-hidden="true">\uD83D\uDC5F</span><span>Fashion</span></a>
              <a href="#/search/camera" class="category-card-compact"><span class="cat-icon" aria-hidden="true">\uD83D\uDCF7</span><span>Cameras</span></a>
              <a href="#/search/beauty" class="category-card-compact"><span class="cat-icon" aria-hidden="true">\uD83D\uDC84</span><span>Beauty</span></a>
            </div>
          </div>

          <!-- Top 12 Stores Block -->
          <div class="launcher-block">
            <div class="launcher-header">
              <h3>Top Stores We Compare</h3>
              <span class="launcher-note">12 Authorized Retailers</span>
            </div>
            <div class="stores-grid-compact">
              <a href="#/search/AJIO" class="store-chip-compact"><span class="store-dot" style="background-color: #2C4152;"></span>AJIO</a>
              <a href="#/search/Amazon" class="store-chip-compact"><span class="store-dot" style="background-color: #FF9900;"></span>Amazon India</a>
              <a href="#/search/Flipkart" class="store-chip-compact"><span class="store-dot" style="background-color: #2874F0;"></span>Flipkart</a>
              <a href="#/search/JioMart" class="store-chip-compact"><span class="store-dot" style="background-color: #0078AD;"></span>JioMart</a>
              <a href="#/search/Shopsy" class="store-chip-compact"><span class="store-dot" style="background-color: #7C3AED;"></span>Shopsy</a>
              <a href="#/search/FirstCry" class="store-chip-compact"><span class="store-dot" style="background-color: #FF6F61;"></span>FirstCry</a>
              <a href="#/search/Nykaa" class="store-chip-compact"><span class="store-dot" style="background-color: #FC2779;"></span>Nykaa</a>
              <a href="#/search/Meesho" class="store-chip-compact"><span class="store-dot" style="background-color: #E91E63;"></span>Meesho</a>
              <a href="#/search/Tata%20CLiQ" class="store-chip-compact"><span class="store-dot" style="background-color: #0F172A;"></span>Tata CLiQ</a>
              <a href="#/search/IndiaMART" class="store-chip-compact"><span class="store-dot" style="background-color: #00A699;"></span>IndiaMART</a>
              <a href="#/search/Myntra" class="store-chip-compact"><span class="store-dot" style="background-color: #FF3F6C;"></span>Myntra</a>
              <a href="#/search/Snapdeal" class="store-chip-compact"><span class="store-dot" style="background-color: #E40046;"></span>Snapdeal</a>
            </div>
          </div>
        </section>
      </div>

      <!-- Trust Badges Bar -->
      <section class="home-trust-bar">
        <div class="trust-bar-item">
          <span class="trust-bar-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
          </span>
          <span>Direct official retailer links only</span>
        </div>
        <div class="trust-bar-item">
          <span class="trust-bar-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
          </span>
          <span>Zero accessories or fake spam</span>
        </div>
        <div class="trust-bar-item">
          <span class="trust-bar-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          </span>
          <span>24/7 price drop tracking &amp; alerts</span>
        </div>
      </section>
    </div>
  `;

  // Initialize starfield & 3D ring
  initStarfield(container);
  initPerspectiveRing(container, []);

  // Explore deals button smooth scroll
  container.querySelector('#vxExploreDealsBtn')?.addEventListener('click', () => {
    container.querySelector('#homeLiveDeals')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Search form submission handler
  const form = container.querySelector('#homeSearchForm');
  const input = container.querySelector('#homeSearchInput');
  const clearBtn = container.querySelector('#homeSearchClear');

  if (input && clearBtn) {
    input.addEventListener('input', () => {
      clearBtn.style.display = input.value.trim() ? 'flex' : 'none';
    });
    clearBtn.addEventListener('click', () => {
      input.value = '';
      clearBtn.style.display = 'none';
      input.focus();
    });
  }

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const query = input?.value.trim();
    if (query) {
      window.location.hash = `#/search/${encodeURIComponent(query)}`;
    }
  });

  // Trending pills click handlers
  container.querySelectorAll('.trend-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      const q = btn.getAttribute('data-query');
      if (q) {
        window.location.hash = `#/search/${encodeURIComponent(q)}`;
      }
    });
  });

  // Fetch real cached featured products from /api/featured
  const viewport = container.querySelector('#homeShuffleViewport');
  const browserGrid = container.querySelector('#vxBrowserGrid');

  try {
    const data = await fetchFeaturedProducts();
    currentProducts = Array.isArray(data.products) && data.products.length > 0 ? data.products : [];

    // Populate Browser Mock Grid + Upgrade 3D Ring Cards with real live deals
    renderBrowserMockGrid(browserGrid, currentProducts);
    if (currentProducts.length > 0) {
      initPerspectiveRing(container, currentProducts);
    }

    if (!viewport) return;

    if (currentProducts.length === 0) {
      viewport.innerHTML = `
        <div class="shuffle-empty-state">
          <p>Live prices are temporarily unavailable, please try again shortly.</p>
        </div>
      `;
      return;
    }

    renderShuffleCards(viewport);
    startRotationTimer(viewport);

    // Prev / Next buttons (reset auto-rotation timer so it doesn't race with clicks)
    container.querySelector('#shufflePrevBtn')?.addEventListener('click', () => {
      currentIndex = (currentIndex - 1 + currentProducts.length) % currentProducts.length;
      renderShuffleCards(viewport);
      startRotationTimer(viewport);
    });

    container.querySelector('#shuffleNextBtn')?.addEventListener('click', () => {
      currentIndex = (currentIndex + 1) % currentProducts.length;
      renderShuffleCards(viewport);
      startRotationTimer(viewport);
    });

    // Pause on hover or touch
    viewport.addEventListener('mouseenter', () => { isPaused = true; });
    viewport.addEventListener('mouseleave', () => { isPaused = false; });
    viewport.addEventListener('touchstart', () => { isPaused = true; }, { passive: true });
    viewport.addEventListener('touchend', () => { isPaused = false; }, { passive: true });

  } catch (err) {
    renderBrowserMockGrid(browserGrid, []);
    if (viewport) {
      viewport.innerHTML = `
        <div class="shuffle-empty-state">
          <p>Live prices are temporarily unavailable, please try again shortly.</p>
        </div>
      `;
    }
  }
}

function initStarfield(container) {
  const makeStars = (el, count, blur, aMin, aMax) => {
    if (!el) return;
    const s = [];
    for (let i = 0; i < count; i++) {
      const alpha = (aMin + Math.random() * (aMax - aMin)).toFixed(3);
      s.push(`${(Math.random() * 100).toFixed(2)}% ${(Math.random() * 100).toFixed(2)}% ${blur}px 0 rgba(255,255,255,${alpha})`);
    }
    el.style.boxShadow = s.join(',');
  };
  makeStars(container.querySelector('#vxStA'), 110, 0, 0.06, 0.32);
  makeStars(container.querySelector('#vxStB'), 16, 1.2, 0.35, 0.72);
}

function renderBrowserMockGrid(gridEl, products) {
  if (!gridEl) return;
  if (!products || products.length === 0) {
    gridEl.innerHTML = `
      <div class="vx-pgempty">
        Live prices are temporarily unavailable, please try again shortly.
      </div>
    `;
    return;
  }

  gridEl.innerHTML = products.slice(0, 4).map(p => {
    const safeImg = sanitizeImageUrl(p.image);
    const title = escapeHtml(p.name || 'Product');
    const store = escapeHtml(p.store || 'Verified Store');
    const price = formatPrice(p.lowestPrice ?? p.price);
    const detailUrl = buildProductDetailUrl(p);

    return `
      <a href="${detailUrl}" class="vx-pgcard">
        <div class="vx-pgph">
          ${safeImg
            ? `<img src="${escapeHtml(safeImg)}" alt="${title}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none';">`
            : ''}
          <span class="vx-pgtag">${store}</span>
        </div>
        <b>${title}</b>
        <i>${store}</i>
        <s>${price}</s>
      </a>
    `;
  }).join('');
}

function buildRingCardInner(item, idx) {
  if (item && item.name) {
    const safeImg = sanitizeImageUrl(item.image);
    const title = escapeHtml(item.name);
    const store = escapeHtml(item.store || 'Verified Store');
    const price = formatPrice(item.lowestPrice ?? item.price);
    const palette = idx % 2 === 0
      ? 'linear-gradient(168deg,#0a2a4a,#0d3a63 55%,#08192b)'
      : 'linear-gradient(168deg,#1a1026,#2d123a 55%,#0c1322)';

    return `
      <div class="vx-card-fill" style="background:${palette}">
        <div class="vx-card-ph">
          ${safeImg ? `<img src="${escapeHtml(safeImg)}" alt="" loading="eager" referrerpolicy="no-referrer" onerror="this.style.display='none';">` : ''}
          <div class="vx-card-scrim"></div>
        </div>
        <div class="vx-card-meta">
          <span class="vx-card-tag">${store}</span>
          <div class="vx-card-title">${title}</div>
          <div class="vx-card-price">${price}</div>
        </div>
      </div>
      <div class="vx-card-edge"></div>
    `;
  }

  const f = HAGGLE_RING_FEATURES[idx % HAGGLE_RING_FEATURES.length];
  const gradients = [
    'linear-gradient(168deg,#0a2a4a,#0d3a63 55%,#08192b)',
    'linear-gradient(158deg,#4a0c80 0%,#7a16a6 45%,#22103c 100%)',
    'linear-gradient(168deg,#061c2e,#007BA7 70%,#04121f)',
    'linear-gradient(168deg,#2a0922,#6e1142 65%,#120816)',
    'linear-gradient(168deg,#111827,#1e293b 60%,#0a0f1d)',
    'linear-gradient(168deg,#0c2438,#164e63 65%,#081624)'
  ];
  return `
    <div class="vx-card-fill" style="background:${gradients[idx % gradients.length]}">
      <div class="vx-card-feature">
        <span class="vx-card-tag">${escapeHtml(f.tag)}</span>
        <div class="vx-card-big">${escapeHtml(f.title)}</div>
        <div class="vx-card-sub">${escapeHtml(f.sub)}</div>
      </div>
    </div>
    <div class="vx-card-edge"></div>
  `;
}

function initPerspectiveRing(container, products) {
  const ring = container.querySelector('#vxRing');
  const showcase = container.querySelector('#vxShowcase');
  if (!ring || !showcase) return;

  if (ringRafId) {
    cancelAnimationFrame(ringRafId);
    ringRafId = null;
  }
  if (resizeCleanup) {
    resizeCleanup();
    resizeCleanup = null;
  }

  ring.innerHTML = '';

  const N = 37;
  const R = 891;
  const STEP = 360 / N;
  const CULL = 42;
  const SPEED = 1.9;
  const mqReduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  const cards = [];
  const sourceList = products && products.length > 0 ? products : HAGGLE_RING_FEATURES;

  for (let i = 0; i < N; i++) {
    const item = sourceList[i % sourceList.length];
    const cardEl = document.createElement('div');
    cardEl.className = 'vx-card';
    if (item && item.name) {
      const detailHref = buildProductDetailUrl(item);
      cardEl.dataset.href = detailHref;
      cardEl.setAttribute('role', 'link');
      cardEl.setAttribute('tabindex', '0');
      cardEl.setAttribute('aria-label', `${item.name} — ${formatPrice(item.lowestPrice ?? item.price)}`);
      cardEl.addEventListener('click', () => {
        window.location.hash = detailHref;
      });
    }
    cardEl.innerHTML = buildRingCardInner(item, i);
    ring.appendChild(cardEl);
    cards.push(cardEl);
  }

  let phase = -2;
  let last = performance.now();

  const updateScale = () => {
    const vw = showcase.clientWidth || window.innerWidth;
    // Scale larger on mobile so 3D ring product cards and prices remain clearly readable
    const scale = vw < 768
      ? Math.min(1, Math.max(0.66, vw / 500))
      : Math.min(1, vw / 1172);
    showcase.style.setProperty('--vx-k', scale.toFixed(4));
  };

  const placeCards = () => {
    for (let i = 0; i < cards.length; i++) {
      const el = cards[i];
      const a = ((i * STEP + phase) % 360 + 540) % 360 - 180;
      if (Math.abs(a) > CULL) {
        el.style.visibility = 'hidden';
        continue;
      }
      el.style.visibility = 'visible';
      const r = a * Math.PI / 180;
      const co = Math.cos(r);
      el.style.transform = `translate3d(${(R * Math.sin(r)).toFixed(3)}px,0,${(R * (1 - co)).toFixed(3)}px) rotateY(${(-a).toFixed(2)}deg)`;
      el.style.filter = `brightness(${(0.84 + 0.5 * (1 / co - 1)).toFixed(4)})`;
    }
  };

  const tick = (t) => {
    if (!document.body.contains(ring)) {
      ringRafId = null;
      return;
    }
    const dt = Math.min((t - last) / 1000, 0.1);
    last = t;
    if (!mqReduce.matches) {
      phase -= SPEED * dt;
    }
    placeCards();
    ringRafId = requestAnimationFrame(tick);
  };

  const onVisChange = () => { last = performance.now(); };
  window.addEventListener('resize', updateScale);
  document.addEventListener('visibilitychange', onVisChange);
  resizeCleanup = () => {
    window.removeEventListener('resize', updateScale);
    document.removeEventListener('visibilitychange', onVisChange);
  };

  updateScale();
  placeCards();
  ringRafId = requestAnimationFrame(tick);
}

function renderShuffleCards(viewport) {
  if (!viewport || currentProducts.length === 0) return;

  const visibleCount = 1;
  const cardsToDisplay = [];

  for (let i = 0; i < visibleCount; i++) {
    const item = currentProducts[(currentIndex + i) % currentProducts.length];
    cardsToDisplay.push(item);
  }

  const cardsHtml = cardsToDisplay.map((p, idx) => {
    const detailUrl = buildProductDetailUrl(p);
    const safeImg = sanitizeImageUrl(p.image);

    return `
      <div class="shuffle-product-card ${idx === 0 ? 'slide-active' : ''}">
        <a href="${detailUrl}" class="shuffle-card-link">
          <div class="shuffle-img-wrap">
            <img src="${escapeHtml(safeImg)}" alt="${escapeHtml(p.name)}" class="shuffle-img" loading="eager" onerror="this.onerror=null; this.src='data:image/svg+xml,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%22200%22 height=%22200%22 viewBox=%220 0 200 200%22><rect fill=%22%231A1A20%22 width=%22200%22 height=%22200%22/><text fill=%22%239A9AA8%22 font-family=%22sans-serif%22 font-size=%2214%22 dy=%2210.5%22 font-weight=%22bold%22 x=%2250%25%22 y=%2250%25%22 text-anchor=%22middle%22>Product</text></svg>';" />
            <span class="shuffle-store-tag">${escapeHtml(p.store || 'Verified Store')}</span>
          </div>
          <div class="shuffle-card-body">
            <h4 class="shuffle-card-title" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</h4>
            <div class="shuffle-price-row">
              <span class="shuffle-price">${formatPrice(p.lowestPrice ?? p.price)}</span>
              ${p.savings > 0 ? `<span class="shuffle-savings">Save ${formatPrice(p.savings)}</span>` : ''}
            </div>
            <span class="shuffle-action-btn">Compare Stores \u2197</span>
          </div>
        </a>
      </div>
    `;
  }).join('');

  viewport.innerHTML = `<div class="shuffle-cards-track">${cardsHtml}</div>`;
}

function startRotationTimer(viewport) {
  if (rotationTimer) clearInterval(rotationTimer);
  rotationTimer = setInterval(() => {
    if (!isPaused && currentProducts.length > 1) {
      currentIndex = (currentIndex + 1) % currentProducts.length;
      renderShuffleCards(viewport);
    }
  }, 4000);
}
