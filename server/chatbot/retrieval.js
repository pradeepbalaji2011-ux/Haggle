/**
 * server/chatbot/retrieval.js — Verified Catalog-First + Live Hybrid Retrieval
 *
 * Implements:
 * 1. Exact product lookup by productId from active pageContext when applicable.
 * 2. Instant search across Haggle's verified catalog (453+ real products) first.
 * 3. Live SerpApi / HTML scraper fallback with 6-hour in-memory freshness cache.
 * 4. Atomic price history analytics (lowest/highest ever, average, 7/30/90-day changes,
 *    and transparent buy signal).
 */

import { searchShopping as htmlSearchShopping } from '../providers/html-scraper.js';
import { searchShopping as hybridSearchShopping } from '../providers/hybrid.js';
import { filterRelevantProducts } from '../relevance.js';
import { deduplicateProducts } from '../dedupe.js';
import { recordPrices, getPriceHistory } from '../db.js';
import { searchHaggleCatalog, getCatalogProductById } from './catalog-lookup.js';

const FRESHNESS_LIMIT_MS = 6 * 60 * 60 * 1000; // 6 hours
const MAX_CACHE_ENTRIES = 300;

const retrievalCache = new Map();
const inFlightRequests = new Map();

function setCacheEntry(key, data) {
  const now = Date.now();
  if (retrievalCache.has(key)) {
    retrievalCache.delete(key);
  } else if (retrievalCache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of retrievalCache.entries()) {
      if (now - v.time >= FRESHNESS_LIMIT_MS) retrievalCache.delete(k);
    }
    if (retrievalCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = retrievalCache.keys().next().value;
      if (oldest !== undefined) retrievalCache.delete(oldest);
    }
  }
  retrievalCache.set(key, { data, time: now });
}

function getCacheKey(query = '', targetStore = '') {
  const base = String(query || '').toLowerCase().trim().replace(/\s+/g, ' ');
  return targetStore ? `${base}|${targetStore.toLowerCase()}` : base;
}

/**
 * Retrieves verified product data: local catalog first for instant exact answers,
 * then 6-hour cached live search if needed.
 */
export async function retrieveProductData(query = '', forceLive = false, useHybrid = false, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};

  // 0. Exact productId lookup (e.g. user asking about the product page they're viewing)
  if (opts.productId && !forceLive) {
    const exact = getCatalogProductById(opts.productId, opts.buyUrl || '');
    if (exact) {
      const related = searchHaggleCatalog(exact.name, {
        limit: 5,
        budgetMax: opts.budgetMax,
        budgetMin: opts.budgetMin
      }).filter(p => (p.productId || p.id) !== (exact.productId || exact.id));
      return {
        query: query || exact.name,
        products: [exact, ...related.slice(0, 4)],
        source: 'verified_catalog_exact',
        timestamp: new Date().toISOString()
      };
    }
  }

  if (!query || typeof query !== 'string') {
    return { query, products: [], source: 'empty', timestamp: new Date().toISOString() };
  }

  const key = getCacheKey(query, opts.targetStore || '');
  const now = Date.now();

  // 1. Instant verified catalog match (no external latency or bandwidth!)
  if (!forceLive) {
    const catalogMatches = searchHaggleCatalog(query, {
      limit: 6,
      targetStore: opts.targetStore || '',
      budgetMin: opts.budgetMin,
      budgetMax: opts.budgetMax,
      preferDiscount: Boolean(opts.preferDiscount),
      preferCheapest: Boolean(opts.preferCheapest)
    });

    if (catalogMatches.length > 0 && !opts.requireLive) {
      return {
        query,
        products: catalogMatches,
        source: 'verified_catalog',
        timestamp: new Date().toISOString()
      };
    }
  }

  // 2. Check in-memory live cache if fresh
  if (!forceLive && retrievalCache.has(key)) {
    const cached = retrievalCache.get(key);
    if (now - cached.time < FRESHNESS_LIMIT_MS) {
      return { ...cached.data, source: 'cache_fresh' };
    }
  }

  // 3. De-duplicate concurrent live requests
  if (inFlightRequests.has(key)) {
    return inFlightRequests.get(key);
  }

  const livePromise = (async () => {
    try {
      const searchFn = useHybrid ? hybridSearchShopping : htmlSearchShopping;
      const raw = await searchFn(query);
      const rawProducts = raw.products || [];

      const relevant = filterRelevantProducts(rawProducts, query);
      const deduplicated = deduplicateProducts(relevant.length > 0 ? relevant : rawProducts);

      if (deduplicated.length > 0) {
        recordPrices(deduplicated).catch(err => console.warn('[retrieval] Record prices failed:', err.message));

        const result = {
          query,
          products: deduplicated.slice(0, 6),
          source: 'live_provider',
          timestamp: new Date().toISOString()
        };
        setCacheEntry(key, result);
        return result;
      }
    } catch (err) {
      console.warn(`[retrieval] Live search failed for "${query}":`, err.message);
    } finally {
      inFlightRequests.delete(key);
    }

    return {
      query,
      products: [],
      source: 'not_found',
      timestamp: new Date().toISOString()
    };
  })();

  inFlightRequests.set(key, livePromise);
  return livePromise;
}

