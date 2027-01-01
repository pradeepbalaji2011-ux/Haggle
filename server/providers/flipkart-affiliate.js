/**
 * server/providers/flipkart-affiliate.js — Official Flipkart Affiliate API Adapter
 *
 * Queries Flipkart's official Affiliate Product Search API (free INR prices +
 * official deep-link tracking URLs with `affid`).
 *
 * Docs endpoint:
 *   GET https://affiliate-api.flipkart.net/affiliate/1.0/search.json?query=...&resultCount=...
 * Headers:
 *   Fk-Affiliate-Id: <FLIPKART_AFFILIATE_ID>
 *   Fk-Affiliate-Token: <FLIPKART_AFFILIATE_TOKEN>
 *
 * Safeguards:
 * - Credentials kept strictly server-side via process.env
 * - 6h in-memory TTL cache to minimize redundant calls
 * - 30m cooldown on 401/403/429 auth or rate-limit responses
 * - Strict URL scheme check (http/https only) and never fabricates prices
 */

import { recordPrices } from '../db.js';
import { TOP_PLATFORMS } from '../platforms.js';

const FLIPKART_SEARCH_URL = 'https://affiliate-api.flipkart.net/affiliate/1.0/search.json';
const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const COOLDOWN_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

const FLIPKART_PLATFORM = TOP_PLATFORMS.find(p => p.id === 'flipkart') || {
  id: 'flipkart',
  name: 'Flipkart',
  badgeColor: '#2874F0'
};

const _cache = new Map();
let cooldownUntil = 0;
let cooldownReason = null;

function readCred(name) {
  const val = String(process.env[name] || '').trim();
  return (val && val !== 'put_your_api_key_here') ? val : '';
}

export function hasFlipkartAffiliateKeys() {
  return Boolean(readCred('FLIPKART_AFFILIATE_ID') && readCred('FLIPKART_AFFILIATE_TOKEN'));
}

export function resetFlipkartAffiliateForTests() {
  cooldownUntil = 0;
  cooldownReason = null;
  _cache.clear();
}

export function getFlipkartAffiliateStatus() {
  const configured = hasFlipkartAffiliateKeys();
  const now = Date.now();
  const cooling = now < cooldownUntil;
  return {
    configured,
    cooldownActive: cooling,
    cooldownReason: cooling ? cooldownReason : null,
    cooldownRemainingMinutes: cooling ? Math.ceil((cooldownUntil - now) / 60000) : 0,
    cacheEntries: _cache.size
  };
}

function pickBestImage(imageUrls) {
  if (!imageUrls || typeof imageUrls !== 'object') return null;
  for (const key of ['800x800', '400x400', '200x200', 'unknown']) {
    const raw = imageUrls[key];
    if (typeof raw === 'string' && /^https?:\/\//i.test(raw.trim())) {
      // Upgrade http fkcdn/flixcart image links to https for mixed-content safety
      return raw.trim().replace(/^http:\/\//i, 'https://');
    }
  }
  return null;
}

function pickPrice(base) {
  const candidates = [
    base?.flipkartSpecialPrice?.amount,
    base?.flipkartSellingPrice?.amount,
    base?.maximumRetailPrice?.amount
  ];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return null;
}

function sanitizeFlipkartUrl(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const okHost = host === 'flipkart.com' || host.endsWith('.flipkart.com') || host === 'fkrt.it' || host.endsWith('.fkrt.it');
    if (!okHost) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeFlipkartAffiliateItem(entry, index = 0) {
  const base = entry?.productBaseInfoV1;
  if (!base || !base.title) return null;
  const price = pickPrice(base);
  if (!price) return null;

  const buyUrl = sanitizeFlipkartUrl(base.productUrl);
  if (!buyUrl) return null;

  const ship = entry?.productShippingInfoV1 || {};
  const mrpRaw = Number(base?.maximumRetailPrice?.amount);
  const mrp = Number.isFinite(mrpRaw) && mrpRaw > price ? Math.round(mrpRaw) : null;
  const rating = Number(ship.sellerAverageRating);
  const reviews = Number(ship.sellerNoOfRatings);

  return {
    id: String(base.productId || `fk-aff-${index}-${base.title}`),
    productId: base.productId ? String(base.productId) : null,
    pageToken: null,
    name: String(base.title).trim(),
    brand: base.productBrand ? String(base.productBrand).trim() : null,
    image: pickBestImage(base.imageUrls),
    price,
    mrp,
    currency: 'INR',
    store: FLIPKART_PLATFORM.name,
    platformId: 'flipkart',
    badgeColor: FLIPKART_PLATFORM.badgeColor,
    buyUrl,
    rating: Number.isFinite(rating) && rating > 0 && rating <= 5 ? rating : null,
    reviews: Number.isFinite(reviews) && reviews >= 0 ? Math.round(reviews) : null,
    delivery: typeof ship.estimatedDeliveryTime === 'string' && ship.estimatedDeliveryTime.trim()
      ? ship.estimatedDeliveryTime.trim()
      : null,
    inStock: base.inStock !== false && base.isAvailable !== false,
    sourceApi: 'flipkart-affiliate'
  };
}

/**
 * Searches Flipkart's official Affiliate API for INR prices & affiliate URLs.
 * Returns { products, count, activeProvider: 'flipkart-affiliate' } or empty array on skip/failure.
 */
export async function searchFlipkartAffiliate(query, { resultCount = 15, timeoutMs = 10000 } = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery || !hasFlipkartAffiliateKeys() || Date.now() < cooldownUntil) {
    return { products: [], count: 0 };
  }

  const count = Math.max(1, Math.min(20, Number(resultCount) || 15));
  const cacheKey = `${cleanQuery.toLowerCase()}::${count}`;
  const cached = _cache.get(cacheKey);
  if (cached && (Date.now() - cached.time) < DEFAULT_CACHE_TTL_MS) {
    return cached.value;
  }

  try {
    const url = new URL(FLIPKART_SEARCH_URL);
    url.searchParams.set('query', cleanQuery);
    url.searchParams.set('resultCount', String(count));

    const res = await fetch(url, {
      headers: {
        'Fk-Affiliate-Id': readCred('FLIPKART_AFFILIATE_ID'),
        'Fk-Affiliate-Token': readCred('FLIPKART_AFFILIATE_TOKEN'),
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (res.status === 401 || res.status === 403 || res.status === 429) {
      cooldownUntil = Date.now() + COOLDOWN_MS;
      cooldownReason = `http_${res.status}`;
      console.info(`[flipkart-affiliate] HTTP ${res.status} — pausing Flipkart Affiliate API for 30m.`);
      return { products: [], count: 0 };
    }
    if (!res.ok) return { products: [], count: 0 };

    const data = await res.json();
    const list = Array.isArray(data?.productInfoList) ? data.productInfoList : [];
    const products = list
      .map((item, idx) => normalizeFlipkartAffiliateItem(item, idx))
      .filter(Boolean);

    if (products.length > 0) {
      try {
        recordPrices(products.map(p => ({
          productKey: p.name,
          store: p.store,
          price: p.price,
          currency: 'INR'
        })));
      } catch {
        // Non-fatal history write failure
      }
    }

    const value = {
      products,
      count: products.length,
      activeProvider: 'flipkart-affiliate'
    };
    if (_cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = _cache.keys().next().value;
      if (oldest !== undefined) _cache.delete(oldest);
    }
    _cache.set(cacheKey, { value, time: Date.now() });
    return value;
  } catch {
    return { products: [], count: 0 };
  }
}
