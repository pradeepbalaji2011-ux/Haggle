/**
 * server/chatbot/catalog-lookup.js
 * Fast local product lookup across Haggle's verified catalog (server/catalog.js)
 * AND recorded price history (price_history.json).
 * Strictly real data — never invents products, prices, ratings, or specs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from '../data-dir.js';
import {
  exportCatalogEntries,
  findCatalogEntry,
  getCatalogByPlatform,
  getCatalogStats,
  searchCatalog
} from '../catalog.js';
import { TOP_PLATFORMS } from '../platforms.js';
import { classifyProductCategory, getCategoryLabel } from '../category.js';
import { filterRelevantProducts } from '../relevance.js';

const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const priceHistoryPath = path.join(DATA_DIR, 'price_history.json');

const STOP_WORDS = new Set([
  'what', 'whats', 'is', 'are', 'the', 'price', 'prices', 'of', 'today', 'now', 'current',
  'how', 'much', 'does', 'cost', 'rate', 'rates', 'tell', 'me', 'check', 'show', 'give',
  'best', 'deal', 'deals', 'for', 'in', 'india', 'on', 'at', 'a', 'an', 'and', 'or', 'to',
  'can', 'you', 'please', 'any', 'list', 'find', 'search', 'all', 'products', 'product',
  'items', 'item', 'with', 'about', 'specs', 'specifications', 'details', 'detail', 'feature',
  'features', 'compare', 'cheapest', 'lowest', 'under', 'below', 'above', 'over', 'from',
  'available', 'store', 'stores', 'site', 'sites', 'platform', 'platforms', 'has', 'have',
  'its', 'this', 'that', 'battery', 'ram', 'storage', 'display', 'screen', 'camera', 'color',
  'colour', 'material', 'fabric', 'size', 'processor', 'cpu', 'chip', 'os', 'rating', 'reviews',
  'review', 'discount', 'mrp', 'warranty', 'delivery', 'brand', 'weight', 'connectivity', '5g', '4g'
]);

const QUERY_SYNONYMS = {
  mobile: ['smartphone', 'phone', '5g', '4g'],
  mobiles: ['smartphone', 'phone', '5g', '4g'],
  phone: ['smartphone', 'mobile', '5g', '4g'],
  phones: ['smartphone', 'mobile', '5g', '4g'],
  smartphone: ['phone', 'mobile'],
  laptop: ['notebook', 'ultrabook', 'macbook', 'aspire', 'ideapad', 'pavilion', 'vivobook'],
  laptops: ['notebook', 'ultrabook', 'macbook'],
  earbuds: ['tws', 'airdopes', 'earphone', 'bluetooth', 'buds', 'headphone'],
  earphone: ['earbuds', 'tws', 'headphone'],
  earphones: ['earbuds', 'tws', 'headphones'],
  headphones: ['headphone', 'earbuds', 'headset', 'wireless'],
  shoe: ['shoes', 'sneaker', 'sneakers', 'footwear', 'running', 'trainer'],
  shoes: ['shoe', 'sneakers', 'sneaker', 'footwear', 'running'],
  sneakers: ['shoes', 'shoe', 'sneaker'],
  tv: ['television', 'smart tv', 'led', 'oled', 'qled'],
  fridge: ['refrigerator'],
  refrigerator: ['fridge'],
  ac: ['air conditioner'],
  stroller: ['pram', 'buggy', 'baby'],
  pram: ['stroller', 'baby'],
  watch: ['smartwatch', 'analog', 'digital watch'],
  tshirt: ['t-shirt', 'tee'],
  shirt: ['t-shirt', 'kurta', 'top'],
  kurta: ['kurti', 'ethnic'],
  saree: ['sari'],
  bag: ['backpack', 'handbag', 'tote']
};

function readPriceHistory() {
  try {
    const raw = fs.readFileSync(priceHistoryPath, 'utf8');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function resolvePlatformId(rawStore = '') {
  const s = String(rawStore || '').toLowerCase().trim();
  if (!s) return '';
  for (const p of TOP_PLATFORMS) {
    if (p.id === s || p.name.toLowerCase() === s) return p.id;
    if (Array.isArray(p.aliases) && p.aliases.some(a => s === a.toLowerCase() || s.includes(a.toLowerCase()))) {
      return p.id;
    }
  }
  return '';
}

function normalizeCatalogProduct(entry, siblingOffers = []) {
  if (!entry) return null;
  const price = Number(entry.price || 0);
  if (!Number.isFinite(price) || price <= 0) return null;
  const storeName = entry.store || 'Verified Store';
  const baseOffer = {
    store: storeName,
    platformId: entry.platformId || resolvePlatformId(storeName),
    price,
    originalPrice: Number(entry.originalPrice) > price ? Number(entry.originalPrice) : null,
    discountPercent: Number(entry.discountPercent) > 0 ? Number(entry.discountPercent) : null,
    buyUrl: entry.buyUrl || '',
    rating: Number(entry.rating) > 0 ? Number(entry.rating) : null,
    reviews: Number(entry.reviews) > 0 ? Number(entry.reviews) : null,
    delivery: entry.delivery || null,
    inStock: entry.inStock !== false
  };

  const seenStores = new Set([storeName.toLowerCase()]);
  const stores = [baseOffer];
  for (const sib of siblingOffers) {
    if (!sib || !sib.store) continue;
    const key = String(sib.store).toLowerCase();
    if (seenStores.has(key)) continue;
    const sPrice = Number(sib.price || 0);
    if (!Number.isFinite(sPrice) || sPrice <= 0) continue;
    seenStores.add(key);
    stores.push({
      store: sib.store,
      platformId: sib.platformId || resolvePlatformId(sib.store),
      price: sPrice,
      originalPrice: Number(sib.originalPrice) > sPrice ? Number(sib.originalPrice) : null,
      discountPercent: Number(sib.discountPercent) > 0 ? Number(sib.discountPercent) : null,
      buyUrl: sib.buyUrl || '',
      rating: Number(sib.rating) > 0 ? Number(sib.rating) : null,
      reviews: Number(sib.reviews) > 0 ? Number(sib.reviews) : null,
      delivery: sib.delivery || null,
      inStock: sib.inStock !== false
    });
  }
  stores.sort((a, b) => a.price - b.price);

  const lowest = stores[0];
  const highest = stores[stores.length - 1];

  return {
    id: entry.productId || entry.id || '',
    productId: entry.productId || entry.id || '',
    name: entry.name || '',
    title: entry.name || '',
    brand: entry.brand && entry.brand !== 'Other / Unknown' ? entry.brand : '',
    category: getCategoryLabel(classifyProductCategory(entry)),
    image: entry.image || '',
    price: lowest.price,
    lowestPrice: lowest.price,
    highestPrice: highest.price,
    originalPrice: entry.originalPrice && Number(entry.originalPrice) > lowest.price ? Number(entry.originalPrice) : null,
    discountPercent: entry.discountPercent && Number(entry.discountPercent) > 0 ? Number(entry.discountPercent) : null,
    store: lowest.store,
    platformId: lowest.platformId,
    buyUrl: lowest.buyUrl || entry.buyUrl || '',
    rating: Number(entry.rating) > 0 ? Number(entry.rating) : null,
    reviews: Number(entry.reviews) > 0 ? Number(entry.reviews) : null,
    delivery: entry.delivery || null,
    specs: Array.isArray(entry.specs) ? entry.specs : [],
    description: entry.description || '',
    inStock: entry.inStock !== false,
    storeCount: stores.length,
    stores,
    lastSeenAt: entry.lastSeenAt || entry.updatedAt || null,
    source: 'verified_catalog'
  };
}

function getCoreTokens(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2 && !STOP_WORDS.has(w));
}

/**
 * Exact lookup by productId or buyUrl from Haggle's verified catalog.
 */
