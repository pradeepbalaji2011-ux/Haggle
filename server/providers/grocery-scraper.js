/**
 * server/providers/grocery-scraper.js — Zero-Quota Grocery Image & Details Scraper
 *
 * Supplies REAL product photos and metadata (brand, pack details, highlights,
 * ingredients, Nutri-Score) when SerpApi quota is unavailable.
 *
 * STRICT HONESTY RULE:
 *   Never attributes prices from Flipkart, OpenFoodFacts, or Wikipedia to
 *   Zepto, Blinkit, or Swiggy Instamart. Only real image & product metadata
 *   are enriched here.
 *
 * Sources (all free, zero API key):
 *   1. Persistent disk cache (DATA_DIR/grocery-meta-cache.json, 30-day TTL)
 *   2. Wikipedia REST summary API for fresh unpackaged produce/staples
 *   3. OpenFoodFacts India search (images.openfoodfacts.org, ingredients, Nutri-Score)
 *   4. Flipkart __INITIAL_STATE__ fallback with strict token scoring (real HTTPS images)
 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from '../data-dir.js';

const UA_BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const UA_API = 'HagglePriceCompare/1.0 (https://haggle.deals; contact: haggledeals26@gmail.com)';

const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const CACHE_FILE = path.join(DATA_DIR, 'grocery-meta-cache.json');
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days for hits
const MISS_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours for misses

let _loaded = false;
let _cache = new Map();
const _inFlight = new Map();
let _saveTimer = null;

// Curated Wikipedia topics ONLY for fresh/unpackaged staples where packaged barcode DBs miss
const PRODUCE_WIKI_MAP = [
  [/\bonion\b/i, 'Onion'],
  [/\btomato\b/i, 'Tomato'],
  [/\bpotato\b/i, 'Potato'],
  [/\bcoriander\b|\bdhania\b/i, 'Coriander'],
  [/\bgreen chilli\b|\bchilli\b/i, 'Chili pepper'],
  [/\bginger\b|\badrak\b/i, 'Ginger'],
  [/\bbanana\b/i, 'Banana'],
  [/\broyal gala apple\b|\bapple\b/i, 'Gala (apple)'],
  [/\btender coconut\b|\bcoconut\b/i, 'Coconut'],
  [/\bpomegranate\b|\banar\b/i, 'Pomegranate'],
  [/\borange\b/i, 'Orange (fruit)'],
  [/\bblueberry\b/i, 'Blueberry'],
  [/\bbrown bread\b/i, 'Brown bread'],
  [/\bwhite eggs\b|\beggs\b/i, 'Egg as food'],
  [/\brajma\b/i, 'Kidney bean'],
  [/\btoor dal\b/i, 'Pigeon pea'],
  [/\bmoong dal\b/i, 'Mung bean']
];

const REJECT_WORDS = ['combo', 'poster', 'sticker', 'toy', 'mug', 't-shirt', 'shirt', 'book', 'cover', 'keychain', 'dehydrated', 'dried', 'pickled', 'seed', 'seeds', 'sapling', 'plant', 'powder'];

function ensureLoaded() {
  if (_loaded) return;
  _loaded = true;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) {
          if (v && typeof v === 'object' && Number.isFinite(v.ts)) {
            _cache.set(k, v);
          }
        }
      }
    }
  } catch {
    _cache = new Map();
  }
}

function scheduleSave() {
  if (_saveTimer) return;
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
      const obj = {};
      for (const [k, v] of _cache.entries()) {
        obj[k] = v;
      }
      fs.writeFileSync(CACHE_FILE, JSON.stringify(obj), 'utf8');
    } catch {}
  }, 800);
  if (_saveTimer.unref) _saveTimer.unref();
}

function normalizeCacheKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2 && !/^\d+(g|kg|ml|l|pcs|pc)$/.test(t) && !['fresh', 'pack', 'of', 'the', 'and', 'with', 'classic', 'pure', 'standard'].includes(t));
}

function matchProduceTopic(name) {
  const s = String(name || '');
  // Skip packaged branded goods that happen to mention a fruit/flavor
  if (/\b(juice|chips|biscuit|jam|oil|ghee|tea|coffee|chocolate|ice cream|milk|butter|paneer|sauce|masala|soap|shampoo|detergent|soda|real|paper boat|lays|kurkure|amul|tata|fortune)\b/i.test(s)) {
    return null;
  }
  for (const [re, topic] of PRODUCE_WIKI_MAP) {
    if (re.test(s)) return topic;
  }
  return null;
}

function normalizeOffImageUrl(raw) {
  if (!raw || typeof raw !== 'string') return raw;
  return raw.replace(/^https:\/\/images\.openfoodfacts\.org\//i, 'https://images.openfoodfacts.net/');
}

function isSafeHttpsImg(raw) {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' && !/\.svg(\?|$)/i.test(u.pathname);
  } catch {
    return false;
  }
}

async function fetchWikiProduceMeta(topic, itemName) {
  try {
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': UA_API, Accept: 'application/json' },
      signal: AbortSignal.timeout(5500)
    });
    if (!res.ok) return null;
    const data = await res.json();
    const img = data?.thumbnail?.source || '';
    if (!isSafeHttpsImg(img)) return null;
    const summary = typeof data?.extract === 'string'
      ? data.extract.split('. ').slice(0, 2).join('. ').trim()
      : '';
    return {
      image: img,
      brand: 'Fresh Produce',
      description: summary ? (summary.endsWith('.') ? summary : `${summary}.`) : `Fresh ${itemName} available for quick-commerce comparison.`,
      highlights: ['Fresh everyday staple', 'Compare pack prices across Zepto, Blinkit & Instamart'],
      ingredients: null,
      nutriscore: null,
      source: 'wikipedia'
    };
  } catch {
    return null;
  }
}

function scoreCandidate(title, brand, query) {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return 0;
  const hay = `${title || ''} ${brand || ''}`.toLowerCase();
  const qLower = String(query || '').toLowerCase();
  let score = 0;
  let matchedCount = 0;
  for (const tok of qTokens) {
    if (hay.includes(tok)) {
      score += tok.length >= 4 ? 3 : 2;
      matchedCount++;
    }
  }
  // A lone flavour or product-type match can select an unrelated brand.
  if (!hay.includes(qTokens[0]) || matchedCount < Math.ceil(qTokens.length * 0.6)) return 0;
  for (const bad of REJECT_WORDS) {
    if (hay.includes(bad) && !qLower.includes(bad)) score -= 5;
  }
  // Extra mismatch guards for common Indian grocery searches
  if (hay.includes('coconut') && !qLower.includes('coconut')) score -= 6;
  if (hay.includes('peanut') && !qLower.includes('peanut')) score -= 6;
  if (hay.includes('almond') && !qLower.includes('almond')) score -= 5;
  if (hay.includes('flavour') && !qLower.includes('flavour') && qLower.includes('classic')) score -= 2;
  return score;
}

async function fetchOpenFoodFactsMeta(query) {
  const cleanQ = String(query || '').replace(/\b\d+\s*(ml|l|g|kg|pcs|pc)\b/gi, '').trim();
  const url = `https://in.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(cleanQ || query)}&search_simple=1&action=process&json=1&page_size=6&fields=product_name,brands,quantity,image_front_url,image_url,nutriscore_grade,ingredients_text`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA_API, Accept: 'application/json' },
        signal: AbortSignal.timeout(7000)
      });
      if (res.status === 503 && attempt === 0) {
        await new Promise(r => setTimeout(r, 450));
        continue;
      }
      if (!res.ok) return null;
      const data = await res.json();
      const products = Array.isArray(data?.products) ? data.products : [];
      let best = null;
      let bestScore = 0;
      for (const p of products) {
        const img = p?.image_front_url || p?.image_url || '';
        if (!isSafeHttpsImg(img)) continue;
        const sc = scoreCandidate(p.product_name, p.brands, cleanQ || query);
        if (sc > bestScore) {
          bestScore = sc;
          best = p;
        }
      }
      if (!best || bestScore < 2) return null;
      const nutri = typeof best.nutriscore_grade === 'string' && /^[a-e]$/i.test(best.nutriscore_grade)
        ? best.nutriscore_grade.toUpperCase()
        : null;
      const brand = String(best.brands || '').split(',')[0].trim() || null;
      const ingredients = typeof best.ingredients_text === 'string' && best.ingredients_text.trim()
        ? best.ingredients_text.trim().slice(0, 320)
        : null;
      const highlights = [];
      if (brand) highlights.push(`Brand: ${brand}`);
      if (best.quantity) highlights.push(`Pack reference: ${best.quantity}`);
      if (nutri) highlights.push(`Nutri-Score: ${nutri}`);
      return {
        image: normalizeOffImageUrl(best.image_front_url || best.image_url),
        brand,
        description: `${best.product_name || query}${best.quantity ? ` (${best.quantity})` : ''}${brand ? ` by ${brand}` : ''}.`,
        highlights,
        ingredients,
        nutriscore: nutri,
        source: 'openfoodfacts'
      };
    } catch {
      if (attempt === 0) continue;
      return null;
    }
  }
  return null;
}

async function fetchFlipkartGroceryMeta(query) {
  try {
    const res = await fetch(`https://www.flipkart.com/search?q=${encodeURIComponent(query)}`, {
      headers: {
        'User-Agent': UA_BROWSER,
        'Accept-Language': 'en-IN,en;q=0.9'
      },
      signal: AbortSignal.timeout(7500)
    });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
    if (!m) return null;
    const state = JSON.parse(m[1]);
    const slots = state?.pageDataV4?.page?.data?.['10003'] || [];

    let best = null;
    let bestScore = 0;
    for (const s of slots) {
      for (const p of (s?.widget?.data?.products || [])) {
        const info = p?.productInfo?.value;
        const title = info?.titles?.title || '';
        const imgTmpl = info?.media?.images?.[0]?.url || '';
        if (!title || !imgTmpl) continue;
        const sc = scoreCandidate(title, info.productBrand || '', query);
        if (sc > bestScore) {
          bestScore = sc;
          best = info;
        }
      }
    }
    if (!best || bestScore < 3) return null;

    const rawImg = String(best.media.images[0].url)
      .replace(/^http:\/\//i, 'https://')
      .replace('{@width}', '480')
      .replace('{@height}', '480')
      .replace('{@quality}', '80');
    if (!isSafeHttpsImg(rawImg)) return null;

    const specs = Array.isArray(best.keySpecs)
      ? best.keySpecs.map(s => String(s || '').trim()).filter(Boolean).slice(0, 6)
      : [];

    // NOTE: Strictly metadata/image only — never attach Flipkart price to Zepto/Blinkit/Instamart!
    return {
      image: rawImg,
      brand: String(best.productBrand || '').trim() || null,
      description: String(best.titles?.title || query).trim(),
      highlights: specs,
      ingredients: null,
      nutriscore: null,
      source: 'flipkart_meta'
    };
  } catch {
    return null;
  }
}

/**
 * Fetches and caches real image + product details for a grocery item.
 */
