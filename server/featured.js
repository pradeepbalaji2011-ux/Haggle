import { knownOffer, conflictsWithListing, eligibleDetailOffer, conflictsWithVariant } from './offer-quality.js';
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
import { exportCatalogEntries, catalogRevision } from './catalog.js';
import { resolveDataDir } from './data-dir.js';
import {
  classifyProductCategory,
  getCategoryLabel,
  getProductUniqueKey,
  interleaveByCategory,
  selectUniqueDiverseProducts
} from './category.js';

const POPULAR_SEARCHES = [
  // Mobiles
  'iPhone 16',
  'Samsung Galaxy S25',
  'OnePlus 13',
  // Laptops & Tablets
  'MacBook Air M3',
  'iPad Air M2',
  // Audio
  'Sony WH 1000XM5',
  'boAt Airdopes 141',
  'JBL Flip 6 Speaker',
  // Watches & Wearables
  'Noise Smartwatch',
  'Casio Analog Watch',
  // TV & Appliances
  'Smart TV 55 inch',
  'Samsung Refrigerator',
  // Home & Kitchen
  'Philips Air Fryer',
  'Prestige Mixer Grinder',
  'Milton Thermosteel Flask',
  // Footwear
  'Nike Running Shoes',
  'Puma Sneakers',
  // Fashion
  'Cotton Kurta Men',
  'Levi Jeans',
  // Beauty & Grooming
  'Minimalist Vitamin C Serum',
  'Philips Beard Trimmer',
  // Bags & Travel
  'American Tourister Backpack',
  // Cameras
  'Canon DSLR Camera',
  // Baby & Kids
  'FirstCry Baby Stroller',
  // Sports & Fitness
  'Boldfit Yoga Mat'
];

// Cache for 6 hours (21,600,000 ms) for live results; 5 min for catalog fallback
const FEATURED_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const FEATURED_FALLBACK_TTL_MS = 5 * 60 * 1000;
const MAX_RECENT_SERVED_KEYS = 60;
const FEATURED_QUERY_BATCH_PER_REFRESH = 8;

let featuredCache = {
  products: [],
  timestamp: 0,
  fromCatalog: false
};
let featuredInFlight = null;
let featuredQueryCursor = 0;
let recentlyServedKeys = [];

// Avoid rebuilding the same full catalogue on every request. Keep the
// selection/rotation per shopper and invalidate on catalogue or feed changes.
let poolSnapshot;
let dealsSnapshot;
function reusable(snapshot) {
  return snapshot && snapshot.revision === catalogRevision() &&
    snapshot.feed === featuredCache.products && Date.now() - snapshot.time < 30000;
}
function snapshot(value) {
  return { value, time: Date.now(), revision: catalogRevision(), feed: featuredCache.products };
}

function buildCombinedCandidatePool() {
  if (reusable(poolSnapshot)) return poolSnapshot.value;
  const catalogEntries = exportCatalogEntries().filter(isAvailableListing);
  const liveEntries = Array.isArray(featuredCache.products)
    ? featuredCache.products.filter(isAvailableListing)
    : [];
  const combined = [...liveEntries, ...catalogEntries];
  if (combined.length === 0) return [];
  poolSnapshot = snapshot(deduplicateProducts(combined));
  return poolSnapshot.value;
}

function pickRotatingFeaturedBatch(pool, { count = 16, excludeKeys = [] } = {}) {
  const combinedExclude = [
    ...(Array.isArray(excludeKeys) ? excludeKeys : []),
    ...recentlyServedKeys
  ];
  const { products, poolExhausted, categoriesRepresented } = selectUniqueDiverseProducts(pool, {
    count,
    excludeKeys: combinedExclude
  });

  const batchKeys = products.map(getProductUniqueKey).filter(Boolean);
  if (poolExhausted) {
    recentlyServedKeys = batchKeys.slice(0, MAX_RECENT_SERVED_KEYS);
  } else {
    recentlyServedKeys = [...new Set([...batchKeys, ...recentlyServedKeys])].slice(0, MAX_RECENT_SERVED_KEYS);
  }

  return {
    products,
    uniqueKeys: batchKeys,
    categoriesRepresented,
    poolExhausted
  };
}