export function getCatalogProductById(productId = '', buyUrl = '') {
  if (!productId && !buyUrl) return null;
  try {
    const entry = findCatalogEntry({ productId, buyUrl });
    if (!entry) return null;
    const siblingTokens = getCoreTokens(entry.name).slice(0, 4).join(' ');
    const siblingRes = siblingTokens ? searchCatalog(siblingTokens, 10) : [];
    const siblings = Array.isArray(siblingRes) ? siblingRes : (siblingRes?.products || []);
    const matchedSiblings = siblings.filter(s => {
      if ((s.productId || s.id) === (entry.productId || entry.id)) return false;
      const aTokens = new Set(getCoreTokens(entry.name));
      const bTokens = getCoreTokens(s.name);
      if (bTokens.length === 0) return false;
      const overlap = bTokens.filter(t => aTokens.has(t)).length;
      return overlap / Math.min(aTokens.size || 1, bTokens.length) >= 0.72;
    });
    return normalizeCatalogProduct(entry, matchedSiblings);
  } catch {
    return null;
  }
}

/**
 * Lists top products for a given platformId (with optional budget/sort).
 */
export function lookupPlatformCatalog(platformId, { query = '', budgetMin = null, budgetMax = null, sort = 'featured', limit = 6 } = {}) {
  const pid = resolvePlatformId(platformId);
  if (!pid) return { platform: null, products: [], totalInPlatform: 0 };
  const platform = TOP_PLATFORMS.find(p => p.id === pid) || null;
  try {
    const rawRes = getCatalogByPlatform(pid, query || '', 80);
    const raw = Array.isArray(rawRes) ? rawRes : (rawRes?.products || []);
    let filtered = raw.map(e => normalizeCatalogProduct(e)).filter(Boolean);
    const totalInPlatform = filtered.length;
    if (Number.isFinite(budgetMin) && budgetMin > 0) {
      filtered = filtered.filter(p => p.price >= budgetMin);
    }
    if (Number.isFinite(budgetMax) && budgetMax > 0) {
      filtered = filtered.filter(p => p.price <= budgetMax);
    }
    if (sort === 'price_asc') {
      filtered.sort((a, b) => a.price - b.price);
    } else if (sort === 'price_desc') {
      filtered.sort((a, b) => b.price - a.price);
    } else if (sort === 'discount_desc') {
      filtered.sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0));
    } else if (sort === 'rating_desc') {
      filtered.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    }
    return {
      platform,
      products: filtered.slice(0, limit),
      totalInPlatform
    };
  } catch {
    return { platform, products: [], totalInPlatform: 0 };
  }
}

