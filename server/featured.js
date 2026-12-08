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

  try {
    const allFound = [];

    for (const query of POPULAR_SEARCHES) {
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
                badgeColor: check.badgeColor
              });
            }
          } else if (item.name && Number(item.price) > 0 && item.store && (item.platformId || item.productId || item.pageToken)) {
            // SerpApi Google Shopping cards resolve direct store buyUrl on demand via /api/product-offers
            validated.push(item);
          }
        }

        const deduped = deduplicateProducts(validated);
        if (deduped.length > 0) {
          for (const candidate of deduped.slice(0, 2)) {
            const normKey = String(candidate.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 32);
            if (!allFound.some(existing => String(existing.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 32) === normKey)) {
              allFound.push(candidate);
            }
          }
        }
      } catch (queryErr) {
        console.warn(`[featured] Search error for query "${query}":`, queryErr.message);
      }
    }

    if (allFound.length > 0) {
      featuredCache = {
        products: allFound,
        timestamp: now
      };
      return {
        products: allFound,
        cached: false,
        updatedAt: new Date(now).toISOString()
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
}
