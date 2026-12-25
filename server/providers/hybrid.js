/**
 * server/providers/hybrid.js — Hybrid Shopping Provider (SerpApi + HTML Scraper Fallback)
 *
 * Strategy:
 * - When SERPAPI_KEY is configured (and not in quota cooldown), uses SerpApi as primary
 *   for reliable cloud results without datacenter IP blocking.
 * - Automatically falls back to html-scraper.js if SERPAPI_KEY is missing,
 *   quota is exhausted, SerpApi errors out, or returns empty results.
 * - Background jobs (scheduler.js) continue using html-scraper.js directly so they
 *   never burn paid API credits in a loop.
 */

import * as serpapi from './serpapi.js';
import * as htmlScraper from './html-scraper.js';
import { filterRelevantProducts } from '../relevance.js';
import { TOP_PLATFORMS, TOTAL_PLATFORMS } from '../platforms.js';

const PLATFORM_IDS = new Set(TOP_PLATFORMS.map(p => p.id));

function countDistinctTop12(items = []) {
  const ids = new Set();
  for (const item of items) {
    if (item && item.platformId && PLATFORM_IDS.has(item.platformId)) {
      ids.add(item.platformId);
    }
    if (Array.isArray(item?.stores)) {
      for (const s of item.stores) {
        if (s && s.platformId && PLATFORM_IDS.has(s.platformId)) {
          ids.add(s.platformId);
        }
      }
    }
  }
  return ids;
}

const COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes cooldown after transient rate/auth failure
const QUOTA_EXHAUSTED_COOLDOWN_MS = 60 * 60 * 1000; // 60 minutes cooldown when account has run out of searches
let serpCooldownUntil = 0;
let serpCooldownReason = null;

export function hasSerpApiKey() {
  const key = (process.env.SERPAPI_KEY || '').trim();
  return Boolean(key && key !== 'put_your_api_key_here');
}

function isQuotaOrAuthError(err) {
  const msg = String(err?.message || err || '');
  return /401|403|429|quota|credit|limit|unauthorized|forbidden|run out/i.test(msg);
}

function activateSerpCooldown(err, context = 'search') {
  const msg = String(err?.message || err || 'Unknown error');
  const isExhausted = /run out of searches|quota|credit/i.test(msg);
  const now = Date.now();
  const wasCooling = now < serpCooldownUntil;
  const durationMs = isExhausted ? QUOTA_EXHAUSTED_COOLDOWN_MS : COOLDOWN_MS;
  serpCooldownUntil = Math.max(serpCooldownUntil, now + durationMs);
  serpCooldownReason = isExhausted ? 'quota_exhausted' : 'rate_or_auth_limit';
  if (!wasCooling) {
    const mins = Math.round(durationMs / 60000);
    console.info(`[hybrid] SerpApi unavailable during ${context} (${msg}). Pausing SerpApi for ${mins}m; serving live scrapers and verified catalog.`);
  }
}

export function resetSerpCooldownForTests() {
  serpCooldownUntil = 0;
  serpCooldownReason = null;
}

export function getHybridProviderStatus() {
  const configured = hasSerpApiKey();
  const now = Date.now();
  const inCooldown = now < serpCooldownUntil;
  return {
    mode: configured && !inCooldown ? 'hybrid (serpapi primary + html-scraper fallback)' : 'html-scraper',
    serpApiConfigured: configured,
    serpApiCooldownActive: inCooldown,
    serpApiCooldownReason: inCooldown ? serpCooldownReason : null,
    serpApiCooldownRemainingMinutes: inCooldown ? Math.ceil((serpCooldownUntil - now) / 60000) : 0
  };
}

/**
 * Search products using SerpApi when configured, merging live html-scraper
 * offers whenever fewer than 6 of the Top 12 platforms are represented.
 */