/**
 * Returns live catalog summary stats including category counts & biggest discounts.
 */
export function getCatalogOverview() {
  try {
    const stats = getCatalogStats();
    const all = exportCatalogEntries().map(e => normalizeCatalogProduct(e)).filter(Boolean);
    const byCategory = {};
    for (const p of all) {
      const cat = p.category || 'Other';
      byCategory[cat] = (byCategory[cat] || 0) + 1;
    }
    const topCategories = Object.entries(byCategory)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count]) => ({ name, count }));
    const topDeals = [...all]
      .filter(p => (p.discountPercent || 0) > 0)
      .sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0))
      .slice(0, 5);
    const lowestPriced = [...all].sort((a, b) => a.price - b.price).slice(0, 5);
    const topRated = [...all].filter(p => (p.rating || 0) >= 4).sort((a, b) => (b.rating || 0) - (a.rating || 0)).slice(0, 5);
    return {
      stats,
      topCategories,
      topDeals,
      lowestPriced,
      topRated
    };
  } catch {
    return { stats: null, topCategories: [], topDeals: [], lowestPriced: [], topRated: [] };
  }
}

/**
 * Searches Haggle's verified catalog (all 453+ real products) AND recorded price history
 * for products matching a natural language query.
 * @param {string} userMessage
 * @param {object} [opts]
 * @returns {Array<object>}
 */
