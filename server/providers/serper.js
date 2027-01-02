import { eligibleDetailOffer } from '../offer-quality.js';
/**
 * server/providers/serper.js — Serper.dev Google Shopping & Search Adapter
 *
 * Primary low-cost search provider for Indian e-commerce & quick-commerce
 * discovery (~$0.30-$1.00 / 1k queries vs ~$25 / 1k on SerpApi, 2,500 free).
 *
 * Features:
 * - POST https://google.serper.dev/shopping and /search with gl="in", hl="en"
 * - Built-in response TTL cache (default 12h via SERPER_CACHE_TTL_MS) to avoid
 *   re-spending credits on repeated searches
 * - Quota/auth cooldown tracking on 401/403/429/credit errors
 * - Strict output shape compatibility with server/providers/serpapi.js
 * - Never fabricates prices or links
 */

import { validateAndCleanBuyUrl, unwrapTrackingUrl } from '../links.js';
import {
  TOP_PLATFORMS,
  matchPlatform,
  getEligiblePlatformIds,
  filterOffersByPlatformEligibility,
  getPlatformCoverageSummary
} from '../platforms.js';
import { recordPrices, getFormattedPriceHistory } from '../db.js';
import { filterRelevantProducts } from '../relevance.js';

const SERPER_SHOPPING_URL = 'https://google.serper.dev/shopping';
const SERPER_SEARCH_URL = 'https://google.serper.dev/search';
const MAX_RESULTS = 40;
const DEFAULT_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_CACHE_ENTRIES = 300;
const COOLDOWN_MS = 15 * 60 * 1000;
const QUOTA_EXHAUSTED_COOLDOWN_MS = 60 * 60 * 1000;

const _cache = new Map();
let serperCooldownUntil = 0;
let serperCooldownReason = null;

const KNOWN_BRANDS = [
  'Apple', 'Samsung', 'OnePlus', 'Xiaomi', 'Redmi', 'POCO', 'Realme', 'Oppo', 'Vivo',
  'Motorola', 'Google', 'Nothing', 'Sony', 'LG', 'HP', 'Dell', 'Lenovo', 'Acer', 'Asus',
  'MSI', 'Intel', 'AMD', 'Canon', 'Nikon', 'Bose', 'JBL', 'boAt', 'Boat', 'Noise',
  'Fire-Boltt', 'Zebronics', 'Portronics', 'Boult', 'Philips', 'Logitech', 'SanDisk',
  'Seagate', 'Western Digital', 'TP-Link', 'Lava', 'Infinix', 'Tecno',
  'Colgate', 'Oral-B', 'Sensodyne', 'Dabur', 'Patanjali', 'Pepsodent', 'Nivea', 'Dove',
  'Dettol', 'Himalaya', 'Mamaearth', 'Garnier', 'L\'Oreal', 'Gillette', 'Head & Shoulders',
  'Amul', 'Nestle', 'Britannia', 'Parle', 'Aashirvaad', 'Tata', 'Fortune', 'Saffola', 'Cadbury',
  'Whirlpool', 'Bosch', 'Haier', 'Godrej', 'IFB', 'Voltas', 'Daikin', 'Panasonic', 'Bajaj',
  'Havells', 'Crompton', 'Orient', 'Usha', 'Prestige', 'Hawkins', 'Milton', 'Cello', 'Borosil',
  'Dyson', 'Nike', 'Adidas', 'Puma', 'Reebok', 'Skechers', 'Asics', 'Woodland', 'Bata',
  'Campus', 'Crocs', 'Levi\'s', 'Allen Solly', 'Van Heusen', 'Fastrack', 'Titan', 'Casio'
];

const AD_TRACKING_PARAMS = [
  'srsltid', 'gclid', 'gbraid', 'wbraid', 'cmpid',
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gad_source', 'gad_campaign', 'gclsr'
];

const PLATFORM_BY_ID = new Map(TOP_PLATFORMS.map(p => [p.id, p]));

