/**
 * server/chatbot/catalog-lookup.js
 * Fast local product lookup across Haggle's verified catalog (server/catalog.js)
 * Historical records are used only for timelines, never as current offers.
 * Strictly real data — never invents products, prices, ratings, or specs.
 */

import {
  exportCatalogEntries,
  findCatalogEntry,
  getCatalogByPlatform,
  getCatalogStats
} from '../catalog.js';
import { TOP_PLATFORMS } from '../platforms.js';
import { classifyProductCategory, getCategoryLabel } from '../category.js';
import { isProductAccessory, queryHasAccessory, extractModifiers } from '../relevance.js';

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
  const mrp = Number(entry.originalPrice || entry.mrp);
  if (!Number.isFinite(price) || price <= 0) return null;
  const storeName = entry.store || 'Verified Store';
  const baseOffer = {
    store: storeName,
    platformId: entry.platformId || resolvePlatformId(storeName),
    price,
    originalPrice: mrp > price ? mrp : null,
    discountPercent: mrp > price ? Math.round((mrp - price) * 100 / mrp) : null,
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
    originalPrice: lowest.originalPrice,
    discountPercent: lowest.discountPercent,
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
    lastSeenAt: entry.lastSeenAt || entry.lastUpdatedAt || entry.updatedAt || null,
    source: 'verified_catalog'
  };
}

/**
 * Exact lookup by productId or buyUrl from Haggle's verified catalog.
 */
