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

const COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes cooldown after quota/auth failure
let serpCooldownUntil = 0;

export function hasSerpApiKey() {
  const key = (process.env.SERPAPI_KEY || '').trim();
  return Boolean(key && key !== 'put_your_api_key_here');
}

function isQuotaOrAuthError(err) {
  const msg = String(err?.message || err || '');
  return /401|403|429|quota|credit|limit|unauthorized|forbidden|run out/i.test(msg);
}

export function resetSerpCooldownForTests() {
  serpCooldownUntil = 0;
}

export function getHybridProviderStatus() {
  const configured = hasSerpApiKey();
  const inCooldown = Date.now() < serpCooldownUntil;
  return {
    mode: configured && !inCooldown ? 'hybrid (serpapi primary + html-scraper fallback)' : 'html-scraper',
    serpApiConfigured: configured,
    serpApiCooldownActive: inCooldown
  };
}

/**
 * Search products using SerpApi when configured, falling back to html-scraper.
 */
export async function searchShopping(query, deps = {}) {
  const serpFn = deps.serpSearch || serpapi.searchShopping;
  const htmlFn = deps.htmlSearch || htmlScraper.searchShopping;

  if (hasSerpApiKey() && Date.now() >= serpCooldownUntil) {
    try {
      const res = await serpFn(query);
      const rawProducts = res && Array.isArray(res.products) ? res.products : [];
      const relevantSerp = query ? filterRelevantProducts(rawProducts, query) : rawProducts;

      if (relevantSerp.length >= 1) {
        // In production, when SerpApi returns fewer than 4 relevant items, also merge html-scraper results
        if (relevantSerp.length < 4 && !deps.htmlSearch) {
          try {
            const extra = await htmlFn(query);
            const extraProducts = Array.isArray(extra?.products) ? extra.products : [];
            if (extraProducts.length > 0) {
              return {
                ...res,
                products: [...rawProducts, ...extraProducts],
                count: rawProducts.length + extraProducts.length,
                activeProvider: 'hybrid-merged'
              };
            }
          } catch {}
        }
        return { ...res, activeProvider: 'serpapi' };
      }

      console.warn(`[hybrid] SerpApi yielded ${relevantSerp.length} relevant items for "${query}" (${rawProducts.length} raw), falling back to html-scraper.`);
      const fallback = await htmlFn(query);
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
        return { ...res, activeProvider: 'serpapi' };
      }
    } catch (err) {
      if (isQuotaOrAuthError(err)) {
        serpCooldownUntil = Date.now() + COOLDOWN_MS;
        console.warn(`[hybrid] SerpApi quota/auth error (${err.message}); cooling down for 15m and falling back to html-scraper.`);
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
          const key = String(s.store || '').toLowerCase();
          if (!key) continue;
          const existing = byStore.get(key);
          if (!existing || (!existing.buyUrl && s.buyUrl)) {
            byStore.set(key, s);
          }
        }
        for (const val of byStore.values()) merged.push(val);
        merged.sort((a, b) => {
          if (a.price == null && b.price == null) return 0;
          if (a.price == null) return 1;
          if (b.price == null) return -1;
          return a.price - b.price;
        });
        const base = serpStores.length > 0 ? serpRes : htmlRes;
        return {
          ...base,
          stores: merged,
          comparedCount: merged.length,
          activeProvider: htmlStores.length > 0 && serpStores.length > 0 ? 'hybrid-merged' : (serpStores.length > 0 ? 'serpapi' : 'html-scraper')
        };
      }
      console.warn(`[hybrid] SerpApi detail returned 0 stores for "${productId}", falling back to html-scraper.`);
    } catch (err) {
      if (isQuotaOrAuthError(err)) {
        serpCooldownUntil = Date.now() + COOLDOWN_MS;
      }
      console.warn(`[hybrid] SerpApi detail error (${err.message}), falling back to html-scraper.`);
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
        serpCooldownUntil = Date.now() + COOLDOWN_MS;
      }
      console.warn(`[hybrid] SerpApi offers error (${err.message}), falling back to html-scraper.`);
    }
  }

  const fallback = await htmlFn(productId);
  return { ...fallback, activeProvider: 'html-scraper' };
}