const PLATFORM_DEFAULT_QUERIES = {
  amazon: 'smartphone laptop headphones',
  flipkart: 'smartphone earbuds laptop',
  meesho: 'kurta saree shoes',
  shopsy: 'earbuds smartwatch shoes',
  indiamart: 'mixer grinder led light',
  myntra: 'running shoes kurta shirt',
  ajio: 'sneakers t-shirt jeans',
  nykaa: 'lipstick serum moisturizer',
  tatacliq: 'headphones smartwatch shoes',
  jiomart: 'smartphone earbuds mixer grinder',
  firstcry: 'baby toys stroller diapers',
  snapdeal: 'shoes earbuds smartwatch',
  vijaysales: 'smartphone tv laptop',
  bigbasket: 'amul milk atta oil',
  vivo: 'vivo 5g smartphone',
  snapmint: 'smartphone smartwatch',
  paiinternational: 'smartphone television fridge',
  poorvika: '5g smartphone laptop',
  sangeetha: 'smartphone earbuds'
};

export function hasSerperApiKey() {
  const key = String(process.env.SERPER_API_KEY || '').trim();
  return Boolean(key && key !== 'put_your_api_key_here');
}

function getCacheTtlMs() {
  const raw = Number.parseInt(process.env.SERPER_CACHE_TTL_MS || '', 10);
  return Number.isFinite(raw) && raw >= 60 * 1000 ? raw : DEFAULT_CACHE_TTL_MS;
}

function getCached(key) {
  const entry = _cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.time >= getCacheTtlMs()) {
    _cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value) {
  if (_cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = _cache.keys().next().value;
    if (oldestKey !== undefined) _cache.delete(oldestKey);
  }
  _cache.set(key, { value, time: Date.now() });
}

export function clearSerperCacheForTests() {
  _cache.clear();
}

export function resetSerperCooldownForTests() {
  serperCooldownUntil = 0;
  serperCooldownReason = null;
}

export function getSerperStatus() {
  const configured = hasSerperApiKey();
  const now = Date.now();
  const cooling = now < serperCooldownUntil;
  return {
    configured,
    cooldownActive: cooling,
    cooldownReason: cooling ? serperCooldownReason : null,
    cooldownRemainingMinutes: cooling ? Math.ceil((serperCooldownUntil - now) / 60000) : 0,
    cacheEntries: _cache.size
  };
}

function isQuotaOrAuthError(err) {
  const msg = String(err?.message || err || '');
  return /401|403|429|quota|credit|limit|unauthorized|forbidden|not enough credits/i.test(msg);
}

export function activateSerperCooldown(err, context = 'search') {
  const msg = String(err?.message || err || 'Unknown error');
  const isExhausted = /not enough credits|quota|credit/i.test(msg);
  const now = Date.now();
  const wasCooling = now < serperCooldownUntil;
  const durationMs = isExhausted ? QUOTA_EXHAUSTED_COOLDOWN_MS : COOLDOWN_MS;
  serperCooldownUntil = Math.max(serperCooldownUntil, now + durationMs);
  serperCooldownReason = isExhausted ? 'quota_exhausted' : 'rate_or_auth_limit';
  if (!wasCooling) {
    const mins = Math.round(durationMs / 60000);
    console.info(`[serper] Unavailable during ${context} (${msg}). Pausing Serper.dev for ${mins}m; falling back automatically.`);
  }
}

function isSerperAvailable() {
  return hasSerperApiKey() && Date.now() >= serperCooldownUntil;
}