export async function searchShopping(query, deps = {}) {
  const serpFn = deps.serpSearch || serpapi.searchShopping;
  const htmlFn = deps.htmlSearch || htmlScraper.searchShopping;

  if (hasSerpApiKey() && Date.now() >= serpCooldownUntil) {
    try {
      // Run SerpApi and live HTML scrapers concurrently in production for full Top 12 coverage
      const [serpRes, htmlRes] = await Promise.all([
        serpFn(query),
        !deps.htmlSearch ? htmlFn(query).catch(() => null) : Promise.resolve(null)
      ]);
      const rawProducts = serpRes && Array.isArray(serpRes.products) ? serpRes.products : [];
      const relevantSerp = query ? filterRelevantProducts(rawProducts, query) : rawProducts;
      const htmlProducts = Array.isArray(htmlRes?.products) ? htmlRes.products : [];
      const relevantHtml = query ? filterRelevantProducts(htmlProducts, query) : htmlProducts;

      if (relevantSerp.length >= 1) {
        if (relevantHtml.length > 0) {
          const combined = [...rawProducts, ...relevantHtml];
          return {
            ...serpRes,
            products: combined,
            count: combined.length,
            activeProvider: 'hybrid-merged'
          };
        }
        return { ...serpRes, activeProvider: 'serpapi' };
      }

      console.warn(`[hybrid] SerpApi yielded ${relevantSerp.length} relevant items for "${query}" (${rawProducts.length} raw), falling back to html-scraper.`);
      const fallback = htmlRes || await htmlFn(query);
      const fallbackProducts = Array.isArray(fallback?.products) ? fallback.products : [];
      if (relevantSerp.length > 0 && fallbackProducts.length > 0) {
        return {
          ...fallback,
          products: [...relevantSerp, ...fallbackProducts],
          count: relevantSerp.length + fallbackProducts.length,
          activeProvider: 'hybrid-merged'
        };
      }
      if (fallbackProducts.length > 0) {
        return { ...fallback, activeProvider: 'html-scraper' };
      }
      if (rawProducts.length > 0) {
        return { ...serpRes, activeProvider: 'serpapi' };
      }
    } catch (err) {
      if (isQuotaOrAuthError(err)) {
        activateSerpCooldown(err, 'search');
      } else {
        console.warn(`[hybrid] SerpApi search error (${err.message}), falling back to html-scraper.`);
      }
    }
  }

  const fallback = await htmlFn(query);
  return { ...fallback, activeProvider: 'html-scraper' };
}

/**
 * Fetch product detail & multi-store offers using SerpApi when configured, falling back to html-scraper.
 */
export async function getProductDetail(productId, options = {}, deps = {}) {
  const serpFn = deps.serpDetail || serpapi.getProductDetail;
  const htmlFn = deps.htmlDetail || htmlScraper.getProductDetail;

  if (hasSerpApiKey() && Date.now() >= serpCooldownUntil) {
    try {
      const [serpRes, htmlRes] = await Promise.all([
        serpFn(productId, options),
        !deps.htmlDetail ? htmlFn(productId, options).catch(() => null) : Promise.resolve(null)
      ]);
      const serpStores = serpRes && Array.isArray(serpRes.stores) ? serpRes.stores : [];
      const htmlStores = htmlRes && Array.isArray(htmlRes.stores) ? htmlRes.stores : [];

      if (serpStores.length > 0 || htmlStores.length > 0) {
        const merged = [];
        const byStore = new Map();
        for (const s of [...serpStores, ...htmlStores]) {
          const key = s?.platformId ? `plat:${s.platformId}` : String(s.store || '').toLowerCase().trim();
          if (!key) continue;
          const existing = byStore.get(key);
          if (!existing) {
            byStore.set(key, s);
            continue;
          }
          const isBetterPrice = s.price != null && (existing.price == null || s.price < existing.price);
          const fillsUrl = !existing.buyUrl && Boolean(s.buyUrl);
          if (isBetterPrice) {
            byStore.set(key, {
              ...s,
              buyUrl: s.buyUrl || existing.buyUrl || null,
              platformId: s.platformId || existing.platformId || null,
              rating: s.rating ?? existing.rating ?? null,
              reviews: s.reviews ?? existing.reviews ?? null
            });
          } else if (fillsUrl) {
            byStore.set(key, { ...existing, buyUrl: s.buyUrl });
          }
        }
        for (const val of byStore.values()) merged.push(val);
        merged.sort((a, b) => {
          if (a.price == null && b.price == null) {
            const aTop = a.platformId ? 0 : 1;
            const bTop = b.platformId ? 0 : 1;
            if (aTop !== bTop) return aTop - bTop;
            return (b.buyUrl ? 1 : 0) - (a.buyUrl ? 1 : 0);
          }
          if (a.price == null) return 1;
          if (b.price == null) return -1;
          if (a.price !== b.price) return a.price - b.price;
          const aTop = a.platformId ? 0 : 1;
          const bTop = b.platformId ? 0 : 1;
          if (aTop !== bTop) return aTop - bTop;
          return (b.buyUrl ? 1 : 0) - (a.buyUrl ? 1 : 0);
        });

        const base = serpStores.length > 0 ? serpRes : htmlRes;
        const validPrices = merged.map(s => s.price).filter(p => Number.isFinite(p) && p > 0);
        const lowestPrice = validPrices.length > 0 ? Math.min(...validPrices) : base.lowestPrice;
        const highestPrice = validPrices.length > 0 ? Math.max(...validPrices) : base.highestPrice;
        const avgPrice = validPrices.length > 0 ? Math.round(validPrices.reduce((sum, p) => sum + p, 0) / validPrices.length) : base.avgPrice;
        const savings = (lowestPrice && highestPrice && highestPrice > lowestPrice) ? (highestPrice - lowestPrice) : 0;
        const matchedIds = [...countDistinctTop12(merged)];
        const missingIds = TOP_PLATFORMS.map(p => p.id).filter(id => !matchedIds.includes(id));

        return {
          ...base,
          stores: merged,
          lowestPrice,
          highestPrice,
          avgPrice,
          savings,
          comparedCount: merged.length,
          totalPlatforms: TOTAL_PLATFORMS,
          top12Coverage: {
            matchedCount: matchedIds.length,
            total: TOTAL_PLATFORMS,
            matchedIds,
            missingIds
          },
          comparedPlatformsNote: `Compared across ${matchedIds.length} of ${TOTAL_PLATFORMS} top platforms (${merged.length} store${merged.length === 1 ? '' : 's'} total)`,
          activeProvider: htmlStores.length > 0 && serpStores.length > 0 ? 'hybrid-merged' : (serpStores.length > 0 ? 'serpapi' : 'html-scraper')
        };
      }
      console.warn(`[hybrid] SerpApi detail returned 0 stores for "${productId}", falling back to html-scraper.`);
    } catch (err) {
      if (isQuotaOrAuthError(err)) {
        activateSerpCooldown(err, 'detail');
      } else {
        console.warn(`[hybrid] SerpApi detail error (${err.message}), falling back to html-scraper.`);
      }
    }
  }

  const fallback = await htmlFn(productId, options);
  return { ...fallback, activeProvider: 'html-scraper' };
}

