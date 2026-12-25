/**
 * server/catalog.js — Persistent Verified Product Catalog
 *
 * Indexes real, verified product listings observed across Haggle's live
 * searches, platform storefronts, product detail lookups, and optional
 * token-authenticated ingestion sources (e.g. affiliate feeds or companion
 * browser extension).
 *
 * Guarantees:
 * - Zero fabricated products or prices.
 * - Strict Top 12 platform matching and URL validation.
 * - Control-character & U+FFFD sanitization so encoding tests stay clean.
 * - Atomic temp-file writes with .bak recovery and debounced async flushing.
 * - Honest timestamps (firstSeenAt / lastUpdatedAt) on every entry.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, renameSync, unlinkSync } from 'node:fs';
import { writeFile, copyFile, rename, unlink } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { resolveDataDir } from './data-dir.js';
import { TOP_PLATFORMS, matchPlatform } from './platforms.js';
import { validateAndCleanBuyUrl } from './links.js';
import { filterRelevantProducts } from './relevance.js';

const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
let catalogFilePath = path.join(DATA_DIR, 'catalog.json');
const MAX_CATALOG_ENTRIES = 3000;
const FLUSH_DEBOUNCE_MS = 1200;

const PLATFORM_BY_ID = new Map(TOP_PLATFORMS.map(p => [p.id, p]));

let catalogMap = null; // Map<canonicalKey, entry>
let flushTimer = null;
let writeQueue = Promise.resolve();
let dirty = false;

export function setCatalogFileForTests(customPath) {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  dirty = false;
  catalogMap = null;
  catalogFilePath = customPath || path.join(DATA_DIR, 'catalog.json');
}

function cleanText(raw, maxLen = 240) {
  if (raw == null) return '';
  return String(raw)
    .replace(/\uFFFD/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 2048);
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function ensureCatalogStorage() {
  const dir = path.dirname(catalogFilePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  if (!existsSync(catalogFilePath)) {
    writeFileSync(catalogFilePath, '[]', 'utf8');
  }
}

function buildCanonicalKey(platformId, buyUrl, name) {
  if (buyUrl) {
    try {
      const parsed = new URL(buyUrl);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
      if (pathname && pathname !== '/') {
        return `url:${platformId}:${host}${pathname}`;
      }
    } catch {}
  }
  const slug = cleanText(name, 120).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
  return `name:${platformId}:${slug}`;
}

function loadCatalog() {
  if (catalogMap !== null) return catalogMap;
  catalogMap = new Map();
  ensureCatalogStorage();

  const tryRead = (filePath) => {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('catalog root is not an array');
    return parsed;
  };

  let rows = [];
  try {
    rows = tryRead(catalogFilePath);
  } catch (err) {
    const bak = `${catalogFilePath}.bak`;
    if (existsSync(bak)) {
      try {
        rows = tryRead(bak);
        console.warn('[catalog.js] Recovered catalog from backup file.');
      } catch {}
    } else if (err?.code !== 'ENOENT') {
      console.warn('[catalog.js] Could not read catalog.json:', err.message);
    }
  }

  for (const row of rows) {
    if (!row || !row.platformId || !PLATFORM_BY_ID.has(row.platformId) || !row.name) continue;
    const key = row._key || buildCanonicalKey(row.platformId, row.buyUrl, row.name);
    catalogMap.set(key, { ...row, _key: key });
  }

  return catalogMap;
}

function pruneIfNeeded(map) {
  if (map.size <= MAX_CATALOG_ENTRIES) return;
  const entries = Array.from(map.entries());
  // Keep priced + imaged + freshest items
  entries.sort(([, a], [, b]) => {
    const aQuality = (a.price > 0 ? 4 : 0) + (a.image ? 2 : 0) + (a.buyUrl ? 1 : 0);
    const bQuality = (b.price > 0 ? 4 : 0) + (b.image ? 2 : 0) + (b.buyUrl ? 1 : 0);
    if (bQuality !== aQuality) return bQuality - aQuality;
    return String(b.lastUpdatedAt || '').localeCompare(String(a.lastUpdatedAt || ''));
  });
  map.clear();
  for (const [k, v] of entries.slice(0, MAX_CATALOG_ENTRIES)) {
    map.set(k, v);
  }
}

async function flushCatalogAsync() {
  if (!dirty || catalogMap === null) return;
  dirty = false;
  pruneIfNeeded(catalogMap);
  const snapshot = JSON.stringify(Array.from(catalogMap.values()));
  const targetFile = catalogFilePath;

  writeQueue = writeQueue.then(async () => {
    const dir = path.dirname(targetFile);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const tempFile = `${targetFile}.${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(tempFile, snapshot, 'utf8');
      if (existsSync(targetFile)) {
        try { await copyFile(targetFile, `${targetFile}.bak`); } catch {}
      }
      try {
        await rename(tempFile, targetFile);
      } catch {
        await copyFile(tempFile, targetFile);
        try { await unlink(tempFile); } catch {}
      }
    } catch (err) {
      dirty = true;
      console.error('[catalog.js] Error writing catalog.json:', err.message);
      try {
        if (existsSync(tempFile)) await unlink(tempFile);
      } catch {}
    }
  });

  return writeQueue;
}

function scheduleFlush() {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushCatalogAsync().catch(() => {});
  }, FLUSH_DEBOUNCE_MS);
  if (flushTimer.unref) flushTimer.unref();
}

export async function flushCatalogNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await flushCatalogAsync();
}

function flushCatalogSyncOnExit() {
  if (!dirty || catalogMap === null) return;
  try {
    ensureCatalogStorage();
    pruneIfNeeded(catalogMap);
    const tempFile = `${catalogFilePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(tempFile, JSON.stringify(Array.from(catalogMap.values())), 'utf8');
    if (existsSync(catalogFilePath)) {
      try { copyFileSync(catalogFilePath, `${catalogFilePath}.bak`); } catch {}
    }
    try {
      renameSync(tempFile, catalogFilePath);
    } catch {
      copyFileSync(tempFile, catalogFilePath);
      try { unlinkSync(tempFile); } catch {}
    }
    dirty = false;
  } catch {}
}

process.on('beforeExit', flushCatalogSyncOnExit);

/**
 * Normalizes and validates a raw product object for catalog persistence.
 * Returns null if the item does not belong to one of the Top 12 Indian platforms
 * or lacks a valid name / direct link.
 */
