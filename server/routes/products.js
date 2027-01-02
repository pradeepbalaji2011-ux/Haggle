import { normalizePhotoUrl } from '../../public/js/photo-url.js';
import { loadSnapdealDetail, snapdealUrl } from '../providers/snapdeal-detail.js';
import { conflictsWithListing, eligibleDetailOffer, knownOffer, summarizeOffers, supplementDetailOffers } from '../offer-quality.js';
/**
 * server/routes/products.js — Shopping Search, Detail & Featured APIs
 *
 * Implements:
 * 1. Search with strict relevance filtering (server/relevance.js) and deduplication (server/dedupe.js).
 * 2. Multi-hour cached featured products (server/featured.js) for home page rotation.
 * 3. Full product detail with Top 12 platform comparison and price history.
 */

import { fashionResults } from '../../public/js/fashion.js';
import crypto from 'node:crypto';
import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { searchShopping, searchPlatformProducts, getProductOffers, getProductDetail } from '../providers/hybrid.js';
import { filterRelevantProducts } from '../relevance.js';
import { deduplicateProducts } from '../dedupe.js';
import { getFeaturedProducts, getCrossStoreDealsPayload, compareProductAgainstCatalog } from '../featured.js';
import { recordPrices } from '../db.js';
import { checkObservedPricesAgainstAlerts, scheduleTrendingRefresh } from '../chatbot/scheduler.js';
import {
  upsertCatalogProducts,
  upsertCatalogProductsDetailed,
  normalizeCatalogEntry,
  getCatalogByPlatform,
  searchCatalog,
  findCatalogEntry,
  getCatalogStats,
  exportCatalogEntries,
  restoreCatalogEntries
} from '../catalog.js';
import { buildRefreshQueue, runScheduledRefresh, getRefreshStatus } from '../refresh-queue.js';
import {
  TOP_PLATFORMS,
  filterOffersByPlatformEligibility,
  getPlatformCoverageSummary
} from '../platforms.js';
import { buildPredictiveSuggestions } from '../suggest.js';

const router = Router();

const searchRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many search requests. Please wait a moment and try again.' }
});

const detailRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many product requests. Please wait a moment and try again.' }
});

const suggestRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many suggestion requests. Please wait a moment.' }
});

const ingestRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many catalog ingestion requests.' }
});

const refreshRunRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many refresh sweeps triggered. Please wait before running again.' }
});

function verifyIngestToken(req) {
  const expected = String(process.env.CATALOG_INGEST_TOKEN || '').trim();
  if (!expected || expected.length < 16) {
    return { ok: false, status: 503, error: 'Catalog ingestion is not configured on this server.' };
  }
  const auth = String(req.headers.authorization || '');
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const provided = match ? match[1].trim() : '';
  if (!provided) {
    return { ok: false, status: 401, error: 'Missing Bearer token.' };
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 403, error: 'Invalid ingestion token.' };
  }
  return { ok: true };
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 2048);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Bounded LRU-style cache with maximum entry cap and TTL expiration
 */
class BoundedCache {
  constructor(maxEntries = 250) {
    this.maxEntries = maxEntries;
    this.map = new Map();
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    // Re-insert to keep LRU order
    this.map.delete(key);
    this.map.set(key, entry);
    return entry;
  }

  set(key, value) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      // Evict oldest entry
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, value);
  }

  prune(ttlMs) {
    const now = Date.now();
    for (const [key, val] of this.map.entries()) {
      if (val && val.time && (now - val.time > ttlMs)) {
        this.map.delete(key);
      }
    }
  }

  clear() {
    this.map.clear();
  }
}

const searchCache = new BoundedCache(250);
const detailCache = new BoundedCache(250);
const platformCache = new BoundedCache(120);
const inFlightSearches = new Map();
const inFlightDetails = new Map();
const inFlightPlatform = new Map();
const STALE_FALLBACK_MAX_MS = 6 * 60 * 60 * 1000;
const ttlSeconds = () => {
  const n = Number(process.env.CACHE_TTL_SECONDS || 900);
  return Number.isFinite(n) && n >= 30 ? n : 900;
};

