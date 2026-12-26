/**
 * server/featured.js — Real Cached Featured Products for Home Page Shuffling
 *
 * Uses Hybrid provider (SerpApi when SERPAPI_KEY is configured, with automatic
 * html-scraper.js fallback), filters & deduplicates across the 12 platforms,
 * and caches for 6 hours so it never exhausts API quota.
 * Never returns hardcoded fake/placeholder prices.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { searchShopping } from './providers/hybrid.js';
import { filterRelevantProducts, queryHasAccessory, isProductAccessory } from './relevance.js';
import { deduplicateProducts } from './dedupe.js';
import { validateAndCleanBuyUrl } from './links.js';
import { exportCatalogEntries } from './catalog.js';
import { resolveDataDir } from './data-dir.js';

const POPULAR_SEARCHES = [
  'iPhone 16',
  'Samsung Galaxy S25',
  'MacBook Air M3',
  'Sony WH 1000XM5',
  'OnePlus 13',
  'Nike Running Shoes',
  'boAt Airdopes 141',
  'Philips Air Fryer'
];

// Cache for 6 hours (21,600,000 ms) for live results; 5 min for catalog fallback
const FEATURED_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const FEATURED_FALLBACK_TTL_MS = 5 * 60 * 1000;

let featuredCache = {
  products: [],
  timestamp: 0,
  fromCatalog: false
};
let featuredInFlight = null;

function buildCatalogFeaturedFallback() {
  const catalogEntries = exportCatalogEntries().filter(p => p && p.price > 0);
  if (catalogEntries.length === 0) return [];
  const mergedCatalog = deduplicateProducts(catalogEntries);
  mergedCatalog.sort((a, b) => {
    const aScore = (a.hasMultipleOffers ? 25 : 0) + (a.savings > 0 ? 15 : 0) + Math.min(a.top12Count || 0, 5) * 4 + (a.image ? 3 : 0) + (a.rating != null ? 1 : 0);
    const bScore = (b.hasMultipleOffers ? 25 : 0) + (b.savings > 0 ? 15 : 0) + Math.min(b.top12Count || 0, 5) * 4 + (b.image ? 3 : 0) + (b.rating != null ? 1 : 0);
    if (bScore !== aScore) return bScore - aScore;
    return (b.savings || 0) - (a.savings || 0);
  });
  return mergedCatalog.slice(0, 16);
}

function refreshFeaturedLive() {
  if (featuredInFlight) return featuredInFlight;

  featuredInFlight = (async () => {
    try {
      const allFound = [];
      const BATCH_SIZE = 3;

      const processQuery = async (query) => {
        try {
          const res = await searchShopping(query);
          const rawItems = res.products || [];
          const relevant = filterRelevantProducts(rawItems, query);

          const validated = [];
          for (const item of relevant) {
            if (item.buyUrl) {
              const check = validateAndCleanBuyUrl(item.buyUrl, item.store);
              if (check.valid) {
                validated.push({
                  ...item,
                  buyUrl: check.cleanUrl,
                  store: check.storeName,
                  platformId: check.platform?.id || item.platformId || null,
                  badgeColor: check.badgeColor
                });
              }
            } else if (item.name && Number(item.price) > 0 && item.store && (item.platformId || item.productId || item.pageToken)) {
              // SerpApi Google Shopping cards resolve direct store buyUrl on demand via /api/products/detail
              validated.push(item);
            }
          }

          const deduped = deduplicateProducts(validated);
          deduped.sort((a, b) => {
            const aScore = (a.platformId ? 10 : 0) + Math.min(a.top12Count || 0, 5) * 2 + (a.image ? 3 : 0) + (a.price != null ? 2 : 0) + (a.buyUrl ? 1 : 0);
            const bScore = (b.platformId ? 10 : 0) + Math.min(b.top12Count || 0, 5) * 2 + (b.image ? 3 : 0) + (b.price != null ? 2 : 0) + (b.buyUrl ? 1 : 0);
            return bScore - aScore;
          });
          return deduped.slice(0, 2);
        } catch (queryErr) {
          console.warn(`[featured] Search error for query "${query}":`, queryErr.message);
          return [];
        }
      };

      for (let i = 0; i < POPULAR_SEARCHES.length; i += BATCH_SIZE) {
        const batch = POPULAR_SEARCHES.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(batch.map(processQuery));
        for (const candidates of batchResults) {
          for (const candidate of candidates) {
            const normKey = String(candidate.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 32);
            if (!allFound.some(existing => String(existing.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 32) === normKey)) {
              allFound.push(candidate);
            }
          }
        }
      }

      if (allFound.length > 0) {
        featuredCache = {
          products: allFound,
          timestamp: Date.now(),
          fromCatalog: false
        };
        return {
          products: allFound,
          cached: false,
          updatedAt: new Date(featuredCache.timestamp).toISOString()
        };
      }
    } catch (err) {
      console.warn('[featured] Failed to refresh live featured products:', err.message);
    }

    if (featuredCache.products.length > 0) {
      return {
        products: featuredCache.products,
        cached: true,
        fromCatalog: featuredCache.fromCatalog,
        updatedAt: new Date(featuredCache.timestamp).toISOString()
      };
    }

    // Fallback from persistent verified catalog (cached for 5 min so repeated hits stay fast)
    const fallbackProducts = buildCatalogFeaturedFallback();
    if (fallbackProducts.length > 0) {
      featuredCache = {
        products: fallbackProducts,
        timestamp: Date.now(),
        fromCatalog: true
      };
      return {
        products: fallbackProducts,
        cached: true,
        fromCatalog: true,
        updatedAt: new Date(featuredCache.timestamp).toISOString()
      };
    }

    return {
      products: [],
      cached: false,
      unavailable: true,
      message: 'Live prices are temporarily unavailable, please try again shortly.',
      updatedAt: new Date().toISOString()
    };
  })().finally(() => {
    featuredInFlight = null;
  });

  return featuredInFlight;
}

/**
 * Loads featured products across popular searches via Hybrid provider with 6h caching.
 * When cache is cold or stale and verified catalog entries exist, returns them immediately
 * while refreshing live results in the background so home page loads stay snappy.
 */