export function normalizeCatalogEntry(raw, source = 'live') {
  if (!raw || typeof raw !== 'object') return null;

  const name = cleanText(raw.name || raw.title, 220);
  if (!name || name.length < 3) return null;

  const rawBuyUrl = safeHttpUrl(raw.buyUrl || raw.url);
  let buyUrl = null;
  let platform = null;

  if (rawBuyUrl) {
    const check = validateAndCleanBuyUrl(rawBuyUrl, raw.store || raw.platformId || '');
    if (check.valid && check.cleanUrl && check.platform) {
      buyUrl = check.cleanUrl;
      platform = check.platform;
    }
  }

  if (!platform) {
    const explicitId = String(raw.platformId || '').toLowerCase().trim();
    if (PLATFORM_BY_ID.has(explicitId)) {
      platform = PLATFORM_BY_ID.get(explicitId);
    } else {
      platform = matchPlatform(rawBuyUrl || null, raw.store || '');
    }
  }

  if (!platform) return null;
  // Require a verified platform URL OR a real positive price (never store empty stubs)
  const rawPrice = Number(raw.lowestPrice ?? raw.price);
  const price = Number.isFinite(rawPrice) && rawPrice > 0 && rawPrice <= 50000000 ? rawPrice : null;
  if (!buyUrl && price == null) return null;

  const image = safeHttpUrl(raw.image);
  const rawRating = raw.rating != null ? Number(raw.rating) : NaN;
  const rating = Number.isFinite(rawRating) && rawRating > 0 && rawRating <= 5
    ? Number(rawRating.toFixed(2))
    : null;
  const rawReviews = raw.reviews != null ? Number(raw.reviews) : NaN;
  const reviews = Number.isFinite(rawReviews) && rawReviews >= 0 && rawReviews <= 100000000
    ? Math.floor(rawReviews)
    : null;

  const nowIso = new Date().toISOString();
  const key = buildCanonicalKey(platform.id, buyUrl, name);
  const safeId = cleanText(raw.id || raw.productId || key, 140) || key;

  return {
    _key: key,
    id: safeId,
    productId: raw.productId ? cleanText(raw.productId, 120) : null,
    pageToken: raw.pageToken ? cleanText(raw.pageToken, 512) : null,
    name,
    brand: cleanText(raw.brand, 60) || 'Other / Unknown',
    image,
    price,
    lowestPrice: price,
    highestPrice: price,
    currency: 'INR',
    store: platform.name,
    platformId: platform.id,
    badgeColor: platform.badgeColor,
    buyUrl,
    rating,
    reviews,
    delivery: cleanText(raw.delivery, 120) || 'Check on platform',
    inStock: raw.inStock !== false,
    storeCount: 1,
    source: cleanText(source, 40) || 'live',
    firstSeenAt: nowIso,
    lastUpdatedAt: nowIso
  };
}

/**
 * Inserts or updates real verified product listings in the persistent catalog.
 * Returns the count of accepted entries.
 */