export async function enrichGroceryItemMeta(item) {
  ensureLoaded();
  const name = String(item?.name || '').trim();
  const query = String(item?.query || name).trim();
  if (!name) return null;

  const key = normalizeCacheKey(name);
  const existing = _cache.get(key);
  const now = Date.now();
  if (existing) {
    const ttl = existing.image ? CACHE_TTL_MS : MISS_TTL_MS;
    if (now - existing.ts < ttl) {
      if (existing.image) {
        const fastImg = normalizeOffImageUrl(existing.image);
        if (fastImg !== existing.image) {
          existing.image = fastImg;
          scheduleSave();
        }
      }
      return existing;
    }
  }

  if (_inFlight.has(key)) {
    return _inFlight.get(key);
  }

  const job = (async () => {
    let found = null;
    const produceTopic = matchProduceTopic(name);
    if (produceTopic) {
      found = await fetchWikiProduceMeta(produceTopic, name);
    }
    if (!found) {
      found = await fetchOpenFoodFactsMeta(query || name);
    }
    if (!found) {
      found = await fetchFlipkartGroceryMeta(query || name);
    }
    const entry = found
      ? { ...found, ts: Date.now() }
      : { image: null, brand: null, description: null, highlights: [], ingredients: null, nutriscore: null, source: null, ts: Date.now() };
    _cache.set(key, entry);
    scheduleSave();
    return entry;
  })();

  _inFlight.set(key, job);
  try {
    return await job;
  } finally {
    _inFlight.delete(key);
  }
}

