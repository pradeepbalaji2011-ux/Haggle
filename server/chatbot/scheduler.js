import { conflictsWithVariant } from '../offer-quality.js';
/**
 * server/chatbot/scheduler.js — Scheduled Price Tracker & Trending Job
 *
 * Runs periodically to:
 * 1. Track price changes on wishlisted products across all registered users.
 * 2. Re-check top popular/trending products to build rich historical price datasets.
 * 3. Group flat price_history.json records by product name, compute biggest drops,
 *    and update data/trending.json.
 */

import { historyKey } from './history-key.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { getAllUsers, saveAllUsers } from '../users.js';
import { retrieveProductData } from './retrieval.js';
import { sendMail, getPriceDropEmailHtml } from '../mailer.js';
import { normalizeProductKey, isVariantCompatible } from '../db.js';
import { searchCatalog } from '../catalog.js';
import { queryHasAccessory, isProductAccessory } from '../relevance.js';
import { resolveDataDir } from '../data-dir.js';

const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const trendingPath = path.join(DATA_DIR, 'trending.json');
const priceHistoryPath = path.join(DATA_DIR, 'price_history.json');

const POPULAR_TRACK_LIST = [
  'iPhone 16',
  'Samsung Galaxy S24',
  'boAt Airdopes 141',
  'MacBook Air M2',
  'Sony WH-1000XM5',
  'OnePlus 12R',
  'Redmi Note 13',
  'Smart TV 55 inch'
];