async function requestSerper(endpoint, body) {
  if (!hasSerperApiKey()) {
    const error = new Error('SERPER_API_KEY is not configured');
    error.publicMessage = 'Live search provider is not configured yet.';
    throw error;
  }

  const cacheKey = `${endpoint}::${JSON.stringify(body)}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'X-API-KEY': String(process.env.SERPER_API_KEY).trim(),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      gl: 'in',
      hl: 'en',
      ...body
    }),
    signal: AbortSignal.timeout(12000)
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok || data?.message === 'Unauthorized' || data?.error) {
    const errMsg = data?.message || data?.error || `Serper.dev HTTP ${response.status}`;
    const error = new Error(`Serper.dev ${response.status}: ${errMsg}`);
    error.status = response.status;
    if (isQuotaOrAuthError(error)) {
      activateSerperCooldown(error, endpoint.endsWith('/shopping') ? 'shopping' : 'search');
    }
    throw error;
  }

  setCached(cacheKey, data);
  return data;
}

function parsePrice(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string') return null;
  const match = value.replace(/,/g, '').match(/(?:₹|Rs\.?|INR)?\s*([\d]+(?:\.\d+)?)/i);
  if (!match) return null;
  const price = Number(match[1]);
  return Number.isFinite(price) && price > 0 ? price : null;
}

function extractPriceFromSnippet(item) {
  if (item?.priceRange) {
    const p = parsePrice(String(item.priceRange));
    if (p) return p;
  }
  const text = String(item?.snippet || '');
  const m = text.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i);
  return m ? parsePrice(m[1]) : null;
}

function detectBrand(title, explicitBrand) {
  if (typeof explicitBrand === 'string' && explicitBrand.trim()) return explicitBrand.trim();
  const text = String(title || '').trim();
  if (!text) return 'Other / Unknown';
  const sorted = [...KNOWN_BRANDS].sort((a, b) => b.length - a.length);
  for (const brand of sorted) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (regex.test(text)) return brand;
  }
  return 'Other / Unknown';
}

function extractDirectRetailerUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const unwrapped = unwrapTrackingUrl(rawUrl);
  if (!unwrapped) return null;
  try {
    const parsed = new URL(unwrapped);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (
      host === 'google.com' ||
      host.endsWith('.google.com') ||
      host.startsWith('google.') ||
      host.includes('googleadservices') ||
      host.includes('doubleclick.net')
    ) {
      return null;
    }
    if ((parsed.pathname || '/') === '/' && !parsed.search) return null;
    for (const p of AD_TRACKING_PARAMS) parsed.searchParams.delete(p);
    return parsed.toString();
  } catch {
    return null;
  }
}

function cleanOrganicTitle(rawTitle, fallback) {
  return String(rawTitle || fallback)
    .replace(/\s*[-|:–—]\s*(Amazon\.in|Amazon India|Flipkart\.com|Flipkart|Myntra|AJIO\.com|AJIO|Nykaa|Tata CLiQ|JioMart|Snapdeal|Meesho|Shopsy|FirstCry|IndiaMART|Vijay Sales|BigBasket|Vivo India|Vivo Store|Vivo|Snapmint|Pai International|Poorvika Mobiles?|Sangeetha Mobiles?|Zepto|Blinkit|Swiggy Instamart|Swiggy).*$/i, '')
    .replace(/\s*Buy Online.*$/i, '')
    .trim() || fallback;
}

export function normalizeSerperShoppingItem(item, index = 0) {
  if (!item || !item.title) return null;

  const directUrl = item.link || item.url || null;
  let buyUrl = null;
  let storeName = item.source || 'Unknown';
  let platform = null;
  let badgeColor = '#059669';

  if (directUrl) {
    const linkCheck = validateAndCleanBuyUrl(directUrl, item.source);
    if (linkCheck.valid && linkCheck.cleanUrl) {
      buyUrl = linkCheck.cleanUrl;
      storeName = linkCheck.storeName || storeName;
      platform = linkCheck.platform || null;
      badgeColor = linkCheck.badgeColor || badgeColor;
    } else {
      platform = matchPlatform(null, item.source);
      storeName = platform ? platform.name : (item.source || 'Retailer');
      badgeColor = platform?.badgeColor || '#64748B';
      buyUrl = extractDirectRetailerUrl(directUrl);
    }
  } else {
    platform = matchPlatform(null, item.source);
    storeName = platform ? platform.name : (item.source || 'Retailer');
    badgeColor = platform?.badgeColor || '#64748B';
  }

  const price = parsePrice(item.price);
  const image = (typeof item.imageUrl === 'string' && /^https?:\/\//i.test(item.imageUrl))
    ? item.imageUrl
    : null;
  const brand = detectBrand(item.title, item.brand);
  const rawPid = item.productId || item.id || null;

  return {
    id: String(rawPid || `serper-${index}-${item.title}-${storeName}`),
    productId: rawPid ? String(rawPid) : null,
    pageToken: null,
    name: String(item.title).trim(),
    brand,
    image,
    price,
    currency: 'INR',
    store: storeName,
    platformId: platform?.id || null,
    badgeColor,
    buyUrl,
    rating: item.rating != null && Number.isFinite(Number(item.rating)) ? Number(item.rating) : null,
    reviews: item.ratingCount != null && Number.isFinite(Number(item.ratingCount)) ? Number(item.ratingCount) : null,
    delivery: item.delivery || null,
    inStock: true
  };
}

function getDistinctPlatformIds(items = []) {
  const ids = new Set();
  for (const item of items) {
    if (item?.platformId && PLATFORM_BY_ID.has(item.platformId)) ids.add(item.platformId);
  }
  return ids;
}

function buildCoreSearchQuery(rawTitle = '') {
  let q = String(rawTitle || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(5g mobile phone|mobile phone|smartphone|only on flipkart|no cost emi|official store|india warranty|buy online|latest edition|brand new)\b/gi, ' ')
    .replace(/[|:,;–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = q.split(' ').filter(Boolean);
  return words.length > 6 ? words.slice(0, 6).join(' ') : (q || String(rawTitle || '').trim());
}

async function searchOrganicPlatformGroups(query, targetIds = null) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ || !isSerperAvailable()) return [];
  const eligibleIds = getEligiblePlatformIds(cleanQ);
  const eligibleSet = new Set(eligibleIds);
  const candidateIds = Array.isArray(targetIds) && targetIds.length > 0
    ? targetIds.filter(id => eligibleSet.has(id) && PLATFORM_BY_ID.has(id))
    : eligibleIds.filter(id => PLATFORM_BY_ID.has(id));

  // Build up to 2 compact site: OR groups strictly from eligible platforms (prioritizing marketplaces + specialists)
  const groups = [];
  if (candidateIds.length > 0) {
    const firstBatch = candidateIds.slice(0, 5);
    const secondBatch = candidateIds.slice(5, 10);
    if (firstBatch.length > 0) groups.push(firstBatch);
    if (secondBatch.length > 0) groups.push(secondBatch);
  }

  if (groups.length === 0) return [];

  const results = await Promise.allSettled(groups.map(async (grp, gIdx) => {
    const domains = grp.map(id => PLATFORM_BY_ID.get(id)?.domain).filter(Boolean);
    if (domains.length === 0) return [];
    const siteFilter = `(${domains.map(d => `site:${d}`).join(' OR ')})`;
    const data = await requestSerper(SERPER_SEARCH_URL, { q: `${cleanQ} ${siteFilter}`, num: 20 });
    const organic = Array.isArray(data?.organic) ? data.organic : [];
    const out = [];
    for (let i = 0; i < organic.length; i++) {
      const r = organic[i];
      const check = validateAndCleanBuyUrl(r.link, r.title || '');
      if (!check.valid || !check.cleanUrl || !check.platform) continue;
      const title = cleanOrganicTitle(r.title, cleanQ);
      const price = extractPriceFromSnippet(r);
      out.push({
        id: `serper-org-${check.platform.id}-${gIdx}-${i}`,
        productId: null,
        pageToken: null,
        name: title,
        brand: detectBrand(title),
        image: typeof r.imageUrl === 'string' && /^https?:\/\//i.test(r.imageUrl) ? r.imageUrl : null,
        price,
        currency: 'INR',
        store: check.storeName,
        platformId: check.platform.id,
        badgeColor: check.badgeColor || check.platform.badgeColor || '#059669',
        buyUrl: check.cleanUrl,
        rating: r.rating != null && Number.isFinite(Number(r.rating)) ? Number(r.rating) : null,
        reviews: r.ratingCount != null && Number.isFinite(Number(r.ratingCount)) ? Number(r.ratingCount) : null,
        delivery: 'Check on platform',
        inStock: true
      });
    }
    return out;
  }));

  return results
    .filter(r => r.status === 'fulfilled')
    .flatMap(r => r.value || []);
}

export async function searchShopping(query, options = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return {
      query: cleanQuery,
      currency: 'INR',
      products: [],
      count: 0,
      provider: 'Google Shopping via Serper.dev'
    };
  }

  const data = await requestSerper(SERPER_SHOPPING_URL, { q: cleanQuery, num: MAX_RESULTS });
  const rawList = Array.isArray(data?.shopping) ? data.shopping.slice(0, MAX_RESULTS) : [];
  const products = [];
  const seen = new Set();

  const pushUnique = (norm) => {
    if (!norm) return;
    const key = `${norm.platformId || String(norm.store || '').toLowerCase()}::${norm.name.toLowerCase()}`;
    if (seen.has(key)) return;
    if (norm.productId && seen.has(`pid::${norm.productId}`)) return;
    seen.add(key);
    if (norm.productId) seen.add(`pid::${norm.productId}`);
    products.push(norm);
  };

  for (let i = 0; i < rawList.length; i++) {
    pushUnique(normalizeSerperShoppingItem(rawList[i], i));
  }

  const relevant = filterRelevantProducts(products, cleanQuery);
  const eligibleInitial = filterOffersByPlatformEligibility(relevant.length > 0 ? relevant : products, cleanQuery);
  const foundIds = getDistinctPlatformIds(eligibleInitial);

  if (!options.skipOrganic && foundIds.size < 5 && isSerperAvailable()) {
    const eligibleIds = getEligiblePlatformIds(cleanQuery);
    const missingIds = eligibleIds.filter(id => !foundIds.has(id));
    const orgItems = await searchOrganicPlatformGroups(cleanQuery, missingIds);
    const perPlat = new Map();
    for (const item of orgItems) {
      const pid = item.platformId || 'other';
      const cnt = perPlat.get(pid) || 0;
      if (cnt >= 2) continue;
      perPlat.set(pid, cnt + 1);
      pushUnique(item);
    }
  }

  const eligibleProducts = filterOffersByPlatformEligibility(products, cleanQuery);

  if (eligibleProducts.length > 0) {
    recordPrices(eligibleProducts.filter(p => p.price && Number.isFinite(p.price))).catch(() => {});
  }

  return {
    query: cleanQuery,
    currency: 'INR',
    products: eligibleProducts,
    count: eligibleProducts.length,
    provider: 'Google Shopping via Serper.dev'
  };
}

export async function searchByPlatform(platformId, query = '') {
  const normalizedId = String(platformId || '').toLowerCase().trim();
  const platform = PLATFORM_BY_ID.get(normalizedId);
  if (!platform) {
    return { platform: null, query: String(query || '').trim(), currency: 'INR', products: [], count: 0, provider: 'Serper.dev' };
  }

  const userQuery = String(query || '').trim();
  const baseQuery = userQuery || PLATFORM_DEFAULT_QUERIES[platform.id] || 'popular products';

  const [shoppingRes, organicRes] = await Promise.allSettled([
    requestSerper(SERPER_SHOPPING_URL, { q: `${baseQuery} ${platform.name}`, num: 25 }),
    requestSerper(SERPER_SEARCH_URL, { q: `${baseQuery} site:${platform.domain}`, num: 15 })
  ]);

  if (shoppingRes.status === 'rejected' && organicRes.status === 'rejected') {
    throw shoppingRes.reason || organicRes.reason || new Error('Serper.dev platform search failed');
  }

  const candidates = [];
  if (shoppingRes.status === 'fulfilled') {
    const rawItems = Array.isArray(shoppingRes.value?.shopping) ? shoppingRes.value.shopping : [];
    for (let i = 0; i < rawItems.length; i++) {
      const norm = normalizeSerperShoppingItem(rawItems[i], i);
      if (!norm) continue;
      const urlMatch = norm.buyUrl ? matchPlatform(norm.buyUrl, norm.store)?.id : null;
      if ((urlMatch || norm.platformId) !== platform.id) continue;
      candidates.push({
        ...norm,
        store: platform.name,
        platformId: platform.id,
        badgeColor: platform.badgeColor
      });
    }
  }

  if (organicRes.status === 'fulfilled') {
    const organic = Array.isArray(organicRes.value?.organic) ? organicRes.value.organic : [];
    for (let i = 0; i < organic.length; i++) {
      const r = organic[i];
      if (!r?.link) continue;
      const check = validateAndCleanBuyUrl(r.link, platform.name);
      if (!check.valid || !check.cleanUrl || check.platform?.id !== platform.id) continue;
      const title = cleanOrganicTitle(r.title, baseQuery);
      if (!title || title.length < 4) continue;
      const price = extractPriceFromSnippet(r);
      candidates.push({
        id: `serper-plat-${platform.id}-${i}`,
        productId: null,
        pageToken: null,
        name: title,
        brand: detectBrand(title),
        image: typeof r.imageUrl === 'string' && /^https?:\/\//i.test(r.imageUrl) ? r.imageUrl : null,
        price,
        currency: 'INR',
        store: platform.name,
        platformId: platform.id,
        badgeColor: platform.badgeColor,
        buyUrl: check.cleanUrl,
        rating: r.rating != null && Number.isFinite(Number(r.rating)) ? Number(r.rating) : null,
        reviews: r.ratingCount != null && Number.isFinite(Number(r.ratingCount)) ? Number(r.ratingCount) : null,
        delivery: 'Check on platform',
        inStock: true
      });
    }
  }

  return {
    platform,
    query: userQuery,
    currency: 'INR',
    products: candidates,
    count: candidates.length,
    provider: `${platform.name} via Serper.dev`
  };
}

export async function getProductDetail(productId, options = {}) {
  const cleanId = String(productId || '').trim();
  const searchTitle = options.title || cleanId;
  const coreQuery = buildCoreSearchQuery(searchTitle);
  const stores = [];

  const upsertStore = (candidate) => {
    const key = candidate?.platformId ? `plat:${candidate.platformId}` : String(candidate?.store || '').toLowerCase().trim();
    if (!key) return;
    const idx = stores.findIndex(s => (s.platformId ? `plat:${s.platformId}` : String(s.store || '').toLowerCase().trim()) === key);
    if (idx === -1) {
      stores.push(candidate);
      return;
    }
    const existing = stores[idx];
    if (candidate.inStock !== false && candidate.price != null && (existing.fromCard || existing.inStock === false || existing.price == null || candidate.price < existing.price)) {
      stores[idx] = { ...candidate, buyUrl: candidate.buyUrl || null };
    } else if (!existing.buyUrl && candidate.buyUrl && existing.price === candidate.price && candidate.inStock !== false) {
      stores[idx] = { ...existing, buyUrl: candidate.buyUrl };
    }
  };

  if (options.buyUrl) {
    const check = validateAndCleanBuyUrl(options.buyUrl, options.store);
    if (check.valid && check.cleanUrl) {
      const p = options.price ? Number(String(options.price).replace(/[^\d.]/g, '')) : null;
      upsertStore({
        fromCard: true,
        id: `${cleanId}-direct`,
        store: check.storeName,
        platformId: check.platform?.id || null,
        badgeColor: check.badgeColor || '#059669',
        title: searchTitle,
        price: Number.isFinite(p) && p > 0 ? p : null,
        currency: 'INR',
        buyUrl: check.cleanUrl,
        delivery: options.delivery || 'Official retailer dispatch',
        rating: options.rating != null ? Number(options.rating) : null,
        reviews: options.reviews != null ? Number(options.reviews) : null,
        inStock: options.inStock !== false
      });
    }
  }

  const res = await searchShopping(coreQuery, { skipOrganic: false });
  const relevant = filterRelevantProducts(res.products || [], coreQuery).filter(p => eligibleDetailOffer(searchTitle, p));
  for (let i = 0; i < relevant.length; i++) {
    const p = relevant[i];
    if (!p.buyUrl && !(p.platformId && p.price)) continue;
    upsertStore({
      id: `${cleanId}-serper-${i}`,
      store: p.store || 'Retailer',
      platformId: p.platformId || null,
      badgeColor: p.badgeColor || '#059669',
      title: p.name || searchTitle,
      price: p.price,
      currency: 'INR',
      buyUrl: p.buyUrl || null,
      delivery: p.delivery || 'Check on platform',
      rating: p.rating,
      reviews: p.reviews,
      inStock: p.inStock !== false
    });
  }

  stores.sort((a, b) => {
    if (a.price == null && b.price == null) return (b.buyUrl ? 1 : 0) - (a.buyUrl ? 1 : 0);
    if (a.price == null) return 1;
    if (b.price == null) return -1;
    return a.price - b.price;
  });

  const detailContext = { name: searchTitle, brand: detectBrand(searchTitle, options.brand) };
  const eligibleStores = filterOffersByPlatformEligibility(stores.filter(s => eligibleDetailOffer(searchTitle, s)), detailContext, { allowEmptyFallback: false });
  const coverage = getPlatformCoverageSummary(eligibleStores, detailContext);

  const validPrices = eligibleStores.filter(s => s.inStock !== false).map(s => s.price).filter(p => Number.isFinite(p) && p > 0);
  const lowestPrice = validPrices.length > 0 ? Math.min(...validPrices) : null;
  const highestPrice = validPrices.length > 0 ? Math.max(...validPrices) : lowestPrice;
  const avgPrice = validPrices.length > 0
    ? Math.round(validPrices.reduce((sum, p) => sum + p, 0) / validPrices.length)
    : lowestPrice;
  const savings = (lowestPrice && highestPrice && highestPrice > lowestPrice) ? (highestPrice - lowestPrice) : 0;

  const thumbnails = [];
  if (typeof options.image === 'string' && /^https?:\/\//i.test(options.image.trim())) {
    thumbnails.push(options.image.trim());
  }
  for (const p of relevant) {
    if (p.image && !thumbnails.includes(p.image) && thumbnails.length < 4) {
      thumbnails.push(p.image);
    }
  }

  const priceHistory = await getFormattedPriceHistory(searchTitle, 200);
  if (eligibleStores.length > 0) {
    recordPrices(
      eligibleStores
        .filter(s => !s.fromCard && s.buyUrl && s.inStock !== false && s.price && Number.isFinite(s.price))
        .map(s => ({ productId: cleanId, name: s.title || searchTitle, store: s.store, price: s.price, currency: 'INR' }))
    ).catch(() => {});
  }

  return {
    productId: cleanId,
    title: searchTitle,
    brand: detailContext.brand,
    category: coverage.category,
    categoryLabel: coverage.categoryLabel,
    description: `${searchTitle} with live multi-platform price comparison across top Indian retailers.`,
    features: [
      { title: 'Brand', value: detailContext.brand },
      { title: 'Product Name', value: searchTitle },
      { title: 'Warranty', value: 'Manufacturer warranty applicable at checkout' }
    ],
    thumbnails,
    lowestPrice,
    highestPrice,
    avgPrice,
    savings,
    currency: 'INR',
    rating: options.rating != null ? Number(options.rating) : null,
    reviewsCount: options.reviews != null ? Number(options.reviews) : null,
    stores: eligibleStores,
    comparedCount: eligibleStores.length,
    totalPlatforms: coverage.total,
    top12Coverage: {
      matchedCount: coverage.matchedCount,
      total: coverage.total,
      matchedIds: coverage.matchedIds,
      missingIds: coverage.missingIds
    },
    comparedPlatformsNote: `Compared across ${coverage.matchedCount} of ${coverage.total} relevant platforms (${eligibleStores.length} store${eligibleStores.length === 1 ? '' : 's'} total)`,
    priceHistory,
    availabilityStatus: eligibleStores.length > 0 ? 'AVAILABLE' : 'Currently not available on any platform'
  };
}

export async function getProductOffers(productId) {
  const detail = await getProductDetail(productId, { title: String(productId || '').trim() });
  return {
    productId: detail.productId,
    productTitle: detail.title,
    stores: detail.stores
  };
}

/**
 * Queries Serper.dev for indexed Zepto, Blinkit, and Swiggy Instamart offers.
 * Returns normalized raw grocery offers (only positive numeric prices).
 */
export async function searchQuickCommerceOffers(query, matchGroceryStoreFn) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ || !isSerperAvailable() || typeof matchGroceryStoreFn !== 'function') {
    return [];
  }

  const siteQuery = `${cleanQ} (site:zeptonow.com OR site:zepto.com OR site:blinkit.com OR site:swiggy.com/instamart)`;
  const [searchRes, shopRes] = await Promise.allSettled([
    requestSerper(SERPER_SEARCH_URL, { q: siteQuery, num: 20 }),
    requestSerper(SERPER_SHOPPING_URL, { q: `${cleanQ} zepto blinkit instamart`, num: 15 })
  ]);

  const items = [];
  const parseGroceryPrice = (text = '') => {
    const m = String(text || '').match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i);
    if (!m) return null;
    const val = Number(m[1].replace(/,/g, ''));
    return Number.isFinite(val) && val > 0 && val < 50000 ? val : null;
  };

  if (shopRes.status === 'fulfilled') {
    for (const s of (Array.isArray(shopRes.value?.shopping) ? shopRes.value.shopping : [])) {
      const store = matchGroceryStoreFn(s.link || s.url || '', s.source || '');
      if (!store) continue;
      const price = parsePrice(s.price);
      if (!price || price >= 50000) continue;
      const cleanName = String(s.title || '').trim();
      if (!cleanName) continue;
      items.push({
        storeId: store.id,
        name: cleanName,
        price,
        mrp: null,
        unit: '',
        image: typeof s.imageUrl === 'string' && /^https:\/\//i.test(s.imageUrl) ? s.imageUrl : null,
        buyUrl: s.link || s.url || store.searchUrl(cleanName),
        updatedAt: new Date().toISOString()
      });
    }
  }

  if (searchRes.status === 'fulfilled') {
    for (const r of (Array.isArray(searchRes.value?.organic) ? searchRes.value.organic : [])) {
      const store = matchGroceryStoreFn(r.link || '', r.title || '');
      if (!store) continue;
      const listed = String(r.price ?? r.priceRange ?? '').trim();
      const price = /^\d+(?:\.\d+)?$/.test(listed) ? Number(listed)
        : parseGroceryPrice(listed) || parseGroceryPrice(r.snippet) || parseGroceryPrice(r.title);
      if (!price || price >= 50000) continue;
      const cleanName = cleanOrganicTitle(r.title, '');
      if (!cleanName) continue;
      items.push({
        storeId: store.id,
        name: cleanName,
        price,
        mrp: null,
        unit: String(r.snippet || '').match(/\b\d+(?:\.\d+)?\s*(?:kg|g|gm|ml|l|pcs?)\b/i)?.[0] || '',
        image: typeof r.imageUrl === 'string' && /^https:\/\//i.test(r.imageUrl) ? r.imageUrl : null,
        buyUrl: r.link,
        updatedAt: new Date().toISOString()
      });
    }
  }

  return items;
}