/**
 * Enriches an array of grocery items gently (bounded concurrency) so images &
 * details appear immediately on first load without triggering rate limits.
 */
export async function enrichGroceryItemsBatch(items, { concurrency = 2, timeBudgetMs = 6500 } = {}) {
  if (!Array.isArray(items) || items.length === 0) return items;
  ensureLoaded();
  const deadline = Date.now() + timeBudgetMs;
  const targets = items.filter(it => it && !it.image).slice(0, 12);
  let idx = 0;

  async function worker() {
    while (idx < targets.length && Date.now() < deadline) {
      const current = targets[idx++];
      try {
        const meta = await enrichGroceryItemMeta(current);
        if (meta) {
          if (meta.image && !current.image) current.image = meta.image;
          if (meta.brand && !current.brand) current.brand = meta.brand;
          if (meta.nutriscore) current.nutriscore = meta.nutriscore;
          if (meta.source) current.imageSource = meta.source;
          if (Array.isArray(meta.highlights) && meta.highlights.length > 0 && !current.highlights) {
            current.highlights = meta.highlights;
          }
          if (meta.ingredients && !current.ingredients) current.ingredients = meta.ingredients;
          if (meta.description && !current.description) current.description = meta.description;
        }
      } catch {}
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, targets.length)) }, () => worker()));
  return items;
}

