/**
 * server/featured.js — Real Cached Featured Products for Home Page Shuffling
 *
 * Uses Hybrid provider (SerpApi when SERPAPI_KEY is configured, with automatic
 * html-scraper.js fallback), filters & deduplicates across the 12 platforms,
 * and caches for 6 hours so it never exhausts API quota.
 * Never returns hardcoded fake/placeholder prices.
 */

import { searchShopping } from './providers/hybrid.js';
import { filterRelevantProducts } from './relevance.js';
import { deduplicateProducts } from './dedupe.js';
import { validateAndCleanBuyUrl } from './links.js';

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

// Cache for 6 hours (21,600,000 ms)
const FEATURED_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

let featuredCache = {
  products: [],
  timestamp: 0
};
let featuredInFlight = null;

/**
 * Loads featured products across popular searches via Hybrid provider with 6h caching
 */
export async function getFeaturedProducts() {
  const now = Date.now();

  if (featuredCache.products.length > 0 && (now - featuredCache.timestamp < FEATURED_CACHE_TTL_MS)) {
    return {
      products: featuredCache.products,
      cached: true,
      updatedAt: new Date(featuredCache.timestamp).toISOString()
    };
  }

  if (featuredInFlight) {
    return featuredInFlight;
  }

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
          timestamp: Date.now()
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
