/**
 * public/js/api.js — Frontend API Client
 *
 * Centralized client for all backend communication:
 * - Product search with retry and error handling
 * - Featured products caching
 * - Product detail & multi-store comparison
 * - User authentication & /api/me single source of truth
 * - Wishlist CRUD operations
 */

const DEFAULT_TIMEOUT_MS = 25000;
const apiCache = new Map();
const inFlightGets = new Map();

export function clearApiCache() {
  apiCache.clear();
  inFlightGets.clear();
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function request(url, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, retries = 0, ...fetchOptions } = options;
  const headers = {
    'Accept': 'application/json',
    ...(fetchOptions.headers || {})
  };

  let body = fetchOptions.body;
  if (body && typeof body === 'object' && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = !fetchOptions.signal ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        ...fetchOptions,
        body,
        headers,
        signal: fetchOptions.signal || controller?.signal
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        const error = new Error(data.error || `Request failed (${res.status})`);
        error.status = res.status;
        error.data = data;
        // Retry once on transient gateway errors for idempotent GETs
        if (attempt < retries && (res.status === 502 || res.status === 503 || res.status === 504)) {
          lastErr = error;
          await sleep(450 * (attempt + 1));
          continue;
        }
        throw error;
      }

      return data;
    } catch (err) {
      if (err?.name === 'AbortError') {
        lastErr = new Error('Request timed out. Please try again.');
      } else {
        lastErr = err;
      }
      if (attempt < retries && !err?.status && err?.name !== 'AbortError') {
        await sleep(450 * (attempt + 1));
        continue;
      }
      throw lastErr;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastErr;
}

const CLIENT_CACHE_MAX = 120;
const CLIENT_DATA_TTL_MS = 5 * 60 * 1000;
let activePrefetchCount = 0;

function cachedGet(url, ttlMs = 60000) {
  const now = Date.now();
  const hit = apiCache.get(url);
  if (hit && (now - hit.time) < ttlMs) {
    return Promise.resolve(hit.data);
  }
  const pending = inFlightGets.get(url);
  if (pending) return pending;

  const p = request(url, { method: 'GET', retries: 1 })
    .then(data => {
      // Bound client cache to 120 entries
      if (apiCache.size >= CLIENT_CACHE_MAX) {
        const oldest = apiCache.keys().next().value;
        if (oldest !== undefined) apiCache.delete(oldest);
      }
      apiCache.set(url, { data, time: Date.now() });
      return data;
    })
    .finally(() => {
      inFlightGets.delete(url);
    });
  inFlightGets.set(url, p);
  return p;
}

/**
 * Search products
 */
export async function searchProducts(query) {
  return cachedGet(`/api/products/search?q=${encodeURIComponent(query)}`, CLIENT_DATA_TTL_MS);
}

/**
 * Fetch real products strictly from one of the Top 12 Indian platforms
 */
export async function fetchPlatformProducts(platformId, query = '') {
  const cleanId = encodeURIComponent(String(platformId || '').toLowerCase().trim());
  const cleanQ = String(query || '').trim();
  const suffix = cleanQ ? `?q=${encodeURIComponent(cleanQ)}` : '';
  return cachedGet(`/api/products/platform/${cleanId}${suffix}`, CLIENT_DATA_TTL_MS);
}

/**
 * Fetch zero-credit predictive search suggestions (products, stores, brands, categories, queries)
 */
export async function fetchSearchSuggestions(query = '', { signal } = {}) {
  const cleanQ = String(query || '').trim().slice(0, 100);
  const qs = cleanQ ? `?q=${encodeURIComponent(cleanQ)}` : '';
  return request(`/api/products/suggest${qs}`, {
    timeoutMs: 6000,
    retries: 0,
    signal
  });
}

/**
 * Fetch unique, category-diverse featured products for home page rotation.
 * Always bypasses stale browser cache so every load/shuffle returns fresh items.
 */
export async function fetchFeaturedProducts({ exclude = [], count = 16, fresh = false } = {}) {
  const params = new URLSearchParams();
  if (Number.isFinite(Number(count)) && Number(count) > 0) params.set('count', String(Math.floor(Number(count))));
  if (fresh) params.set('fresh', '1');
  if (Array.isArray(exclude) && exclude.length > 0) {
    params.set('exclude', exclude.slice(0, 60).join(','));
  }
  params.set('_t', String(Date.now()));
  return request(`/api/featured?${params.toString()}`, {
    cache: 'no-store'
  });
}

