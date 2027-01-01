import { conflictsWithVariant, conflictsWithListing } from './offer-quality.js';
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
import zlib from 'node:zlib';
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
const MAX_PRICE_RECORDS = Math.max(
  1000,
  Math.min(25000, Number.parseInt(process.env.MAX_PRICE_RECORDS || '5000', 10) || 5000)
);
const DEDUPE_WINDOW_MS = 30 * 60 * 1000; // Suppress identical (product_key, store, price) within 30m
const REMOTE_PUSH_MIN_INTERVAL_MS = Math.max(
  60 * 1000,
  Number.parseInt(process.env.PRICE_REMOTE_PUSH_INTERVAL_MS || String(15 * 60 * 1000), 10) || (15 * 60 * 1000)
);
const REMOTE_GZIP_THRESHOLD_BYTES = 8 * 1024;

let pricesCache = null;
let flushTimer = null;
let writeQueue = Promise.resolve();
let dirty = false;

// Optional remote persistence (reuses Upstash Redis REST env vars from catalog sync)
let remoteConfigOverride = null;
let remoteLastPushMs = 0;
let remoteLastPushedHash = '';
let remotePushTimer = null;
let remotePushQueue = Promise.resolve();
let remoteWarned = false;
let remoteLastSyncedAt = null;

export function setPriceHistoryRemoteForTests(cfg) {
  remoteConfigOverride = cfg || null;
  remoteLastPushMs = 0;
  remoteWarned = false;
  remoteLastSyncedAt = null;
  if (remotePushTimer) {
    clearTimeout(remotePushTimer);
    remotePushTimer = null;
  }
}

function stripWrappingQuotes(value) {
  const s = String(value || '').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function getRemoteConfig() {
  const source = remoteConfigOverride || {
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
    key: process.env.PRICE_HISTORY_REMOTE_KEY || 'haggle:price_history:v1',
    fetchFn: globalThis.fetch
  };
  const rawUrl = stripWrappingQuotes(source.url).replace(/\/+$/, '');
  const token = stripWrappingQuotes(source.token);
  const key = stripWrappingQuotes(source.key || 'haggle:price_history:v1').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 120) || 'haggle:price_history:v1';
  if (!rawUrl || !token || typeof source.fetchFn !== 'function') return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return { url: parsed.origin + parsed.pathname.replace(/\/+$/, ''), token, key, fetchFn: source.fetchFn };
  } catch {
    return null;
  }
}

export function getPriceHistoryPersistenceStatus() {
  const remoteConfigured = Boolean(getRemoteConfig());
  return {
    mode: remoteConfigured ? 'remote-redis' : 'local-file',
    remoteConfigured,
    remoteLastSyncedAt,
    maxCapacity: MAX_PRICE_RECORDS
  };
}

