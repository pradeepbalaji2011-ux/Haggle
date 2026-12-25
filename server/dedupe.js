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

const KNOWN_COLORS = [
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
 * Extracts storage capacity from product title (e.g. "128GB", "256 GB", "1TB")
 */
export function extractStorage(title = '') {
  const text = String(title).toLowerCase();
  
  // Check TB first
  const tbMatch = text.match(/\b([1-4])\s*tb\b/);
  if (tbMatch) return `${tbMatch[1]}tb`;

  // Check GB
  const gbMatch = text.match(/\b(16|32|64|128|256|512)\s*gb\b/);
  if (gbMatch) return `${gbMatch[1]}gb`;

  return null;
}

/**
 * Extracts color from product title
 */
export function extractColor(title = '') {
  const text = ` ${String(title).toLowerCase().replace(/[^\w\s]/g, ' ')} `;
  for (const col of KNOWN_COLORS) {
    if (text.includes(` ${col} `)) {
      return col;
    }
  }
  return null;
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

  // Remove storage
  clean = clean.replace(/\b(16|32|64|128|256|512)\s*gb\b/g, '');
  clean = clean.replace(/\b([1-4])\s*tb\b/g, '');
  clean = clean.replace(/\b\d+\s*gb\s*ram\b/g, '');

  // Remove color words
  for (const col of KNOWN_COLORS) {
    clean = clean.replace(new RegExp(`\\b${col}\\b`, 'g'), '');
  }

  // Remove generic filler words & retailer marketing suffixes
  clean = clean.replace(/\b(5g|4g|lte|sim|dual sim|smartphone|mobile phone|phone|unlocked|apple|samsung|official|with camera control|camera control|built for apple intelligence|works with airpods|india|new|latest)\b/g, '');
  clean = clean.replace(/\s+/g, ' ').trim();

  return clean;
}

/**
 * Builds a deterministic canonical deduplication key for a product
 */
export function getProductCanonicalKey(product) {
  const rawPid = String(product.productId || '').trim();
  if (/^\d{8,}$/.test(rawPid)) {
    return `pid|${rawPid}`;
  }

  const title = product.name || product.title || '';
  let brand = (product.brand || '').toLowerCase().trim();
  if (!brand || brand === 'other / unknown') {
    const lowerTitle = title.toLowerCase();
    if (/\b(iphone|macbook|airpods|ipad|apple watch)\b/.test(lowerTitle)) brand = 'apple';
    else if (/\bgalaxy\b/.test(lowerTitle)) brand = 'samsung';
  }
  const storage = extractStorage(title) || 'std';
  const coreModel = normalizeCoreModel(title, brand);

  return `${brand}|${coreModel}|${storage}`;
}

/**
 * Normalizes price value to a positive finite number or null
 */
function cleanPrice(price) {
  if (price === null || price === undefined || price === '') return null;
  const num = typeof price === 'number' ? price : Number(String(price).replace(/[^\d.]/g, ''));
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
    if (!item) continue;
    const key = getProductCanonicalKey(item);

    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(item);
  }

  const mergedProducts = [];

  for (const [key, items] of groups.entries()) {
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
        const storeName = (off.store || 'Retailer').trim();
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
              buyUrl: off.buyUrl || existing.buyUrl,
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

    // Compute lowest and highest price across valid store offers
    const validPrices = mergedStores.map(s => s.price).filter(p => p !== null);
    const lowestPrice = validPrices.length > 0 ? Math.min(...validPrices) : cleanPrice(primary.price);
    const highestPrice = validPrices.length > 0 ? Math.max(...validPrices) : lowestPrice;
    const savings = (lowestPrice && highestPrice && highestPrice > lowestPrice) ? (highestPrice - lowestPrice) : 0;

    // The primary buy link should match the lowest-price offer (preferring one with a buyUrl at that same price)
    const bestOffer = (lowestPrice !== null
      ? mergedStores.find(s => s.price === lowestPrice && s.buyUrl) || mergedStores.find(s => s.price === lowestPrice)
      : mergedStores.find(s => s.platformId && s.buyUrl) || mergedStores[0]) || {};

    const top12PlatformIds = [...new Set(mergedStores.map(s => s.platformId).filter(Boolean))];

    mergedProducts.push({
      ...primary,
      price: lowestPrice,
      lowestPrice,
      highestPrice,
      savings,
      store: bestOffer.store || primary.store || 'Retailer',
      platformId: bestOffer.platformId || primary.platformId || null,
      buyUrl: bestOffer.buyUrl || primary.buyUrl || null,
      storeCount: mergedStores.length,
      top12Count: top12PlatformIds.length,
      stores: mergedStores,
      hasMultipleOffers: mergedStores.length > 1
    });
  }

  return mergedProducts;
}