/**
 * Fetch real verified catalog counts per Top 12 platform
 */
export async function fetchCatalogStats() {
  return cachedGet('/api/products/catalog/stats', 60 * 1000);
}

/**
 * Fetch real cross-store matched deals and observed price drops
 */
export async function fetchCrossStoreDeals() {
  return cachedGet('/api/products/deals', CLIENT_DATA_TTL_MS);
}

function buildProductDetailUrl(productId, params = {}) {
  const searchParams = new URLSearchParams({
    productId: productId || '',
    title: params.title || '',
    image: params.image || '',
    price: params.price != null ? String(params.price) : '',
    store: params.store || '',
    buyUrl: params.buyUrl || '',
    brand: params.brand || '',
    rating: params.rating != null ? String(params.rating) : '',
    reviews: params.reviews != null ? String(params.reviews) : '',
    pageToken: params.pageToken || ''
  });
  return `/api/products/detail?${searchParams.toString()}`;
}

/**
 * Fetch product detail and comparison offers
 */
export async function fetchProductDetail(productId, params = {}) {
  return cachedGet(buildProductDetailUrl(productId, params), CLIENT_DATA_TTL_MS);
}

/**
 * Check if a fresh client-cached product detail exists (avoids double-render flash)
 */
export function hasCachedProductDetail(productId, params = {}) {
  if (!productId) return false;
  const hit = apiCache.get(buildProductDetailUrl(productId, params));
  return Boolean(hit && Date.now() - hit.time < CLIENT_DATA_TTL_MS);
}

/**
 * Low-priority background prefetch on hover/touch of product cards (max 1 concurrent)
 */
export function prefetchProductDetail(productId, params = {}) {
  if (!productId || activePrefetchCount >= 1) return;
  const url = buildProductDetailUrl(productId, params);
  const hit = apiCache.get(url);
  if ((hit && Date.now() - hit.time < CLIENT_DATA_TTL_MS) || inFlightGets.has(url)) return;
  activePrefetchCount++;
  cachedGet(url, CLIENT_DATA_TTL_MS)
    .catch(() => {})
    .finally(() => {
      activePrefetchCount = Math.max(0, activePrefetchCount - 1);
    });
}

/**
 * Fetch current logged-in user profile & wishlist (/api/me)
 */
export async function fetchMe(token) {
  if (!token) return null;
  return request('/api/me', {
    headers: { 'Authorization': `Bearer ${token}` }
  });
}

/**
 * Fetch safe public Google OAuth config ({ enabled, clientId })
 */
export async function fetchGoogleAuthConfig() {
  return request('/api/auth/google-config', {
    method: 'GET',
    cache: 'no-store'
  });
}

/**
 * Authenticate / sign up with a verified Google Identity Services ID token
 */
export async function loginWithGoogle(credential) {
  return request('/api/auth/google', {
    method: 'POST',
    body: { credential }
  });
}

/**
 * User Login
 */
export async function loginUser(email, password) {
  return request('/api/auth/login', {
    method: 'POST',
    body: { email, password }
  });
}

/**
 * User Registration
 */
export async function registerUser(name, email, password) {
  return request('/api/auth/register', {
    method: 'POST',
    body: { name, email, password }
  });
}

/**
 * Update Profile
 */
export async function updateProfile(token, payload) {
  return request('/api/auth/profile', {
    method: 'PUT',
    headers: { 'Authorization': `Bearer ${token}` },
    body: payload
  });
}

/**
 * Log out and revoke the active session token on the server
 */
export async function logoutUser(token) {
  if (!token) return { success: true };
  return request('/api/auth/logout', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}` },
    timeoutMs: 8000
  });
}

/**
 * Fetch user wishlist from server
 */
export async function fetchWishlist(token) {
  return request('/api/wishlist', {
    headers: { 'Authorization': `Bearer ${token}` }
  });
}

/**
 * Add item to user wishlist
 */
export async function addToWishlist(token, product) {
  return request('/api/wishlist/add', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}` },
    body: { product }
  });
}

