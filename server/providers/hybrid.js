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

import * as serper from './serper.js';
import * as serpapi from './serpapi.js';
import * as htmlScraper from './html-scraper.js';
import { getZenRowsStatus } from './zenrows.js';
import {
  hasFlipkartAffiliateKeys,
  getFlipkartAffiliateStatus,
  searchFlipkartAffiliate
} from './flipkart-affiliate.js';
import {
  hasAmazonCreatorsKeys,
  getAmazonCreatorsStatus,
  searchAmazonCreators
} from './amazon-creators.js';
import { NEW_STORE_SCRAPERS } from './new-stores.js';
import { filterRelevantProducts } from '../relevance.js';
import {
  TOP_PLATFORMS,
  TOTAL_PLATFORMS,
  getEligiblePlatformIds,
  filterOffersByPlatformEligibility,
  getPlatformCoverageSummary
} from '../platforms.js';

export const SERP_FIRST_PLATFORMS = new Set([
  'nykaa', 'meesho', 'jiomart', 'snapdeal', 'tatacliq',
  'vijaysales', 'bigbasket', 'vivo', 'snapmint', 'paiinternational', 'poorvika', 'sangeetha'
]);
const NON_WORKING_DIRECT = htmlScraper.NON_WORKING_DIRECT_SCRAPERS || new Set(['nykaa', 'meesho', 'tatacliq']);

function shouldSkipScrapeWhenSerpOk() {
  return String(process.env.HYBRID_SKIP_SCRAPE_WHEN_SERP_OK || 'true').trim().toLowerCase() !== 'false';
}

function getMinSerpPlatforms() {
  const parsed = Number.parseInt(process.env.HYBRID_MIN_SERP_PLATFORMS || '5', 10);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(TOTAL_PLATFORMS, parsed)) : 5;
}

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

export function hasSerperApiKey() {
  return serper.hasSerperApiKey();
}

export function resetSerperCooldownForTests() {
  serper.resetSerperCooldownForTests();
  serper.clearSerperCacheForTests();
}

export function hasSerpApiKey() {
  const key = (process.env.SERPAPI_KEY || '').trim();
  return Boolean(key && key !== 'put_your_api_key_here');
}

function isQuotaOrAuthError(err) {
  const msg = String(err?.message || err || '');
  return /401|403|429|quota|credit|limit|unauthorized|forbidden|run out|not enough credits/i.test(msg);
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
  const serperStatus = serper.getSerperStatus();
  const serperActive = serperStatus.configured && !serperStatus.cooldownActive;
  const configured = hasSerpApiKey();
  const now = Date.now();
  const inCooldown = now < serpCooldownUntil;
  const serpActive = configured && !inCooldown;
  const zenRows = getZenRowsStatus();
  const flipkartAff = getFlipkartAffiliateStatus();
  const amazonCreators = getAmazonCreatorsStatus();

  let mode = 'html-scraper';
  if (serperActive && serpActive) {
    mode = 'hybrid (serper primary + serpapi backup + html-scraper fallback)';
  } else if (serperActive) {
    mode = 'hybrid (serper primary + html-scraper fallback)';
  } else if (serpActive) {
    mode = 'hybrid (serpapi primary + html-scraper fallback)';
  }

  return {
    mode,
    primaryProvider: serperActive ? 'serper' : (serpActive ? 'serpapi' : 'html-scraper'),
    serperConfigured: serperStatus.configured,
    serperCooldownActive: serperStatus.cooldownActive,
    serperCooldownReason: serperStatus.cooldownReason,
    serperCooldownRemainingMinutes: serperStatus.cooldownRemainingMinutes,
    serpApiConfigured: configured,
    serpApiCooldownActive: inCooldown,
    serpApiCooldownReason: inCooldown ? serpCooldownReason : null,
    serpApiCooldownRemainingMinutes: inCooldown ? Math.ceil((serpCooldownUntil - now) / 60000) : 0,
    zenRowsConfigured: zenRows.configured,
    zenRowsCooldownActive: zenRows.cooldownActive,
    flipkartAffiliateConfigured: flipkartAff.configured,
    flipkartAffiliateCooldownActive: flipkartAff.cooldownActive,
    amazonCreatorsConfigured: amazonCreators.configured,
    amazonCreatorsCooldownActive: amazonCreators.cooldownActive
  };
}

