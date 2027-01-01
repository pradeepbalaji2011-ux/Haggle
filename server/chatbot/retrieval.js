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


import { recordPrices, getPriceHistory } from '../db.js';
import { searchHaggleCatalog, getCatalogProductById, matchesRequest } from './catalog-lookup.js';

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
  if (opts.productId && !forceLive && !opts.targetStore && !opts.stores?.length && !opts.budgetMin && !opts.budgetMax) {
    const exact = getCatalogProductById(opts.productId);
    if (exact) return { query: exact.name, products: [exact], source: 'verified_catalog_exact' };
  }

  if (!query || typeof query !== 'string') {
    return { query, products: [], source: 'empty', timestamp: new Date().toISOString() };
  }

  const key = JSON.stringify([getCacheKey(query), opts, useHybrid]);
  const now = Date.now();

  // 1. Instant verified catalog match (no external latency or bandwidth!)
  if (!forceLive) {
    const catalogMatches = searchHaggleCatalog(query, {
      limit: 6,
      preferNetwork: opts.preferNetwork,
      stores: opts.stores,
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

      const deduplicated = [];
      const seen = new Set();
      for (const row of rawProducts) {
        const name = row.name || row.title;
        for (const offer of row.stores?.length ? row.stores : [row]) {
          const product = { ...row, ...offer, name: offer.name || name, stores: [offer],
            lowestPrice: Number(offer.price), price: Number(offer.price), lastSeenAt: new Date().toISOString() };
          const id = JSON.stringify([product.name, product.store]);
          if (!matchesRequest(product, query, opts) || seen.has(id)) continue;
          seen.add(id);
          deduplicated.push(product);
        }
      }
      deduplicated.sort((a,b) => opts.preferDiscount ? (b.discountPercent || 0) - (a.discountPercent || 0) : a.price - b.price);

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

const DAY = 86400000;

export function summarizeHistory(rows, productName, currentPrice, options = {}) {
  const now = options.now ?? Date.now();
  const key = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  // Keep one closing observation per Indian calendar day. A frequently
  // refreshed price should not outweigh the rest of the month.
  const daily = new Map();
  const records = rows.filter(r => {
    const ts = Date.parse(r.recorded_at);
    return ts <= now && (!options.days || now - ts <= options.days * DAY)
      && key(r.name) === key(productName) && (!options.store || key(r.store) === key(options.store))
      && (!options.productId || !r.product_id || options.productId === r.product_id)
      && (!r.currency || r.currency === 'INR') && Number.isFinite(r.price) && r.price > 0;
  }).sort((a,b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at));
  for (const row of records) daily.set(Math.floor((Date.parse(row.recorded_at) + 19800000) / DAY), row);
  const points = [...daily.values()];
  if (!points.length) return { hasHistory:false, productName };
  const activePrice = currentPrice || points.at(-1).price;
  const prices = points.map(p => p.price);
  const lowestEver = Math.min(...prices);
  const highestEver = Math.max(...prices);
  const averagePrice = Math.round(prices.reduce((sum,p) => sum + p, 0) / prices.length);
  const first = Date.parse(points[0].recorded_at);
  const last = Date.parse(points.at(-1).recorded_at);
  const daysTracked = Math.floor((last - first) / DAY) + 1;
  const stamp = Date.parse(options.observedAt || points.at(-1).recorded_at);
  const fresh = stamp <= now && now - stamp <= DAY && now - last <= 7 * DAY;
  let buySignal = 'INSUFFICIENT';
  let buyReason = 'I need observations on at least three days spanning a week to judge timing.';
  if (!fresh) buyReason = 'The last check is too old to judge today’s deal. Check the retailer before deciding.';
  else if (points.length >= 3 && last - first >= 7 * DAY) {
    if (activePrice < averagePrice && activePrice <= lowestEver * 1.03) {
      buySignal = 'GREAT_TIME';
      buyReason = 'This is below the daily average and at or near the observed low.';
    } else if (activePrice > averagePrice * 1.03 && activePrice >= highestEver * 0.97) {
      buySignal = 'WAIT';
      buyReason = 'This is above the daily average and near or above the recorded high.';
    } else {
      buySignal = 'FAIR';
      buyReason = 'The data shows no strong reason to rush. Buy if you need it and the checkout total fits your budget.';
    }
  }
  const change = days => {
    const target = now - days * DAY;
    const prior = points.findLast(p => Date.parse(p.recorded_at) <= target);
    if (!prior || target - Date.parse(prior.recorded_at) > 2 * DAY) return null;
    const diff = activePrice - prior.price;
    return { oldPrice:prior.price, diff, pct:Math.round(100 * diff / prior.price) };
  };
  const date = (time, year) => new Date(time).toLocaleDateString('en-IN', {
    timeZone:'Asia/Kolkata', month:'short', day:'numeric', year
  });
  return { hasHistory:true, productName, activePrice, averagePrice, lowestEver, highestEver,
    firstTrackedDate:date(first, 'numeric'), daysTracked, sampleDays:points.length,
    currentVsAvgPct: Math.round(100 * (activePrice - averagePrice) / averagePrice),
    change7d:change(7), change30d:change(30), change90d:change(90), buySignal, buyReason,
    recentPoints:points.slice(-10).map(r => ({date:date(r.recorded_at), price:r.price, store:r.store})) };
}

export async function analyzePriceHistory(productName, currentPrice = null, options = {}) {
  if (!productName) return null;
  const rows = await getPriceHistory(productName, 2000);
  return summarizeHistory(rows, productName, currentPrice, options);
}