/**
 * Remove item from user wishlist
 */
export async function removeFromWishlist(token, productId) {
  return request(`/api/wishlist/remove/${encodeURIComponent(productId)}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${token}` }
  });
}

/**
 * Fetch user price alerts from server
 */
export async function fetchAlerts(token) {
  return request('/api/alerts', {
    headers: { 'Authorization': `Bearer ${token}` }
  });
}

/**
 * Set/add target price alert
 */
export async function addPriceAlert(token, alertData) {
  return request('/api/alerts/add', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}` },
    body: alertData
  });
}

/**
 * Remove price alert
 */
export async function removePriceAlert(token, productId) {
  return request(`/api/alerts/remove/${encodeURIComponent(productId)}`, {
    method: 'DELETE',
    headers: { 'Authorization': `Bearer ${token}` }
  });
}

/**
 * Safe public status for Haggle Companion extension download & sync page (#/extension)
 */
export async function fetchExtensionStatus() {
  return cachedGet('/api/extension/status', 30 * 1000);
}

/**
 * Quick-commerce Grocery Compare metadata & search (strictly Zepto, Blinkit, Swiggy Instamart)
 */
export async function fetchGroceryMeta() {
  return cachedGet('/api/grocery/meta', 5 * 60 * 1000);
}

export async function searchGrocery({ q = '', category = '', store = 'all', pincode = '560102', poll = false } = {}) {
  const qs = new URLSearchParams();
  if (poll) qs.set('poll', '1');
  if (q) qs.set('q', q);
  if (category) qs.set('category', category);
  if (store && store !== 'all') qs.set('store', store);
  if (pincode) qs.set('pincode', pincode);
  return request(`/api/grocery/search?${qs.toString()}`, { timeoutMs: 12000, retries: 0 });
}

export async function fetchGroceryItemDetail(id, { name = '', unit = '', category = '', query = '', pincode = '560102', poll = false } = {}) {
  const qs = new URLSearchParams();
  if (poll) qs.set('poll', '1');
  if (name) qs.set('name', name);
  if (unit) qs.set('unit', unit);
  if (category) qs.set('category', category);
  if (query) qs.set('query', query);
  if (pincode) qs.set('pincode', pincode);
  return request(`/api/grocery/item/${encodeURIComponent(id)}?${qs.toString()}`, { timeoutMs: 12000, retries: 0 });
}

const AFFILIATE_GO_HOSTS = [
  'amazon.in', 'flipkart.com', 'meesho.com', 'shopsy.in', 'indiamart.com',
  'myntra.com', 'ajio.com', 'nykaa.com', 'nykaaman.com', 'tatacliq.com',
  'jiomart.com', 'firstcry.com', 'snapdeal.com',
  'vijaysales.com', 'bigbasket.com', 'vivo.com', 'shop.vivo.com',
  'snapmint.com', 'paiinternational.in', 'poorvika.com', 'poorvikamobile.com',
  'sangeethamobiles.com'
];

/**
 * Routes approved Indian retailer outbound URLs through /api/go so direct
 * affiliate tags, CueLinks fallback, and click tracking apply consistently.
 */
export function buildAffiliateGoUrl(rawUrl, platformId = '') {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const approved = AFFILIATE_GO_HOSTS.some(d => host === d || host.endsWith(`.${d}`));
    if (!approved) return parsed.toString();
    const qs = new URLSearchParams({ url: parsed.toString() });
    if (platformId) qs.set('platform', String(platformId).toLowerCase());
    return `/api/go?${qs.toString()}`;
  } catch {
    return '';
  }
}



// Keep usable results on screen even if a later refresh fails.
export async function refreshGroceryResults(data, load, draw, obsolete) {
  if (obsolete()) return;
  draw(data);
  for (let attempt = 1; data.refreshing && attempt <= 9; attempt++) {
    const previous = data;
    try {
      data = await load(true);
    } catch {
      data = { ...previous, refreshing: false };
    }
    if (obsolete()) return;
    if (attempt === 9) data.refreshing = false;
    if (!data.refreshing || JSON.stringify(data.items || data.stores) !== JSON.stringify(previous.items || previous.stores)) {
      draw(data);
    }
  }
}