function readPriceHistory() {
  try {
    const raw = fs.readFileSync(priceHistoryPath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Computes top price drops by grouping records by product name
 */
export function computeBiggestDrops(records) {
  if (!Array.isArray(records) || records.length === 0) return [];

  // Group by normalized product_key (fallback to lowercase name) so wording variations match
  const grouped = new Map();
  for (const r of records) {
    if (!r.name || !r.price || Number(r.price) <= 0) continue;
    const key = historyKey(r, r.product_key || normalizeProductKey(r.name) || r.name.toLowerCase().trim());
    if (!key) continue;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(r);
  }

  const drops = [];
  const now = Date.now();

  for (const [, items] of grouped.entries()) {
    if (items.length < 2) continue;
    // Sort chronological: oldest to newest
    items.sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at));

    const latest = items[items.length - 1];
    // Find an older record (at least 1 day ago, or earliest)
    const earlier = items.find(i => (now - new Date(i.recorded_at).getTime()) >= 24 * 3600 * 1000) || items[0];

    if (earlier && Number(earlier.price) > Number(latest.price) && Date.parse(earlier.recorded_at) < Date.parse(latest.recorded_at)) {
      const dropAmount = Number(earlier.price) - Number(latest.price);
      const dropPercent = Math.round((dropAmount / Number(earlier.price)) * 100);
      // Guard against bogus mismatched-accessory drops (> 75%)
      if (dropPercent >= 2 && dropPercent <= 75) {
        drops.push({
          name: latest.name,
          price: Number(latest.price),
          oldPrice: Number(earlier.price),
          drop: dropAmount,
          dropPercent,
          store: latest.store || 'Online'
        });
      }
    }
  }

  drops.sort((a, b) => b.dropPercent - a.dropPercent);
  return drops.slice(0, 10);
}

/**
 * Updates data/trending.json with real stats
 */
export function refreshTrendingData() {
  try {
    const history = readPriceHistory();
    const biggestDrops = computeBiggestDrops(history);

    // Get wishlisted products from registered users
    const users = getAllUsers() || [];
    const wishlistItems = [];
    users.forEach(u => {
      if (Array.isArray(u.wishlist)) {
        u.wishlist.forEach(w => {
          if (w && w.name) wishlistItems.push(w.name);
        });
      }
    });

    const uniqueWishlist = Array.from(new Set(wishlistItems)).slice(0, 10);

    const trendingPayload = {
      updatedAt: new Date().toISOString(),
      trending: POPULAR_TRACK_LIST.map(name => ({ name })),
      biggestDrops,
      mostWishlisted: uniqueWishlist.map(name => ({ name })),
      recentSearches: POPULAR_TRACK_LIST
    };

    const tmpFile = `${trendingPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(trendingPayload, null, 2), 'utf8');
    try {
      fs.renameSync(tmpFile, trendingPath);
    } catch {
      fs.copyFileSync(tmpFile, trendingPath);
      try { fs.unlinkSync(tmpFile); } catch {}
    }
    console.log(`[scheduler] Trending data refreshed — ${biggestDrops.length} drops, ${uniqueWishlist.length} wishlisted items`);
  } catch (err) {
    console.warn('[scheduler] Trending refresh error:', err.message);
  }
}

/**
 * Checks registered users' priceAlerts against live prices and sends email notifications
 * when a product drops to or below targetPrice (with 24h anti-spam cooldown).
 */
export async function checkAndSendPriceAlerts(fetchProductFn = retrieveProductData, sendMailFn = sendMail, maxLookups = 4) {
  const users = getAllUsers() || [];
  const now = Date.now();
  const COOLDOWN_MS = 24 * 60 * 60 * 1000;
  const queryCache = new Map();
  const notifications = []; // { userId, alertId, notifiedAt, notifiedPrice }
  let sentCount = 0;

  for (const user of users) {
    if (!user?.email || !Array.isArray(user.priceAlerts) || user.priceAlerts.length === 0) continue;

    for (const alert of user.priceAlerts) {
      const targetPrice = Number(alert?.targetPrice);
      if (!alert?.name || !Number.isFinite(targetPrice) || targetPrice <= 0) continue;

      // Skip if already notified within 24h at same or lower price
      if (alert.lastNotifiedAt && (now - new Date(alert.lastNotifiedAt).getTime()) < COOLDOWN_MS) {
        continue;
      }

      const queryKey = alert.name.trim().toLowerCase();
      let retrieved = queryCache.get(queryKey);
      if (retrieved === undefined) {
        if (queryCache.size >= maxLookups) continue; // cap live lookups per cycle
        try {
          retrieved = await fetchProductFn(alert.name, false);
        } catch {
          retrieved = { products: [] };
        }
        queryCache.set(queryKey, retrieved);
      }

      let products = Array.isArray(retrieved?.products) ? retrieved.products : [];
      // Fallback to persistent catalog (covers Myntra/Tata CLiQ/etc. synced via extension)
      if (products.length === 0) {
        try {
          const cat = searchCatalog(alert.name, 10);
          products = Array.isArray(cat?.products) ? cat.products : [];
        } catch {}
      }
      if (products.length === 0) continue;

      const alertKey = normalizeProductKey(alert.name);
      const wantsAccessory = queryHasAccessory(alert.name);
      let bestOffer = null;
      for (const p of products) {
        const pName = p?.name || p?.title || '';
        if (!wantsAccessory && isProductAccessory(pName)) continue;
        const pKey = normalizeProductKey(pName);
        if (alertKey && pKey && !isVariantCompatible(alertKey, pKey)) continue;
        if (p.inStock === false || p.outOfStock || conflictsWithVariant(alert.name, pName)) continue;
        const pPrice = Number(p.price ?? p.lowestPrice);
        if (Number.isFinite(pPrice) && pPrice > 0 && (!bestOffer || pPrice < bestOffer.price)) {
          bestOffer = { price: pPrice, store: p.store || 'Verified Store', buyUrl: p.buyUrl || '' };
        }
      }

      if (bestOffer && bestOffer.price <= targetPrice) {
        const safeAlertName = String(alert.name || '').replace(/[\r\n\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 120);
        const html = getPriceDropEmailHtml(safeAlertName, bestOffer.price, targetPrice, bestOffer.store, bestOffer.buyUrl);
        const ok = await sendMailFn(user.email, `Price Drop: ${safeAlertName} is now ₹${bestOffer.price.toLocaleString('en-IN')}`, html);
        if (ok) {
          notifications.push({
            userId: String(user.id),
            alertId: String(alert.id || alert.productId),
            notifiedAt: new Date(now).toISOString(),
            notifiedPrice: bestOffer.price
          });
          sentCount++;
        }
      }
    }
  }

  // Re-read latest users snapshot so concurrent registrations/profile/wishlist edits are never overwritten
  if (notifications.length > 0) {
    const freshUsers = getAllUsers() || [];
    let dirty = false;
    for (const note of notifications) {
      const targetUser = freshUsers.find(u => String(u.id) === note.userId);
      if (!targetUser || !Array.isArray(targetUser.priceAlerts)) continue;
      const targetAlert = targetUser.priceAlerts.find(a => String(a.id || a.productId) === note.alertId);
      if (targetAlert) {
        targetAlert.lastNotifiedAt = note.notifiedAt;
        targetAlert.lastNotifiedPrice = note.notifiedPrice;
        targetUser.updatedAt = note.notifiedAt;
        dirty = true;
      }
    }
    if (dirty) {
      saveAllUsers(freshUsers);
    }
  }
  return sentCount;
}

function canonicalUrlKey(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    return pathname && pathname !== '/' ? `${host}${pathname}` : null;
  } catch {
    return null;
  }
}

/**
 * Checks newly observed product prices (e.g. from Chrome extension syncs)
 * directly against all users' priceAlerts — zero scraping or SerpApi usage.
 * Enforces strict variant compatibility and 24h anti-spam cooldown (allowing
 * an immediate re-alert if the newly observed price drops strictly lower).
 */
export async function checkObservedPricesAgainstAlerts(observedProducts = [], sendMailFn = sendMail) {
  if (!Array.isArray(observedProducts) || observedProducts.length === 0) {
    return { sentCount: 0, matchedAlerts: 0 };
  }

  const normalized = [];
  for (const raw of observedProducts) {
    if (!raw || raw.inStock === false || raw.outOfStock) continue;
    const price = Number(raw.price ?? raw.lowestPrice);
    const name = String(raw.name || raw.title || '').replace(/[\r\n\x00-\x1f\x7f]+/g, ' ').trim();
    if (!Number.isFinite(price) || price <= 0 || !name) continue;
    normalized.push({
      productId: raw.productId || raw.id ? String(raw.productId || raw.id).trim() : null,
      urlKey: canonicalUrlKey(raw.buyUrl || raw.url),
      productKey: normalizeProductKey(name),
      name,
      price,
      store: String(raw.store || 'Verified Store').trim().slice(0, 80),
      buyUrl: typeof raw.buyUrl === 'string' ? raw.buyUrl.trim() : ''
    });
  }
  if (normalized.length === 0) return { sentCount: 0, matchedAlerts: 0 };

  const users = getAllUsers() || [];
  const now = Date.now();
  const COOLDOWN_MS = 24 * 60 * 60 * 1000;
  const notifications = [];
  let sentCount = 0;
  let matchedAlerts = 0;

  for (const user of users) {
    if (!user?.email || !Array.isArray(user.priceAlerts) || user.priceAlerts.length === 0) continue;

    for (const alert of user.priceAlerts) {
      const targetPrice = Number(alert?.targetPrice);
      if (!alert?.name || !Number.isFinite(targetPrice) || targetPrice <= 0) continue;

      const alertId = String(alert.id || alert.productId || '').trim();
      const alertUrlKey = canonicalUrlKey(alert.buyUrl);
      const alertKey = normalizeProductKey(alert.name);

      let bestOffer = null;
      for (const item of normalized) {
        const idMatch = alertId && item.productId && alertId === item.productId;
        const urlMatch = alertUrlKey && item.urlKey && alertUrlKey === item.urlKey;
        const keyMatch = alertKey && item.productKey && isVariantCompatible(alertKey, item.productKey);
        if (!idMatch && !urlMatch && !keyMatch) continue;
        if (conflictsWithVariant(alert.name, item.name)) continue;
        if (!bestOffer || item.price < bestOffer.price) {
          bestOffer = item;
        }
      }

      if (!bestOffer || bestOffer.price > targetPrice) continue;
      matchedAlerts++;

      const inCooldown = alert.lastNotifiedAt && (now - new Date(alert.lastNotifiedAt).getTime()) < COOLDOWN_MS;
      const lastPrice = Number(alert.lastNotifiedPrice);
      const strictlyLower = Number.isFinite(lastPrice) && lastPrice > 0 && bestOffer.price < lastPrice;
      if (inCooldown && !strictlyLower) continue;

      const safeAlertName = String(alert.name || '').replace(/[\r\n\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 120);
      const html = getPriceDropEmailHtml(safeAlertName, bestOffer.price, targetPrice, bestOffer.store, bestOffer.buyUrl);
      let ok = false;
      try {
        ok = await sendMailFn(
          user.email,
          `Price Drop: ${safeAlertName} is now ₹${Math.round(bestOffer.price).toLocaleString('en-IN')}`,
          html
        );
      } catch {
        ok = false;
      }

      if (ok) {
        notifications.push({
          userId: String(user.id),
          alertId: String(alert.id || alert.productId),
          notifiedAt: new Date(now).toISOString(),
          notifiedPrice: bestOffer.price
        });
        sentCount++;
      }
    }
  }

  if (notifications.length > 0) {
    const freshUsers = getAllUsers() || [];
    let dirty = false;
    for (const note of notifications) {
      const targetUser = freshUsers.find(u => String(u.id) === note.userId);
      if (!targetUser || !Array.isArray(targetUser.priceAlerts)) continue;
      const targetAlert = targetUser.priceAlerts.find(a => String(a.id || a.productId) === note.alertId);
      if (targetAlert) {
        targetAlert.lastNotifiedAt = note.notifiedAt;
        targetAlert.lastNotifiedPrice = note.notifiedPrice;
        targetUser.updatedAt = note.notifiedAt;
        dirty = true;
      }
    }
    if (dirty) {
      saveAllUsers(freshUsers);
    }
  }

  return { sentCount, matchedAlerts };
}

let trendingDebounceTimer = null;
export function scheduleTrendingRefresh(delayMs = 2000) {
  if (trendingDebounceTimer) return;
  trendingDebounceTimer = setTimeout(() => {
    trendingDebounceTimer = null;
    refreshTrendingData();
  }, delayMs);
  if (trendingDebounceTimer.unref) trendingDebounceTimer.unref();
}

/**
 * Background polling cycle that re-checks products and appends to price history
 */
let isCycleRunning = false;

export async function runPriceTrackerCycle() {
  if (isCycleRunning) return;
  isCycleRunning = true;
  try {
    const users = getAllUsers() || [];
    const targets = new Set(POPULAR_TRACK_LIST.slice(0, 4));

    users.forEach(u => {
      if (Array.isArray(u.wishlist)) {
        u.wishlist.slice(0, 2).forEach(w => {
          if (w && w.name) targets.add(w.name);
        });
      }
    });

    // Re-check up to 4 targets per cycle to respect API rate limits
    const cycleList = Array.from(targets).slice(0, 4);
    for (const item of cycleList) {
      try {
        await retrieveProductData(item, false);
      } catch (err) {
        // Continue silently
      }
    }

    await checkAndSendPriceAlerts();
    refreshTrendingData();
  } catch (err) {
    console.warn('[scheduler] Price tracker cycle error:', err.message);
  } finally {
    isCycleRunning = false;
  }
}

export const DEFAULT_SCHEDULER_INTERVAL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MIN_SCHEDULER_INTERVAL_MS = 60 * 60 * 1000; // 1 hour hard floor

export function isPriceSchedulerEnabled() {
  return String(process.env.ENABLE_PRICE_SCHEDULER || 'false').trim().toLowerCase() === 'true';
}

export function resolveSchedulerIntervalMs(overrideMs) {
  const envVal = Number.parseInt(process.env.PRICE_SCHEDULER_INTERVAL_MS || '', 10);
  const candidate = Number.isFinite(Number(overrideMs)) && Number(overrideMs) > 0
    ? Number(overrideMs)
    : (Number.isFinite(envVal) && envVal > 0 ? envVal : DEFAULT_SCHEDULER_INTERVAL_MS);
  return Math.max(MIN_SCHEDULER_INTERVAL_MS, candidate);
}

export function getPriceSchedulerStatus() {
  const enabled = isPriceSchedulerEnabled();
  const intervalMs = resolveSchedulerIntervalMs();
  return {
    enabled,
    intervalMinutes: Math.round(intervalMs / 60000),
    running: isCycleRunning
  };
}

/**
 * Starts the scheduled price history background job.
 * Disabled by default to prevent excessive outbound bandwidth on Render;
 * opt in with ENABLE_PRICE_SCHEDULER=true (defaults to a 12h interval, min 1h).
 * Trending data still refreshes locally from disk on startup (0 outbound bytes).
 * @param {number} [intervalMs] Optional interval override (floored to 1 hour)
 */
export function startPriceScheduler(intervalMs) {
  // Always refresh trending stats locally from existing disk records (zero network usage)
  const trendingBootTimer = setTimeout(() => {
    refreshTrendingData();
  }, 3000);
  if (trendingBootTimer.unref) trendingBootTimer.unref();

  if (!isPriceSchedulerEnabled()) {
    console.log('[scheduler] Background live price scraping disabled by default (set ENABLE_PRICE_SCHEDULER=true to enable, or use GitHub Actions cron).');
    return null;
  }

  const effectiveIntervalMs = resolveSchedulerIntervalMs(intervalMs);
  const timer = setInterval(() => {
    runPriceTrackerCycle();
  }, effectiveIntervalMs);
  if (timer.unref) timer.unref();

  console.log(`[scheduler] Price history background scheduler started (${Math.round(effectiveIntervalMs / 60000)}m interval, no startup scrape burst)`);
  return timer;
}