export function searchHaggleCatalog(userMessage, opts = {}) {
  if (!userMessage || typeof userMessage !== 'string') return [];

  const tokens = getCoreTokens(userMessage);
  const limit = Number(opts.limit) > 0 ? Number(opts.limit) : 6;
  const targetPlatform = opts.targetStore ? resolvePlatformId(opts.targetStore) : '';
  const budgetMin = Number.isFinite(Number(opts.budgetMin)) && Number(opts.budgetMin) > 0 ? Number(opts.budgetMin) : null;
  const budgetMax = Number.isFinite(Number(opts.budgetMax)) && Number(opts.budgetMax) > 0 ? Number(opts.budgetMax) : null;

  if (tokens.length === 0 && !targetPlatform && !budgetMax) return [];

  // Expand synonyms for broader recall across real titles
  const expandedSet = new Set(tokens);
  for (const t of tokens) {
    const syns = QUERY_SYNONYMS[t];
    if (syns) syns.forEach(s => expandedSet.add(s));
  }
  const expandedTokens = Array.from(expandedSet);

  const scored = [];
  const seenIds = new Set();

  // 1. Primary: Search Haggle's verified catalog (server/catalog.js)
  try {
    const entriesRes = targetPlatform
      ? getCatalogByPlatform(targetPlatform, '', 200)
      : exportCatalogEntries();
    const entries = Array.isArray(entriesRes) ? entriesRes : (entriesRes?.products || []);

    for (const entry of entries) {
      if (!entry || !entry.name) continue;
      const price = Number(entry.price || 0);
      if (!Number.isFinite(price) || price <= 0) continue;
      if (budgetMin !== null && price < budgetMin) continue;
      if (budgetMax !== null && price > budgetMax) continue;

      const haystack = [
        entry.name,
        entry.brand && entry.brand !== 'Other / Unknown' ? entry.brand : '',
        entry.category || '',
        entry.store || '',
        entry.description || '',
        Array.isArray(entry.specs) ? entry.specs.map(s => `${s?.label || s?.key || ''} ${s?.value || ''}`).join(' ') : ''
      ].join(' ').toLowerCase();

      if (tokens.length === 0) {
        scored.push({
          entry,
          score: 0.6,
          matchedCount: 1,
          exactMatch: false,
          hasDiscount: (Number(entry.discountPercent) || 0) > 0
        });
        continue;
      }

      const exactMatches = tokens.filter(t => haystack.includes(t)).length;
      const synMatches = expandedTokens.filter(t => haystack.includes(t)).length;
      const phraseHit = tokens.length >= 2 && haystack.includes(tokens.join(' '));
      if (exactMatches === 0 && synMatches === 0) continue;

      const score = (exactMatches / tokens.length) * 0.8 + (Math.min(synMatches, tokens.length) / tokens.length) * 0.25 + (phraseHit ? 0.35 : 0);
      scored.push({
        entry,
        score,
        matchedCount: exactMatches,
        exactMatch: exactMatches === tokens.length,
        hasDiscount: (Number(entry.discountPercent) || 0) > 0
      });
    }
  } catch {
    // Fall through to price_history.json
  }

  scored.sort((a, b) => {
    if (a.exactMatch !== b.exactMatch) return a.exactMatch ? -1 : 1;
    if (Math.abs(b.score - a.score) > 0.05) return b.score - a.score;
    if (opts.preferDiscount && a.hasDiscount !== b.hasDiscount) return a.hasDiscount ? -1 : 1;
    if (opts.preferCheapest) return Number(a.entry.price) - Number(b.entry.price);
    return b.matchedCount - a.matchedCount || (Number(b.entry.rating) || 0) - (Number(a.entry.rating) || 0);
  });

  const results = [];
  for (const item of scored) {
    if (tokens.length >= 2 && item.score < 0.4 && !item.exactMatch) continue;
    const idKey = item.entry.productId || item.entry.id || item.entry.name.toLowerCase();
    if (seenIds.has(idKey)) continue;
    seenIds.add(idKey);
    const normalized = normalizeCatalogProduct(item.entry);
    if (normalized) results.push(normalized);
    if (results.length >= limit) break;
  }

  if (results.length > 0) {
    if (tokens.length > 0) {
      const cleaned = filterRelevantProducts(results, userMessage);
      if (cleaned.length > 0) return cleaned.slice(0, limit);
    }
    return results.slice(0, limit);
  }

  // 2. Secondary: Search recorded price_history.json
  if (tokens.length > 0) {
    const history = readPriceHistory();
    const hScored = [];
    const seen = new Set();
    for (const h of history) {
      if (!h.name || seen.has(h.name)) continue;
      if (budgetMax !== null && Number(h.price) > budgetMax) continue;
      if (budgetMin !== null && Number(h.price) < budgetMin) continue;
      const text = h.name.toLowerCase();
      const matched = tokens.filter(t => text.includes(t));
      if (matched.length > 0) {
        seen.add(h.name);
        const score = matched.length / tokens.length;
        hScored.push({
          product: normalizeCatalogProduct({
            productId: h.product_id || h.product_key || '',
            name: h.name,
            store: h.store || 'Verified Store',
            price: h.price,
            buyUrl: h.buy_url || '',
            platformId: h.platform_id || ''
          }),
          score,
          matchedCount: matched.length
        });
      }
    }
    hScored.sort((a, b) => b.score - a.score || b.matchedCount - a.matchedCount);
    return hScored
      .filter(r => r.product && r.score >= 0.45)
      .slice(0, limit)
      .map(r => r.product);
  }

  return [];
}