/**
 * Fetch product offers using SerpApi when configured, falling back to html-scraper.
 */
export async function getProductOffers(productId, deps = {}) {
  const serpFn = deps.serpOffers || serpapi.getProductOffers;
  const htmlFn = deps.htmlOffers || htmlScraper.getProductOffers;

  if (hasSerpApiKey() && Date.now() >= serpCooldownUntil) {
    try {
      const res = await serpFn(productId);
      if (res && Array.isArray(res.stores) && res.stores.length > 0) {
        return { ...res, activeProvider: 'serpapi' };
      }
    } catch (err) {
      if (isQuotaOrAuthError(err)) {
        activateSerpCooldown(err, 'offers');
      } else {
        console.warn(`[hybrid] SerpApi offers error (${err.message}), falling back to html-scraper.`);
      }
    }
  }

  const fallback = await htmlFn(productId);
  return { ...fallback, activeProvider: 'html-scraper' };
}

const PLATFORM_BY_ID = new Map(TOP_PLATFORMS.map(p => [p.id, p]));

const PLATFORM_SCRAPERS = {
  amazon: htmlScraper.scrapeAmazonIndia,
  flipkart: htmlScraper.scrapeFlipkart,
  ajio: htmlScraper.scrapeAJIO,
  jiomart: htmlScraper.scrapeJioMart,
  shopsy: htmlScraper.scrapeShopsy,
  indiamart: htmlScraper.scrapeIndiaMART,
  myntra: htmlScraper.scrapeMyntra,
  nykaa: htmlScraper.scrapeNykaa,
  meesho: htmlScraper.scrapeMeesho,
  tatacliq: htmlScraper.scrapeTataCLiQ,
  snapdeal: htmlScraper.scrapeSnapdeal,
  firstcry: htmlScraper.scrapeFirstCry
};

const PLATFORM_LIVE_DEFAULT_QUERIES = {
  amazon: 'smartphone',
  flipkart: 'smartphone',
  meesho: 'kurta',
  shopsy: 'earbuds',
  indiamart: 'mixer grinder',
  myntra: 'running shoes',
  ajio: 'sneakers',
  nykaa: 'lipstick',
  tatacliq: 'headphones',
  jiomart: 'smartphone',
  firstcry: 'baby toys',
  snapdeal: 'smartwatch'
};

function canonicalProductKey(item) {
  if (item?.buyUrl) {
    try {
      const parsed = new URL(item.buyUrl);
      return `url:${parsed.hostname.replace(/^www\./, '').toLowerCase()}${parsed.pathname.replace(/\/+$/, '').toLowerCase()}`;
    } catch {}
  }
  const cleanName = String(item?.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 70);
  return `name:${cleanName}`;
}