export function getCachedGroceryMeta(name) {
  ensureLoaded();
  const key = normalizeCacheKey(name);
  const entry = _cache.get(key) || null;
  if (entry?.image && ['flipkart_meta','openfoodfacts'].includes(entry.source)
      && !scoreCandidate(entry.description, entry.brand, name)) return null;
  if (entry && entry.image) {
    entry.image = normalizeOffImageUrl(entry.image);
  }
  return entry;
}

export function clearGroceryMetaCache() {
  _cache.clear();
  try {
    if (fs.existsSync(CACHE_FILE)) fs.unlinkSync(CACHE_FILE);
  } catch {}
}

// ─── Live Quick-Commerce Price Fetchers (Zepto, Blinkit, Swiggy Instamart) ───
// STRICT HONESTY RULE: Only real numeric prices returned by each store's own
// API/page are emitted. If a store blocks the request (WAF/403/timeout), it
// returns [] for that store — never fabricating or cross-attributing prices.

import { coordinates } from '../grocery-location.js';

const _livePriceCache = new Map();
const LIVE_PRICE_TTL_MS = 10 * 60 * 1000;
const WAF_COOLDOWN_MS = 30 * 60 * 1000;
const _storeStatus = {
  zepto: { status: 'idle', cooldownUntil: 0, lastError: null, lastChecked: null },
  blinkit: { status: 'idle', cooldownUntil: 0, lastError: null, lastChecked: null },
  instamart: { status: 'idle', cooldownUntil: 0, lastError: null, lastChecked: null }
};

function isStoreCooling(storeId) {
  const st = _storeStatus[storeId];
  return Boolean(st && Date.now() < st.cooldownUntil);
}

function recordStoreResult(storeId, status, errMsg = null, cooldownMs = 0) {
  const st = _storeStatus[storeId];
  if (!st) return;
  st.status = status;
  st.lastChecked = new Date().toISOString();
  st.lastError = errMsg;
  st.cooldownUntil = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
}

function isWafBlockedResponse(res) {
  if (!res) return false;
  if (res.status === 403 || res.status === 202 || res.status === 429) return true;
  if (res.headers?.get?.('x-amzn-waf-action')) return true;
  const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
  if (ct.includes('text/html') && res.status >= 400) return true;
  return false;
}

export function getQuickCommerceStatus() {
  const now = Date.now();
  const out = {};
  for (const [id, st] of Object.entries(_storeStatus)) {
    const cooling = now < st.cooldownUntil;
    out[id] = {
      status: st.status,
      cooldownActive: cooling,
      cooldownRemainingMinutes: cooling ? Math.ceil((st.cooldownUntil - now) / 60000) : 0,
      lastError: st.lastError,
      lastChecked: st.lastChecked
    };
  }
  return out;
}