// Prune expired cache entries every 10 minutes (unref prevents blocking process exit)
const cacheCleanupTimer = setInterval(() => {
  searchCache.prune(STALE_FALLBACK_MAX_MS);
  detailCache.prune(STALE_FALLBACK_MAX_MS);
  platformCache.prune(STALE_FALLBACK_MAX_MS);
}, 10 * 60 * 1000);
if (cacheCleanupTimer.unref) cacheCleanupTimer.unref();

/**
 * GET /api/products/featured & GET /api/featured
 * Returns real cached search results from popular searches for home page shuffle
 */
router.get(['/featured', '/api/featured'], async (req, res) => {
  try {
    const rawExclude = String(req.query?.exclude || '').slice(0, 3000);
    const excludeKeys = rawExclude
      ? rawExclude.split(',').map(s => s.trim().toLowerCase().slice(0, 80)).filter(Boolean).slice(0, 80)
      : [];
    const count = req.query?.count != null ? Number(req.query.count) : 16;
    const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
    const data = await getFeaturedProducts({ count, excludeKeys, fresh });
    if (Array.isArray(data?.products) && data.products.length > 0) {
      upsertCatalogProducts(data.products, 'featured');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    console.error('Featured products error:', err.message);
    res.status(500).json({ error: 'Could not load featured products' });
  }
});

/**
 * GET /api/products/suggest?q=<query>
 * Zero-API-cost predictive search suggestions across real catalog products,
 * Indian stores, valid brands, categories, and popular text queries.
 */
router.get('/suggest', suggestRateLimiter, (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const catalog = exportCatalogEntries();
    const payload = buildPredictiveSuggestions(q, catalog, {
      platforms: TOP_PLATFORMS,
      maxProducts: 5,
      maxQueries: 4
    });
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    res.json(payload);
  } catch (err) {
    console.error('[suggest] Failed to build suggestions:', err?.message || err);
    res.status(500).json({ query: '', suggestions: [], brands: [], categories: [], stores: [], products: [] });
  }
});

/**
 * GET /api/products/search
 * Queries shopping provider, filters accessories/models, validates URLs, and merges duplicates.
 * Coalesces concurrent identical queries and serves stale cache on transient upstream outages.
 */