export async function getFeaturedProducts() {
  const now = Date.now();
  const activeTtl = featuredCache.fromCatalog ? FEATURED_FALLBACK_TTL_MS : FEATURED_CACHE_TTL_MS;

  if (featuredCache.products.length > 0 && (now - featuredCache.timestamp < activeTtl)) {
    return {
      products: featuredCache.products,
      cached: true,
      ...(featuredCache.fromCatalog ? { fromCatalog: true } : {}),
      updatedAt: new Date(featuredCache.timestamp).toISOString()
    };
  }

  // If we have stale cached products, serve them instantly and refresh asynchronously
  if (featuredCache.products.length > 0) {
    refreshFeaturedLive().catch(() => {});
    return {
      products: featuredCache.products,
      cached: true,
      stale: true,
      ...(featuredCache.fromCatalog ? { fromCatalog: true } : {}),
      updatedAt: new Date(featuredCache.timestamp).toISOString()
    };
  }

  // Cold start: if verified catalog already has real priced products, serve right away & warm live cache
  const instantCatalog = buildCatalogFeaturedFallback();
  if (instantCatalog.length > 0) {
    featuredCache = {
      products: instantCatalog,
      timestamp: now,
      fromCatalog: true
    };
    refreshFeaturedLive().catch(() => {});
    return {
      products: instantCatalog,
      cached: true,
      fromCatalog: true,
      updatedAt: new Date(now).toISOString()
    };
  }

  return refreshFeaturedLive();
}

/**
 * Pure builder for real cross-store matched deals and observed price drops.
 */
