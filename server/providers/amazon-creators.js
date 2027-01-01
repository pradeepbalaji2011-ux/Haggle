/**
 * server/providers/amazon-creators.js — Official Amazon India Creators API Adapter
 *
 * Replaces deprecated PA-API 5.0 with Amazon's OAuth 2.0 Creators API for
 * www.amazon.in (EU/India region v3.2). Automatically activates once
 * AMAZON_CREATORS_CREDENTIAL_ID, AMAZON_CREATORS_CREDENTIAL_SECRET, and
 * AMAZON_AFFILIATE_TAG are configured.
 *
 * OAuth 2.0 Token Endpoint (EU/India):
 *   POST https://api.amazon.co.uk/auth/o2/token
 *   scope=creatorsapi::default, grant_type=client_credentials
 * Search Endpoint:
 *   POST https://creatorsapi.amazon/catalog/v1/searchItems
 *   Header: x-marketplace: www.amazon.in
 *
 * Safeguards:
 * - Credentials and OAuth tokens stay strictly in server memory / process.env
 * - Caches OAuth bearer token until 60s before expiry
 * - 6h in-memory TTL cache for product search responses
 * - 30m cooldown on 401/403/429 responses
 * - Strict Amazon domain check on returned links; never fabricates prices
 */

import { recordPrices } from '../db.js';
import { TOP_PLATFORMS } from '../platforms.js';

const DEFAULT_TOKEN_URL = 'https://api.amazon.co.uk/auth/o2/token';
const CREATORS_SEARCH_URL = 'https://creatorsapi.amazon/catalog/v1/searchItems';
const MARKETPLACE = 'www.amazon.in';
const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const COOLDOWN_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

const AMAZON_PLATFORM = TOP_PLATFORMS.find(p => p.id === 'amazon') || {
  id: 'amazon',
  name: 'Amazon India',
  badgeColor: '#FF9900'
};

const _cache = new Map();
let cachedToken = null;
let cachedTokenExpiresAt = 0;
let cooldownUntil = 0;
let cooldownReason = null;

function readCred(name) {
  const val = String(process.env[name] || '').trim();
  return (val && val !== 'put_your_api_key_here') ? val : '';
}

export function hasAmazonCreatorsKeys() {
  return Boolean(
    readCred('AMAZON_CREATORS_CREDENTIAL_ID') &&
    readCred('AMAZON_CREATORS_CREDENTIAL_SECRET') &&
    readCred('AMAZON_AFFILIATE_TAG')
  );
}

export function resetAmazonCreatorsForTests() {
  cachedToken = null;
  cachedTokenExpiresAt = 0;
  cooldownUntil = 0;
  cooldownReason = null;
  _cache.clear();
}

