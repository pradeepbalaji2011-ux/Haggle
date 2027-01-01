/**
 * server/dedupe.js — Product Deduplication & Multi-Seller Offer Merger
 *
 * Merges multiple listings of the same product (same brand, model, storage, color)
 * into a single unified product card with several store offers.
 *
 * Rules:
 * 1. Never show two cards for the same product.
 * 2. Never show the same store twice for one product (keep the lowest price from that store).
 * 3. Consolidate store offers, calculate lowest price, highest price, and savings.
 */

function escapeRegExp(str = '') {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const KNOWN_COLORS = [
  'icy blue', 'icyblue', 'navy blue', 'navy', 'silver shadow', 'burgundy', 'glacier',
  'desert titanium',
  'natural titanium',
  'white titanium',
  'black titanium',
  'phantom black',
  'cosmic black',
  'space black',
  'space grey',
  'space gray',
  'midnight blue',
  'midnight',
  'starlight',
  'deep purple',
  'sierra blue',
  'alpine green',
  'rose gold',
  'titanium',
  'black',
  'white',
  'blue',
  'pink',
  'teal',
  'ultramarine',
  'green',
  'yellow',
  'purple',
  'red',
  'gold',
  'silver',
  'grey',
  'gray',
  'lavender',
  'cream',
  'mint',
  'coral',
  'orange',
  'bronze'
];

/**
 * Extracts RAM capacity from product title (e.g. "8GB RAM", "12GB/256GB", "8/128GB")
 */
export function extractRam(title = '') {
  const text = String(title).toLowerCase();
  const reversed = text.match(/\bram\s*[:\-]?\s*(2|3|4|6|8|12|16|18|24|32|36|48|64)\s*gb\b/);
  if (reversed) return reversed[1] + 'gb';
  // Retailer format "128GB Smartphone (Black, 8, GB)".
  const splitRam = text.match(/\b(2|3|4|6|8|12|16|18|24)\s*,\s*gb\b/);
  if (splitRam && extractStorage(text)) return splitRam[1] + 'gb';
  const ramExplicit = text.match(/\b(2|3|4|6|8|12|16|18|24|32|36|48|64)\s*gb\s*(?:ram|lpddr\w*|unified)\b/);
  if (ramExplicit) return `${ramExplicit[1]}gb`;
  const slashMatch = text.match(/\b(2|3|4|6|8|12|16|18|24)\s*(?:gb)?\s*\/\s*(32|64|128|256|512)\s*gb\b/);
  if (slashMatch) return `${slashMatch[1]}gb`;
  const commaRam = text.match(/\b(2|3|4|6|8|12|16)\s*gb\s*[,|]\s*(64|128|256|512)\s*gb\b/);
  if (commaRam) return `${commaRam[1]}gb`;
  return null;
}

/**
 * Extracts cellular generation (5G / 4G) from product title
 */
export function extractNetworkGen(title = '') {
  const text = String(title).toLowerCase();
  const has5g = /\b5g\b/.test(text);
  const has4g = /\b4g\b/.test(text);
  if (has5g && !has4g) return '5g';
  if (has4g && !has5g) return '4g';
  return null;
}

/**
 * Extracts storage capacity from product title (e.g. "128GB", "256 GB", "1TB")
 * Strips explicit RAM specs first so "16GB RAM 256GB" resolves to 256gb, not 16gb.
 */
export function extractStorage(title = '') {
  let text = String(title).toLowerCase();

  // Check TB first
  const tbMatch = text.match(/\b([1-4])\s*tb\b/);
  if (tbMatch) return `${tbMatch[1]}tb`;

  // Slash shorthand (e.g. "8/128GB" or "8GB/256GB")
  const slashMatch = text.match(/\b(?:2|3|4|6|8|12|16|18|24)\s*(?:gb)?\s*\/\s*(32|64|128|256|512)\s*gb\b/);
  if (slashMatch) return `${slashMatch[1]}gb`;

  // Remove explicit RAM tokens before scanning storage GB
  text = text.replace(/\b(?:2|3|4|6|8|12|16|18|24|32|36|48|64)\s*gb\s*(?:ram|lpddr\w*|unified)\b/g, ' ');
  text = text.replace(/\bram\s*[:\-]?\s*\d{1,2}\s*gb\b/g, ' ');

  // Check GB storage
  const gbMatch = text.match(/\b(32|64|128|256|512)\s*gb\b/);
  if (gbMatch) return `${gbMatch[1]}gb`;

  return null;
}

/**
 * Extracts color from product title (normalizing grey/gray)
 */
const hindiColors = new Map(Object.entries({
  नीला: 'blue', नीली: 'blue', ब्लू: 'blue', हरा: 'green', हरी: 'green', ग्रीन: 'green',
  काला: 'black', ब्लैक: 'black', सफेद: 'white', व्हाइट: 'white', लाल: 'red', गुलाबी: 'pink'
}));

export function extractColor(title = '') {
  for (const word of String(title).split(/[^\u0900-\u097f]+/)) {
    if (hindiColors.has(word)) return hindiColors.get(word);
  }
  const text = ` ${String(title).toLowerCase().replace(/[^\w\s]/g, ' ')} `;
  for (const col of KNOWN_COLORS) {
    if (text.includes(` ${col} `)) {
      if (col === 'icyblue') return 'icy blue';
      if (col === 'navy blue') return 'navy';
      return col.replace('gray', 'grey');
    }
  }
  return null;
}

const KNOWN_BRANDS = [
  'apple', 'samsung', 'oneplus', 'sony', 'nike', 'adidas', 'puma', 'reebok',
  'boat', 'jbl', 'philips', 'xiaomi', 'redmi', 'realme', 'vivo', 'oppo',
  'nothing', 'motorola', 'google', 'lenovo', 'hp', 'dell', 'asus', 'acer',
  'lg', 'bajaj', 'fossil', 'casio', 'titan', 'noise', 'skechers', 'asics',
  'new balance', 'levis', 'zara', 'allen solly', 'peter england', 'us polo',
  'tommy hilfiger', 'libas', 'biba', 'wrogn', 'hrx', 'lakme', 'maybelline',
  'loreal', 'woodland', 'clarks', 'crocs', 'converse', 'vans', 'bose',
  'sennheiser', 'marshall', 'anker', 'whirlpool', 'panasonic', 'bosch'
];

const VARIANT_MODIFIERS = new Set([
  'pro', 'max', 'plus', 'ultra', 'mini', 'lite', 'fe', 'air', 'se', 'neo', 'edge', 'fold', 'flip'
]);

function inferBrand(title = '', rawBrand = '') {
  const cleanBrand = String(rawBrand || '').toLowerCase().trim();
  if (cleanBrand && cleanBrand !== 'other / unknown' && cleanBrand !== 'generic') {
    return cleanBrand;
  }
  const lower = String(title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  if (/\b(iphone|macbook|airpods|ipad|apple watch)\b/.test(lower)) return 'apple';
  if (/\bgalaxy\b/.test(lower)) return 'samsung';
  if (/\bpixel\b/.test(lower)) return 'google';
  for (const b of KNOWN_BRANDS) {
    if (new RegExp(`\\b${escapeRegExp(b).replace(/\s+/g, '\\s+')}\\b`).test(lower)) {
      return b;
    }
  }
  return '';
}

/**
 * Normalizes title into a core model identifier
 */
export function normalizeCoreModel(title = '', brand = '') {
  let clean = String(title || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove explicit RAM/ROM specs before generic GB tokens so "16GB RAM" never leaves lone "ram"
  clean = clean.replace(/\b\d+\s*gb\s*(?:ram|rom|lpddr\w*|unified)\b/g, '');
  clean = clean.replace(/\b(?:2|3|4|6|8|12|16|18|24)\s*(?:gb)?\s*\/\s*(?:32|64|128|256|512)\s*gb\b/g, '');
  clean = clean.replace(/\b(2|3|4|6|8|12|16|32|64|128|256|512)\s*gb\b/g, '');
  clean = clean.replace(/\b([1-4])\s*tb\b/g, '');
  clean = clean.replace(/\b(?:ram|rom)\b/g, '');

  // Remove color words
  for (const col of KNOWN_COLORS) {
    clean = clean.replace(new RegExp(`\\b${escapeRegExp(col)}\\b`, 'g'), '');
  }

  // Remove generic filler words & retailer marketing/warranty suffixes
  clean = clean.replace(/\b(5g|4g|lte|sim|dual sim|smartphone|mobile phone|phone|unlocked|official|with camera control|camera control|built for apple intelligence|works with airpods|india|new|latest|with\s+\d+\s*year\s*warranty|\d+\s*year\s*warranty|brand warranty|warranty|with mic|exchange offer|best seller|pack of 1|free size|for men|for women|mens|womens|men|women|unisex|sale|offer|deal|original|genuine|authentic)\b/g, '');

  if (brand && brand !== 'other / unknown') {
    const safeBrandPattern = escapeRegExp(String(brand).trim()).replace(/\s+/g, '\\s+');
    if (safeBrandPattern) {
      clean = clean.replace(new RegExp(`\\b${safeBrandPattern}\\b`, 'g'), '');
    }
  }
  clean = clean.replace(/\b(apple|samsung)\b/g, '');
  clean = clean.replace(/\s+/g, ' ').trim();

  return clean;
}

/**
 * Builds a deterministic canonical deduplication key for a product
 */
export function getProductCanonicalKey(product) {
  const title = product.name || product.title || '';
  const brand = inferBrand(title, product.brand);
  const storage = extractStorage(title) || 'std';
  const ram = extractRam(title) || '';
  const net = extractNetworkGen(title) || '';
  const coreModel = normalizeCoreModel(title, brand);

  // Short unbranded labels like "Mixer Grinder" cannot identify a model across stores.
  if (!brand && !/\d/.test(coreModel) && coreModel.split(/\s+/).length <= 2) {
    return JSON.stringify([coreModel, storage, ram, net, product.platformId || product.store, product.id || product.buyUrl]);
  }
  const variantSuffix = [storage, ram, net].filter(Boolean).join(':');
  return `${brand}|${coreModel}|${variantSuffix}`;
}

function getGroupStoreIds(items) {
  const set = new Set();
  for (const item of items) {
    if (Array.isArray(item.stores) && item.stores.length > 0) {
      for (const s of item.stores) {
        if (!s || typeof s !== 'object') continue;
        const sid = s.platformId ? `plat:${String(s.platformId).toLowerCase()}` : String(s.store || '').toLowerCase().trim();
        if (sid) set.add(sid);
      }
    } else {
      const sid = item.platformId ? `plat:${String(item.platformId).toLowerCase()}` : String(item.store || '').toLowerCase().trim();
      if (sid) set.add(sid);
    }
  }
  return set;
}

function getGroupMedianPrice(items) {
  const prices = [];
  for (const item of items) {
    const p = cleanPrice(item.price);
    if (p !== null) prices.push(p);
  }
  if (prices.length === 0) return null;
  prices.sort((a, b) => a - b);
  return prices[Math.floor(prices.length / 2)];
}

function canClusterGroupsCrossStore(metaA, metaB) {
  // Require same known brand and same storage tier
  if (!metaA.brand || metaA.brand !== metaB.brand) return false;
  if (metaA.storage !== metaB.storage) return false;

  // Reject conflicting RAM when both sides explicitly specify RAM (e.g. 8GB vs 12GB)
  if (metaA.ram && metaB.ram && metaA.ram !== metaB.ram) return false;

  // Reject conflicting cellular generation (4G vs 5G) when both specify it
  if (metaA.net && metaB.net && metaA.net !== metaB.net) return false;

  // Reject conflicting explicit colors (e.g. Black vs Pink) when both specify a color
  if (metaA.color && metaB.color && metaA.color !== metaB.color) return false;

  // Must actually bridge different stores (avoid collapsing distinct SKUs within one store)
  let hasDifferentStore = false;
  for (const s of metaB.stores) {
    if (!metaA.stores.has(s)) {
      hasDifferentStore = true;
      break;
    }
  }
  if (!hasDifferentStore) return false;

  // Strict variant-modifier parity (Pro vs base, Max vs Pro, etc.)
  for (const mod of VARIANT_MODIFIERS) {
    if (metaA.tokenSet.has(mod) !== metaB.tokenSet.has(mod)) return false;
  }

  // Strict standalone model-number parity (15 vs 16, 40 vs 41)
  if (metaA.nums.length > 0 && metaB.nums.length > 0) {
    if (metaA.nums.some(n => !metaB.tokenSet.has(n)) || metaB.nums.some(n => !metaA.tokenSet.has(n))) {
      return false;
    }
  }

  // Token overlap threshold
  const minSize = Math.min(metaA.tokens.length, metaB.tokens.length);
  if (minSize < 2) return false;
  const overlap = metaB.tokens.filter(t => metaA.tokenSet.has(t)).length;
  if (overlap < 2 || (overlap / minSize) < 0.75) return false;

  // Price sanity guard (never merge a ₹499 accessory with a ₹70,000 product)
  if (metaA.price !== null && metaB.price !== null) {
    const ratio = Math.max(metaA.price, metaB.price) / Math.min(metaA.price, metaB.price);
    if (ratio > 3.5) return false;
  }

  return true;
}

/**
 * Normalizes price value to a positive finite number or null
 */
function cleanPrice(price) {
  if (price === null || price === undefined || price === '') return null;
  const num = typeof price === 'number' ? price : Number(String(price).replace(/^(?:₹|INR)\s*/i, '').replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Deduplicates and merges products:
 * - Products with matching brand, model, storage, and color merge into one.
 * - For a single product, if the same store appears twice, keep the lowest price offer.
 * - Stores are sorted ascending by price.
 * - The merged product displays the lowest price, store count, and all verified offers.
 *
 * @param {Array} products - Raw products from shopping feed
 * @returns {Array} Merged, deduplicated products
 */
export function deduplicateProducts(products = []) {
  if (!Array.isArray(products) || products.length === 0) {
    return [];
  }

  const groups = new Map();

  for (const item of products) {
    if (!item || typeof item !== 'object') continue;
    if ((item.inStock === false || item.outOfStock) && !item.stores?.length) continue;
    const baseKey = getProductCanonicalKey(item);
    const itemPrice = cleanPrice(item.price);
    const itemColor = extractColor(item.name || item.title || '');

    let targetKey = baseKey;
    let slot = 0;
    while (groups.has(targetKey)) {
      const existingGroup = groups.get(targetKey);
      const existingMedian = getGroupMedianPrice(existingGroup);
      const existingColor = existingGroup.map(g => extractColor(g.name || g.title || '')).find(Boolean) || null;
      const colorConflict = Boolean(itemColor && existingColor && itemColor !== existingColor);
      const priceTooFar = (itemPrice !== null && existingMedian !== null)
        && (Math.max(itemPrice, existingMedian) / Math.min(itemPrice, existingMedian)) > 3.5;
      if (!colorConflict && !priceTooFar) break;
      slot++;
      targetKey = `${baseKey}::split${slot}`;
    }

    if (!groups.has(targetKey)) {
      groups.set(targetKey, []);
    }
    groups.get(targetKey).push(item);
  }

  // Secondary cross-store clustering: merge groups from DIFFERENT stores that
  // represent the exact same brand/storage/variant/model with strong token overlap.
  const clusterList = [];
  const clustersByBrand = new Map();
  for (const [key, items] of groups.entries()) {
    const sample = items[0] || {};
    const title = sample.name || sample.title || '';
    const brand = inferBrand(title, sample.brand);
    const storage = extractStorage(title) || 'std';
    const ram = extractRam(title) || '';
    const net = extractNetworkGen(title) || '';
    const color = items.map(item => extractColor(item.name || item.title)).find(Boolean) || '';
    const core = normalizeCoreModel(title, brand);
    const tokens = core.split(/\s+/).filter(t => t.length >= 2 || /^\d+$/.test(t));
    const meta = {
      key,
      brand,
      storage,
      ram,
      net,
      color,
      tokens,
      tokenSet: new Set(tokens),
      nums: tokens.filter(t => /^\d+$/.test(t)),
      stores: getGroupStoreIds(items),
      price: getGroupMedianPrice(items),
      items
    };

    let mergedInto = null;
    // Cross-store clustering never matches different brands or storage sizes.
    const bucketKey = brand && `${brand}|${storage}`;
    const peers = clustersByBrand.get(bucketKey) || [];
    for (const existing of peers) {
      if (canClusterGroupsCrossStore(existing, meta)) {
        mergedInto = existing;
        break;
      }
    }
    if (mergedInto) {
      mergedInto.items.push(...items);
      // Keep constraints learned from later stores even if the first title was incomplete.
      mergedInto.ram ||= meta.ram;
      mergedInto.net ||= meta.net;
      mergedInto.color ||= meta.color;
      for (const s of meta.stores) mergedInto.stores.add(s);
      mergedInto.price = getGroupMedianPrice(mergedInto.items);
    } else {
      clusterList.push(meta);
      if (bucketKey) {
        peers.push(meta);
        clustersByBrand.set(bucketKey, peers);
      }
    }
  }

  const mergedProducts = [];

  for (const cluster of clusterList) {
    const items = cluster.items;
    // Pick the primary representative item (prefer one with an image and clean title)
    const primary = items.find(i => i.image) || items[0];

    // Collect all store offers across merged items
    const storeMap = new Map();

    for (const item of items) {
      // Gather existing offers if item already had stores array, or create one from item itself
      const offers = Array.isArray(item.stores) && item.stores.length > 0
        ? item.stores
        : [{
            id: item.id || `offer-${Math.random().toString(36).slice(2, 7)}`,
            store: item.store || 'Retailer',
            name: item.name || item.title,
            price: cleanPrice(item.price),
            currency: item.currency || 'INR',
            buyUrl: item.buyUrl || null,
            rating: item.rating ?? null,
            reviews: item.reviews ?? null,
            delivery: item.delivery || null,
            badgeColor: item.badgeColor || '#059669',
            platformId: item.platformId || null
          }];

      for (const off of offers) {
        if (!off || typeof off !== 'object' || off.inStock === false || off.outOfStock) continue;
        const storeName = String(off.store || 'Retailer').trim();
        const storeKey = off.platformId ? `plat:${String(off.platformId).toLowerCase()}` : storeName.toLowerCase();
        const price = cleanPrice(off.price);

        if (!storeMap.has(storeKey)) {
          storeMap.set(storeKey, { ...off, price });
        } else {
          // Never show the same store twice for one product (keep the lowest price; prefer buyUrl on ties)
          const existing = storeMap.get(storeKey);
          const isBetterPrice = price !== null && (existing.price === null || price < existing.price);
          const isSamePriceWithUrl = price !== null && existing.price === price && !existing.buyUrl && Boolean(off.buyUrl);
          const isBetterUrlBothNull = price === null && existing.price === null && !existing.buyUrl && Boolean(off.buyUrl);
          if (isBetterPrice || isSamePriceWithUrl || isBetterUrlBothNull) {
            storeMap.set(storeKey, {
              ...off,
              price: price !== null ? price : existing.price,
              buyUrl: off.buyUrl || null,
              platformId: off.platformId || existing.platformId || null,
              rating: off.rating ?? existing.rating ?? null,
              reviews: off.reviews ?? existing.reviews ?? null
            });
          } else if (!existing.buyUrl && off.buyUrl && existing.price !== null && price === null) {
            // Preserve existing price while attaching a verified direct product URL
            storeMap.set(storeKey, { ...existing, buyUrl: off.buyUrl });
          }
        }
      }
    }

    // Convert map to array and sort stores so lowest priced Top 12 offer is first
    const mergedStores = Array.from(storeMap.values()).sort((a, b) => {
      if (a.price === null && b.price === null) {
        const aTop = a.platformId ? 0 : 1;
        const bTop = b.platformId ? 0 : 1;
        if (aTop !== bTop) return aTop - bTop;
        return (b.buyUrl ? 1 : 0) - (a.buyUrl ? 1 : 0);
      }
      if (a.price === null) return 1;
      if (b.price === null) return -1;
      if (a.price !== b.price) return a.price - b.price;
      const aTop = a.platformId ? 0 : 1;
      const bTop = b.platformId ? 0 : 1;
      if (aTop !== bTop) return aTop - bTop;
      return (b.buyUrl ? 1 : 0) - (a.buyUrl ? 1 : 0);
    });

    // Compute lowest and highest price across valid store offers (strictly cross-store savings)
    const validPrices = mergedStores.map(s => s.price).filter(p => p !== null);
    if (!mergedStores.length) continue;
    const lowestPrice = validPrices.length > 0 ? Math.min(...validPrices) : null;
    const offerHigh = validPrices.length > 0 ? Math.max(...validPrices) : lowestPrice;
    const observedHigh = items.reduce((mx, i) => Math.max(mx, cleanPrice(i.highestPrice) || 0), 0);
    const highestPrice = Math.max(offerHigh || 0, observedHigh) || lowestPrice;
    const savings = (lowestPrice && offerHigh && offerHigh > lowestPrice) ? (offerHigh - lowestPrice) : 0;

    // The primary buy link should match the lowest-price offer (preferring one with a buyUrl at that same price)
    const bestOffer = (lowestPrice !== null
      ? mergedStores.find(s => s.price === lowestPrice && s.buyUrl) || mergedStores.find(s => s.price === lowestPrice)
      : mergedStores.find(s => s.platformId && s.buyUrl) || mergedStores[0]) || {};

    const top12PlatformIds = [...new Set(mergedStores.map(s => s.platformId).filter(Boolean))];

    const winner = items.find(p => p.id && p.id === bestOffer.id)
      || items.find(p => p.platformId && p.platformId === bestOffer.platformId && p.price === lowestPrice)
      || primary;
    mergedProducts.push({
      ...winner,
      image: winner.image || primary.image,
      inStock: bestOffer.inStock ?? winner.inStock,
      price: lowestPrice,
      lowestPrice,
      highestPrice,
      savings,
      store: bestOffer.store || primary.store || 'Retailer',
      platformId: bestOffer.platformId || primary.platformId || null,
      buyUrl: bestOffer.buyUrl || null,
      storeCount: mergedStores.length,
      top12Count: top12PlatformIds.length,
      stores: mergedStores,
      hasMultipleOffers: mergedStores.length > 1
    });
  }

  return mergedProducts;
}
