/**
 * server/refresh-queue.js — Prioritized Product & Price Auto-Refresh Engine
 *
 * Builds an anonymized, deduplicated refresh queue from:
 *   1. Active price alerts across users
 *   2. Saved wishlist items across users
 *   3. Stale verified catalog products (oldest lastUpdatedAt first)
 *   4. Popular Indian shopping discovery queries
 *
 * Never exposes user PII (emails, names, IDs, phones, or target prices).
 * Server-side refreshes are bounded, rate-cooled, and concurrency-locked.
 */

import { getAllUsers } from './users.js';
import { exportCatalogEntries, upsertCatalogProducts } from './catalog.js';
import { matchPlatform } from './platforms.js';
import { searchShopping } from './providers/hybrid.js';
import { recordPrices } from './db.js';
import { checkObservedPricesAgainstAlerts, scheduleTrendingRefresh } from './chatbot/scheduler.js';
import { classifyProductCategory, getCategoryLabel, getProductUniqueKey } from './category.js';

export const DEFAULT_POPULAR_QUERIES = [
  'iPhone 16',
  'Samsung Galaxy S25',
  'Sony WH-1000XM5',
  'MacBook Air M3',
  'Nike Running Shoes',
  'Philips Air Fryer',
  'Minimalist Vitamin C Serum',
  'Cotton Kurta Men',
  'Noise Smartwatch',
  'FirstCry Baby Stroller',
  'Smart TV 55 inch',
  'American Tourister Backpack',
  'Prestige Mixer Grinder',
  'Puma Sneakers',
  'boAt Airdopes 141',
  'iPad Air M2',
  'Philips Beard Trimmer',
  'Milton Thermosteel Flask',
  'Canon DSLR Camera',
  'Boldfit Yoga Mat',
  'Casio Analog Watch',
  'Levi Jeans',
  'JBL Flip 6 Speaker',
  'OnePlus 13'
];

export const DEFAULT_STALE_AFTER_MS = 6 * 60 * 60 * 1000; // 6 hours
const QUERY_COOLDOWN_MS = 2 * 60 * 60 * 1000; // 2 hours per query unless forced
const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
const MIN_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_QUERIES_PER_RUN = 8;

let isRunning = false;
let lastRun = null;
let refreshTimer = null;
let popularQueryCursor = 0;
const queryLastRun = new Map(); // normalized query -> timestamp ms

// Optional dependency overrides for unit testing
let depsOverride = null;
export function setRefreshDepsForTests(overrides) {
  depsOverride = overrides || null;
  if (!overrides) {
    isRunning = false;
    lastRun = null;
    queryLastRun.clear();
  }
}

function getDeps() {
  return {
    getAllUsers: depsOverride?.getAllUsers || getAllUsers,
    exportCatalogEntries: depsOverride?.exportCatalogEntries || exportCatalogEntries,
    searchShopping: depsOverride?.searchShopping || searchShopping,
    upsertCatalogProducts: depsOverride?.upsertCatalogProducts || upsertCatalogProducts,
    recordPrices: depsOverride?.recordPrices || recordPrices,
    checkObservedPricesAgainstAlerts: depsOverride?.checkObservedPricesAgainstAlerts || checkObservedPricesAgainstAlerts,
    scheduleTrendingRefresh: depsOverride?.scheduleTrendingRefresh || scheduleTrendingRefresh,
    delayMs: depsOverride?.delayMs ?? 1200
  };
}

function cleanText(raw, maxLen = 140) {
  if (raw == null) return '';
  return String(raw)
    .replace(/\uFFFD/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function safeRetailerUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 2048);
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const fullUrl = parsed.toString();
    const platform = matchPlatform(fullUrl);
    if (!platform) return null;
    return { url: fullUrl, platformId: platform.id, store: platform.name };
  } catch {
    return null;
  }
}

function canonicalUrlKey(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname.toLowerCase().replace(/^www\./, '')}${parsed.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return url.toLowerCase();
  }
}

function toShortSearchQuery(title) {
  const cleaned = cleanText(title, 100)
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length < 3) return '';
  const words = cleaned.split(' ').slice(0, 7);
  return words.join(' ');
}