export function getAmazonCreatorsStatus() {
  const configured = hasAmazonCreatorsKeys();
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

function getTokenUrl() {
  const custom = readCred('AMAZON_CREATORS_TOKEN_URL');
  if (custom) {
    try {
      const parsed = new URL(custom);
      const host = parsed.hostname.toLowerCase();
      if (parsed.protocol === 'https:' && (
        host === 'amazon.co.uk' || host.endsWith('.amazon.co.uk') ||
        host === 'amazon.com' || host.endsWith('.amazon.com') ||
        host === 'amazon.co.jp' || host.endsWith('.amazon.co.jp')
      )) {
        return parsed.toString();
      }
    } catch {
      // fall through to default EU/India endpoint
    }
  }
  return DEFAULT_TOKEN_URL;
}

function sanitizeAmazonUrl(raw) {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const okHost = host === 'amazon.in' || host.endsWith('.amazon.in') || host === 'amzn.to' || host.endsWith('.amzn.to');
    if (!okHost) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function getOAuthToken(timeoutMs = 10000) {
  if (cachedToken && Date.now() < cachedTokenExpiresAt - 60000) {
    return cachedToken;
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: readCred('AMAZON_CREATORS_CREDENTIAL_ID'),
    client_secret: readCred('AMAZON_CREATORS_CREDENTIAL_SECRET'),
    scope: 'creatorsapi::default'
  });

  const res = await fetch(getTokenUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (res.status === 401 || res.status === 403 || res.status === 429) {
    cooldownUntil = Date.now() + COOLDOWN_MS;
    cooldownReason = `oauth_http_${res.status}`;
    console.info(`[amazon-creators] OAuth HTTP ${res.status} — pausing Amazon Creators API for 30m.`);
    return null;
  }
  if (!res.ok) return null;

  const data = await res.json();
  const token = typeof data?.access_token === 'string' ? data.access_token.trim() : '';
  const expiresInSec = Number(data?.expires_in);
  if (!token) return null;

  cachedToken = token;
  cachedTokenExpiresAt = Date.now() + (Number.isFinite(expiresInSec) && expiresInSec > 120 ? expiresInSec * 1000 : 3600 * 1000);
  return token;
}

function extractOfferPrice(item) {
  const v2 = item?.offersV2?.listings?.[0]?.price?.money?.amount;
  const v1 = item?.offers?.listings?.[0]?.price?.amount;
  for (const raw of [v2, v1]) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return null;
}

function extractAvailability(item) {
  const v2Type = String(item?.offersV2?.listings?.[0]?.availability?.type || '').toUpperCase();
  if (v2Type) return !v2Type.includes('OUT_OF_STOCK');
  const v1Type = String(item?.offers?.listings?.[0]?.availability?.type || '').toUpperCase();
  if (v1Type) return !v1Type.includes('OUT_OF_STOCK');
  return true;
}

export function normalizeAmazonCreatorsItem(item, index = 0) {
  const title = item?.itemInfo?.title?.displayValue;
  if (!title) return null;
  const price = extractOfferPrice(item);
  if (!price) return null;

  const buyUrl = sanitizeAmazonUrl(item?.detailPageURL);
  if (!buyUrl) return null;

  const img = item?.images?.primary?.large?.url || item?.images?.primary?.medium?.url || null;
  const safeImg = (typeof img === 'string' && /^https?:\/\//i.test(img.trim()))
    ? img.trim().replace(/^http:\/\//i, 'https://')
    : null;
  const brand = item?.itemInfo?.byLineInfo?.brand?.displayValue || null;

  return {
    id: String(item.asin || `amz-cr-${index}-${title}`),
    productId: item.asin ? String(item.asin) : null,
    pageToken: null,
    name: String(title).trim(),
    brand: brand ? String(brand).trim() : null,
    image: safeImg,
    price,
    currency: 'INR',
    store: AMAZON_PLATFORM.name,
    platformId: 'amazon',
    badgeColor: AMAZON_PLATFORM.badgeColor,
    buyUrl,
    rating: null,
    reviews: null,
    delivery: null,
    inStock: extractAvailability(item),
    sourceApi: 'amazon-creators'
  };
}

/**
 * Searches Amazon India via the official Creators API (once eligible & configured).
 * Returns { products, count, activeProvider: 'amazon-creators' } or empty result on skip/failure.
 */
export async function searchAmazonCreators(query, { itemCount = 10, timeoutMs = 10000 } = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery || !hasAmazonCreatorsKeys() || Date.now() < cooldownUntil) {
    return { products: [], count: 0 };
  }

  const count = Math.max(1, Math.min(10, Number(itemCount) || 10));
  const cacheKey = `${cleanQuery.toLowerCase()}::${count}`;
  const cached = _cache.get(cacheKey);
  if (cached && (Date.now() - cached.time) < DEFAULT_CACHE_TTL_MS) {
    return cached.value;
  }

  try {
    const token = await getOAuthToken(timeoutMs);
    if (!token) return { products: [], count: 0 };

    const res = await fetch(CREATORS_SEARCH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'x-marketplace': MARKETPLACE
      },
      body: JSON.stringify({
        keywords: cleanQuery,
        searchIndex: 'All',
        itemCount: count,
        marketplace: MARKETPLACE,
        partnerTag: readCred('AMAZON_AFFILIATE_TAG'),
        resources: [
          'images.primary.large',
          'images.primary.medium',
          'itemInfo.title',
          'itemInfo.byLineInfo',
          'offersV2.listings.price',
          'offersV2.listings.availability'
        ]
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    if (res.status === 401 || res.status === 403 || res.status === 429) {
      if (res.status === 401) {
        cachedToken = null;
        cachedTokenExpiresAt = 0;
      }
      cooldownUntil = Date.now() + COOLDOWN_MS;
      cooldownReason = `http_${res.status}`;
      console.info(`[amazon-creators] HTTP ${res.status} — pausing Amazon Creators API for 30m.`);
      return { products: [], count: 0 };
    }
    if (!res.ok) return { products: [], count: 0 };

    const data = await res.json();
    const items = Array.isArray(data?.searchResult?.items) ? data.searchResult.items : [];
    const products = items
      .map((entry, idx) => normalizeAmazonCreatorsItem(entry, idx))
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
      activeProvider: 'amazon-creators'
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