function buildCatalogFeaturedFallback() {
  const catalogEntries = exportCatalogEntries().filter(p => p && p.price > 0);
  if (catalogEntries.length === 0) return [];
  const mergedCatalog = deduplicateProducts(catalogEntries);
  return selectUniqueDiverseProducts(mergedCatalog, { count: 24 }).products;
}

function nextQuerySlice(size = FEATURED_QUERY_BATCH_PER_REFRESH) {
  const out = [];
  for (let i = 0; i < Math.min(size, POPULAR_SEARCHES.length); i++) {
    out.push(POPULAR_SEARCHES[(featuredQueryCursor + i) % POPULAR_SEARCHES.length]);
  }
  featuredQueryCursor = (featuredQueryCursor + size) % POPULAR_SEARCHES.length;
  return out;
}

export function canResolveShoppingCard(item) {
  return Boolean(isAvailableListing(item) && item.store && knownOffer(item));
}

function refreshFeaturedLive() {
  if (featuredInFlight) return featuredInFlight;

  featuredInFlight = (async () => {
    try {
      const queriesToRun = nextQuerySlice(FEATURED_QUERY_BATCH_PER_REFRESH);
      const allFound = [];
      const BATCH_SIZE = 3;

      const processQuery = async (query) => {
        try {
          const res = await searchShopping(query);
          const rawItems = res.products || [];
          const relevant = filterRelevantProducts(rawItems, query);

          const validated = [];
          for (const item of relevant) {
            if (!isAvailableListing(item) || conflictsWithListing(item.name, item.buyUrl)) continue;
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
            } else if (canResolveShoppingCard(item)) {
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
          return deduped.slice(0, 3);
        } catch (queryErr) {
          console.warn(`[featured] Search error for query "${query}":`, queryErr.message);
          return [];
        }
      };

      for (let i = 0; i < queriesToRun.length; i += BATCH_SIZE) {
        const batch = queriesToRun.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.all(batch.map(processQuery));
        for (const candidates of batchResults) {
          for (const candidate of candidates) {
            const normKey = getProductUniqueKey(candidate);
            if (!allFound.some(existing => getProductUniqueKey(existing) === normKey)) {
              const category = classifyProductCategory(candidate);
              allFound.push({ ...candidate, category, categoryLabel: getCategoryLabel(category) });
            }
          }
        }
      }

      if (allFound.length > 0) {
        // Keep a diverse rolling pool combining new finds with prior live items
        const prevLive = Array.isArray(featuredCache.products) && !featuredCache.fromCatalog ? featuredCache.products : [];
        const combinedLive = deduplicateProducts([...allFound, ...prevLive]);
        const pooled = selectUniqueDiverseProducts(combinedLive, { count: 48 }).products;
        featuredCache = {
          products: pooled,
          timestamp: Date.now(),
          fromCatalog: false
        };
        return {
          products: pooled,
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
 * Loads unique featured products spread across different categories every time.
 * Combines cached live results with verified catalog listings, excludes recently
 * shown keys so reloads/shuffles rotate to fresh products across categories, and
 * warms live results asynchronously when cache is cold or stale.
 */
export async function getFeaturedProducts({ count = 16, excludeKeys = [], fresh = false } = {}) {
  const safeCount = Math.max(4, Math.min(32, Math.floor(Number(count) || 16)));
  const now = Date.now();
  const activeTtl = featuredCache.fromCatalog ? FEATURED_FALLBACK_TTL_MS : FEATURED_CACHE_TTL_MS;
  const cacheIsWarm = featuredCache.products.length > 0 && (now - featuredCache.timestamp < activeTtl);

  if (!cacheIsWarm && featuredCache.products.length > 0) {
    refreshFeaturedLive().catch(() => {});
  } else if (!cacheIsWarm && fresh) {
    refreshFeaturedLive().catch(() => {});
  }

  const pool = buildCombinedCandidatePool();
  if (pool.length > 0) {
    if (!cacheIsWarm && featuredCache.products.length === 0) {
      featuredCache = {
        products: pool.slice(0, 48),
        timestamp: now,
        fromCatalog: true
      };
      refreshFeaturedLive().catch(() => {});
    }
    const picked = pickRotatingFeaturedBatch(pool, { count: safeCount, excludeKeys });
    return {
      products: picked.products,
      uniqueKeys: picked.uniqueKeys,
      categories: picked.categoriesRepresented,
      poolSize: pool.length,
      poolExhausted: picked.poolExhausted,
      cached: cacheIsWarm,
      ...(featuredCache.fromCatalog ? { fromCatalog: true } : {}),
      updatedAt: new Date(featuredCache.timestamp || now).toISOString()
    };
  }

  const live = await refreshFeaturedLive();
  const picked = pickRotatingFeaturedBatch(live.products || [], { count: safeCount, excludeKeys });
  return {
    ...live,
    products: picked.products,
    uniqueKeys: picked.uniqueKeys,
    categories: picked.categoriesRepresented,
    poolSize: (live.products || []).length,
    poolExhausted: picked.poolExhausted
  };
}

function isAvailableListing(p) {
  return p?.name && p.inStock !== false && !p.outOfStock && Number.isFinite(Number(p.price)) && Number(p.price) > 0;
}

function dropKey(item) {
  return JSON.stringify([item.name, item.store || item.platformId || ''].map(v => String(v).trim().toLowerCase()));
}

export function buildCrossStoreDeals({ catalogItems = [], featuredItems = [], trendingDrops = [] } = {}) {
  const combined = [
    ...(Array.isArray(featuredItems) ? featuredItems : []),
    ...(Array.isArray(catalogItems) ? catalogItems : [])
  ].filter(isAvailableListing);

  const merged = deduplicateProducts(combined.filter(p => knownOffer(p) || p.stores?.length)
    .map(p => p.stores?.length ? { ...p, stores: p.stores.filter(s => eligibleDetailOffer(p.name, s)) } : p)
    .filter(p => !Array.isArray(p.stores) || p.stores.length));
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
    .filter(p => p.stores.filter(s => s.price > 0).length > 1)
    .sort((a, b) => {
      if ((b.savings || 0) !== (a.savings || 0)) return (b.savings || 0) - (a.savings || 0);
      if ((b.storeCount || 0) !== (a.storeCount || 0)) return (b.storeCount || 0) - (a.storeCount || 0);
      return (a.lowestPrice || a.price || 0) - (b.lowestPrice || b.price || 0);
    })
    .slice(0, 60);

  // 2. Real observed price drops (from catalog highestPrice > price or trending.json)
  const dropsByListing = new Map();
  // Compare one listing with its own history. Merged highs include other retailers.
  for (const p of (Array.isArray(catalogItems) ? catalogItems : [])) {
    if (!isAvailableListing(p) || p.stores?.length > 1 || p.storeCount > 1) continue;
    const low = Number(p.price);
    const high = Number(p.highestPrice);
    if (Number.isFinite(low) && Number.isFinite(high) && high > low) {
      const drop = high - low;
      const dropPercent = Math.round((drop / high) * 100);
      if (dropPercent >= 2 && dropPercent <= 75) {
        dropsByListing.set(dropKey(p), {
          ...p,
          price: low,
          lowestPrice: low,
          savings: 0,
          oldPrice: high,
          drop,
          dropPercent,
          isObservedDrop: true
        });
      }
    }
  }
  for (const td of (Array.isArray(trendingDrops) ? trendingDrops : [])) {
    if (!td?.name || !td.store || !td.price || !td.oldPrice) continue;
    const key = dropKey(td);
    if (dropsByListing.has(key)) continue;
    if (!isAvailableListing(td) || !Number.isFinite(Number(td.oldPrice))) continue;
    const drop = Number(td.oldPrice) - Number(td.price);
    const pct = Math.round(drop / Number(td.oldPrice) * 100);
    if (pct >= 2 && pct <= 75) {
      dropsByListing.set(key, {
        id: `drop-${encodeURIComponent(key).slice(0, 48)}`,
        name: td.name,
        price: Number(td.price),
        lowestPrice: Number(td.price),
        highestPrice: Number(td.oldPrice),
        oldPrice: Number(td.oldPrice),
        savings: 0,
        drop,
        dropPercent: pct,
        store: td.store || 'Verified Store',
        currency: 'INR',
        storeCount: 1,
        isObservedDrop: true
      });
    }
  }
  const priceDrops = Array.from(dropsByListing.values())
    .sort((a, b) => (b.dropPercent || 0) - (a.dropPercent || 0))
    .slice(0, 40);

  // 3. Best priced catalog listings interleaved across categories (no wall of one category)
  const rankedDeals = [...merged]
    .sort((a, b) => {
      const aScore = (a.hasMultipleOffers ? 40 : 0) + (a.savings > 0 ? 20 : 0) + (a.image ? 4 : 0) + (a.rating != null ? 2 : 0) + (a.buyUrl ? 1 : 0);
      const bScore = (b.hasMultipleOffers ? 40 : 0) + (b.savings > 0 ? 20 : 0) + (b.image ? 4 : 0) + (b.rating != null ? 2 : 0) + (b.buyUrl ? 1 : 0);
      if (bScore !== aScore) return bScore - aScore;
      return (b.savings || 0) - (a.savings || 0);
    });
  const allDeals = interleaveByCategory(rankedDeals).slice(0, 80);

  const enrichList = (arr) => arr.map(p => {
    const category = classifyProductCategory(p);
    return { ...p, category, categoryLabel: getCategoryLabel(category) };
  });

  return {
    multiStoreDeals: enrichList(multiStoreDeals),
    priceDrops: enrichList(priceDrops),
    allDeals,
    stats: {
      totalProducts: merged.length,
      multiStoreCount: multiStoreDeals.length,
      dropCount: priceDrops.length,
      storeCount: storeSet.size,
      categoryCount: new Set(allDeals.map(p => p.category).filter(Boolean)).size
    }
  };
}

/**
 * Loads cross-store deals payload from persistent catalog, cached featured deals,
 * and real observed drops in trending.json.
 */
export function getCrossStoreDealsPayload() {
  if (reusable(dealsSnapshot)) return dealsSnapshot.value;
  const catalogItems = exportCatalogEntries();
  const featuredItems = Array.isArray(featuredCache.products) ? featuredCache.products : [];
  let trendingDrops = [];
  try {
    const trendingFile = path.join(resolveDataDir(process.env.DATA_DIR), 'trending.json');
    const parsed = JSON.parse(readFileSync(trendingFile, 'utf8'));
    if (Array.isArray(parsed?.biggestDrops)) trendingDrops = parsed.biggestDrops;
  } catch {}

  dealsSnapshot = snapshot({
    ok: true,
    updatedAt: new Date().toISOString(),
    ...buildCrossStoreDeals({ catalogItems, featuredItems, trendingDrops })
  });
  return dealsSnapshot.value;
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
  const pricedCatalog = source.filter(isAvailableListing);
  if (pricedCatalog.length === 0) {
    return { ok: true, query: cleanQ, currentPrice, matchCount: 0, bestOffer: null, savings: 0, isCheaperElsewhere: false, offers: [] };
  }

  const wantsAccessory = queryHasAccessory(cleanQ);
  const candidates = pricedCatalog.filter(p => {
    if (!wantsAccessory && isProductAccessory(p.name)) return false;
    if (conflictsWithVariant(cleanQ, p.name)) return false;
    if (currentPrice !== null) {
      const pPrice = Number(p.price);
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
