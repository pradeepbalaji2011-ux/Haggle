/**
 * server/db.js — Universal Pure-JavaScript Storage Engine (Zero Native Dependencies)
 *
 * Implements full user authentication, wishlist management, and price history tracking
 * using robust, atomic JSON disk storage with automated WAL-style writing.
 * Guaranteed to run on any cloud platform (Render, Vercel, Railway, Fly, Heroku, Windows, Linux)
 * without compiling C++ or native binaries (avoids ERR_DLOPEN_FAILED).
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, renameSync, unlinkSync } from 'node:fs';
import { writeFile, copyFile, rename, unlink } from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  getAllUsers,
  saveAllUsers,
  createNewUser,
  getUserByEmail,
  getUserById,
  updateProfile,
  getWishlist,
  addWishlistItem,
  removeWishlistItem
} from './users.js';

import { resolveDataDir } from './data-dir.js';

const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const PRICES_FILE = path.join(DATA_DIR, 'price_history.json');
const MAX_PRICE_RECORDS = 5000;
const DEDUPE_WINDOW_MS = 30 * 60 * 1000; // Suppress identical (product_key, store, price) within 30m

let pricesCache = null;
let flushTimer = null;
let writeQueue = Promise.resolve();
let dirty = false;

function ensureDataFiles() {
  if (!existsSync(DATA_DIR)) {
    mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!existsSync(PRICES_FILE)) {
    writeFileSync(PRICES_FILE, '[]', 'utf8');
  }
}

function readPrices() {
  if (pricesCache !== null) {
    return pricesCache;
  }
  ensureDataFiles();
  try {
    const raw = readFileSync(PRICES_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error('price_history.json root value is not an array');
    }
    pricesCache = parsed;
    return pricesCache;
  } catch (err) {
    console.warn('[db.js] Error reading price_history.json, checking backup:', err.message);
    try {
      const bakFile = `${PRICES_FILE}.bak`;
      if (existsSync(bakFile)) {
        const recovered = JSON.parse(readFileSync(bakFile, 'utf8'));
        if (Array.isArray(recovered)) {
          pricesCache = recovered;
          return pricesCache;
        }
      }
    } catch {}
    pricesCache = [];
    return pricesCache;
  }
}

async function flushPricesAsync() {
  if (!dirty || pricesCache === null) return;
  dirty = false;
  const snapshot = JSON.stringify(pricesCache);

  writeQueue = writeQueue.then(async () => {
    ensureDataFiles();
    const tempFile = `${PRICES_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(tempFile, snapshot, 'utf8');
      if (existsSync(PRICES_FILE)) {
        try { await copyFile(PRICES_FILE, `${PRICES_FILE}.bak`); } catch {}
      }
      try {
        await rename(tempFile, PRICES_FILE);
      } catch {
        await copyFile(tempFile, PRICES_FILE);
        try { await unlink(tempFile); } catch {}
      }
    } catch (err) {
      dirty = true;
      console.error('[db.js] Error atomically writing price_history.json:', err.message);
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
    flushPricesAsync().catch(() => {});
  }, 500);
  if (flushTimer.unref) flushTimer.unref();
}

// Best-effort synchronous flush on graceful exit
process.on('beforeExit', () => {
  if (dirty && pricesCache !== null) {
    try {
      ensureDataFiles();
      const tempFile = `${PRICES_FILE}.${process.pid}.exit.tmp`;
      writeFileSync(tempFile, JSON.stringify(pricesCache), 'utf8');
      renameSync(tempFile, PRICES_FILE);
      dirty = false;
    } catch {}
  }
});

/**
 * Compute aggregate stats from cached price history (avoids redundant disk reads)
 */
export function getPriceHistoryStats() {
  const prices = readPrices();
  const productIds = new Set();
  const offerKeys = new Set();
  for (const p of prices) {
    if (p && p.product_id) productIds.add(String(p.product_id));
    if (p && p.product_id && p.store) offerKeys.add(`${p.product_id}|${p.store}`);
  }
  return {
    realListings: productIds.size,
    storeOffers: offerKeys.size,
    recordedPoints: prices.length
  };
}

/**
 * Initialize Database (runs migration / file checks)
 */
export async function initDb() {
  ensureDataFiles();
  readPrices();
  const users = getAllUsers();
  console.log(`✓ Universal data engine initialized. Found ${users.length} registered user(s).`);
  return true;
}

export {
  getAllUsers,
  saveAllUsers,
  createNewUser as createUser,
  getUserByEmail as findUserByEmail,
  getUserById as findUserById,
  updateProfile as updateUserProfile,
  getWishlist as getUserWishlist,
  addWishlistItem as addToWishlist,
  removeWishlistItem as removeFromWishlist
};

/**
 * Record historical product prices across stores.
 * Uses in-memory cache + 30-min duplicate suppression + debounced serialized async disk writes.
 */