export function buildCrossStoreDeals({ catalogItems = [], featuredItems = [], trendingDrops = [] } = {}) {
  const combined = [
    ...(Array.isArray(featuredItems) ? featuredItems : []),
    ...(Array.isArray(catalogItems) ? catalogItems : [])
  ].filter(p => p && p.name && Number(p.lowestPrice ?? p.price) > 0);

  const merged = deduplicateProducts(combined);
  const storeSet = new Set();
  for (const p of merged) {
    if (Array.isArray(p.stores)) {
      for (const s of p.stores) {
        if (s.platformId) storeSet.add(s.platformId);
      }
    } else if (p.platformId) {
      storeSet.add(p.platformId);
    }
  }

  // 1. Multi-store matches across 2+ verified retailers
  const multiStoreDeals = merged
    .filter(p => (p.storeCount || p.stores?.length || 0) > 1)
    .sort((a, b) => {
      if ((b.savings || 0) !== (a.savings || 0)) return (b.savings || 0) - (a.savings || 0);
      if ((b.storeCount || 0) !== (a.storeCount || 0)) return (b.storeCount || 0) - (a.storeCount || 0);
      return (a.lowestPrice || a.price || 0) - (b.lowestPrice || b.price || 0);
    })
    .slice(0, 60);

  // 2. Real observed price drops (from catalog highestPrice > price or trending.json)
  const dropByName = new Map();
  for (const p of merged) {
    const low = Number(p.lowestPrice ?? p.price);
    const high = Number(p.highestPrice);
    if (Number.isFinite(low) && Number.isFinite(high) && high > low) {
      const drop = high - low;
      const dropPercent = Math.round((drop / high) * 100);
      if (dropPercent >= 2 && dropPercent <= 75) {
        dropByName.set(String(p.name).toLowerCase().trim(), {
          ...p,
          oldPrice: high,
          drop,
          dropPercent,
          isObservedDrop: true
        });
      }
    }
  }
  for (const td of (Array.isArray(trendingDrops) ? trendingDrops : [])) {
    if (!td?.name || !td.price || !td.oldPrice) continue;
    const key = String(td.name).toLowerCase().trim();
    if (dropByName.has(key)) continue;
    const pct = Number(td.dropPercent || Math.round(((td.oldPrice - td.price) / td.oldPrice) * 100));
    if (pct >= 2 && pct <= 75) {
      dropByName.set(key, {
        id: `drop-${encodeURIComponent(key).slice(0, 48)}`,
        name: td.name,
        price: Number(td.price),
        lowestPrice: Number(td.price),
        highestPrice: Number(td.oldPrice),
        oldPrice: Number(td.oldPrice),
        savings: Number(td.drop || (td.oldPrice - td.price)),
        drop: Number(td.drop || (td.oldPrice - td.price)),
        dropPercent: pct,
        store: td.store || 'Verified Store',
        currency: 'INR',
        storeCount: 1,
        isObservedDrop: true
      });
    }
  }
  const priceDrops = Array.from(dropByName.values())
    .sort((a, b) => (b.dropPercent || 0) - (a.dropPercent || 0))
    .slice(0, 40);

  // 3. Best priced catalog listings (prioritize multi-store, images, ratings)
  const allDeals = [...merged]
    .sort((a, b) => {
      const aScore = (a.hasMultipleOffers ? 40 : 0) + (a.savings > 0 ? 20 : 0) + (a.image ? 4 : 0) + (a.rating != null ? 2 : 0) + (a.buyUrl ? 1 : 0);
      const bScore = (b.hasMultipleOffers ? 40 : 0) + (b.savings > 0 ? 20 : 0) + (b.image ? 4 : 0) + (b.rating != null ? 2 : 0) + (b.buyUrl ? 1 : 0);
      if (bScore !== aScore) return bScore - aScore;
      return (b.savings || 0) - (a.savings || 0);
    })
    .slice(0, 80);

  return {
    multiStoreDeals,
    priceDrops,
    allDeals,
    stats: {
      totalProducts: merged.length,
      multiStoreCount: multiStoreDeals.length,
      dropCount: priceDrops.length,
      storeCount: storeSet.size
    }
  };
}

/**
 * Loads cross-store deals payload from persistent catalog, cached featured deals,
 * and real observed drops in trending.json.
 */
export function getCrossStoreDealsPayload() {
  const catalogItems = exportCatalogEntries();
  const featuredItems = Array.isArray(featuredCache.products) ? featuredCache.products : [];
  let trendingDrops = [];
  try {
    const trendingFile = path.join(resolveDataDir(process.env.DATA_DIR), 'trending.json');
    const parsed = JSON.parse(readFileSync(trendingFile, 'utf8'));
    if (Array.isArray(parsed?.biggestDrops)) trendingDrops = parsed.biggestDrops;
  } catch {}

  return {
    ok: true,
    updatedAt: new Date().toISOString(),
    ...buildCrossStoreDeals({ catalogItems, featuredItems, trendingDrops })
  };
}

/**
 * Compares a single observed product page (e.g. from the Chrome extension)
 * against verified catalog listings across Indian retailers.
 * Zero live scraping, strict variant & price-ratio matching.
 */