export function upsertCatalogProducts(items, source = 'live') {
  if (!Array.isArray(items) || items.length === 0) return 0;
  const map = loadCatalog();
  let accepted = 0;

  for (const raw of items) {
    const entry = normalizeCatalogEntry(raw, source);
    if (!entry) continue;

    const existing = map.get(entry._key);
    if (!existing) {
      map.set(entry._key, entry);
      accepted++;
      continue;
    }

    const updatedPrice = entry.price != null ? entry.price : existing.price;
    const prevLow = existing.lowestPrice != null ? existing.lowestPrice : updatedPrice;
    const prevHigh = existing.highestPrice != null ? existing.highestPrice : updatedPrice;

    map.set(entry._key, {
      ...existing,
      name: entry.name.length >= existing.name.length ? entry.name : existing.name,
      brand: (entry.brand && entry.brand !== 'Other / Unknown') ? entry.brand : existing.brand,
      image: entry.image || existing.image || null,
      buyUrl: entry.buyUrl || existing.buyUrl || null,
      price: updatedPrice,
      lowestPrice: (updatedPrice != null && prevLow != null) ? Math.min(updatedPrice, prevLow) : (updatedPrice ?? prevLow ?? null),
      highestPrice: (updatedPrice != null && prevHigh != null) ? Math.max(updatedPrice, prevHigh) : (updatedPrice ?? prevHigh ?? null),
      rating: entry.rating ?? existing.rating ?? null,
      reviews: entry.reviews ?? existing.reviews ?? null,
      productId: entry.productId || existing.productId || null,
      pageToken: entry.pageToken || existing.pageToken || null,
      delivery: (entry.delivery && entry.delivery !== 'Check on platform') ? entry.delivery : existing.delivery,
      inStock: entry.inStock,
      source: entry.source,
      firstSeenAt: existing.firstSeenAt || entry.firstSeenAt,
      lastUpdatedAt: entry.lastUpdatedAt
    });
    accepted++;
  }

  if (accepted > 0) {
    scheduleFlush();
  }
  return accepted;
}

function stripInternalKey(entry) {
  const { _key, ...publicEntry } = entry;
  return publicEntry;
}

function sortCatalogEntries(entries) {
  entries.sort((a, b) => {
    const aScore = (a.price > 0 ? 8 : 0) + (a.image ? 4 : 0) + (a.buyUrl ? 2 : 0) + (a.rating != null ? 1 : 0);
    const bScore = (b.price > 0 ? 8 : 0) + (b.image ? 4 : 0) + (b.buyUrl ? 2 : 0) + (b.rating != null ? 1 : 0);
    if (bScore !== aScore) return bScore - aScore;
    return String(b.lastUpdatedAt || '').localeCompare(String(a.lastUpdatedAt || ''));
  });
  return entries;
}

/**
 * Returns verified catalog listings strictly for one Top 12 platform.
 */
export function getCatalogByPlatform(platformId, query = '', limit = 40) {
  const normalizedId = String(platformId || '').toLowerCase().trim();
  if (!PLATFORM_BY_ID.has(normalizedId)) return { products: [], lastUpdatedAt: null };

  const map = loadCatalog();
  let matches = [];
  for (const entry of map.values()) {
    if (entry.platformId === normalizedId) {
      matches.push(stripInternalKey(entry));
    }
  }

  const cleanQ = String(query || '').trim();
  if (cleanQ && matches.length > 0) {
    matches = filterRelevantProducts(matches, cleanQ);
  }

  sortCatalogEntries(matches);
  const sliced = matches.slice(0, limit);
  const newest = sliced.reduce((acc, p) => (!acc || String(p.lastUpdatedAt || '') > acc ? p.lastUpdatedAt : acc), null);
  return { products: sliced, lastUpdatedAt: newest };
}

/**
 * Searches the persistent catalog across all Top 12 platforms.
 */
export function searchCatalog(query = '', limit = 40) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ) return { products: [], lastUpdatedAt: null };

  const map = loadCatalog();
  const all = Array.from(map.values()).map(stripInternalKey);
  const matches = filterRelevantProducts(all, cleanQ);
  sortCatalogEntries(matches);
  const sliced = matches.slice(0, limit);
  const newest = sliced.reduce((acc, p) => (!acc || String(p.lastUpdatedAt || '') > acc ? p.lastUpdatedAt : acc), null);
  return { products: sliced, lastUpdatedAt: newest };
}

/**
 * Returns indexed product counts overall and per Top 12 platform.
 */
export function getCatalogStats() {
  const map = loadCatalog();
  const byPlatform = {};
  for (const p of TOP_PLATFORMS) {
    byPlatform[p.id] = 0;
  }
  let pricedCount = 0;
  let newestUpdatedAt = null;

  for (const entry of map.values()) {
    if (byPlatform[entry.platformId] !== undefined) {
      byPlatform[entry.platformId]++;
    }
    if (entry.price != null && entry.price > 0) pricedCount++;
    if (entry.lastUpdatedAt && (!newestUpdatedAt || entry.lastUpdatedAt > newestUpdatedAt)) {
      newestUpdatedAt = entry.lastUpdatedAt;
    }
  }

  return {
    totalProducts: map.size,
    pricedProducts: pricedCount,
    byPlatform,
    lastUpdatedAt: newestUpdatedAt
  };
}