function parsePositivePrice(val) {
  if (val == null) return null;
  if (typeof val === 'number') return Number.isFinite(val) && val > 0 && val < 50000 ? val : null;
  const m = String(val).replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 && n < 50000 ? n : null;
}

function extractJsonLdProducts(html = '', storeId, baseUrl) {
  const out = [];
  const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    try {
      const json = JSON.parse(match[1]);
      const nodes = [];
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach(walk); return; }
        if (node['@type'] === 'Product' || node.offers) nodes.push(node);
        if (Array.isArray(node['@graph'])) node['@graph'].forEach(walk);
        if (Array.isArray(node.itemListElement)) node.itemListElement.forEach(el => walk(el?.item || el));
      };
      walk(json);
      for (const p of nodes) {
        const name = String(p.name || '').trim();
        const offerObj = Array.isArray(p.offers) ? p.offers[0] : p.offers;
        const price = parsePositivePrice(offerObj?.price ?? offerObj?.lowPrice);
        if (!name || !price) continue;
        const rawUrl = offerObj?.url || p.url || baseUrl;
        const buyUrl = /^https?:\/\//i.test(String(rawUrl)) ? String(rawUrl) : baseUrl;
        const rawImg = Array.isArray(p.image) ? p.image[0] : p.image;
        out.push({
          storeId,
          name,
          price,
          mrp: null,
          unit: '',
          image: isSafeHttpsImg(rawImg) ? rawImg : null,
          buyUrl,
          updatedAt: new Date().toISOString()
        });
      }
    } catch {}
  }
  return out;
}

async function fetchBlinkitLiveOffers(query, pincode) {
  if (isStoreCooling('blinkit')) return [];
  const point = coordinates(pincode);
  if (!point) return [];
  const { lat, lng } = point;
  const url = `https://blinkit.com/v1/layout/search?q=${encodeURIComponent(query)}&search_type=type_to_search`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'User-Agent': UA_BROWSER,
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'lat': lat,
        'lon': lng,
        'app_client': 'consumer_web',
        'web_app_version': '1008010016',
        'Referer': 'https://blinkit.com/'
      },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(4500)
    });
    if (isWafBlockedResponse(res)) {
      res.body?.cancel?.().catch(() => {});
      recordStoreResult('blinkit', 'waf_blocked', `HTTP ${res.status} bot protection`, WAF_COOLDOWN_MS);
      return [];
    }
    if (!res.ok) {
      res.body?.cancel?.().catch(() => {});
      recordStoreResult('blinkit', 'error', `HTTP ${res.status}`, 5 * 60 * 1000);
      return [];
    }
    const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (!ct.includes('json')) {
      res.body?.cancel?.().catch(() => {});
      recordStoreResult('blinkit', 'waf_blocked', 'non-JSON challenge response', WAF_COOLDOWN_MS);
      return [];
    }
    const data = await res.json();
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      const d = node.data || node;
      const name = typeof d?.name?.text === 'string' ? d.name.text : (typeof d?.name === 'string' ? d.name : '');
      const price = parsePositivePrice(d?.normal_price?.text ?? d?.price ?? d?.offer_price);
      const mrp = parsePositivePrice(d?.mrp?.text ?? d?.mrp);
      if (name && price && d?.in_stock !== false && d?.inventory !== 0 && (d?.product_id || d?.identity?.id || d?.atc_action)) {
        const pid = d?.product_id || d?.identity?.id;
        const img = d?.image?.url || d?.media_container?.items?.[0]?.image?.url || null;
        out.push({
          storeId: 'blinkit',
          name: name.trim(),
          price,
          mrp: mrp && mrp > price ? mrp : null,
          unit: typeof d?.variant?.text === 'string' ? d.variant.text.trim() : '',
          image: isSafeHttpsImg(img) ? img : null,
          buyUrl: pid ? `https://blinkit.com/prn/x/prid/${encodeURIComponent(pid)}` : `https://blinkit.com/s/?q=${encodeURIComponent(query)}`,
          updatedAt: new Date().toISOString()
        });
        return;
      }
      for (const v of Object.values(node)) {
        if (v && typeof v === 'object') walk(v);
      }
    };
    walk(data);
    recordStoreResult('blinkit', 'ok', null, 0);
    return out.slice(0, 12);
  } catch (err) {
    recordStoreResult('blinkit', 'unreachable', err?.message || 'fetch failed', 5 * 60 * 1000);
    return [];
  }
}