router.get('/search', searchRateLimiter, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 160);
  if (!q) return res.status(400).json({ error: 'Enter a product name to search.' });

  const key = q.toLowerCase();
  if (key === 'fashion') {
    const products = fashionResults(exportCatalogEntries());
    if (products.length) return res.json({
      query: q, products, count: products.length, currency: 'INR',
      category: 'fashion', categoryLabel: 'Fashion', provider: 'Haggle catalogue'
    });
  }
  const cached = searchCache.get(key);
  const now = Date.now();
  const isFresh = cached && (now - cached.time < ttlSeconds() * 1000);
  const isStaleUsable = cached && (now - cached.time < STALE_FALLBACK_MAX_MS);

  if (isFresh) {
    res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
    return res.json({ ...cached.data, cached: true, updatedAt: new Date(cached.time).toISOString() });
  }

  const startSearchRefresh = () => {
    let work = inFlightSearches.get(key);
    if (!work) {
      work = (async () => {
        const rawData = await searchShopping(q);
        const liveProducts = (rawData.products || []).filter(p =>
          knownOffer(p) && !conflictsWithListing(p.name, p.buyUrl));
        // Merge matching verified catalog entries (covers Myntra, Tata CLiQ, JioMart, etc. synced via extension)
        const catalogMatch = searchCatalog(q, 40);
        const catalogItems = Array.isArray(catalogMatch?.products) ? catalogMatch.products : [];
        // An old snapshot of the same listing must not undercut a new quote.
        const refreshedUrls = new Set(liveProducts.filter(p => p.price > 0 || p.inStock === false)
          .map(p => p.buyUrl).filter(Boolean));
        const rawProducts = [...liveProducts, ...catalogItems.filter(p => !refreshedUrls.has(p.buyUrl))];

        // 1. Filter for query relevance (accessories & model modifiers)
        const relevantProducts = filterRelevantProducts(rawProducts, q);

        // 1b. Filter out blatantly incompatible specialty stores (e.g. Vivo/Poorvika/Nykaa/FirstCry for groceries)
        const platformEligibleProducts = filterOffersByPlatformEligibility(relevantProducts, q);

        // 2. Deduplicate and merge listings of the same product across stores
        const finalProducts = deduplicateProducts(platformEligibleProducts.map(p => {
          if (Array.isArray(p.stores) && p.stores.length > 0) {
            const cleanStores = filterOffersByPlatformEligibility(p.stores.filter(s => eligibleDetailOffer(p.name, s)), {
              name: p.name,
              brand: p.brand,
              category: p.category
            });
            return cleanStores.length ? { ...p, stores: cleanStores } : null;
          }
          return p;
        }).filter(Boolean));

        // 3. Prioritize products backed by eligible platforms & multi-store offers
        const top12IdSet = new Set(TOP_PLATFORMS.map(p => p.id));
        finalProducts.sort((a, b) => {
          const aTop = a.top12Count ?? (top12IdSet.has(a.platformId) ? 1 : 0);
          const bTop = b.top12Count ?? (top12IdSet.has(b.platformId) ? 1 : 0);
          const aScore = (aTop > 0 ? 10 : 0) + Math.min(aTop, 5) * 2 + (a.price != null ? 3 : 0) + (a.buyUrl ? 2 : 0) + (a.image ? 1 : 0);
          const bScore = (bTop > 0 ? 10 : 0) + Math.min(bTop, 5) * 2 + (b.price != null ? 3 : 0) + (b.buyUrl ? 2 : 0) + (b.image ? 1 : 0);
          if (bScore !== aScore) return bScore - aScore;
          return (b.storeCount || 0) - (a.storeCount || 0);
        });

        const coverage = getPlatformCoverageSummary(finalProducts, q);

        const responseData = {
          query: q,
          currency: 'INR',
          products: finalProducts,
          count: finalProducts.length,
          category: coverage.category,
          categoryLabel: coverage.categoryLabel,
          top12Coverage: {
            matchedCount: coverage.matchedCount,
            total: coverage.total,
            matchedIds: coverage.matchedIds,
            missingIds: coverage.missingIds
          },
          provider: rawData.provider || 'Live Scraper (Approved Indian Platforms)'
        };

        if (finalProducts.length > 0) {
          searchCache.set(key, { data: responseData, time: Date.now() });
          // Reusing catalogue results must never reset freshness or create new history.
          const fresh = new Set(liveProducts);
          const observations = platformEligibleProducts.filter(p => fresh.has(p));
          upsertCatalogProducts(observations, 'search');
          // Also index individual store offers for better per-platform catalog coverage
          const nestedOffers = [];
          for (const p of observations) {
            if (Array.isArray(p.stores)) {
              for (const s of p.stores) {
                if (eligibleDetailOffer(p.name, s) && (s.buyUrl || s.price > 0)) {
                  const samePlatform = s.platformId === p.platformId;
                  nestedOffers.push({
                    id: `${p.id}-${s.platformId}`,
                    productId: s.productId || (samePlatform ? p.productId : null),
                    pageToken: s.pageToken || (samePlatform ? p.pageToken : null),
                    name: s.name || p.name,
                    brand: p.brand,
                    image: s.image || (samePlatform ? p.image : null),
                    price: s.price,
                    store: s.store,
                    platformId: s.platformId,
                    buyUrl: s.buyUrl,
                    rating: s.rating ?? (samePlatform ? p.rating : null),
                    reviews: s.reviews ?? (samePlatform ? p.reviews : null),
                    delivery: s.delivery,
                    inStock: s.inStock
                  });
                }
              }
            }
          }
          if (nestedOffers.length > 0) upsertCatalogProducts(nestedOffers, 'search-offer');
          recordPrices(observations.filter(p => p.price && Number.isFinite(p.price))).catch(() => {});
        }
        return responseData;
      })().finally(() => {
        inFlightSearches.delete(key);
      });
      inFlightSearches.set(key, work);
    }
    return work;
  };

  // Stale-While-Revalidate: serve cached results instantly while refreshing in background
  if (isStaleUsable) {
    startSearchRefresh().catch(() => {});
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=600');
    return res.json({ ...cached.data, cached: true, stale: true, updatedAt: new Date(cached.time).toISOString() });
  }

  try {
    const responseData = await startSearchRefresh();
    if (responseData.products.length === 0) {
      const cat = searchCatalog(q, 40);
      if (cat.products.length > 0) {
        const eligibleCat = filterOffersByPlatformEligibility(cat.products, q);
        const dedupedCat = deduplicateProducts(eligibleCat);
        const catCoverage = getPlatformCoverageSummary(dedupedCat, q);
        return res.json({
          query: q,
          currency: 'INR',
          products: dedupedCat,
          count: dedupedCat.length,
          category: catCoverage.category,
          categoryLabel: catCoverage.categoryLabel,
          top12Coverage: {
            matchedCount: catCoverage.matchedCount,
            total: catCoverage.total,
            matchedIds: catCoverage.matchedIds,
            missingIds: catCoverage.missingIds
          },
          fromCatalog: true,
          cached: true,
          updatedAt: cat.lastUpdatedAt || new Date().toISOString(),
          provider: 'Haggle Verified Catalog'
        });
      }
      return res.json({ query: q, products: [], count: 0, message: 'Live prices are temporarily unavailable, please try again shortly.', cached: false, updatedAt: new Date().toISOString() });
    }

    res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
    res.json({ ...responseData, cached: false, updatedAt: new Date().toISOString() });
  } catch (err) {
    console.error('Product search error:', err.message);

    if (cached && Date.now() - cached.time < STALE_FALLBACK_MAX_MS) {
      return res.json({ ...cached.data, cached: true, stale: true, updatedAt: new Date(cached.time).toISOString() });
    }

    const userMessage = err.publicMessage
      || 'Product search is temporarily unavailable (scraper blocked or network error). Please try again shortly.';

    res.status(502).json({ error: userMessage });
  }
});

