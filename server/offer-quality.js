import { deduplicateProducts, getProductCanonicalKey, extractRam, extractStorage, extractNetworkGen, extractColor } from './dedupe.js';
import { TOP_PLATFORMS } from './platforms.js';

const retailers = new Set(TOP_PLATFORMS.map(s => s.id));
export function knownOffer(o) {
  return Boolean(o && retailers.has(o.platformId));
}

// Use only descriptive product paths with stable retailer-specific formats.
// Ignore opaque paths, where a title cannot be verified from the URL.
export function conflictsWithListing(name, url) {
  if (!url) return false;
  try {
    const { hostname, pathname } = new URL(url);
    if (/(^|\.)(flipkart|shopsy|ajio)\.com$/i.test(hostname) && pathname.includes('/p/')) {
      const slug = decodeURIComponent(pathname.split('/p/')[0]).replace(/[-_/]+/g, ' ');
      return conflictsWithVariant(name, slug);
    }
    if (!/(^|\.)jiomart\.com$/i.test(hostname) || !pathname.startsWith('/product/')) return false;
    const words = text => String(text).toLowerCase().match(/[a-z]{3,}/g)?.filter(w =>
      !['the', 'with', 'for', 'and', 'pack', 'box', 'pcs', 'approx', 'product'].includes(w)) || [];
    const slug = words(decodeURIComponent(pathname.split('/')[2]).replace(/-mf\w+-\d+$/i, ''));
    const title = words(name);
    return slug.length >= 2 && title.length >= 2 && !title.some(w => slug.includes(w));
  } catch {
    return false;
  }
}

// Provider queries may be shortened for discovery. Compare against the full
// listing before applying a result to prices, history or alerts.
export function conflictsWithVariant(left, right) {
  if (!left || !right || left === right) return false;
  for (const extract of [extractStorage, extractRam, extractNetworkGen, extractColor]) {
    const a = extract(left);
    const b = extract(right);
    if (a && b && a !== b) return true;
  }
  for (const pattern of [/\bmacbook\s+(?:air|pro)\s*\(?\s*(m\d+)\b/i, /\bgalaxy\s+buds\s*(\d+|fe|pro)\b/i]) {
    const a = String(left).match(pattern)?.[1];
    const b = String(right).match(pattern)?.[1];
    if (a && b && a.toLowerCase() !== b.toLowerCase()) return true;
  }
  const model = text => String(text).toLowerCase().match(/\b(?:iphone|galaxy|pixel|oneplus|redmi)\s+(?:note\s+)?[a-z]?\d+[a-z]*(?:\s+(?:pro max|pro|ultra|plus|lite|fe|edge|mini))?\b/)?.[0];
  const a = model(left);
  const b = model(right);
  return Boolean(a && b && a !== b);
}

export function eligibleDetailOffer(title, offer) {
  if (!knownOffer(offer)) return false;
  const listed = offer.title || offer.name;
  // A generic marketplace result without storage is not a quote for a
  // specific capacity. Direct links may carry the capacity in the path.
  if (listed && extractStorage(title) && !extractStorage(listed)
      && !extractStorage(String(offer.buyUrl || '').split('?')[0].replace(/-/g, ' '))) return false;
  return !conflictsWithListing(title, offer.buyUrl)
    && !conflictsWithVariant(title, offer.title || offer.name);
}

export function summarizeOffers(stores) {
  const prices = stores.filter(s => s.inStock !== false && !s.outOfStock)
    .map(s => Number(s.price)).filter(p => Number.isFinite(p) && p > 0);
  const lowestPrice = prices.length ? Math.min(...prices) : null;
  const highestPrice = prices.length ? Math.max(...prices) : null;
  const avgPrice = prices.length ? Math.round(prices.reduce((sum, p) => sum + p, 0) / prices.length) : null;
  return { lowestPrice, highestPrice, avgPrice, savings: prices.length ? highestPrice - lowestPrice : 0 };
}

// Restore only exact catalogue matches missed by a provider. A fresh result,
// including a sold-out notice, always takes precedence over a saved price.
export function supplementDetailOffers(product, live, catalog) {
  const byStore = new Map();
  for (const row of live) {
    if (!eligibleDetailOffer(product.name, row)) continue;
    const previous = byStore.get(row.platformId);
    if (!previous || previous.fromCard && !row.fromCard) byStore.set(row.platformId, row);
  }
  // Require the same brand, model and storage. Let the card grouping rules
  // handle optional RAM/network attributes and unusually large price gaps.
  const modelKey = row => getProductCanonicalKey(row).split(':', 1)[0];
  const target = modelKey(product);
  for (const item of [product, ...catalog]) {
    const current = byStore.get(item.platformId);
    if (current && !current.fromCard) continue;
    if (!item.price || item.price <= 0 || item.inStock === false || item.outOfStock) continue;
    if (item !== product) {
      if (item.platformId === product.platformId || modelKey(item) !== target) continue;
      if (deduplicateProducts([product, item])[0]?.storeCount !== 2) continue;
    }
    if (!eligibleDetailOffer(product.name, item)) continue;
    if (current?.lastUpdatedAt && Date.parse(current.lastUpdatedAt) >= Date.parse(item.lastUpdatedAt)) continue;
    const { id, platformId, price, store, buyUrl, name, rating, reviews, delivery, lastUpdatedAt } = item;
    byStore.set(platformId, { id, platformId, price, store, buyUrl, title: name, rating, reviews,
      delivery, lastUpdatedAt, fromCard: true, currency: 'INR', inStock: true });
  }
  return [...byStore.values()].sort((a, b) => (a.price || Infinity) - (b.price || Infinity));
}