async function fetchInstamartLiveOffers(query, pincode) {
  if (isStoreCooling('instamart')) return [];
  const point = coordinates(pincode);
  if (!point) return [];
  const { lat, lng } = point;
  const url = `https://www.swiggy.com/api/instamart/search/v2?offset=0&ageConsent=false&layoutId=4987&pageType=INSTAMART_SEARCH_PAGE&isPreSearchTag=false&highConfidencePageNo=0&lowConfidencePageNo=0&voiceSearchTrackingId=&storeId=&primaryStoreId=&secondaryStoreId=&str=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA_BROWSER,
        'Accept': 'application/json',
        'Referer': 'https://www.swiggy.com/instamart/search',
        'Cookie': `userLocation=${encodeURIComponent(JSON.stringify({ lat: Number(lat), lng: Number(lng), address: 'India' }))}`
      },
      signal: AbortSignal.timeout(4500)
    });
    if (isWafBlockedResponse(res)) {
      res.body?.cancel?.().catch(() => {});
      recordStoreResult('instamart', 'waf_blocked', `HTTP ${res.status} AWS WAF challenge`, WAF_COOLDOWN_MS);
      return [];
    }
    if (!res.ok) {
      res.body?.cancel?.().catch(() => {});
      recordStoreResult('instamart', 'error', `HTTP ${res.status}`, 5 * 60 * 1000);
      return [];
    }
    const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
    if (!ct.includes('json')) {
      res.body?.cancel?.().catch(() => {});
      recordStoreResult('instamart', 'waf_blocked', 'non-JSON challenge response', WAF_COOLDOWN_MS);
      return [];
    }
    const data = await res.json();
    const out = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      const v0 = Array.isArray(node.variations) ? node.variations[0] : null;
      const name = node.display_name || node.displayName || '';
      if (name && v0?.price && node.inStock !== false && node.isAvail !== false && v0.inventory?.inStock !== false && v0.slotInfo?.isAvail !== false) {
        const rawOffer = v0.price.offer_price ?? v0.price.offerPrice;
        const rawMrp = v0.price.mrp;
        const price = rawOffer?.units != null
          ? parsePositivePrice(Number(rawOffer.units))
          : parsePositivePrice(rawOffer);
        const mrp = rawMrp?.units != null
          ? parsePositivePrice(Number(rawMrp.units))
          : parsePositivePrice(rawMrp);
        if (price) {
          const itemId = node.product_id || node.productId || v0.id;
          const imgId = v0.images?.[0] || node.image_ids?.[0] || '';
          const img = imgId ? `https://media-assets.swiggy.com/swiggy/image/upload/fl_lossy,f_auto,q_auto,w_400/${imgId}` : null;
          out.push({
            storeId: 'instamart',
            name: String(name).trim(),
            price,
            mrp: mrp && mrp > price ? mrp : null,
            unit: String(v0.quantityDescription || v0.quantity || v0.sku_quantity_with_combo || '').trim(),
            image: isSafeHttpsImg(img) ? img : null,
            buyUrl: itemId ? `https://www.swiggy.com/instamart/item/${encodeURIComponent(itemId)}` : `https://www.swiggy.com/instamart/search?custom_back=true&query=${encodeURIComponent(query)}`,
            updatedAt: new Date().toISOString()
          });
          return;
        }
      }
      for (const v of Object.values(node)) {
        if (v && typeof v === 'object') walk(v);
      }
    };
    walk(data);
    recordStoreResult('instamart', 'ok', null, 0);
    return out.slice(0, 12);
  } catch (err) {
    recordStoreResult('instamart', 'unreachable', err?.message || 'fetch failed', 5 * 60 * 1000);
    return [];
  }
}