/**
 * GET /api/products/detail
 * Product detail page data: stores, price table, price history, specs.
 * Coalesces concurrent identical lookups and falls back to stale cache on outage.
 */
router.get('/detail', detailRateLimiter, async (req, res) => {
  const productId = String(req.query.productId || '').trim().slice(0, 160);
  if (!productId) {
    return res.status(400).json({ error: 'A valid product ID is required.' });
  }

  const legacyUrl = snapdealUrl(productId);
  const legacyName = legacyUrl.split('/')[4]?.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const cleanTitle = String(req.query.title || '').trim().slice(0, 240);
  const cleanBuyUrl = safeHttpUrl(req.query.buyUrl);
  const catalogHit = findCatalogEntry({ productId }) || (cleanBuyUrl && findCatalogEntry({ buyUrl: cleanBuyUrl }));
  const detailCacheKey = JSON.stringify([productId, catalogHit?.lastUpdatedAt,
    catalogHit ? catalogHit.id : [cleanTitle.toLowerCase(), cleanBuyUrl, req.query.store, req.query.price]]);
  const cached = detailCache.get(detailCacheKey);
  const now = Date.now();
  const isFresh = cached && (now - cached.time < ttlSeconds() * 1000);
  const isStaleUsable = cached && (now - cached.time < STALE_FALLBACK_MAX_MS);

  if (isFresh) {
    res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
    return res.json({ ...cached.data, cached: true });
  }

  const startDetailRefresh = () => {
    let work = inFlightDetails.get(detailCacheKey);
    if (!work) {
      const cleanImage = safeHttpUrl(req.query.image);
      const rawRating = req.query.rating !== undefined ? Number(req.query.rating) : NaN;
      const cleanRating = Number.isFinite(rawRating) && rawRating >= 0 && rawRating <= 5 ? rawRating : undefined;
      const rawReviews = req.query.reviews !== undefined ? Number(req.query.reviews) : NaN;
      const cleanReviews = Number.isFinite(rawReviews) && rawReviews >= 0 && rawReviews <= 100000000 ? Math.floor(rawReviews) : undefined;
      const rawPrice = req.query.price !== undefined ? String(req.query.price).trim().slice(0, 32) : '';

      const options = {
        title: catalogHit?.name || legacyName || cleanTitle,
        inStock: catalogHit?.inStock,
        image: catalogHit?.image || cleanImage,
        rating: cleanRating,
        reviews: cleanReviews,
        price: catalogHit ? catalogHit.price : (rawPrice || undefined),
        store: catalogHit?.store || String(req.query.store || '').trim().slice(0, 80),
        buyUrl: catalogHit?.buyUrl || cleanBuyUrl,
        brand: catalogHit?.brand || String(req.query.brand || '').trim().slice(0, 80),
        delivery: String(req.query.delivery || '').trim().slice(0, 120),
        pageToken: String(req.query.pageToken || '').trim().slice(0, 512)
      };

      work = (async () => {
        const direct = await loadSnapdealDetail(legacyUrl || catalogHit?.buyUrl).catch(() => null);
        const data = direct || await getProductDetail(productId, options).catch(error => {
          if (!catalogHit) throw error;
          return { title: catalogHit.name, brand: catalogHit.brand, stores: [], activeProvider: 'catalogue' };
        });

        if (catalogHit) {
          if (!direct) data.title = catalogHit.name;
          // A shopping search hit without a purchase link must not displace
          // a verified listing or write its unrelated price back to that URL.
          const linked = (data.stores || []).filter(row => row.platformId !== catalogHit.platformId
            || !catalogHit.buyUrl || row.buyUrl);
          data.stores = supplementDetailOffers(direct && !direct.stores.length
            ? { ...catalogHit, inStock: false } : catalogHit, linked, exportCatalogEntries());
          if (catalogHit.mrp != null && (data.mrp == null || data.mrp <= 0)) {
            data.mrp = catalogHit.mrp;
          }
          if ((!data.description || /with live multi-platform price comparison/i.test(data.description)) && catalogHit.description) {
            data.description = catalogHit.description;
          }
          if ((!Array.isArray(data.features) || data.features.length === 0) && Array.isArray(catalogHit.features) && catalogHit.features.length > 0) {
            data.features = catalogHit.features;
          }
          if ((!Array.isArray(data.specs) || data.specs.length === 0) && Array.isArray(catalogHit.specs) && catalogHit.specs.length > 0) {
            data.specs = catalogHit.specs;
          }
          const existingThumbs = Array.isArray(data.thumbnails) ? data.thumbnails : [];
          const catThumbs = [
            ...(Array.isArray(catalogHit.images) ? catalogHit.images : []),
            ...(catalogHit.image ? [catalogHit.image] : [])
          ].filter(Boolean);
          if (catThumbs.length > 0) {
            data.thumbnails = [...new Set([...existingThumbs, ...catThumbs])].slice(0, 8);
          }
          if (catalogHit.rating != null && data.rating == null) data.rating = catalogHit.rating;
          if (catalogHit.reviews != null && data.reviewsCount == null) data.reviewsCount = catalogHit.reviews;
          if (catalogHit.category && !data.category) data.category = catalogHit.category;
        }

        if (Array.isArray(data.thumbnails)) {
          data.thumbnails = [...new Set(data.thumbnails.map(normalizePhotoUrl).filter(Boolean))];
        }
        // Enforce platform-to-category eligibility & honest relevant-platform coverage on every detail response
        if (Array.isArray(data.stores)) {
          const detailContext = {
            name: data.title || cleanTitle,
            brand: data.brand || options.brand || '',
            category: data.category || ''
          };
          data.stores = filterOffersByPlatformEligibility(
            data.stores.filter(s => eligibleDetailOffer(detailContext.name, s)), detailContext,
            { allowEmptyFallback: false });
          Object.assign(data, summarizeOffers(data.stores));
          const detailCoverage = getPlatformCoverageSummary(data.stores, detailContext);
          data.category = detailCoverage.category;
          data.categoryLabel = detailCoverage.categoryLabel;
          data.totalPlatforms = detailCoverage.total;
          data.comparedCount = data.stores.length;
          data.top12Coverage = {
            matchedCount: detailCoverage.matchedCount,
            total: detailCoverage.total,
            matchedIds: detailCoverage.matchedIds,
            missingIds: detailCoverage.missingIds
          };
          data.comparedPlatformsNote = `Compared across ${detailCoverage.matchedCount} of ${detailCoverage.total} relevant platforms (${data.stores.length} store${data.stores.length === 1 ? '' : 's'} total)`;
        }

        // Record prices & index verified eligible store offers in catalog
        if (Array.isArray(data.stores) && data.stores.length > 0) {
          const thumb = Array.isArray(data.thumbnails) && data.thumbnails[0] ? data.thumbnails[0] : (options.image || null);
          upsertCatalogProducts(
            data.stores
              .filter(s => s && !s.fromCard && s.platformId && (s.buyUrl || (s.price && Number.isFinite(s.price))))
              .map(s => ({
                id: `${productId}-${s.platformId}`,
                productId,
                pageToken: options.pageToken || null,
                name: s.title || s.name || data.title,
                brand: data.brand,
                image: thumb,
                images: Array.isArray(data.thumbnails) ? data.thumbnails : undefined,
                mrp: data.mrp ?? undefined,
                description: data.description || undefined,
                features: Array.isArray(data.features) ? data.features : undefined,
                specs: Array.isArray(data.specs) ? data.specs : undefined,
                price: s.price,
                store: s.store,
                platformId: s.platformId,
                buyUrl: s.buyUrl,
                rating: s.rating ?? data.rating,
                reviews: s.reviews ?? data.reviewsCount,
                delivery: s.delivery,
                inStock: s.inStock
              })),
            'detail'
          );
          recordPrices(
            data.stores
              .filter(s => !s.fromCard && s.buyUrl && s.inStock !== false && s.price && Number.isFinite(s.price))
              .map(s => ({
                productId,
                name: s.title || s.name || data.title,
                store: s.store,
                price: s.price,
                currency: 'INR'
              }))
          ).catch(() => {});
        }

        // Only cache detail responses that actually resolved stores
        if (data.stores && data.stores.length > 0) {
          detailCache.set(detailCacheKey, { data, time: Date.now() });
        }
        return data;
      })().finally(() => {
        inFlightDetails.delete(detailCacheKey);
      });
      inFlightDetails.set(detailCacheKey, work);
    }
    return work;
  };

  // Stale-While-Revalidate: return cached detail immediately while refreshing in background
  if (isStaleUsable) {
    startDetailRefresh().catch(() => {});
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=600');
    return res.json({ ...cached.data, cached: true, stale: true });
  }

  try {
    const data = await startDetailRefresh();
    res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=600');
    res.json({ ...data, cached: false });
  } catch (err) {
    console.error('Product detail error:', err.message);
    if (cached && Date.now() - cached.time < STALE_FALLBACK_MAX_MS) {
      return res.json({ ...cached.data, cached: true, stale: true });
    }
    res.status(502).json({ error: 'Could not load product details. Please try again later.' });
  }
});