function parseIsoMs(val) {
  if (typeof val !== 'string' || !val.trim()) return 0;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Interleaves URL items round-robin by platformId while preserving priority order
 * inside each platform lane (alert -> wishlist -> oldest stale catalog).
 */
export function interleaveUrlsByPlatform(urlItems = []) {
  const lanes = new Map();
  const order = [];
  for (const item of urlItems) {
    if (!item || !item.platformId) continue;
    if (!lanes.has(item.platformId)) {
      lanes.set(item.platformId, []);
      order.push(item.platformId);
    }
    lanes.get(item.platformId).push(item);
  }
  const result = [];
  let idx = 0;
  while (true) {
    let pushedAny = false;
    for (const pid of order) {
      const lane = lanes.get(pid);
      if (idx < lane.length) {
        result.push(lane[idx]);
        pushedAny = true;
      }
    }
    if (!pushedAny) break;
    idx++;
  }
  return result;
}

/**
 * Interleaves URL items so consecutive checks cover UNIQUE products across
 * BOTH different categories AND different platforms, avoiding recently checked keys
 * until the fresh pool is exhausted.
 */
export function interleaveUrlsByPlatformAndCategory(urlItems = [], { excludeKeys = [] } = {}) {
  const seenKeys = new Set();
  const deduped = [];
  for (const item of (Array.isArray(urlItems) ? urlItems : [])) {
    if (!item || !item.platformId) continue;
    const uKey = item.uniqueKey || getProductUniqueKey(item);
    if (uKey && seenKeys.has(uKey)) continue;
    if (uKey) seenKeys.add(uKey);
    const category = item.category || classifyProductCategory(item);
    deduped.push({
      ...item,
      category,
      categoryLabel: item.categoryLabel || getCategoryLabel(category),
      uniqueKey: uKey || ''
    });
  }

  const excludeSet = new Set(
    (Array.isArray(excludeKeys) ? excludeKeys : [])
      .map(k => String(k || '').toLowerCase().trim())
      .filter(Boolean)
  );

  const fresh = [];
  const previouslySeen = [];
  for (const item of deduped) {
    if (item.uniqueKey && excludeSet.has(item.uniqueKey)) {
      previouslySeen.push(item);
    } else {
      fresh.push(item);
    }
  }

  const orderPool = (pool) => {
    const remaining = [...pool];
    const out = [];
    const platCount = new Map();
    const catCount = new Map();
    let prevPlat = null;
    let prevCat = null;

    while (remaining.length > 0) {
      let bestIdx = 0;
      let bestScore = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const it = remaining[i];
        const pCnt = platCount.get(it.platformId) || 0;
        const cCnt = catCount.get(it.category) || 0;
        const samePlatPenalty = it.platformId === prevPlat ? 100 : 0;
        const sameCatPenalty = it.category === prevCat ? 80 : 0;
        const priorityWeight = (Number(it.priority) || 3) * 2;
        const score = sameCatPenalty + samePlatPenalty + cCnt * 12 + pCnt * 10 + priorityWeight + i * 0.001;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      const [picked] = remaining.splice(bestIdx, 1);
      out.push(picked);
      prevPlat = picked.platformId;
      prevCat = picked.category;
      platCount.set(picked.platformId, (platCount.get(picked.platformId) || 0) + 1);
      catCount.set(picked.category, (catCount.get(picked.category) || 0) + 1);
    }
    return out;
  };

  return [...orderPool(fresh), ...orderPool(previouslySeen)];
}

/**
 * Builds a prioritized, anonymized refresh queue.
 * When `interleave: true` is passed, URLs rotate round-robin across all platforms.
 * When `diversify: true` is also passed, URLs rotate across UNIQUE products from
 * DIFFERENT categories AND different platforms, avoiding `excludeKeys` until exhausted.
 */
export function buildRefreshQueue(options = {}) {
  const deps = getDeps();
  const limit = Math.max(1, Math.min(120, Math.floor(Number(options.limit) || 15)));
  const mode = ['all', 'urls', 'queries'].includes(options.mode) ? options.mode : 'all';
  const interleave = Boolean(options.interleave);
  const diversify = Boolean(options.diversify);
  const excludeKeys = Array.isArray(options.excludeKeys) ? options.excludeKeys : [];
  const staleAfterMs = Math.max(60 * 1000, Number(options.staleAfterMs) || DEFAULT_STALE_AFTER_MS);
  const now = Number(options.now) || Date.now();
  const staleCutoff = now - staleAfterMs;

  const seenUrls = new Set();
  const seenQueries = new Set();
  const urls = [];
  const queries = [];

  let alertCount = 0;
  let wishlistCount = 0;
  let staleCatalogCount = 0;

  const pushUrl = (rawUrl, name, reason, priority, lastUpdatedAt = null) => {
    const valid = safeRetailerUrl(rawUrl);
    if (!valid) return;
    const key = canonicalUrlKey(valid.url);
    if (seenUrls.has(key)) return;
    seenUrls.add(key);
    const cleanName = cleanText(name, 120);
    const category = classifyProductCategory({ name: cleanName, platformId: valid.platformId, store: valid.store });
    const uniqueKey = getProductUniqueKey({ name: cleanName, buyUrl: valid.url });
    urls.push({
      type: 'url',
      url: valid.url,
      platformId: valid.platformId,
      store: valid.store,
      name: cleanName,
      category,
      categoryLabel: getCategoryLabel(category),
      uniqueKey,
      reason,
      priority,
      lastUpdatedAt: lastUpdatedAt || null
    });
  };

  const pushQuery = (rawQuery, reason, priority) => {
    const q = toShortSearchQuery(rawQuery);
    if (!q) return;
    const key = q.toLowerCase();
    if (seenQueries.has(key)) return;
    seenQueries.add(key);
    queries.push({
      type: 'query',
      query: q,
      reason,
      priority
    });
  };

  // Tier 1 & 2: Active price alerts and saved wishlists (anonymized — zero PII)
  let users = [];
  try {
    users = deps.getAllUsers() || [];
  } catch {
    users = [];
  }

  for (const user of users) {
    if (!user || typeof user !== 'object') continue;
    const alerts = Array.isArray(user.priceAlerts) ? user.priceAlerts : [];
    for (const a of alerts) {
      if (!a || !a.name) continue;
      alertCount++;
      if (a.buyUrl) pushUrl(a.buyUrl, a.name, 'alert', 1, a.updatedAt || a.createdAt);
      pushQuery(a.name, 'alert', 1);
    }
  }

  for (const user of users) {
    if (!user || typeof user !== 'object') continue;
    const wishlist = Array.isArray(user.wishlist) ? user.wishlist : [];
    for (const w of wishlist) {
      if (!w || !w.name) continue;
      wishlistCount++;
      if (w.buyUrl) pushUrl(w.buyUrl, w.name, 'wishlist', 2, w.addedAt);
      pushQuery(w.name, 'wishlist', 2);
    }
  }

  // Tier 3: Stale verified catalog products (oldest first)
  let catalog = [];
  try {
    catalog = deps.exportCatalogEntries() || [];
  } catch {
    catalog = [];
  }

  const staleEntries = catalog
    .filter(p => p && p.buyUrl && p.name && parseIsoMs(p.lastUpdatedAt) < staleCutoff)
    .sort((a, b) => parseIsoMs(a.lastUpdatedAt) - parseIsoMs(b.lastUpdatedAt));

  staleCatalogCount = staleEntries.length;
  const maxCatalogScan = (interleave || diversify) ? 400 : 100;
  for (const entry of staleEntries.slice(0, maxCatalogScan)) {
    pushUrl(entry.buyUrl, entry.name, 'stale-catalog', 3, entry.lastUpdatedAt);
    pushQuery(entry.name, 'stale-catalog', 3);
  }

  // When diversifying for Turbo mode, include remaining verified catalog items (lower priority)
  // so every category gets covered even when stale items are skewed toward one category.
  if (diversify) {
    const fresherEntries = catalog
      .filter(p => p && p.buyUrl && p.name && parseIsoMs(p.lastUpdatedAt) >= staleCutoff)
      .sort((a, b) => parseIsoMs(a.lastUpdatedAt) - parseIsoMs(b.lastUpdatedAt));
    for (const entry of fresherEntries.slice(0, 400)) {
      pushUrl(entry.buyUrl, entry.name, 'catalog', 4, entry.lastUpdatedAt);
    }
  }

  // Tier 4: Rotating multi-category discovery queries (ensures continuous variety across categories)
  for (let i = 0; i < DEFAULT_POPULAR_QUERIES.length; i++) {
    const term = DEFAULT_POPULAR_QUERIES[(popularQueryCursor + i) % DEFAULT_POPULAR_QUERIES.length];
    pushQuery(term, 'trending', 4);
  }
  popularQueryCursor = (popularQueryCursor + 4) % DEFAULT_POPULAR_QUERIES.length;

  const orderedUrls = diversify
    ? interleaveUrlsByPlatformAndCategory(urls, { excludeKeys })
    : (interleave ? interleaveUrlsByPlatform(urls) : urls);
  const finalUrls = mode === 'queries' ? [] : orderedUrls.slice(0, limit);
  const finalQueries = mode === 'urls' ? [] : queries.slice(0, limit);
  const platformsIncluded = [...new Set(finalUrls.map(u => u.platformId).filter(Boolean))];
  const categoriesIncluded = [...new Set(finalUrls.map(u => u.category).filter(Boolean))];

  return {
    generatedAt: new Date(now).toISOString(),
    staleAfterHours: Math.round((staleAfterMs / (60 * 60 * 1000)) * 10) / 10,
    interleaved: interleave || diversify,
    diversified: diversify,
    platformsIncluded,
    categoriesIncluded,
    counts: {
      alerts: alertCount,
      wishlists: wishlistCount,
      staleCatalog: staleCatalogCount,
      trending: DEFAULT_POPULAR_QUERIES.length
    },
    urls: finalUrls,
    queries: finalQueries
  };
}

function sleep(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

/**
 * Executes one bounded server-side refresh cycle across prioritized stale queries.
 */
export async function runScheduledRefresh(options = {}) {
  if (isRunning) {
    return { ok: false, busy: true, error: 'A price refresh cycle is already running.' };
  }

  const deps = getDeps();
  const maxQueries = Math.max(1, Math.min(MAX_QUERIES_PER_RUN, Math.floor(Number(options.maxQueries) || 4)));
  const force = Boolean(options.force);
  const now = Number(options.now) || Date.now();
  const startedAt = Date.now();

  isRunning = true;
  try {
    const queue = buildRefreshQueue({
      limit: maxQueries * 4,
      mode: 'queries',
      staleAfterMs: options.staleAfterMs,
      now
    });

    const eligible = queue.queries.filter(item => {
      if (force) return true;
      const last = queryLastRun.get(item.query.toLowerCase()) || 0;
      return (now - last) >= QUERY_COOLDOWN_MS;
    }).slice(0, maxQueries);

    let productsFound = 0;
    let accepted = 0;
    let pricePointsRecorded = 0;
    let alertsTriggered = 0;
    let errorsCount = 0;
    const checkedQueries = [];

    for (let i = 0; i < eligible.length; i++) {
      const { query, reason } = eligible[i];
      try {
        const res = await deps.searchShopping(query);
        queryLastRun.set(query.toLowerCase(), now);
        checkedQueries.push({ query, reason });

        const products = Array.isArray(res?.products) ? res.products : [];
        productsFound += products.length;

        const priced = products.filter(p => p && p.inStock !== false && !p.outOfStock && Number(p.price ?? p.lowestPrice) > 0 && (p.name || p.title) && p.store);
        if (priced.length > 0) {
          const upsertRes = deps.upsertCatalogProducts(priced, 'auto-refresh');
          accepted += Number(upsertRes?.accepted ?? upsertRes ?? 0) || 0;
          try {
            const pts = await deps.recordPrices(priced);
            pricePointsRecorded += Number(pts) || 0;
            if (pts > 0) deps.scheduleTrendingRefresh();
          } catch {}
          try {
            const alertRes = await deps.checkObservedPricesAgainstAlerts(priced);
            alertsTriggered += Number(alertRes?.sentCount) || 0;
          } catch {}
        }
      } catch {
        errorsCount++;
      }

      if (i < eligible.length - 1 && deps.delayMs > 0) {
        await sleep(deps.delayMs);
      }
    }

    const summary = {
      ok: true,
      lastRunAt: new Date().toISOString(),
      queriesChecked: checkedQueries.length,
      queries: checkedQueries,
      productsFound,
      accepted,
      pricePointsRecorded,
      alertsTriggered,
      errorsCount,
      durationMs: Date.now() - startedAt
    };
    lastRun = summary;
    return summary;
  } finally {
    isRunning = false;
  }
}

export function getRefreshStatus() {
  const queue = buildRefreshQueue({ limit: 5, mode: 'all' });
  return {
    running: isRunning,
    autoRefreshEnabled: process.env.ENABLE_AUTO_REFRESH === 'true',
    intervalMinutes: Math.round(getConfiguredIntervalMs() / 60000),
    queueCounts: queue.counts,
    lastRun
  };
}

function getConfiguredIntervalMs() {
  const raw = Number(process.env.AUTO_REFRESH_INTERVAL_MS);
  if (Number.isFinite(raw) && raw >= MIN_INTERVAL_MS) return raw;
  return DEFAULT_INTERVAL_MS;
}

/**
 * Starts optional in-process scheduled refreshes when ENABLE_AUTO_REFRESH=true.
 */
export function startAutoRefreshScheduler() {
  if (process.env.ENABLE_AUTO_REFRESH !== 'true') return false;
  if (refreshTimer) return true;

  const intervalMs = getConfiguredIntervalMs();
  const initialDelay = 90 * 1000;

  const initTimer = setTimeout(() => {
    runScheduledRefresh({ maxQueries: 4 })
      .then(res => {
        if (res.ok) {
          console.info(`[auto-refresh] Initial sweep: ${res.queriesChecked} queries, ${res.accepted} catalog updates, ${res.alertsTriggered} alerts.`);
        }
      })
      .catch(() => {});
  }, initialDelay);
  if (typeof initTimer.unref === 'function') initTimer.unref();

  refreshTimer = setInterval(() => {
    runScheduledRefresh({ maxQueries: 4 })
      .then(res => {
        if (res.ok) {
          console.info(`[auto-refresh] Scheduled sweep: ${res.queriesChecked} queries, ${res.accepted} catalog updates, ${res.alertsTriggered} alerts.`);
        }
      })
      .catch(() => {});
  }, intervalMs);
  if (typeof refreshTimer.unref === 'function') refreshTimer.unref();

  console.info(`[auto-refresh] Scheduler enabled (every ${Math.round(intervalMs / 60000)}m).`);
  return true;
}
