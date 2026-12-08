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
      const res = await serpFn(productId, options);
      const serpStores = res && Array.isArray(res.stores) ? res.stores : [];
      if (serpStores.length >= 2) {
        return { ...res, activeProvider: 'serpapi' };
      }
      if (serpStores.length > 0) {
        // Supplement single-store SerpApi detail with distinct stores from html-scraper
        try {
          const extra = await htmlFn(productId, options);
          const extraStores = Array.isArray(extra?.stores) ? extra.stores : [];
          const seenStores = new Set(serpStores.map(s => String(s.store || '').toLowerCase()));
          const merged = [...serpStores];
          for (const s of extraStores) {
            const key = String(s.store || '').toLowerCase();
            if (key && !seenStores.has(key)) {
              seenStores.add(key);
              merged.push(s);
            }
          }
          return { ...res, stores: merged, activeProvider: merged.length > serpStores.length ? 'hybrid-merged' : 'serpapi' };
        } catch {
          return { ...res, activeProvider: 'serpapi' };
        }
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