/**
 * GET /api/products/compare
 * Supports both:
 *  - ?q=...&price=...&platformId=...  (fast read-only catalog comparison for inline extension badge)
 *  - ?productId=...                   (live offer comparison by product ID)
 */
router.get('/compare', detailRateLimiter, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 200);
  if (q) {
    const price = req.query.price != null ? Number(req.query.price) : null;
    const platformId = String(req.query.platformId || '').trim().slice(0, 40);
    res.setHeader('Cache-Control', 'public, max-age=60');
    return res.json(compareProductAgainstCatalog({ query: q, price, platformId }));
  }

  const productId = String(req.query.productId || '').trim().slice(0, 160);
  if (!productId) {
    return res.status(400).json({ error: 'Product ID or query q required.' });
  }

  try {
    const data = await getProductOffers(productId);
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Could not compare offers.' });
  }
});

function mergePlatformWithCatalog(platformId, q, liveProducts) {
  const cat = getCatalogByPlatform(platformId, q, 80);
  const catProducts = Array.isArray(cat.products) ? cat.products : [];
  if (catProducts.length === 0) {
    return { products: liveProducts, fromCatalog: false, catalogMergedCount: 0, lastUpdatedAt: null };
  }
  if (liveProducts.length === 0) {
    return { products: catProducts, fromCatalog: true, catalogMergedCount: catProducts.length, lastUpdatedAt: cat.lastUpdatedAt };
  }
  const merged = deduplicateProducts([...liveProducts, ...catProducts])
    .filter(p => String(p.platformId || '').toLowerCase() === platformId);
  return {
    products: merged,
    fromCatalog: false,
    catalogMergedCount: Math.max(0, merged.length - liveProducts.length),
    lastUpdatedAt: cat.lastUpdatedAt
  };
}