export async function recordPrices(products = []) {
  if (!Array.isArray(products) || products.length === 0) return 0;
  const prices = readPrices();
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();

  // Build quick lookup of recent (product_key|store -> { price, ts }) from tail
  const recentMap = new Map();
  const tailStart = Math.max(0, prices.length - 400);
  for (let i = tailStart; i < prices.length; i++) {
    const r = prices[i];
    if (!r || !r.product_key || !r.store) continue;
    const ts = Date.parse(r.recorded_at || '');
    if (Number.isFinite(ts) && (nowMs - ts) < DEDUPE_WINDOW_MS) {
      recentMap.set(`${r.product_key}|${String(r.store).toLowerCase()}`, r.price);
    }
  }

  let added = 0;
  for (const item of products) {
    if (!item) continue;
    const rawPrice = item.price;
    const numPrice = typeof rawPrice === 'number' ? rawPrice : Number(String(rawPrice || '').replace(/[^\d.]/g, ''));
    if (!Number.isFinite(numPrice) || numPrice <= 0) continue;

    const cleanText = (val) => String(val || '').replace(/\uFFFD/g, '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
    const cleanName = cleanText(item.name || item.title || 'Product') || 'Product';
    const productKey = normalizeProductKey(cleanName);
    const storeName = cleanText(item.store || 'Retailer') || 'Retailer';
    const dedupeKey = productKey ? `${productKey}|${storeName.toLowerCase()}` : null;
    if (dedupeKey && recentMap.get(dedupeKey) === numPrice) {
      continue;
    }

    prices.push({
      product_id: item.productId ? String(item.productId) : null,
      product_key: productKey,
      name: cleanName,
      store: storeName,
      price: numPrice,
      currency: item.currency || 'INR',
      recorded_at: now
    });
    if (dedupeKey) recentMap.set(dedupeKey, numPrice);
    added++;
  }

  if (added === 0) return 0;

  // Keep last MAX_PRICE_RECORDS records to maintain lightning speed
  if (prices.length > MAX_PRICE_RECORDS) {
    prices.splice(0, prices.length - MAX_PRICE_RECORDS);
  }

  scheduleFlush();
  return added;
}

/**
 * Retrieve price history for a product by ID or title
 */
export async function getPriceHistory(productId, limit = 50) {
  if (!productId) return [];
  const prices = readPrices();
  const cleanId = String(productId).trim();

  const matches = prices.filter(p =>
    (p.product_id && String(p.product_id) === cleanId) ||
    (p.name && p.name.toLowerCase().includes(cleanId.toLowerCase()))
  );

  // Fallback: normalized token-overlap match. Ensures recorded history is still
  // found when the query carries residual noise words (e.g. intent phrases that
  // survived entity extraction), per the normalized token-key invariant.
  if (matches.length === 0) {
    const queryKey = normalizeProductKey(cleanId);
    if (queryKey) {
      const queryTokens = new Set(queryKey.split(' '));
      for (const p of prices) {
        const recordKey = p.product_key || normalizeProductKey(p.name || '');
        if (!recordKey) continue;
        const recordTokens = recordKey.split(' ');
        const overlap = recordTokens.filter(t => queryTokens.has(t)).length;
        if (overlap >= Math.min(queryTokens.size, recordTokens.length, 2)) {
          matches.push(p);
        }
      }
    }
  }

  return matches.slice(-limit);
}

/**
 * Normalise a product name/title into a stable key for price-history matching.
 * Strips store names, noise words, and keeps brand+model+key modifiers only.
 */
export function normalizeProductKey(titleOrName = '') {
  const NOISE = new Set([
    'amazon','flipkart','meesho','myntra','nykaa','ajio','jiomart','shopsy',
    'firstcry','tatacliq','snapdeal','indiamart','blinkit','zepto','swiggy',
    'india','buy','new','original','official','genuine','authorized','pack',
    'combo','bundle','offer','deal','sale','discount','free','shipping','delivery',
    'warranty','with','for','the','and','or','in','on','at','by','of','to'
  ]);
  return String(titleOrName)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 1 && !NOISE.has(w))
    .join(' ')
    .trim();
}

const VARIANT_MODIFIERS = new Set([
  'pro', 'max', 'plus', 'ultra', 'mini', 'lite', 'fe', 'air', 'se', 'neo', 'edge', 'fold', 'flip'
]);

function isVariantCompatible(keyA = '', keyB = '') {
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;

  const tokensA = keyA.split(' ');
  const tokensB = keyB.split(' ');
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);

  // Reject if either key has a variant modifier (pro, max, plus, etc.) absent in the other
  for (const mod of VARIANT_MODIFIERS) {
    if (setA.has(mod) !== setB.has(mod)) return false;
  }

  // Reject if either key has a standalone numeric model token (e.g. 15 vs 16) absent in the other
  const numsA = tokensA.filter(t => /^\d+$/.test(t));
  const numsB = tokensB.filter(t => /^\d+$/.test(t));
  if (numsA.length > 0 && numsB.length > 0) {
    if (numsA.some(n => !setB.has(n)) || numsB.some(n => !setA.has(n))) return false;
  }

  const overlap = tokensB.filter(t => setA.has(t)).length;
  return overlap >= Math.min(setA.size, setB.size, 2) && overlap >= Math.ceil(Math.min(setA.size, setB.size) * 0.6);
}

/**
 * Return structured price history for a product.
 * Uses normalized product_key with strict variant-modifier & model-number isolation.
 */
export async function getFormattedPriceHistory(query = '', limit = 200) {
  if (!query) return { hasData: false, trackingSince: null, allPoints: [] };
  const key = normalizeProductKey(query);
  if (!key) return { hasData: false, trackingSince: null, allPoints: [] };

  const prices = readPrices();
  const matches = prices.filter(p => {
    const pk = p.product_key
      ? p.product_key
      : normalizeProductKey(p.name || '');
    return isVariantCompatible(key, pk);
  });

  if (matches.length === 0) {
    return { hasData: false, trackingSince: new Date().toISOString(), allPoints: [] };
  }

  const points = matches.slice(-limit).map(p => ({
    date: p.recorded_at || p.date || new Date().toISOString(),
    price: p.price,
    store: p.store || 'Unknown'
  }));

  const sorted = [...points].sort((a, b) => new Date(a.date) - new Date(b.date));

  return {
    hasData: sorted.length >= 2,
    trackingSince: sorted[0]?.date || new Date().toISOString(),
    allPoints: sorted
  };
}