function sanitizeHttpUrl(raw) {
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

async function pushPricesToRemote(snapshotJson, { skipIfUnchanged = true } = {}) {
  const remote = getRemoteConfig();
  if (!remote) return false;

  const snapHash = crypto.createHash('sha256').update(snapshotJson).digest('hex');
  if (skipIfUnchanged && snapHash === remoteLastPushedHash) {
    return true;
  }

  remotePushQueue = remotePushQueue.then(async () => {
    try {
      const payloadStr = Buffer.byteLength(snapshotJson, 'utf8') > REMOTE_GZIP_THRESHOLD_BYTES
        ? `gz:${zlib.gzipSync(Buffer.from(snapshotJson, 'utf8'), { level: 6 }).toString('base64')}`
        : snapshotJson;
      const res = await remote.fetchFn(remote.url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${remote.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(['SET', remote.key, payloadStr]),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
      });
      if (!res.ok) {
        if (!remoteWarned) {
          remoteWarned = true;
          console.warn(`[db.js] Remote price history push returned HTTP ${res.status}.`);
        }
        return false;
      }
      remoteLastPushMs = Date.now();
      remoteLastPushedHash = snapHash;
      remoteLastSyncedAt = new Date(remoteLastPushMs).toISOString();
      remoteWarned = false;
      return true;
    } catch (err) {
      if (!remoteWarned) {
        remoteWarned = true;
        console.warn('[db.js] Remote price history push failed:', err?.message || err);
      }
      return false;
    }
  });
  return remotePushQueue;
}

function scheduleRemotePush() {
  if (!getRemoteConfig() || pricesCache === null) return;
  const elapsed = Date.now() - remoteLastPushMs;
  if (elapsed >= REMOTE_PUSH_MIN_INTERVAL_MS && !remotePushTimer) {
    remoteLastPushMs = Date.now();
    pushPricesToRemote(JSON.stringify(pricesCache.slice(-MAX_PRICE_RECORDS))).catch(() => {});
    return;
  }
  if (remotePushTimer) return;
  const waitMs = Math.max(500, REMOTE_PUSH_MIN_INTERVAL_MS - elapsed);
  remotePushTimer = setTimeout(() => {
    remotePushTimer = null;
    if (pricesCache === null) return;
    pushPricesToRemote(JSON.stringify(pricesCache.slice(-MAX_PRICE_RECORDS))).catch(() => {});
  }, waitMs);
  if (remotePushTimer.unref) remotePushTimer.unref();
}

export async function flushPriceHistoryRemotePush() {
  if (remotePushTimer) {
    clearTimeout(remotePushTimer);
    remotePushTimer = null;
  }
  if (!getRemoteConfig() || pricesCache === null) return false;
  return pushPricesToRemote(JSON.stringify(pricesCache.slice(-MAX_PRICE_RECORDS)));
}

/**
 * Hydrates price_history.json from remote Upstash Redis snapshot on startup.
 * Deduplicates by (product_key, store, price, recorded_at) and sorts chronologically.
 */
export async function hydratePriceHistoryFromRemote() {
  const remote = getRemoteConfig();
  if (!remote) return { ok: false, configured: false, added: 0 };

  const prices = readPrices();
  try {
    const res = await remote.fetchFn(remote.url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${remote.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['GET', remote.key]),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
    });
    if (!res.ok) {
      console.warn(`[db.js] Remote price history hydrate returned HTTP ${res.status}.`);
      return { ok: false, configured: true, error: `HTTP ${res.status}`, added: 0 };
    }
    const payload = await res.json().catch(() => null);
    const rawStr = payload && typeof payload.result === 'string' ? payload.result : null;
    if (!rawStr) {
      if (prices.length > 0) {
        await pushPricesToRemote(JSON.stringify(prices.slice(-MAX_PRICE_RECORDS)));
      }
      return { ok: true, configured: true, added: 0, seededRemote: prices.length > 0 };
    }

    const remoteRows = rawStr.startsWith('gz:')
      ? JSON.parse(zlib.gunzipSync(Buffer.from(rawStr.slice(3), 'base64')).toString('utf8'))
      : JSON.parse(rawStr);
    if (!Array.isArray(remoteRows)) {
      return { ok: false, configured: true, error: 'Remote price history is not an array', added: 0 };
    }

    const seen = new Set(
      prices.map(p => `${p.product_key || ''}|${String(p.store || '').toLowerCase()}|${p.price}|${p.recorded_at || ''}`)
    );
    let added = 0;
    for (const row of remoteRows) {
      if (!row || !Number.isFinite(Number(row.price)) || Number(row.price) <= 0 || !row.name) continue;
      const cleanStr = (v) => String(v || '').replace(/\uFFFD/g, '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
      const name = cleanStr(row.name);
      const store = cleanStr(row.store || 'Retailer') || 'Retailer';
      const productKey = cleanStr(row.product_key) || normalizeProductKey(name);
      const price = Number(row.price);
      const recordedAt = typeof row.recorded_at === 'string' && Number.isFinite(Date.parse(row.recorded_at))
        ? new Date(row.recorded_at).toISOString()
        : new Date().toISOString();
      const sig = `${productKey}|${store.toLowerCase()}|${price}|${recordedAt}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      prices.push({
        product_id: row.product_id ? cleanStr(row.product_id).slice(0, 140) : null,
        platform_id: row.platform_id ? cleanStr(row.platform_id).toLowerCase().slice(0, 40) : null,
        buy_url: sanitizeHttpUrl(row.buy_url),
        product_key: productKey,
        name,
        store,
        price,
        currency: row.currency || 'INR',
        recorded_at: recordedAt
      });
      added++;
    }

    remoteLastSyncedAt = new Date().toISOString();
    remoteLastPushMs = Date.now();
    if (added > 0) {
      prices.sort((a, b) => Date.parse(a.recorded_at || '') - Date.parse(b.recorded_at || ''));
      if (prices.length > MAX_PRICE_RECORDS) {
        prices.splice(0, prices.length - MAX_PRICE_RECORDS);
      }
      scheduleFlush();
      console.info(`[db.js] Hydrated ${added} price history point(s) from remote store.`);
    }
    return { ok: true, configured: true, added, total: prices.length };
  } catch (err) {
    console.warn('[db.js] Remote price history hydrate failed:', err?.message || err);
    return { ok: false, configured: true, error: err?.message || 'network_error', added: 0 };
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

  await writeQueue;
  scheduleRemotePush();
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
    if (!item || item.inStock === false || item.outOfStock || conflictsWithListing(item.name, item.buyUrl)) continue;
    const rawPrice = item.price;
    const numPrice = typeof rawPrice === 'number' ? rawPrice : Number(String(rawPrice || '').replace(/^(?:₹|INR)\s*/i, '').replace(/,/g, ''));
    if (!Number.isFinite(numPrice) || numPrice <= 0) continue;

    const cleanText = (val) => String(val || '').replace(/\uFFFD/g, '').replace(/[\u0000-\u001F\u007F]/g, '').trim();
    const cleanName = cleanText(item.name || item.title || 'Product') || 'Product';
    const productKey = normalizeProductKey(cleanName);
    const storeName = cleanText(item.store || 'Retailer') || 'Retailer';
    const dedupeKey = productKey ? `${productKey}|${storeName.toLowerCase()}` : null;
    if (dedupeKey && recentMap.get(dedupeKey) === numPrice) {
      continue;
    }

    const rawPid = item.productId || item.id || null;
    const rawPlatformId = item.platformId ? cleanText(item.platformId).toLowerCase().slice(0, 40) : null;
    prices.push({
      product_id: rawPid ? cleanText(rawPid).slice(0, 140) : null,
      platform_id: rawPlatformId || null,
      buy_url: sanitizeHttpUrl(item.buyUrl || item.url),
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

export function isVariantCompatible(keyA = '', keyB = '') {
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

  // Reject explicit 4G vs 5G conflict
  const has4gA = setA.has('4g'), has5gA = setA.has('5g');
  const has4gB = setB.has('4g'), has5gB = setB.has('5g');
  if ((has4gA && !has5gA && has5gB && !has4gB) || (has5gA && !has4gA && has4gB && !has5gB)) {
    return false;
  }

  // Reject differing capacity tokens (e.g. 128gb vs 256gb, 8gb vs 12gb)
  const capA = tokensA.filter(t => /^\d+(gb|tb)$/.test(t));
  const capB = tokensB.filter(t => /^\d+(gb|tb)$/.test(t));
  if (capA.length > 0 && capB.length > 0) {
    if (capA.some(c => !setB.has(c)) || capB.some(c => !setA.has(c))) return false;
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
    return !conflictsWithVariant(query, p.name) && isVariantCompatible(key, pk);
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