/**
 * Calculates statistical price history metrics for a product
 */
export async function analyzePriceHistory(productName, currentPrice = null) {
  if (!productName) return null;

  const records = await getPriceHistory(productName, 100);

  if (!records || records.length === 0) {
    return {
      hasHistory: false,
      productName,
      message: `Haggle has just started tracking ${productName}. Real historical points record automatically over time.`
    };
  }

  const prices = records.map(r => r.price).filter(p => Number.isFinite(p) && p > 0);
  if (prices.length === 0) {
    return { hasHistory: false, productName };
  }

  const lowestEver = Math.min(...prices);
  const highestEver = Math.max(...prices);
  const averagePrice = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);

  records.sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at));
  const firstTracked = records[0].recorded_at;
  const daysTracked = Math.max(1, Math.round((Date.now() - new Date(firstTracked).getTime()) / (1000 * 3600 * 24)));

  const activePrice = currentPrice || prices[prices.length - 1];
  const currentVsAvgPct = Math.round(((activePrice - averagePrice) / averagePrice) * 100);

  const now = Date.now();
  const getChangeSince = (days) => {
    const targetDate = now - days * 24 * 3600 * 1000;
    const oldRecord = records.find(r => new Date(r.recorded_at).getTime() >= targetDate);
    if (!oldRecord || !oldRecord.price) return null;
    const diff = activePrice - oldRecord.price;
    const pct = Math.round((diff / oldRecord.price) * 100);
    return { diff, pct, oldPrice: oldRecord.price };
  };

  const change7d = getChangeSince(7);
  const change30d = getChangeSince(30);
  const change90d = getChangeSince(90);

  let buySignal = 'GOOD_TIME';
  let buyReason = 'Price is close to the observed average.';

  if (activePrice <= lowestEver || activePrice <= Math.round(lowestEver * 1.03)) {
    buySignal = 'GREAT_TIME';
    buyReason = `Current price (₹${activePrice.toLocaleString('en-IN')}) is at or within 3% of the lowest recorded price (₹${lowestEver.toLocaleString('en-IN')}).`;
  } else if (activePrice < averagePrice) {
    buySignal = 'GOOD_TIME';
    buyReason = `Current price is ${Math.abs(currentVsAvgPct)}% below the observed average of ₹${averagePrice.toLocaleString('en-IN')}.`;
  } else if (activePrice >= highestEver || activePrice >= Math.round(highestEver * 0.97)) {
    buySignal = 'WAIT';
    buyReason = `Price is near its highest recorded point (₹${highestEver.toLocaleString('en-IN')}). Setting a price drop alert may help you save.`;
  }

  return {
    hasHistory: true,
    productName,
    activePrice,
    lowestEver,
    highestEver,
    averagePrice,
    firstTrackedDate: new Date(firstTracked).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
    daysTracked,
    currentVsAvgPct,
    change7d,
    change30d,
    change90d,
    buySignal,
    buyReason,
    recentPoints: records.slice(-10).map(r => ({
      date: new Date(r.recorded_at).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }),
      price: r.price,
      store: r.store
    }))
  };
}