export function getCatalogProductById(productId = '', buyUrl = '') {
  if (!productId && !buyUrl) return null;
  try {
    const entry = findCatalogEntry({ productId, buyUrl });
    if (!entry || entry.inStock === false) return null;
    const matches = exportCatalogEntries().filter(e => e.inStock !== false && identity(e) === identity(entry) && e.price > 0)
      .sort((a,b) => a.price - b.price);
    return normalizeCatalogProduct(matches[0] || entry, matches.slice(1));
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
    let filtered = raw.filter(e => e.inStock !== false).map(e => normalizeCatalogProduct(e)).filter(Boolean);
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
    const all = exportCatalogEntries().filter(e => e.inStock !== false).map(e => normalizeCatalogProduct(e)).filter(Boolean);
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

function words(value) {
  return String(value || '').toLowerCase().replace(/['’]/g, '').replace(/(\d)\s+(gb|tb|ml|kg|mah|inch|hz|mp)\b/g, '$1$2')
    .replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/);
}

function termsFor(query) {
  return words(query).filter(t => t && (!STOP_WORDS.has(t) || /^(5g|4g|camera|battery|ram|storage|screen|display|processor)$/.test(t)));
}

const aliases = {
  smartphone: ['smartphones','mobiles','mobile','phones','phone','iphone','5g','4g','lte'],
  laptop: ['laptops','notebook','ultrabook','macbook','ideapad','vivobook'],
  earbuds: ['earphones','tws','airdopes','buds','earbud','earphone'],
  shoe: ['shoes','sneakers','sneaker','footwear','trainer'],
  tv: ['tvs','television'], fridge: ['refrigerator','refrigerators'], stroller: ['pram'],
  kurta: ['kurti'], saree: ['sari'], bag: ['backpack','handbag','tote']
};
const synonyms = new Map();
for (const [key, list] of Object.entries(aliases)) {
  for (const t of [key, ...list]) {
    if (!['5g','4g','lte','iphone','macbook','airdopes','ideapad','vivobook'].includes(t)) synonyms.set(t, [key, ...list]);
  }
}

// Apply the same constraints to catalogue, cached and live offers. Never use
// unfiltered fallback results when the requested model or budget is missing.
export function matchesRequest(entry, query, opts = {}) {
  const price = Number(entry.price);
  if (!entry.name || !(price > 0) || !Number.isFinite(price) || entry.inStock === false || entry.outOfStock) return false;
  if ((opts.budgetMin != null && price < opts.budgetMin) || (opts.budgetMax != null && price > opts.budgetMax)) return false;
  const stores = opts.stores?.length ? opts.stores : opts.targetStore ? [opts.targetStore] : [];
  if (stores.length && !stores.some(s => (resolvePlatformId(s) || s.toLowerCase()) === (entry.platformId || resolvePlatformId(entry.store) || entry.store?.toLowerCase()))) return false;
  const terms = termsFor(query);
  if (!terms.length) return false;
  const title = words(entry.name);
  const tokens = new Set([...title, ...words(entry.brand)]);
  const q = terms.join(' ');
  if (!queryHasAccessory(q) && !/\b(bag|backpack|bagpack|sleeve|cover|protector)\b/.test(q)) {
    if (/\b(phones?|mobiles?|smartphones?|iphone|narzo|redmi)\b/.test(q)
        && classifyProductCategory(entry) !== 'smartphones') return false;
    if (/\b(laptops?|macbook|notebook)\b/.test(q) &&
        (classifyProductCategory(entry) !== 'laptops' ||
        /\b(bag|backpack|bagpack|protective|protection|sleeve|case|cover|protector|for macbook)\b/i.test(entry.name))) return false;
  }
  if (isProductAccessory(entry.name) && !queryHasAccessory(q) && /\b(phone|phones|mobile|smartphone|iphone|galaxy|pixel|redmi|narzo|laptop|tablet|ipad|macbook|watch|tv)\b/.test(q)) return false;
  if (/\d/.test(q.replace(/\b(?:[45]g|\d+(?:gb|tb|inch|mah))\b/g,'')) && !queryHasAccessory(q)) {
    const requested = extractModifiers(q);
    if (extractModifiers(entry.name.split('|')[0]).some(mod => !requested.includes(mod))) return false;
  }
  return terms.every(t => tokens.has(t) || synonyms.get(t)?.some(word => tokens.has(word))
    || (t.length > 3 && t.endsWith('s') && tokens.has(t.slice(0, -1)))
    || (t === 'smart' && terms.includes('tv') && tokens.has('smarttv')));
}

function identity(entry) {
  // Never merge colour, storage, multipack or size variants on fuzzy overlap.
  return words(entry.name).join(' ');
}

export function searchHaggleCatalog(query, opts = {}) {
  if (!query || typeof query !== 'string') return [];
  const entries = exportCatalogEntries().filter(e => matchesRequest(e, query, opts));
  const grouped = new Map();
  for (const e of entries) {
    const key = identity(e);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(e);
  }
  const results = [];
  for (const group of grouped.values()) {
    group.sort((a,b) => a.price - b.price);
    results.push(normalizeCatalogProduct(group[0], group.slice(1)));
  }
  const needle = termsFor(query).join(' ');
  results.sort((a,b) => {
    if (opts.preferNetwork) {
      const network = opts.preferNetwork.toLowerCase();
      const diff = Number(words(b.name).includes(network)) - Number(words(a.name).includes(network));
      if (diff) return diff;
    }
    if (opts.preferDiscount) return (b.discountPercent || 0) - (a.discountPercent || 0) || a.price - b.price;
    if (opts.preferCheapest) return a.price - b.price;
    return Number(identity(b) === needle) - Number(identity(a) === needle)
      || Number(identity(b).includes(needle)) - Number(identity(a).includes(needle))
      || (Date.parse(b.lastSeenAt) || 0) - (Date.parse(a.lastSeenAt) || 0) || a.price - b.price;
  });
  return results.slice(0, opts.limit || 6);
}

export function findAlternatives(product, opts) {
  if (!product || !product.category || /^(other|general|essentials)/i.test(product.category)) return [];
  const kind = {
    'Mobiles':'phone', 'Laptops & Tablets':/ipad|tablet/i.test(product.name) ? 'tablet' : 'laptop',
    'Footwear': /shoes?|sneaker/i.test(product.name) ? 'shoe' : null
  }[product.category];
  const terms = new Set(termsFor(product.name).filter(t => t.length > 3 && !/^(black|white|grey|blue|size|light|green|slim|premium|with|women|mens)$/.test(t)));
  const seen = new Set([identity(product)]);
  return exportCatalogEntries().filter(e => e.inStock !== false && e.price > 0 &&
    (!opts.cheaper || e.price < product.price) && (!opts.budgetMax || e.price <= opts.budgetMax)
    && (!opts.budgetMin || e.price >= opts.budgetMin) &&
    (!opts.targetStore || resolvePlatformId(opts.targetStore) === e.platformId)
    && getCategoryLabel(classifyProductCategory(e)) === product.category
    && isProductAccessory(e.name) === isProductAccessory(product.name)
    && (kind ? matchesRequest(e, kind) : termsFor(e.name).some(t => terms.has(t))))
    .sort((a,b) => Math.abs(a.price - product.price) - Math.abs(b.price - product.price))
    .filter(e => !seen.has(identity(e)) && seen.add(identity(e))).slice(0,3).map(e => normalizeCatalogProduct(e));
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