/**
 * GET /api/products/platform/:platformId
 * Returns real, verified products strictly from one of the Top 12 Indian platforms.
 * Merges live results with extension-synced catalog listings so synced items always appear.
 * Supports optional ?q=<term> for searching inside that platform.
 */
router.get('/platform/:platformId', searchRateLimiter, async (req, res) => {
  const rawId = String(req.params.platformId || '').toLowerCase().trim();
  const platform = TOP_PLATFORMS.find(p => p.id === rawId);
  if (!platform) {
    return res.status(404).json({ ok: false, error: 'Unknown retailer platform.' });
  }

  const q = String(req.query.q || '').trim().slice(0, 140);
  const cacheKey = `${platform.id}::${q.toLowerCase()}`;
  const cached = platformCache.get(cacheKey);
  if (cached && Date.now() - cached.time < ttlSeconds() * 1000) {
    const merged = mergePlatformWithCatalog(platform.id, q, cached.data.products || []);
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
    return res.json({
      ...cached.data,
      products: merged.products,
      count: merged.products.length,
      catalogMergedCount: merged.catalogMergedCount,
      cached: true,
      updatedAt: new Date(cached.time).toISOString()
    });
  }

  try {
    let work = inFlightPlatform.get(cacheKey);
    if (!work) {
      work = (async () => {
        const result = await searchPlatformProducts(platform.id, q);
        const products = (Array.isArray(result.products) ? result.products : [])
          .filter(p => p && p.inStock !== false && !p.outOfStock && !conflictsWithListing(p.name, p.buyUrl));
        const responseData = {
          ok: true,
          platform: {
            id: platform.id,
            name: platform.name,
            domain: platform.domain,
            category: platform.category,
            badgeColor: platform.badgeColor
          },
          query: q,
          currency: 'INR',
          products,
          count: products.length
        };

        if (products.length > 0) {
          platformCache.set(cacheKey, { data: responseData, time: Date.now() });
          upsertCatalogProducts(products, 'platform');
          recordPrices(products.filter(p => p.price && Number.isFinite(p.price))).catch(() => {});
        }
        return responseData;
      })().finally(() => {
        inFlightPlatform.delete(cacheKey);
      });
      inFlightPlatform.set(cacheKey, work);
    }

    const responseData = await work;
    const merged = mergePlatformWithCatalog(platform.id, q, responseData.products || []);
    res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
    res.json({
      ...responseData,
      products: merged.products,
      count: merged.products.length,
      fromCatalog: merged.fromCatalog,
      catalogMergedCount: merged.catalogMergedCount,
      cached: merged.fromCatalog,
      updatedAt: merged.fromCatalog
        ? (merged.lastUpdatedAt || new Date().toISOString())
        : new Date().toISOString()
    });
  } catch (err) {
    console.error(`Platform products error (${platform.id}):`, err.message);
    if (cached && Date.now() - cached.time < STALE_FALLBACK_MAX_MS) {
      return res.json({ ...cached.data, cached: true, stale: true, updatedAt: new Date(cached.time).toISOString() });
    }
    const cat = getCatalogByPlatform(platform.id, q, 80);
    if (cat.products.length > 0) {
      return res.json({
        ok: true,
        platform: {
          id: platform.id,
          name: platform.name,
          domain: platform.domain,
          category: platform.category,
          badgeColor: platform.badgeColor
        },
        query: q,
        currency: 'INR',
        products: cat.products,
        count: cat.products.length,
        fromCatalog: true,
        cached: true,
        updatedAt: cat.lastUpdatedAt || new Date().toISOString()
      });
    }
    res.status(502).json({ ok: false, error: `Could not load products from ${platform.name} right now. Please try again shortly.` });
  }
});