async function fetchZeptoLiveOffers(query) {
  if (isStoreCooling('zepto')) return [];
  const searchUrl = `https://www.zeptonow.com/search?query=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(searchUrl, {
      headers: {
        'User-Agent': UA_BROWSER,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-IN,en;q=0.9'
      },
      signal: AbortSignal.timeout(4500)
    });
    if (isWafBlockedResponse(res)) {
      res.body?.cancel?.().catch(() => {});
      recordStoreResult('zepto', 'waf_blocked', `HTTP ${res.status} AWS WAF challenge`, WAF_COOLDOWN_MS);
      return [];
    }
    if (!res.ok) {
      res.body?.cancel?.().catch(() => {});
      recordStoreResult('zepto', 'error', `HTTP ${res.status}`, 5 * 60 * 1000);
      return [];
    }
    const html = await res.text();
    if (/awsWafCookieDomainList|challenge\.js/i.test(html)) {
      recordStoreResult('zepto', 'waf_blocked', 'AWS WAF JS challenge', WAF_COOLDOWN_MS);
      return [];
    }
    const ld = extractJsonLdProducts(html, 'zepto', searchUrl);
    if (ld.length > 0) {
      recordStoreResult('zepto', 'ok', null, 0);
      return ld.slice(0, 12);
    }

    const out = [];
    const nextMatch = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (nextMatch) {
      const data = JSON.parse(nextMatch[1]);
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach(walk); return; }
        const prod = node.productResponse || node.productVariant;
        if (prod && (prod.product?.name || prod.name)) {
          const name = String(prod.product?.name || prod.name || '').trim();
          const rawSell = prod.discountedSellingPrice ?? prod.sellingPrice ?? prod.price;
          const rawMrp = prod.mrp;
          let price = parsePositivePrice(rawSell);
          let mrp = parsePositivePrice(rawMrp);
          if (price && price >= 500 && Number.isInteger(price) && (!mrp || mrp >= price)) {
            price = Math.round(price / 100);
            if (mrp) mrp = Math.round(mrp / 100);
          }
          if (name && price) {
            const pvid = prod.id || prod.productVariantId;
            out.push({
              storeId: 'zepto',
              name,
              price,
              mrp: mrp && mrp > price ? mrp : null,
              unit: String(prod.formattedPacksize || prod.packsize || '').trim(),
              image: null,
              buyUrl: pvid ? `https://www.zeptonow.com/pn/x/pvid/${encodeURIComponent(pvid)}` : searchUrl,
              updatedAt: new Date().toISOString()
            });
            return;
          }
        }
        for (const v of Object.values(node)) {
          if (v && typeof v === 'object') walk(v);
        }
      };
      walk(data);
    }
    recordStoreResult('zepto', out.length > 0 ? 'ok' : 'zero_results', null, out.length > 0 ? 0 : 2 * 60 * 1000);
    return out.slice(0, 12);
  } catch (err) {
    recordStoreResult('zepto', 'unreachable', err?.message || 'fetch failed', 5 * 60 * 1000);
    return [];
  }
}

/**
 * Fetches live real-time prices from Zepto, Blinkit, and Swiggy Instamart in parallel.
 * Returns only verified positive numeric prices from each respective store.
 */
export async function fetchLiveQuickCommercePrices(query, pincode = '560102', stores = ['zepto', 'blinkit', 'instamart']) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ) return [];
  const cacheKey = `${stores.join()}::${cleanQ.toLowerCase()}::${String(pincode || '560102').slice(0, 6)}`;
  const cached = _livePriceCache.get(cacheKey);
  if (cached && Date.now() - cached.time < LIVE_PRICE_TTL_MS) {
    return cached.items;
  }

  const [blinkit, instamart, zepto] = await Promise.all([
    stores.includes('blinkit') ? fetchBlinkitLiveOffers(cleanQ, pincode) : [],
    stores.includes('instamart') ? fetchInstamartLiveOffers(cleanQ, pincode) : [],
    stores.includes('zepto') ? fetchZeptoLiveOffers(cleanQ) : []
  ]);

  const items = [...blinkit, ...instamart, ...zepto];
  _livePriceCache.set(cacheKey, { items, time: Date.now() });
  return items;
}