/**
 * Fetch real products strictly from a single Top 12 Indian retailer.
 * Runs the platform's live scraper concurrently with SerpApi site-scoped search,
 * filters strictly to platformId, deduplicates, and sorts priced items with images first.
 */
export async function searchPlatformProducts(platformId, query = '', deps = {}) {
  const normalizedId = String(platformId || '').toLowerCase().trim();
  const platform = PLATFORM_BY_ID.get(normalizedId);
  if (!platform) {
    return { platform: null, query: '', currency: 'INR', products: [], count: 0, activeProvider: 'none' };
  }

  const userQuery = String(query || '').trim();
  const liveQuery = userQuery || PLATFORM_LIVE_DEFAULT_QUERIES[platform.id] || 'popular';
  const liveScraper = deps.liveScraper || PLATFORM_SCRAPERS[platform.id];
  const serpFn = deps.serpByPlatform || serpapi.searchByPlatform;

  const canUseSerp = hasSerpApiKey() && Date.now() >= serpCooldownUntil;

  const [serpSettled, liveSettled] = await Promise.allSettled([
    canUseSerp ? serpFn(platform.id, userQuery) : Promise.resolve({ products: [] }),
    liveScraper ? liveScraper(liveQuery) : Promise.resolve([])
  ]);

  if (serpSettled.status === 'rejected') {
    const err = serpSettled.reason;
    if (isQuotaOrAuthError(err)) {
      activateSerpCooldown(err, `platform:${platform.id}`);
    } else {
      console.warn(`[hybrid] SerpApi platform error for ${platform.id}: ${err?.message || err}`);
    }
  }

  const serpItems = serpSettled.status === 'fulfilled' && Array.isArray(serpSettled.value?.products)
    ? serpSettled.value.products
    : [];
  const rawLive = liveSettled.status === 'fulfilled' ? liveSettled.value : [];
  const liveItems = Array.isArray(rawLive)
    ? rawLive
    : (Array.isArray(rawLive?.products) ? rawLive.products : []);

  // Merge strictly preserving ONLY listings belonging to this platform
  const mergedMap = new Map();
  for (const item of [...liveItems, ...serpItems]) {
    if (!item || !item.name) continue;
    const isMatch = item.platformId === platform.id
      || String(item.store || '').toLowerCase() === platform.name.toLowerCase();
    if (!isMatch) continue;

    // Normalize platform metadata
    const normalized = {
      ...item,
      store: platform.name,
      platformId: platform.id,
      badgeColor: platform.badgeColor,
      currency: 'INR',
      storeCount: 1
    };

    const key = canonicalProductKey(normalized);
    const existing = mergedMap.get(key);
    if (!existing) {
      mergedMap.set(key, normalized);
      continue;
    }

    const pickNewPrice = normalized.price != null && normalized.price > 0 && (existing.price == null || existing.price <= 0);
    mergedMap.set(key, {
      ...existing,
      price: pickNewPrice ? normalized.price : existing.price,
      image: existing.image || normalized.image || null,
      buyUrl: existing.buyUrl || normalized.buyUrl || null,
      rating: existing.rating ?? normalized.rating ?? null,
      reviews: existing.reviews ?? normalized.reviews ?? null,
      productId: existing.productId || normalized.productId || null,
      pageToken: existing.pageToken || normalized.pageToken || null,
      delivery: (existing.delivery && existing.delivery !== 'Check on platform')
        ? existing.delivery
        : (normalized.delivery || existing.delivery || 'Check on platform')
    });
  }

  let products = Array.from(mergedMap.values());
  if (userQuery) {
    products = filterRelevantProducts(products, userQuery);
  }

  // Sort: priced items with image & direct URL first, then priced, then image+link, then rest
  products.sort((a, b) => {
    const score = (p) => (p.price != null && p.price > 0 ? 8 : 0)
      + (p.image ? 4 : 0)
      + (p.buyUrl ? 2 : 0)
      + (p.rating != null ? 1 : 0);
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return (b.reviews || 0) - (a.reviews || 0);
  });

  const activeProvider = (liveItems.length > 0 && serpItems.length > 0)
    ? 'hybrid-merged'
    : (liveItems.length > 0 ? 'html-scraper' : (serpItems.length > 0 ? 'serpapi' : 'none'));

  return {
    platform,
    query: userQuery,
    currency: 'INR',
    products: products.slice(0, 40),
    count: Math.min(products.length, 40),
    activeProvider
  };
}