/**
 * GET /api/products/deals
 * Real cross-store matched deals and observed price drops across the verified catalog.
 */
router.get('/deals', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
  res.json(getCrossStoreDealsPayload());
});

/**
 * GET /api/products/catalog/stats
 * Public summary of verified indexed product counts per Top 12 platform.
 */
router.get('/catalog/stats', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=120, stale-while-revalidate=300');
  res.json({ ok: true, ...getCatalogStats() });
});

/**
 * POST /api/products/catalog/ingest
 * Token-authenticated ingestion endpoint for future affiliate feed workers or
 * companion browser extensions syncing real verified product pages.
 * Requires CATALOG_INGEST_TOKEN (>= 16 chars) configured in server environment.
 */
router.post('/catalog/ingest', ingestRateLimiter, async (req, res) => {
  const auth = verifyIngestToken(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  const items = Array.isArray(req.body?.products) ? req.body.products.slice(0, 100) : [];
  if (items.length === 0) {
    return res.status(400).json({ ok: false, error: 'Provide a non-empty products array (max 100).' });
  }
  const source = String(req.body?.source || 'ingest').trim().slice(0, 40);
  const upsertResult = upsertCatalogProductsDetailed(items, source);
  const accepted = upsertResult.accepted;
  const priced = items.map(p => normalizeCatalogEntry(p, source))
    .filter(p => p && p.inStock !== false && p.price > 0);

  let pricePointsRecorded = 0;
  let alertsTriggered = 0;
  if (priced.length > 0) {
    try {
      pricePointsRecorded = await recordPrices(priced);
      if (pricePointsRecorded > 0) {
        scheduleTrendingRefresh();
      }
    } catch {}
    try {
      const alertRes = await checkObservedPricesAgainstAlerts(priced);
      alertsTriggered = alertRes.sentCount || 0;
    } catch {}
  }

  res.json({
    ok: true,
    received: items.length,
    accepted,
    added: upsertResult.added,
    updated: upsertResult.updated,
    totalProducts: upsertResult.totalProducts,
    pricePointsRecorded,
    alertsTriggered
  });
});

/**
 * GET /api/products/catalog/export
 * Token-authenticated full backup download of verified catalog listings.
 */
router.get('/catalog/export', ingestRateLimiter, (req, res) => {
  const auth = verifyIngestToken(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  const products = exportCatalogEntries();
  const exportedAt = new Date().toISOString();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="haggle-catalog-backup.json"');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, exportedAt, count: products.length, products });
});

/**
 * POST /api/products/catalog/restore
 * Token-authenticated merge-restore of a catalog JSON backup (up to 4MB).
 * Never overwrites fresher local prices/timestamps.
 */
router.post('/catalog/restore', ingestRateLimiter, express.json({ limit: '4mb' }), async (req, res) => {
  const auth = verifyIngestToken(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  const raw = req.body;
  const items = Array.isArray(raw) ? raw : (Array.isArray(raw?.products) ? raw.products : []);
  if (items.length === 0) {
    return res.status(400).json({ ok: false, error: 'Provide a non-empty products array or backup file.' });
  }
  const result = restoreCatalogEntries(items, 'restore');
  // Backup rows are historical snapshots, never new observations.
  res.json({ ok: true, ...result, pricePointsRecorded: 0 });
});

/**
 * GET /api/products/catalog/refresh-queue
 * Token-authenticated anonymized queue of stale product URLs & search queries
 * prioritized by active alerts -> wishlists -> stale catalog -> trending keywords.
 */
router.get('/catalog/refresh-queue', ingestRateLimiter, (req, res) => {
  const auth = verifyIngestToken(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  const limit = Number(req.query.limit) || 15;
  const mode = String(req.query.mode || 'all').toLowerCase();
  const interleave = req.query.interleave === 'true' || req.query.interleave === '1';
  const diversify = req.query.diversify === 'true' || req.query.diversify === '1';
  const rawExclude = String(req.query.exclude || '').slice(0, 3000);
  const excludeKeys = rawExclude
    ? rawExclude.split(',').map(s => s.trim().toLowerCase().slice(0, 80)).filter(Boolean).slice(0, 80)
    : [];
  const staleHours = Number(req.query.staleHours);
  const staleAfterMs = Number.isFinite(staleHours) && staleHours > 0
    ? staleHours * 60 * 60 * 1000
    : undefined;

  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, ...buildRefreshQueue({ limit, mode, interleave, diversify, excludeKeys, staleAfterMs }) });
});

/**
 * POST /api/products/catalog/refresh-run
 * Token-authenticated bounded server-side refresh sweep (used by cron/GitHub Actions).
 */
router.post('/catalog/refresh-run', refreshRunRateLimiter, async (req, res) => {
  const auth = verifyIngestToken(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  const maxQueries = Number(req.body?.maxQueries) || 4;
  const force = Boolean(req.body?.force);
  const result = await runScheduledRefresh({ maxQueries, force });
  if (!result.ok) {
    return res.status(result.busy ? 409 : 500).json(result);
  }
  res.json(result);
});

/**
 * GET /api/products/catalog/refresh-status
 * Token-authenticated status of the auto-refresh engine and queue counts.
 */
router.get('/catalog/refresh-status', ingestRateLimiter, (req, res) => {
  const auth = verifyIngestToken(req);
  if (!auth.ok) {
    return res.status(auth.status).json({ ok: false, error: auth.error });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, ...getRefreshStatus() });
});

export default router;
