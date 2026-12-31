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
  if (matchedCount === 0) return 0;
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
