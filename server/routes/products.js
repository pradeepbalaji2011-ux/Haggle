/**
 * server/routes/products.js — Shopping Search, Detail & Featured APIs
 *
 * Implements:
 * 1. Search with strict relevance filtering (server/relevance.js) and deduplication (server/dedupe.js).
 * 2. Multi-hour cached featured products (server/featured.js) for home page rotation.
 * 3. Full product detail with Top 12 platform comparison and price history.
 */

import { Router } from 'express';
import { searchShopping, getProductOffers, getProductDetail } from '../providers/hybrid.js';
import { filterRelevantProducts } from '../relevance.js';
import { deduplicateProducts } from '../dedupe.js';
import { getFeaturedProducts } from '../featured.js';
import { recordPrices } from '../db.js';

const router = Router();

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
const ttlSeconds = () => Math.max(30, Number(process.env.CACHE_TTL_SECONDS || 300));

// Prune expired cache entries every 10 minutes (unref prevents blocking process exit)
const cacheCleanupTimer = setInterval(() => {
  const ttlMs = ttlSeconds() * 1000;
  searchCache.prune(ttlMs);
  detailCache.prune(ttlMs);
}, 10 * 60 * 1000);
if (cacheCleanupTimer.unref) cacheCleanupTimer.unref();

/**
 * GET /api/products/featured & GET /api/featured
 * Returns real cached search results from popular searches for home page shuffle
 */
router.get(['/featured', '/api/featured'], async (_req, res) => {
  try {
    const data = await getFeaturedProducts();
    res.json(data);
  } catch (err) {
    console.error('Featured products error:', err.message);
    res.status(500).json({ error: 'Could not load featured products' });
  }
});

/**
 * GET /api/products/search
 * Queries shopping provider, filters accessories/models, validates URLs, and merges duplicates
 */
router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 160);
  if (!q) return res.status(400).json({ error: 'Enter a product name to search.' });

  const key = q.toLowerCase();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.time < ttlSeconds() * 1000) {
    return res.json({ ...cached.data, cached: true, updatedAt: new Date(cached.time).toISOString() });
  }

  try {
    const rawData = await searchShopping(q);
    const rawProducts = rawData.products || [];

    // 1. Filter for query relevance (accessories & model modifiers)
    const relevantProducts = filterRelevantProducts(rawProducts, q);

    // 2. Deduplicate and merge listings of the same product
    const finalProducts = deduplicateProducts(relevantProducts);

    const responseData = {
      query: q,
      currency: 'INR',
      products: finalProducts,
      count: finalProducts.length,
      provider: rawData.provider || 'Live Scraper (Amazon + Flipkart + AJIO + JioMart + IndiaMART + Shopsy + Myntra + Nykaa + Meesho + Tata CLiQ + FirstCry + Snapdeal)'
    };

    // Only cache successful searches with products found so temporary glitches/empty results don't stick
    if (finalProducts.length > 0) {
      searchCache.set(key, { data: responseData, time: Date.now() });
      recordPrices(finalProducts).catch(() => {});
    } else {
      return res.json({ query: q, products: [], count: 0, message: 'Live prices are temporarily unavailable, please try again shortly.', cached: false, updatedAt: new Date().toISOString() });
    }

    res.json({ ...responseData, cached: false, updatedAt: new Date().toISOString() });
  } catch (err) {
    console.error('Product search error:', err.message);

    const userMessage = err.publicMessage
      || 'Product search is temporarily unavailable (scraper blocked or network error). Please try again shortly.';

    res.status(502).json({ error: userMessage });
  }
});

/**
 * GET /api/products/detail
 * Product detail page data: stores, price table, price history, specs
 */
router.get('/detail', async (req, res) => {
  const productId = String(req.query.productId || '').trim().slice(0, 160);
  if (!productId) {
    return res.status(400).json({ error: 'A valid product ID is required.' });
  }

  const cleanTitle = String(req.query.title || '').trim().slice(0, 240);
  const detailCacheKey = `${productId}::${cleanTitle.toLowerCase()}`;
  const cached = detailCache.get(detailCacheKey);
  if (cached && Date.now() - cached.time < ttlSeconds() * 1000) {
    return res.json({ ...cached.data, cached: true });
  }

  try {
    const rawBuyUrl = typeof req.query.buyUrl === 'string' ? req.query.buyUrl.trim().slice(0, 2048) : '';
    const cleanBuyUrl = /^https?:\/\//i.test(rawBuyUrl) ? rawBuyUrl : '';
    const rawImage = typeof req.query.image === 'string' ? req.query.image.trim().slice(0, 2048) : '';
    const cleanImage = /^https?:\/\//i.test(rawImage) ? rawImage : '';

    const data = await getProductDetail(productId, {
      title: cleanTitle,
      image: cleanImage,
      rating: req.query.rating,
      reviews: req.query.reviews,
      price: req.query.price,
      store: String(req.query.store || '').trim().slice(0, 80),
      buyUrl: cleanBuyUrl,
      brand: String(req.query.brand || '').trim().slice(0, 80),
      delivery: String(req.query.delivery || '').trim().slice(0, 120),
      pageToken: String(req.query.pageToken || '').trim().slice(0, 512)
    });

    // Record prices in background
    if (Array.isArray(data.stores) && data.stores.length > 0) {
      recordPrices(data.stores.map(s => ({
        productId,
        name: data.title,
        store: s.store,
        price: s.price,
        currency: 'INR'
      }))).catch(() => {});
    }

    // Only cache detail responses that actually resolved stores
    if (data.stores && data.stores.length > 0) {
      detailCache.set(detailCacheKey, { data, time: Date.now() });
    }
    res.json({ ...data, cached: false });
  } catch (err) {
    console.error('Product detail error:', err.message);
    res.status(502).json({ error: 'Could not load product details. Please try again later.' });
  }
});

/**
 * GET /api/products/compare
 */
router.get('/compare', async (req, res) => {
  const productId = String(req.query.productId || '').trim();
  if (!productId) {
    return res.status(400).json({ error: 'Product ID required.' });
  }

  try {
    const data = await getProductOffers(productId);
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: 'Could not compare offers.' });
  }
});

export default router;