export function compareProductAgainstCatalog({ query = '', price = null, platformId = '', catalogItems = null } = {}) {
  const cleanQ = String(query || '').trim().slice(0, 200);
  const currentPriceNum = Number(price);
  const currentPrice = Number.isFinite(currentPriceNum) && currentPriceNum > 0 ? currentPriceNum : null;
  const currentPlatform = String(platformId || '').toLowerCase().trim();

  if (!cleanQ) {
    return { ok: true, query: '', currentPrice, matchCount: 0, bestOffer: null, savings: 0, isCheaperElsewhere: false, offers: [] };
  }

  const source = Array.isArray(catalogItems) ? catalogItems : exportCatalogEntries();
  const pricedCatalog = source.filter(p => p && p.name && Number(p.lowestPrice ?? p.price) > 0);
  if (pricedCatalog.length === 0) {
    return { ok: true, query: cleanQ, currentPrice, matchCount: 0, bestOffer: null, savings: 0, isCheaperElsewhere: false, offers: [] };
  }

  const wantsAccessory = queryHasAccessory(cleanQ);
  const candidates = pricedCatalog.filter(p => {
    if (!wantsAccessory && isProductAccessory(p.name)) return false;
    if (currentPrice !== null) {
      const pPrice = Number(p.lowestPrice ?? p.price);
      if (!Number.isFinite(pPrice) || pPrice <= 0) return false;
      const ratio = Math.max(pPrice, currentPrice) / Math.min(pPrice, currentPrice);
      if (ratio > 3.5) return false;
    }
    return true;
  });
  if (candidates.length === 0) {
    return { ok: true, query: cleanQ, currentPrice, matchCount: 0, bestOffer: null, savings: 0, isCheaperElsewhere: false, offers: [] };
  }

  // Synthesize current page item so deduplicateProducts clusters only true matches together
  const SYNTHETIC_STORE = '__haggle_current__';
  const syntheticItem = {
    id: SYNTHETIC_STORE,
    name: cleanQ,
    price: currentPrice,
    store: SYNTHETIC_STORE,
    platformId: SYNTHETIC_STORE
  };
  const clusters = deduplicateProducts([syntheticItem, ...candidates]);
  const targetCluster = clusters.find(c =>
    Array.isArray(c.stores) && c.stores.some(s => s.id === SYNTHETIC_STORE || s.store === SYNTHETIC_STORE)
  );

  // Collect real offers from matched cluster (excluding synthetic marker and optionally current store)
  const rawOffers = targetCluster && Array.isArray(targetCluster.stores)
    ? targetCluster.stores.filter(s => s && s.id !== SYNTHETIC_STORE && s.store !== SYNTHETIC_STORE && Number(s.price) > 0)
    : [];

  const fallbackOffers = [];

  const candidateOffers = (rawOffers.length > 0 ? rawOffers : fallbackOffers)
    .filter(s => {
      if (currentPrice === null) return true;
      const ratio = Math.max(s.price, currentPrice) / Math.min(s.price, currentPrice);
      return ratio <= 3.5;
    })
    .filter(s => !currentPlatform || String(s.platformId || '').toLowerCase() !== currentPlatform)
    .sort((a, b) => a.price - b.price);

  // Dedupe one offer per platform
  const seenPlat = new Set();
  const offers = [];
  for (const off of candidateOffers) {
    const key = off.platformId ? `plat:${off.platformId}` : String(off.store || '').toLowerCase();
    if (seenPlat.has(key)) continue;
    seenPlat.add(key);
    offers.push({
      store: off.store || 'Verified Store',
      platformId: off.platformId || null,
      price: Number(off.price),
      buyUrl: off.buyUrl || null,
      name: off.name || cleanQ,
      badgeColor: off.badgeColor || '#0F52BA'
    });
    if (offers.length >= 4) break;
  }

  const bestOffer = offers[0] || null;
  const savings = (bestOffer && currentPrice !== null && bestOffer.price < currentPrice)
    ? Math.round(currentPrice - bestOffer.price)
    : 0;

  return {
    ok: true,
    query: cleanQ,
    currentPrice,
    matchCount: offers.length,
    bestOffer,
    savings,
    isCheaperElsewhere: savings > 0,
    offers
  };
}