/**
 * Search products using SerpApi first when configured.
 * Skips direct HTML scraping for stores already returned by SerpApi (and skips
 * dead stub scrapers) to sharply reduce outbound Render bandwidth.
 */
export async function searchShopping(query, deps = {}) {
  const serperFn = deps.serperSearch || serper.searchShopping;
  const serpFn = deps.serpSearch || serpapi.searchShopping;
  const htmlFn = deps.htmlSearch || htmlScraper.searchShopping;
  const flipkartAffFn = deps.flipkartAffiliateSearch || searchFlipkartAffiliate;
  const amazonCreatorsFn = deps.amazonCreatorsSearch || searchAmazonCreators;

  // 0. Query zero-cost official affiliate APIs in parallel when configured
  const officialJobs = [];
  if ((deps.flipkartAffiliateSearch || hasFlipkartAffiliateKeys()) && !getFlipkartAffiliateStatus().cooldownActive) {
    officialJobs.push(flipkartAffFn(query).catch(() => ({ products: [] })));
  }
  if ((deps.amazonCreatorsSearch || hasAmazonCreatorsKeys()) && !getAmazonCreatorsStatus().cooldownActive) {
    officialJobs.push(amazonCreatorsFn(query).catch(() => ({ products: [] })));
  }
  const officialPromise = officialJobs.length > 0
    ? Promise.all(officialJobs).then(results => results.flatMap(r => Array.isArray(r?.products) ? r.products : []))
    : Promise.resolve([]);

  const mergeOfficial = (resObj, officialRaw) => {
    const relevantOfficial = query ? filterRelevantProducts(officialRaw, query) : officialRaw;
    if (relevantOfficial.length === 0) return resObj;
    const baseProducts = Array.isArray(resObj?.products) ? resObj.products : [];
    const combined = [...relevantOfficial, ...baseProducts];
    return {
      ...resObj,
      products: combined,
      count: combined.length,
      officialAffiliateCount: relevantOfficial.length
    };
  };

  const trySearchApi = async (providerName, apiFn, allowSkipHtml, officialRaw) => {
    const apiRes = await apiFn(query);
    const rawProducts = apiRes && Array.isArray(apiRes.products) ? apiRes.products : [];
    const relevantApi = query ? filterRelevantProducts(rawProducts, query) : rawProducts;
    const relevantOfficial = query ? filterRelevantProducts(officialRaw, query) : officialRaw;
    const coveredIds = countDistinctTop12([
      ...relevantOfficial,
      ...(relevantApi.length > 0 ? relevantApi : rawProducts)
    ]);

    if (relevantApi.length >= 1 || relevantOfficial.length >= 1) {
      const minPlatforms = getMinSerpPlatforms();
      const skipRedundant = shouldSkipScrapeWhenSerpOk();
      if (allowSkipHtml || (skipRedundant && coveredIds.size >= minPlatforms && (relevantApi.length + relevantOfficial.length) >= 3)) {
        return mergeOfficial({ ...apiRes, activeProvider: providerName }, officialRaw);
      }

      const eligibleForQuery = getEligiblePlatformIds(query);
      const missingScrapable = eligibleForQuery
        .filter(id => !coveredIds.has(id) && !NON_WORKING_DIRECT.has(id));

      if (missingScrapable.length === 0) {
        return mergeOfficial({ ...apiRes, activeProvider: providerName }, officialRaw);
      }

      const htmlRes = await htmlFn(query, { onlyPlatforms: missingScrapable }).catch(() => null);
      const htmlProducts = Array.isArray(htmlRes?.products) ? htmlRes.products : [];
      const relevantHtml = query ? filterRelevantProducts(htmlProducts, query) : htmlProducts;

      if (relevantHtml.length > 0) {
        const combined = [...rawProducts, ...relevantHtml];
        return mergeOfficial({
          ...apiRes,
          products: combined,
          count: combined.length,
          activeProvider: 'hybrid-merged'
        }, officialRaw);
      }
      return mergeOfficial({ ...apiRes, activeProvider: providerName }, officialRaw);
    }
    return { empty: true, rawProducts, apiRes };
  };

  const officialProducts = await officialPromise;

  // 1. Primary: Serper.dev (fast, low-cost Google Shopping for India)
  if (hasSerperApiKey() && !serper.getSerperStatus().cooldownActive) {
    try {
      const out = await trySearchApi('serper', serperFn, Boolean(deps.htmlSearch), officialProducts);
      if (!out.empty) return out;
      if (out.rawProducts.length > 0 && !hasSerpApiKey()) {
        return mergeOfficial({ ...out.apiRes, activeProvider: 'serper' }, officialProducts);
      }
    } catch (err) {
      if (isQuotaOrAuthError(err)) {
        serper.activateSerperCooldown(err, 'search');
      } else {
        console.warn(`[hybrid] Serper.dev search error (${err.message}), trying backup.`);
      }
    }
  }

  // 2. Backup: SerpApi (when configured and not in cooldown)
  if (hasSerpApiKey() && Date.now() >= serpCooldownUntil) {
    try {
      const out = await trySearchApi('serpapi', serpFn, Boolean(deps.htmlSearch), officialProducts);
      if (!out.empty) return out;

      console.warn(`[hybrid] SerpApi yielded 0 relevant items for "${query}" (${out.rawProducts.length} raw), falling back to html-scraper.`);
      const fallback = await htmlFn(query);
      const fallbackProducts = Array.isArray(fallback?.products) ? fallback.products : [];
      if (fallbackProducts.length > 0) {
        return mergeOfficial({ ...fallback, activeProvider: 'html-scraper' }, officialProducts);
      }
      if (out.rawProducts.length > 0) {
        return mergeOfficial({ ...out.apiRes, activeProvider: 'serpapi' }, officialProducts);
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
  const merged = mergeOfficial({ ...fallback, activeProvider: 'html-scraper' }, officialProducts);
  if (officialProducts.length > 0 && (!Array.isArray(fallback?.products) || fallback.products.length === 0)) {
    const firstSource = merged.products?.[0]?.sourceApi;
    return { ...merged, activeProvider: firstSource || 'official-affiliate' };
  }
  return merged;
}

/**
 * Fetch product detail & multi-store offers using SerpApi when configured, falling back to html-scraper.
 */
export async function getProductDetail(productId, options = {}, deps = {}) {
  const serperFn = deps.serperDetail || serper.getProductDetail;
  const serpFn = deps.serpDetail || serpapi.getProductDetail;
  const htmlFn = deps.htmlDetail || htmlScraper.getProductDetail;

  const mergeAndReturnDetail = async (providerName, apiRes) => {
    const apiStores = apiRes && Array.isArray(apiRes.stores) ? apiRes.stores : [];
    const apiTop12Ids = countDistinctTop12(apiStores);
    const minPlatforms = getMinSerpPlatforms();
    const needsHtmlSupplement = (!deps.htmlDetail && apiStores.length < 4 && apiTop12Ids.size < minPlatforms)
      || (apiStores.length === 0 && !deps.htmlDetail);

    let htmlRes = null;
    if (shouldSkipScrapeWhenSerpOk()) {
      if (needsHtmlSupplement) {
        htmlRes = await htmlFn(productId, options).catch(() => null);
      }
    } else if (!deps.htmlDetail) {
      htmlRes = await htmlFn(productId, options).catch(() => null);
    }

    const htmlStores = htmlRes && Array.isArray(htmlRes.stores) ? htmlRes.stores : [];
    if (apiStores.length === 0 && htmlStores.length === 0) return null;

    const merged = [];
    const byStore = new Map();
    for (const s of [...apiStores, ...htmlStores]) {
      const key = s?.platformId ? `plat:${s.platformId}` : String(s.store || '').toLowerCase().trim();
      if (!key) continue;
      const existing = byStore.get(key);
      if (!existing) {
        byStore.set(key, s);
        continue;
      }
      const isBetterPrice = s.inStock !== false && s.price != null &&
        (existing.inStock === false || existing.price == null ||
         (existing.fromCard && !s.fromCard) || (Boolean(existing.fromCard) === Boolean(s.fromCard) && s.price < existing.price));
      const fillsUrl = !existing.buyUrl && Boolean(s.buyUrl) && existing.price === s.price;
      if (isBetterPrice) {
        byStore.set(key, {
          ...s,
          buyUrl: s.buyUrl || null,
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

    const base = apiStores.length > 0 ? apiRes : htmlRes;
    const detailContext = {
      name: base.title || options.title || '',
      brand: base.brand || options.brand || '',
      category: base.category || ''
    };
    const eligibleMerged = filterOffersByPlatformEligibility(merged, detailContext);
    const coverage = getPlatformCoverageSummary(eligibleMerged, detailContext);
    const validPrices = eligibleMerged.filter(s => s.inStock !== false).map(s => s.price).filter(p => Number.isFinite(p) && p > 0);
    const lowestPrice = validPrices.length > 0 ? Math.min(...validPrices) : base.lowestPrice;
    const highestPrice = validPrices.length > 0 ? Math.max(...validPrices) : base.highestPrice;
    const avgPrice = validPrices.length > 0 ? Math.round(validPrices.reduce((sum, p) => sum + p, 0) / validPrices.length) : base.avgPrice;
    const savings = (lowestPrice && highestPrice && highestPrice > lowestPrice) ? (highestPrice - lowestPrice) : 0;

    return {
      ...base,
      category: coverage.category,
      categoryLabel: coverage.categoryLabel,
      stores: eligibleMerged,
      lowestPrice,
      highestPrice,
      avgPrice,
      savings,
      comparedCount: eligibleMerged.length,
      totalPlatforms: coverage.total,
      top12Coverage: {
        matchedCount: coverage.matchedCount,
        total: coverage.total,
        matchedIds: coverage.matchedIds,
        missingIds: coverage.missingIds
      },
      comparedPlatformsNote: `Compared across ${coverage.matchedCount} of ${coverage.total} relevant platforms (${eligibleMerged.length} store${eligibleMerged.length === 1 ? '' : 's'} total)`,
      activeProvider: htmlStores.length > 0 && apiStores.length > 0 ? 'hybrid-merged' : (apiStores.length > 0 ? providerName : 'html-scraper')
    };
  };

  if (hasSerperApiKey() && !serper.getSerperStatus().cooldownActive) {
    try {
      const apiRes = await serperFn(productId, options);
      const out = await mergeAndReturnDetail('serper', apiRes);
      if (out) return out;
    } catch (err) {
      if (isQuotaOrAuthError(err)) serper.activateSerperCooldown(err, 'detail');
      else console.warn(`[hybrid] Serper.dev detail error (${err.message}), trying backup.`);
    }
  }

  if (hasSerpApiKey() && Date.now() >= serpCooldownUntil) {
    try {
      const serpRes = await serpFn(productId, options);
      const out = await mergeAndReturnDetail('serpapi', serpRes);
      if (out) return out;
      console.warn(`[hybrid] SerpApi detail returned 0 stores for "${productId}", falling back to html-scraper.`);
    } catch (err) {
      if (isQuotaOrAuthError(err)) activateSerpCooldown(err, 'detail');
      else console.warn(`[hybrid] SerpApi detail error (${err.message}), falling back to html-scraper.`);
    }
  }

  const fallback = await htmlFn(productId, options);
  return { ...fallback, activeProvider: 'html-scraper' };
}

/**
 * Fetch product offers using SerpApi when configured, falling back to html-scraper.
 */
export async function getProductOffers(productId, deps = {}) {
  const serperFn = deps.serperOffers || serper.getProductOffers;
  const serpFn = deps.serpOffers || serpapi.getProductOffers;
  const htmlFn = deps.htmlOffers || htmlScraper.getProductOffers;

  if (hasSerperApiKey() && !serper.getSerperStatus().cooldownActive) {
    try {
      const res = await serperFn(productId);
      if (res && Array.isArray(res.stores) && res.stores.length > 0) {
        return { ...res, activeProvider: 'serper' };
      }
    } catch (err) {
      if (isQuotaOrAuthError(err)) serper.activateSerperCooldown(err, 'offers');
      else console.warn(`[hybrid] Serper.dev offers error (${err.message}), trying backup.`);
    }
  }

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
  firstcry: htmlScraper.scrapeFirstCry,
  ...NEW_STORE_SCRAPERS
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
  snapdeal: 'smartwatch',
  vijaysales: 'smartphone',
  bigbasket: 'milk',
  vivo: 'vivo',
  snapmint: 'smartphone',
  paiinternational: 'smartphone',
  poorvika: '5G mobile phone',
  sangeetha: 'smartphone'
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
  const serperFn = deps.serperByPlatform || serper.searchByPlatform;
  const serpFn = deps.serpByPlatform || serpapi.searchByPlatform;

  const canUseSerper = hasSerperApiKey() && !serper.getSerperStatus().cooldownActive;
  const canUseSerp = hasSerpApiKey() && Date.now() >= serpCooldownUntil;
  const isSerpFirst = SERP_FIRST_PLATFORMS.has(platform.id);
  const isDeadDirect = NON_WORKING_DIRECT.has(platform.id);

  let serpItems = [];
  let apiProviderUsed = 'none';
  let liveItems = [];

  if (canUseSerper) {
    try {
      const res = await serperFn(platform.id, userQuery);
      serpItems = Array.isArray(res?.products) ? res.products : [];
      if (serpItems.length > 0) apiProviderUsed = 'serper';
    } catch (err) {
      if (isQuotaOrAuthError(err)) serper.activateSerperCooldown(err, `platform:${platform.id}`);
      else console.warn(`[hybrid] Serper.dev platform error for ${platform.id}: ${err?.message || err}`);
    }
  }

  if (serpItems.length === 0 && canUseSerp) {
    try {
      const serpRes = await serpFn(platform.id, userQuery);
      serpItems = Array.isArray(serpRes?.products) ? serpRes.products : [];
      if (serpItems.length > 0) apiProviderUsed = 'serpapi';
    } catch (err) {
      if (isQuotaOrAuthError(err)) {
        activateSerpCooldown(err, `platform:${platform.id}`);
      } else {
        console.warn(`[hybrid] SerpApi platform error for ${platform.id}: ${err?.message || err}`);
      }
    }
  }

  const hasApi = canUseSerper || canUseSerp;
  const pricedSerpCount = serpItems.filter(i => i && i.price != null && i.price > 0).length;
  const shouldRunDirect = Boolean(liveScraper)
    && !isDeadDirect
    && (
      !hasApi
      || (isSerpFirst ? serpItems.length === 0 : pricedSerpCount < 6)
    );

  if (shouldRunDirect) {
    try {
      const rawLive = await liveScraper(liveQuery);
      liveItems = Array.isArray(rawLive)
        ? rawLive
        : (Array.isArray(rawLive?.products) ? rawLive.products : []);
    } catch {
      liveItems = [];
    }
  }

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
    : (liveItems.length > 0 ? 'html-scraper' : (serpItems.length > 0 ? apiProviderUsed : 'none'));

  return {
    platform,
    query: userQuery,
    currency: 'INR',
    products: products.slice(0, 40),
    count: Math.min(products.length, 40),
    activeProvider
  };
}