/**
 * Formats matched products as context for Ollama LLM
 */
export function formatProductContext(products) {
  if (!Array.isArray(products) || products.length === 0) return '';

  let ctx = `\nRELEVANT HAGGLE PRODUCT DATA (REAL VERIFIED PRICES IN INDIA):\n`;
  for (const p of products) {
    const priceStr = (p.lowestPrice || p.price)?.toLocaleString('en-IN');
    ctx += `- Product: ${p.name}\n`;
    ctx += `  Current Lowest Price: ₹${priceStr}\n`;
    if (Array.isArray(p.stores) && p.stores.length > 0) {
      ctx += `  Store Offers:\n`;
      p.stores.forEach(s => {
        const sPrice = s.price ? `₹${Number(s.price).toLocaleString('en-IN')}` : 'Check store';
        const rating = s.rating ? ` (${s.rating}★)` : '';
        ctx += `    * ${s.store}: ${sPrice}${rating}\n`;
      });
    }
    ctx += `  Compare Page Link: #/search/${encodeURIComponent(p.name.split(' ').slice(0, 3).join(' '))}\n`;
  }
  return ctx;
}

/**
 * Formats a direct user-friendly reply for intent-matcher
 */
export function formatProductReply(p) {
  if (!p) return null;
  const lowest = (p.lowestPrice || p.price)?.toLocaleString('en-IN');
  let text = `The lowest observed price for **${p.name}** is **₹${lowest}**.\n\n`;

  if (Array.isArray(p.stores) && p.stores.length > 0) {
    text += `Verified store offers:\n`;
    p.stores.forEach(s => {
      const sPrice = s.price ? `₹${Number(s.price).toLocaleString('en-IN')}` : 'Check store';
      const rating = s.rating ? ` (${s.rating}★)` : '';
      const delivery = s.delivery ? ` · ${s.delivery}` : '';
      text += `• **${s.store}**: ${sPrice}${rating}${delivery}\n`;
    });
    text += `\n`;
  }

  const searchTag = p.name.split(' ').slice(0, 3).join(' ');
  text += `Search **${searchTag}** on Haggle to view full specs, price history, and direct retailer links.`;
  return text;
}
