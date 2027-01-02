import { normalizePhotoUrl } from '../public/js/photo-url.js';
import { conflictsWithListing } from './offer-quality.js';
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
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { resolveDataDir } from './data-dir.js';
import { TOP_PLATFORMS, matchPlatform } from './platforms.js';
import { validateAndCleanBuyUrl } from './links.js';
import { filterRelevantProducts } from './relevance.js';
import { productAttributes } from '../public/js/product-attributes.js';
import { buildProductSeoTags, SEO_VERSION } from './seo-engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_SEED_FILE = path.join(__dirname, '../data/catalog.seed.json');
const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
let catalogFilePath = path.join(DATA_DIR, 'catalog.json');
let seedFilePathOverride = undefined; // undefined = auto (local dir seed or REPO_SEED_FILE), null = disabled
const MAX_CATALOG_ENTRIES = Math.max(3000, Math.min(25000, Number.parseInt(process.env.MAX_CATALOG_ENTRIES || '10000', 10) || 10000));
const FLUSH_DEBOUNCE_MS = 1200;
const REMOTE_PUSH_MIN_INTERVAL_MS = Math.max(
  60 * 1000,
  Number.parseInt(process.env.CATALOG_REMOTE_PUSH_INTERVAL_MS || String(10 * 60 * 1000), 10) || (10 * 60 * 1000)
);
const REMOTE_GZIP_THRESHOLD_BYTES = 8 * 1024;
const REMOTE_PLAIN_LIMIT_BYTES = 750 * 1024;
const REMOTE_CHUNK_CHAR_LIMIT = 650 * 1024;

const PLATFORM_BY_ID = new Map(TOP_PLATFORMS.map(p => [p.id, p]));

let revision = 0;
export function catalogRevision() { return revision; }

let catalogMap = null; // Map<canonicalKey, entry>
let flushTimer = null;
let writeQueue = Promise.resolve();
let dirty = false;
let loadedSeedCount = 0;

// Optional remote persistence (Upstash Redis REST API)
let remoteConfigOverride = null; // used in unit tests
let remoteLastSyncedAt = null;
let remoteLastError = null;
let remoteLastPushBytes = 0;
let remoteLastPushMs = 0;
let remoteLastPushedHash = '';
let remotePushTimer = null;
let remotePushQueue = Promise.resolve();
let remoteWarned = false;

export function setCatalogFileForTests(customPath, seedPath = null) {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (remotePushTimer) {
    clearTimeout(remotePushTimer);
    remotePushTimer = null;
  }
  dirty = false;
  revision++;
  catalogMap = null;
  loadedSeedCount = 0;
  remoteLastSyncedAt = null;
  remoteLastError = null;
  remoteLastPushBytes = 0;
  remoteLastPushMs = 0;
  remoteLastPushedHash = '';
  remoteWarned = false;
  catalogFilePath = customPath || path.join(DATA_DIR, 'catalog.json');
  seedFilePathOverride = customPath ? seedPath : undefined;
}

export function setRemoteConfigForTests(cfg) {
  remoteConfigOverride = cfg || null;
  remoteLastSyncedAt = null;
  remoteLastError = null;
  remoteLastPushBytes = 0;
  remoteLastPushMs = 0;
  remoteWarned = false;
}

function getRemoteConfig() {
  const source = remoteConfigOverride || {
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
    key: process.env.CATALOG_REMOTE_KEY || 'haggle:catalog:v1',
    fetchFn: globalThis.fetch
  };
  const stripQuotes = (v) => {
    const s = String(v || '').trim();
    return s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
      ? s.slice(1, -1).trim()
      : s;
  };
  const rawUrl = stripQuotes(source.url).replace(/\/+$/, '');
  const token = stripQuotes(source.token);
  const key = cleanText(stripQuotes(source.key || 'haggle:catalog:v1'), 120) || 'haggle:catalog:v1';
  if (!rawUrl || !token || typeof source.fetchFn !== 'function') {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return null;
    }
    return { url: parsed.origin + parsed.pathname.replace(/\/+$/, ''), token, key, fetchFn: source.fetchFn };
  } catch {
    return null;
  }
}

function parseIsoMs(value) {
  if (typeof value !== 'string' || !value.trim()) return 0;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : 0;
}

function resolveSeedFilePath() {
  if (seedFilePathOverride === null) return null;
  if (typeof seedFilePathOverride === 'string') {
    return existsSync(seedFilePathOverride) ? seedFilePathOverride : null;
  }
  const siblingSeed = path.join(path.dirname(catalogFilePath), 'catalog.seed.json');
  if (existsSync(siblingSeed)) return siblingSeed;
  if (existsSync(REPO_SEED_FILE)) return REPO_SEED_FILE;
  return null;
}

const HTML_NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '-',
  mdash: '—',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  hellip: '...',
  times: '×',
  trade: '™',
  reg: '®'
};

export function decodeHtmlEntities(raw) {
  if (raw == null) return '';
  let str = String(raw);
  // Decode up to 2 passes to fix double-encoded entities like &amp;quot; safely
  for (let pass = 0; pass < 2; pass++) {
    const next = str.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      const lower = entity.toLowerCase();
      if (lower.startsWith('#x')) {
        const code = parseInt(lower.slice(2), 16);
        if (Number.isFinite(code) && code >= 32 && code <= 0x10ffff) {
          try { return String.fromCodePoint(code); } catch { return match; }
        }
        return match;
      }
      if (lower.startsWith('#')) {
        const code = parseInt(lower.slice(1), 10);
        if (Number.isFinite(code) && code >= 32 && code <= 0x10ffff) {
          try { return String.fromCodePoint(code); } catch { return match; }
        }
        return match;
      }
      return Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES, lower)
        ? HTML_NAMED_ENTITIES[lower]
        : match;
    });
    if (next === str) break;
    str = next;
  }
  return str;
}

const NON_PRODUCT_IMAGE_RE = /\.svg(\?|$|#)|filled-star|empty-star|\/general\/components\/img\/|\/pdp\/components\/img\/|\/icons?\/|via\.placeholder\.com|placeholder\.(?:png|jpe?g|gif|webp)|sprite|1x1|no[-_]?image|default[-_]?(?:img|image|prod)|blank\.gif|pixel\.gif/i;

export function isValidProductImageUrl(raw) {
  const safe = safeHttpUrl(raw);
  if (!safe) return false;
  return !NON_PRODUCT_IMAGE_RE.test(safe);
}

function cleanText(raw, maxLen = 240) {
  if (raw == null) return '';
  return decodeHtmlEntities(String(raw))
    .replace(/\uFFFD/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanProductTitle(raw, maxLen = 220) {
  let text = cleanText(raw, maxLen + 40);
  // Remove noisy trailing storefront category tags seen on Tata CLiQ slugs
  text = text.replace(/-(?:diza|zuba|westside|nuon|utsa|lov|eta|wardrobe|ascot|soleplay|studiofit|bombay-paisley|vara|y&f)-apparel$/i, '').trim();
  return text.slice(0, maxLen);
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

// Retailer IDs can repeat across stores or be truncated to the same prefix.
// Preserve the original URL for the first listing and give other listings
// a stable URL derived from their full catalogue key.
const catalogIds = new WeakMap();
function reserveListingId(map, entry) {
  let ids = catalogIds.get(map);
  if (!ids) {
    ids = new Set(Array.from(map.values(), row => row.id.toLowerCase()));
    catalogIds.set(map, ids);
  }
  if (ids.has(entry.id.toLowerCase()) || /[<>'"\\]|^\.{1,2}$/.test(entry.id)) {
    const digest = crypto.createHash('sha256').update(entry._key).digest('hex').slice(0, 24);
    const base = entry.platformId + '-' + digest;
    entry.id = base;
    for (let i = 2; ids.has(entry.id); i++) entry.id = base + '-' + i;
    entry.seo = buildProductSeoTags(entry);
  }
  ids.add(entry.id.toLowerCase());
}

function mergeEntryByFreshness(map, incoming, fallbackSource = 'restore') {
  const entry = normalizeCatalogEntry(incoming, incoming?.source || fallbackSource);
  if (!entry) return { status: 'invalid' };

  const inFirst = parseIsoMs(incoming?.firstSeenAt) > 0 ? new Date(incoming.firstSeenAt).toISOString() : entry.firstSeenAt;
  const inLast = parseIsoMs(incoming?.lastUpdatedAt) > 0 ? new Date(incoming.lastUpdatedAt).toISOString() : entry.lastUpdatedAt;
  const inLowRaw = Number(incoming?.lowestPrice);
  const inHighRaw = Number(incoming?.highestPrice);
  const inLow = Number.isFinite(inLowRaw) && inLowRaw > 0 && inLowRaw <= 50000000 ? inLowRaw : entry.lowestPrice;
  const inHigh = Number.isFinite(inHighRaw) && inHighRaw > 0 && inHighRaw <= 50000000 ? inHighRaw : entry.highestPrice;

  const existing = map.get(entry._key);
  if (!existing) {
    reserveListingId(map, entry);
    map.set(entry._key, {
      ...entry,
      lowestPrice: inLow != null && entry.price != null ? Math.min(entry.price, inLow) : (entry.price ?? inLow ?? null),
      highestPrice: inHigh != null && entry.price != null ? Math.max(entry.price, inHigh) : (entry.price ?? inHigh ?? null),
      firstSeenAt: inFirst,
      lastUpdatedAt: inLast
    });
    return { status: 'added' };
  }

  const existingLastMs = parseIsoMs(existing.lastUpdatedAt);
  const incomingLastMs = parseIsoMs(inLast);
  const incomingIsNewer = incomingLastMs > existingLastMs;

  const mergedLowCandidates = [existing.lowestPrice, existing.price, inLow, entry.price].filter(v => v != null && v > 0);
  const mergedHighCandidates = [existing.highestPrice, existing.price, inHigh, entry.price].filter(v => v != null && v > 0);
  const earliestCandidates = [existing.firstSeenAt, inFirst].filter(Boolean).sort();

  if (!incomingIsNewer) {
    // Still backfill missing image/url/rating/price range/details without downgrading fresher price
    const validExistingImage = isValidProductImageUrl(existing.image) ? existing.image : null;
    const validEntryImage = isValidProductImageUrl(entry.image) ? entry.image : null;
    const mergedImages = (Array.isArray(existing.images) && existing.images.length >= (Array.isArray(entry.images) ? entry.images.length : 0))
      ? existing.images
      : (Array.isArray(entry.images) && entry.images.length > 0 ? entry.images : existing.images);
    const patched = {
      ...existing,
      image: validExistingImage || validEntryImage || null,
      buyUrl: existing.buyUrl || entry.buyUrl || null,
      rating: existing.rating ?? entry.rating ?? null,
      reviews: existing.reviews ?? entry.reviews ?? null,
      price: existing.price ?? entry.price ?? null,
      mrp: existing.mrp ?? entry.mrp ?? null,
      images: mergedImages,
      description: existing.description || entry.description || '',
      features: (Array.isArray(existing.features) && existing.features.length > 0) ? existing.features : (entry.features || []),
      specs: (Array.isArray(existing.specs) && existing.specs.length > 0) ? existing.specs : (entry.specs || []),
      lowestPrice: mergedLowCandidates.length > 0 ? Math.min(...mergedLowCandidates) : null,
      highestPrice: mergedHighCandidates.length > 0 ? Math.max(...mergedHighCandidates) : null,
      firstSeenAt: earliestCandidates[0] || existing.firstSeenAt
    };
    const changed = patched.image !== existing.image
      || patched.buyUrl !== existing.buyUrl
      || patched.price !== existing.price
      || patched.mrp !== existing.mrp
      || patched.description !== existing.description
      || (patched.features?.length || 0) !== (existing.features?.length || 0)
      || (patched.specs?.length || 0) !== (existing.specs?.length || 0)
      || (patched.images?.length || 0) !== (existing.images?.length || 0)
      || patched.lowestPrice !== existing.lowestPrice
      || patched.highestPrice !== existing.highestPrice;
    if (changed) {
      patched.seo = buildProductSeoTags(patched, { nowIso: patched.lastUpdatedAt });
      map.set(entry._key, patched);
    }
    return { status: changed ? 'updated' : 'skipped_older' };
  }

  const mergedNewer = {
    ...existing,
    name: entry.name.length >= existing.name.length ? entry.name : existing.name,
    brand: (entry.brand && entry.brand !== 'Other / Unknown') ? entry.brand : existing.brand,
    image: (isValidProductImageUrl(entry.image) ? entry.image : null) || (isValidProductImageUrl(existing.image) ? existing.image : null) || null,
    buyUrl: entry.buyUrl || existing.buyUrl || null,
    price: entry.price ?? existing.price ?? null,
    mrp: entry.mrp ?? existing.mrp ?? null,
    images: (Array.isArray(entry.images) && entry.images.length > 0) ? entry.images : (existing.images || []),
    description: entry.description || existing.description || '',
    features: (Array.isArray(entry.features) && entry.features.length > 0) ? entry.features : (existing.features || []),
    specs: (Array.isArray(entry.specs) && entry.specs.length > 0) ? entry.specs : (existing.specs || []),
    lowestPrice: mergedLowCandidates.length > 0 ? Math.min(...mergedLowCandidates) : null,
    highestPrice: mergedHighCandidates.length > 0 ? Math.max(...mergedHighCandidates) : null,
    rating: entry.rating ?? existing.rating ?? null,
    reviews: entry.reviews ?? existing.reviews ?? null,
    productId: entry.productId || existing.productId || null,
    pageToken: entry.pageToken || existing.pageToken || null,
    delivery: (entry.delivery && entry.delivery !== 'Check on platform') ? entry.delivery : existing.delivery,
    inStock: entry.inStock,
    source: entry.source,
    firstSeenAt: earliestCandidates[0] || existing.firstSeenAt || inFirst,
    lastUpdatedAt: inLast
  };
  mergedNewer.seo = buildProductSeoTags(mergedNewer, { platforms: TOP_PLATFORMS, nowIso: inLast });
  map.set(entry._key, mergedNewer);
  return { status: 'updated' };
}

function loadCatalog() {
  if (catalogMap !== null) return catalogMap;
  catalogMap = new Map();
  loadedSeedCount = 0;
  ensureCatalogStorage();

  const tryRead = (filePath) => {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('catalog root is not an array');
    return parsed;
  };

  // 1. Load committed seed snapshot first (protects Render Free restarts)
  const seedFile = resolveSeedFilePath();
  if (seedFile) {
    try {
      const seedRows = tryRead(seedFile);
      for (const row of seedRows) {
        const result = mergeEntryByFreshness(catalogMap, row, 'seed');
        if (result.status === 'added') loadedSeedCount++;
      }
    } catch (err) {
      console.warn('[catalog.js] Could not read catalog.seed.json:', err.message);
    }
  }

  // 2. Overlay local catalog.json (newer local prices always win)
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
    mergeEntryByFreshness(catalogMap, row, row.source || 'live');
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
  catalogIds.delete(map);
  map.clear();
  for (const [k, v] of entries.slice(0, MAX_CATALOG_ENTRIES)) {
    map.set(k, v);
  }
}

async function redisCmd(remote, cmdArray) {
  return remote.fetchFn(remote.url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${remote.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(cmdArray),
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined
  });
}

function encodeRemoteSnapshot(snapshotJson) {
  if (Buffer.byteLength(snapshotJson, 'utf8') <= REMOTE_GZIP_THRESHOLD_BYTES) {
    return { mode: 'plain', payload: snapshotJson };
  }
  const gzBase64 = zlib.gzipSync(Buffer.from(snapshotJson, 'utf8'), { level: 6 }).toString('base64');
  const encoded = `gz:${gzBase64}`;
  if (encoded.length <= REMOTE_PLAIN_LIMIT_BYTES) {
    return { mode: 'gzip', payload: encoded };
  }
  const chunks = [];
  for (let i = 0; i < encoded.length; i += REMOTE_CHUNK_CHAR_LIMIT) {
    chunks.push(encoded.slice(i, i + REMOTE_CHUNK_CHAR_LIMIT));
  }
  return { mode: 'chunked', chunks };
}

function decodeRemoteSnapshotValue(rawStr) {
  if (!rawStr || typeof rawStr !== 'string') return null;
  if (rawStr.startsWith('gz:')) {
    const buf = zlib.gunzipSync(Buffer.from(rawStr.slice(3), 'base64'));
    return JSON.parse(buf.toString('utf8'));
  }
  return JSON.parse(rawStr);
}

async function pushSnapshotToRemote(snapshotJson, { skipIfUnchanged = true } = {}) {
  const remote = getRemoteConfig();
  if (!remote) return false;

  const snapHash = crypto.createHash('sha256').update(snapshotJson).digest('hex');
  if (skipIfUnchanged && snapHash === remoteLastPushedHash) {
    return true;
  }

  remotePushQueue = remotePushQueue.then(async () => {
    try {
      const encoded = encodeRemoteSnapshot(snapshotJson);
      let pushedBytes = 0;

      if (encoded.mode === 'chunked') {
        const version = String(Date.now());
        for (let i = 0; i < encoded.chunks.length; i++) {
          const chunkKey = `${remote.key}:chunk:${i}`;
          const cRes = await redisCmd(remote, ['SET', chunkKey, encoded.chunks[i]]);
          if (!cRes.ok) {
            const msg = `HTTP ${cRes.status} (chunk ${i + 1}/${encoded.chunks.length})`;
            remoteLastError = msg;
            if (!remoteWarned) {
              remoteWarned = true;
              console.warn(`[catalog.js] Remote snapshot chunk push returned ${msg}.`);
            }
            return false;
          }
          pushedBytes += encoded.chunks[i].length;
        }
        const meta = JSON.stringify({
          __haggleChunks: true,
          format: 'gz',
          count: encoded.chunks.length,
          version
        });
        const mRes = await redisCmd(remote, ['SET', remote.key, meta]);
        if (!mRes.ok) {
          const msg = `HTTP ${mRes.status} (manifest)`;
          remoteLastError = msg;
          if (!remoteWarned) {
            remoteWarned = true;
            console.warn(`[catalog.js] Remote snapshot manifest push returned ${msg}.`);
          }
          return false;
        }
      } else {
        pushedBytes = Buffer.byteLength(encoded.payload, 'utf8');
        const res = await redisCmd(remote, ['SET', remote.key, encoded.payload]);
        if (!res.ok) {
          const msg = `HTTP ${res.status}`;
          remoteLastError = msg;
          if (!remoteWarned) {
            remoteWarned = true;
            console.warn(`[catalog.js] Remote snapshot push returned ${msg}.`);
          }
          return false;
        }
      }

      remoteLastPushMs = Date.now();
      remoteLastSyncedAt = new Date(remoteLastPushMs).toISOString();
      remoteLastPushBytes = pushedBytes;
      remoteLastPushedHash = snapHash;
      remoteLastError = null;
      remoteWarned = false;
      return true;
    } catch (err) {
      remoteLastError = String(err?.message || 'network_error').slice(0, 120);
      if (!remoteWarned) {
        remoteWarned = true;
        console.warn('[catalog.js] Remote snapshot push failed:', remoteLastError);
      }
      return false;
    }
  });

  return remotePushQueue;
}

function scheduleRemotePush(force = false) {
  if (!getRemoteConfig()) return;
  if (force) {
    if (remotePushTimer) {
      clearTimeout(remotePushTimer);
      remotePushTimer = null;
    }
    const map = loadCatalog();
    pruneIfNeeded(map);
    const snapshot = JSON.stringify(Array.from(map.values()).map(stripInternalKey));
    pushSnapshotToRemote(snapshot).catch(() => {});
    return;
  }

  const elapsed = Date.now() - remoteLastPushMs;
  if (elapsed >= REMOTE_PUSH_MIN_INTERVAL_MS && !remotePushTimer) {
    remoteLastPushMs = Date.now();
    const map = loadCatalog();
    pruneIfNeeded(map);
    const snapshot = JSON.stringify(Array.from(map.values()).map(stripInternalKey));
    pushSnapshotToRemote(snapshot).catch(() => {});
    return;
  }

  if (remotePushTimer) return;
  const waitMs = Math.max(500, REMOTE_PUSH_MIN_INTERVAL_MS - elapsed);
  remotePushTimer = setTimeout(() => {
    remotePushTimer = null;
    if (catalogMap === null) return;
    pruneIfNeeded(catalogMap);
    const snapshot = JSON.stringify(Array.from(catalogMap.values()).map(stripInternalKey));
    pushSnapshotToRemote(snapshot).catch(() => {});
  }, waitMs);
  if (remotePushTimer.unref) remotePushTimer.unref();
}

export async function pushCatalogToRemoteNow() {
  const remote = getRemoteConfig();
  if (!remote) return { ok: false, reason: 'not_configured' };
  const map = loadCatalog();
  pruneIfNeeded(map);
  const snapshot = JSON.stringify(Array.from(map.values()).map(stripInternalKey));
  const ok = await pushSnapshotToRemote(snapshot, { skipIfUnchanged: false });
  return { ok, count: map.size, syncedAt: remoteLastSyncedAt, bytes: remoteLastPushBytes, error: remoteLastError };
}

/**
 * Hydrates catalog from Upstash Redis REST snapshot on server startup.
 * Supports plain JSON arrays, gzip-compressed base64 ("gz:..."), and chunked manifests.
 * Merges non-destructively (keeps newer prices/timestamps from either source).
 */
export async function hydrateCatalogFromRemote() {
  const remote = getRemoteConfig();
  if (!remote) return { ok: false, configured: false, merged: 0 };

  const map = loadCatalog();
  try {
    const res = await redisCmd(remote, ['GET', remote.key]);
    if (!res.ok) {
      const msg = `HTTP ${res.status}`;
      remoteLastError = msg;
      console.warn(`[catalog.js] Remote snapshot hydrate returned ${msg}.`);
      return { ok: false, configured: true, error: msg, merged: 0 };
    }
    const payload = await res.json().catch(() => null);
    const rawStr = payload && typeof payload.result === 'string' ? payload.result : null;

    if (!rawStr) {
      // Remote is empty — seed it from our current local/seed catalog
      if (map.size > 0) {
        const snapshot = JSON.stringify(Array.from(map.values()).map(stripInternalKey));
        await pushSnapshotToRemote(snapshot);
      }
      return { ok: true, configured: true, merged: 0, seededRemote: map.size > 0 };
    }

    let remoteRows = null;
    if (rawStr.startsWith('gz:')) {
      remoteRows = decodeRemoteSnapshotValue(rawStr);
    } else {
      const parsed = JSON.parse(rawStr);
      if (parsed && !Array.isArray(parsed) && parsed.__haggleChunks && Number.isInteger(parsed.count) && parsed.count > 0) {
        const parts = [];
        for (let i = 0; i < parsed.count; i++) {
          const cRes = await redisCmd(remote, ['GET', `${remote.key}:chunk:${i}`]);
          if (!cRes.ok) {
            const msg = `HTTP ${cRes.status} (chunk ${i + 1}/${parsed.count})`;
            remoteLastError = msg;
            return { ok: false, configured: true, error: msg, merged: 0 };
          }
          const cPayload = await cRes.json().catch(() => null);
          if (!cPayload || typeof cPayload.result !== 'string') {
            remoteLastError = `missing_chunk_${i}`;
            return { ok: false, configured: true, error: remoteLastError, merged: 0 };
          }
          parts.push(cPayload.result);
        }
        remoteRows = decodeRemoteSnapshotValue(parts.join(''));
      } else {
        remoteRows = parsed;
      }
    }

    if (!Array.isArray(remoteRows)) {
      remoteLastError = 'Remote snapshot is not an array';
      return { ok: false, configured: true, error: remoteLastError, merged: 0 };
    }

    let added = 0;
    let updated = 0;
    for (const row of remoteRows) {
      const r = mergeEntryByFreshness(map, row, row?.source || 'remote');
      if (r.status === 'added') added++;
      else if (r.status === 'updated') updated++;
    }

    remoteLastSyncedAt = new Date().toISOString();
    remoteLastPushMs = Date.now();
    remoteLastError = null;
    if (added > 0 || updated > 0) {
      scheduleFlush();
      console.info(`[catalog.js] Hydrated ${added} new and ${updated} updated listing(s) from remote store.`);
    }
    // If local/seed had more entries than remote, sync union back upstream
    if (map.size > remoteRows.length) {
      const snapshot = JSON.stringify(Array.from(map.values()).map(stripInternalKey));
      await pushSnapshotToRemote(snapshot);
    }
    return { ok: true, configured: true, added, updated, total: map.size };
  } catch (err) {
    remoteLastError = String(err?.message || 'network_error').slice(0, 120);
    console.warn('[catalog.js] Remote snapshot hydrate failed:', remoteLastError);
    return { ok: false, configured: true, error: remoteLastError, merged: 0 };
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

  await writeQueue;
  scheduleRemotePush(false);
}

function scheduleFlush() {
  revision++;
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

const PRESERVE_ACRONYMS = new Set([
  '5g', '4g', '3g', 'lte', 'wi', 'fi', 'wifi', 'tv', 'hd', 'fhd', 'uhd', 'led', 'oled',
  'amoled', 'lcd', 'ips', 'usb', 'anc', 'enc', 'tws', 'ai', 'bt', 'ram', 'rom', 'ssd',
  'hdd', 'pc', 'hp', 'lg', 'jbl', 'hrx', 'uv', 'spf', 'xl', 'xxl', 'xxxl', 'xs', 'ml',
  'kg', 'cm', 'mm', 'ac', 'dc', 'gps', 'nfc', 'ir', 'cpu', 'gpu', 'hdr', 'vr'
]);

const KNOWN_MULTI_WORD_BRANDS = [
  'hrx by hrithik roshan', 'the roadster lifestyle co', 'allen solly',
  'peter england', 'tommy hilfiger', 'us polo assn', 'new balance',
  'levis', 'calvin klein', 'under armour', 'van heusen', 'louis philippe'
];

function extractSlugFromRetailerUrl(buyUrl = '', platformId = '') {
  if (!buyUrl) return { slug: '', urlBrand: '' };
  try {
    const parsed = new URL(buyUrl);
    const segments = parsed.pathname.split('/').filter(Boolean).map(s => {
      try { return decodeURIComponent(s); } catch { return s; }
    });
    if (segments.length === 0) return { slug: '', urlBrand: '' };
    const host = parsed.hostname.toLowerCase();
    const pid = String(platformId || '').toLowerCase();

    // Myntra: /category/brand/product-slug/numericId/buy
    if (pid === 'myntra' || host.includes('myntra.')) {
      const buyIdx = segments.findIndex(s => s.toLowerCase() === 'buy');
      if (buyIdx >= 2 && /^\d{5,}$/.test(segments[buyIdx - 1])) {
        const slug = segments[buyIdx - 2];
        const urlBrand = buyIdx >= 3 ? segments[buyIdx - 3].replace(/\+/g, ' ').trim() : '';
        return { slug, urlBrand };
      }
    }

    // Tata CLiQ: /product-slug/p-mp00000...
    if (pid === 'tatacliq' || host.includes('tatacliq.')) {
      const pIdx = segments.findIndex(s => /^p-/i.test(s));
      if (pIdx >= 1) return { slug: segments[pIdx - 1], urlBrand: '' };
    }

    // AJIO: /product-slug/p/12345
    if (pid === 'ajio' || host.includes('ajio.')) {
      const pIdx = segments.findIndex(s => s.toLowerCase() === 'p');
      if (pIdx >= 1) return { slug: segments[pIdx - 1], urlBrand: '' };
    }

    // Flipkart / Shopsy: /product-slug/p/itm...
    if (pid === 'flipkart' || pid === 'shopsy' || host.includes('flipkart.') || host.includes('shopsy.')) {
      const pIdx = segments.findIndex(s => s.toLowerCase() === 'p');
      if (pIdx >= 1) return { slug: segments[pIdx - 1], urlBrand: '' };
    }

    // Amazon: /product-slug/dp/ASIN
    if (pid === 'amazon' || host.includes('amazon.')) {
      const dpIdx = segments.findIndex(s => s.toLowerCase() === 'dp' || s.toLowerCase() === 'gp');
      if (dpIdx >= 1 && segments[dpIdx - 1].length >= 10) {
        return { slug: segments[dpIdx - 1], urlBrand: '' };
      }
    }

    // Generic fallback: longest hyphenated segment with >= 3 dashes
    const best = segments
      .filter(s => (s.match(/-/g) || []).length >= 3 && !/^p-/i.test(s))
      .sort((a, b) => b.length - a.length)[0];
    if (best) return { slug: best, urlBrand: '' };
  } catch {}
  return { slug: '', urlBrand: '' };
}

function titleCaseSlug(rawSlug, existingBrand = '') {
  if (!rawSlug) return '';
  let cleaned = String(rawSlug)
    .replace(/--+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-mobile-accessories$/i, '')
    .replace(/-back-case-?$/i, '-back-case')
    .trim();
  if (!cleaned || cleaned.length < 6) return '';

  // Skip completely unspaced mashed slugs like "grippribananylonexecutivebusinesslaptopbag..."
  const words = cleaned.split(/[-_+\s]+/).filter(Boolean);
  if (words.length < 3) return '';

  const brandLower = String(existingBrand || '').toLowerCase().trim();
  const formatted = words.map((w, idx) => {
    const low = w.toLowerCase();
    // Preserve model-like tokens containing digits or uppercase-like short codes
    if (PRESERVE_ACRONYMS.has(low)) return low.toUpperCase();
    if (/^\d+(h|m|ms|w|gb|tb|mah|mah|g|ml|kg|cm|mm|inch)$/i.test(low)) {
      return low.replace(/gb$/i, 'GB').replace(/tb$/i, 'TB').replace(/mah$/i, 'mAh').replace(/ms$/i, 'ms');
    }
    if (/^v\d{2}$/i.test(low)) return `v${low[1]}.${low[2]}`;
    if (/^[a-z]\d+[a-z]*$/i.test(low) || /^\d+[a-z]+$/i.test(low)) {
      return low.toUpperCase();
    }
    // Preserve exact brand casing if matching first word
    if (idx === 0 && brandLower && low === brandLower) {
      return existingBrand.trim();
    }
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  });

  // Deduplicate adjacent identical words (e.g. "Campus Campus Flyro")
  const deduped = [];
  for (const token of formatted) {
    if (deduped.length > 0 && deduped[deduped.length - 1].toLowerCase() === token.toLowerCase()) continue;
    deduped.push(token);
  }
  return deduped.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Repairs bare brand-only titles (common from Myntra/Tata CLiQ listings where only
 * the brand heading was scraped) using the verified product URL slug.
 * Never fabricates words — only formats tokens present in the real retailer URL.
 */
export function beautifyTitleFromSlug(rawName = '', buyUrl = '', rawBrand = '', platformId = '') {
  const name = cleanText(rawName, 220);
  const incomingBrand = cleanText(rawBrand, 60);
  const hasRealBrand = incomingBrand && !/^other\s*\/\s*unknown$/i.test(incomingBrand);
  const { slug, urlBrand } = extractSlugFromRetailerUrl(buyUrl, platformId);

  const wordCount = name ? name.split(/\s+/).filter(Boolean).length : 0;
  const normName = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  const normBrand = hasRealBrand ? incomingBrand.toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  const normUrlBrand = urlBrand ? urlBrand.toLowerCase().replace(/[^a-z0-9]/g, '') : '';

  const isBareBrand = Boolean(
    !name ||
    (normBrand && normName === normBrand) ||
    (normUrlBrand && normName === normUrlBrand) ||
    (wordCount <= 2 && name.length <= 24 && KNOWN_MULTI_WORD_BRANDS.some(b => b === name.toLowerCase())) ||
    (wordCount <= 2 && name.length <= 22 && slug && (slug.match(/-/g) || []).length >= 3)
  );

  let resolvedBrand = hasRealBrand ? incomingBrand : '';
  if (!resolvedBrand && isBareBrand && name) {
    resolvedBrand = name;
  } else if (!resolvedBrand && urlBrand) {
    resolvedBrand = urlBrand.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }

  if (!isBareBrand) {
    return {
      name,
      brand: resolvedBrand || 'Other / Unknown',
      repaired: false
    };
  }

  const fromSlug = titleCaseSlug(slug, resolvedBrand);
  if (fromSlug && fromSlug.split(/\s+/).length >= 3 && fromSlug.length > name.length) {
    return {
      name: cleanText(fromSlug, 220),
      brand: resolvedBrand || 'Other / Unknown',
      repaired: true
    };
  }

  return {
    name,
    brand: resolvedBrand || 'Other / Unknown',
    repaired: false
  };
}

/**
 * Normalizes and validates a raw product object for catalog persistence.
 * Returns null if the item does not belong to one of the Top 12 Indian platforms
 * or lacks a valid name / direct link.
 */
function sanitizeImagesList(rawImages, primaryImage = null) {
  const out = [];
  const seen = new Set();
  const add = (u) => {
    if (!isValidProductImageUrl(u)) return;
    const safe = safeHttpUrl(normalizePhotoUrl(u));
    if (!safe || seen.has(safe)) return;
    seen.add(safe);
    out.push(safe);
  };
  if (primaryImage) add(primaryImage);
  if (Array.isArray(rawImages)) {
    for (const u of rawImages) {
      if (out.length >= 8) break;
      add(u);
    }
  }
  return out;
}

function sanitizeFeaturesList(rawFeatures) {
  if (!Array.isArray(rawFeatures)) return [];
  const out = [];
  const seen = new Set();
  for (const f of rawFeatures) {
    if (out.length >= 16) break;
    if (typeof f === 'string') {
      const cleaned = cleanText(f, 220);
      if (cleaned.length >= 4 && !seen.has(cleaned.toLowerCase())) {
        seen.add(cleaned.toLowerCase());
        out.push(cleaned);
      }
    } else if (f && typeof f === 'object') {
      const t = cleanText(f.title || f.label || f.name, 60);
      const v = cleanText(f.value, 180);
      if (t && v && !/manufacturer warranty applicable at checkout/i.test(v)) {
        const line = `${t}: ${v}`;
        if (!seen.has(line.toLowerCase())) {
          seen.add(line.toLowerCase());
          out.push(line);
        }
      }
    }
  }
  return out;
}

function sanitizeSpecsList(rawSpecs) {
  const out = [];
  const seen = new Set();
  const add = (label, value) => {
    if (out.length >= 24) return;
    const lbl = cleanText(label, 60);
    const val = cleanText(value, 180);
    if (!lbl || !val) return;
    const k = lbl.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ label: lbl, value: val });
  };
  if (Array.isArray(rawSpecs)) {
    for (const s of rawSpecs) {
      if (s && typeof s === 'object') add(s.label || s.title || s.name, s.value);
    }
  } else if (rawSpecs && typeof rawSpecs === 'object') {
    for (const [k, v] of Object.entries(rawSpecs)) {
      if (typeof v === 'string' || typeof v === 'number') add(k, String(v));
    }
  }
  return out;
}

export function normalizeCatalogEntry(raw, source = 'live') {
  if (!raw || typeof raw !== 'object') return null;

  const rawName = cleanProductTitle(raw.name || raw.title, 220);
  if (!rawName || rawName.length < 3 || /^(?:(?:black|white|blue|red) )?product(?: details)?$/i.test(rawName)) return null;
  if (conflictsWithListing(rawName, raw.buyUrl || raw.url)) return null;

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
  const rawPrice = Number(raw.price === undefined ? raw.lowestPrice : raw.price);
  const price = Number.isFinite(rawPrice) && rawPrice > 0 && rawPrice <= 50000000 ? rawPrice : null;
  if (!buyUrl && price == null) return null;

  const rawMrp = Number(raw.mrp ?? raw.originalPrice);
  const mrp = Number.isFinite(rawMrp) && rawMrp > 0 && rawMrp <= 50000000 && (price == null || rawMrp >= price)
    ? rawMrp
    : null;

  // Repair bare brand-only titles (e.g. "Campus", "HRX by Hrithik Roshan") using verified URL slug
  const repaired = beautifyTitleFromSlug(rawName, buyUrl || rawBuyUrl || '', raw.brand, platform.id);
  const name = repaired.name || rawName;
  const brand = repaired.brand || cleanText(raw.brand, 60) || 'Other / Unknown';

  const image = isValidProductImageUrl(raw.image) ? safeHttpUrl(normalizePhotoUrl(raw.image)) : null;
  const images = sanitizeImagesList(raw.images, image);
  const rawDesc = cleanText(raw.description, 1000);
  const description = /with live multi-platform price comparison across verified Indian retailers/i.test(rawDesc)
    ? ''
    : rawDesc;
  const features = sanitizeFeaturesList(raw.features);
  const specs = sanitizeSpecsList(raw.specs);
  const attributes = productAttributes({ specs });
  for (const [label, value] of Object.entries(productAttributes(raw))) {
    if (!attributes[label]) specs.push({ label, value });
  }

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

  const normalized = {
    _key: key,
    id: safeId,
    productId: raw.productId ? cleanText(raw.productId, 120) : null,
    pageToken: raw.pageToken ? cleanText(raw.pageToken, 512) : null,
    name,
    brand,
    image: image || images[0] || null,
    ...(images.length > 0 ? { images } : {}),
    ...(mrp != null ? { mrp } : {}),
    ...(description ? { description } : {}),
    ...(features.length > 0 ? { features } : {}),
    ...(specs.length > 0 ? { specs } : {}),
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
    inStock: raw.inStock !== false && !raw.outOfStock,
    storeCount: 1,
    source: cleanText(source, 40) || 'live',
    firstSeenAt: nowIso,
    lastUpdatedAt: nowIso
  };
  normalized.seo = buildProductSeoTags(normalized, { platforms: TOP_PLATFORMS, nowIso });
  return normalized;
}

/**
 * Inserts or updates real verified product listings in the persistent catalog.
 * Returns detailed breakdown { accepted, added, updated, totalProducts }.
 */
export function upsertCatalogProductsDetailed(items, source = 'live') {
  const map = loadCatalog();
  if (!Array.isArray(items) || items.length === 0) {
    return { accepted: 0, added: 0, updated: 0, totalProducts: map.size };
  }
  let added = 0;
  let updated = 0;

  for (const raw of items) {
    const entry = normalizeCatalogEntry(raw, source);
    if (!entry) continue;

    const existing = map.get(entry._key);
    if (!existing) {
      reserveListingId(map, entry);
      map.set(entry._key, entry);
      added++;
      continue;
    }

    const updatedPrice = entry.price != null ? entry.price : existing.price;
    const prevLow = existing.lowestPrice != null ? existing.lowestPrice : updatedPrice;
    const prevHigh = existing.highestPrice != null ? existing.highestPrice : updatedPrice;

    const merged = {
      ...existing,
      name: entry.name.length >= existing.name.length ? entry.name : existing.name,
      brand: (entry.brand && entry.brand !== 'Other / Unknown') ? entry.brand : existing.brand,
      image: (isValidProductImageUrl(entry.image) ? entry.image : null) || (isValidProductImageUrl(existing.image) ? existing.image : null) || null,
      buyUrl: entry.buyUrl || existing.buyUrl || null,
      price: updatedPrice,
      mrp: entry.mrp ?? existing.mrp ?? null,
      images: (Array.isArray(entry.images) && entry.images.length > (Array.isArray(existing.images) ? existing.images.length : 0))
        ? entry.images
        : (existing.images || entry.images || []),
      description: entry.description || existing.description || '',
      features: (Array.isArray(entry.features) && entry.features.length > 0) ? entry.features : (existing.features || []),
      specs: (Array.isArray(entry.specs) && entry.specs.length > 0) ? entry.specs : (existing.specs || []),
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
    };
    merged.seo = buildProductSeoTags(merged, { platforms: TOP_PLATFORMS, nowIso: entry.lastUpdatedAt });
    map.set(entry._key, merged);
    updated++;
  }

  const accepted = added + updated;
  if (accepted > 0) {
    scheduleFlush();
  }
  return { accepted, added, updated, totalProducts: map.size };
}

/**
 * Inserts or updates real verified product listings in the persistent catalog.
 * Returns the count of accepted entries.
 */
export function upsertCatalogProducts(items, source = 'live') {
  return upsertCatalogProductsDetailed(items, source).accepted;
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
 * Finds the best matching verified catalog entry by productId, id, or canonical buyUrl.
 * Used by /api/products/detail to attach stored gallery images, MRP, features, specs, and description.
 */
export function findCatalogEntry({ productId = '', buyUrl = '' } = {}) {
  const pid = String(productId || '').trim().toLowerCase();
  const rawUrl = safeHttpUrl(buyUrl);
  let targetPath = '';
  if (rawUrl) {
    try {
      const u = new URL(rawUrl);
      targetPath = `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '').toLowerCase()}`;
    } catch {}
  }

  const map = loadCatalog();
  // Public links from older cards sometimes contain the internal URL key.
  if (pid.startsWith('url:') && map.has(pid)) return stripInternalKey(map.get(pid));
  let retailerMatch = null;
  for (const entry of map.values()) {
    if (targetPath && entry.buyUrl) {
      try {
        const eu = new URL(entry.buyUrl);
        const ep = `${eu.hostname.replace(/^www\./, '').toLowerCase()}${eu.pathname.replace(/\/+$/, '').toLowerCase()}`;
        if (ep === targetPath) return stripInternalKey(entry);
      } catch {}
    }
    if (pid) {
      const entryId = String(entry.id || '').toLowerCase();
      const entryPid = String(entry.productId || '').toLowerCase();
      if (entryId === pid) return stripInternalKey(entry);
      if (entryPid === pid && !retailerMatch) retailerMatch = entry;
    }
  }
  return retailerMatch ? stripInternalKey(retailerMatch) : null;
}

/**
 * Exports all verified catalog entries without internal storage keys.
 */
export function exportCatalogEntries() {
  const map = loadCatalog();
  const list = Array.from(map.values()).map(stripInternalKey);
  sortCatalogEntries(list);
  return list;
}

/**
 * Safely merges a backup snapshot into the catalog without overwriting
 * newer local prices or timestamps.
 */
export function restoreCatalogEntries(items, source = 'restore') {
  if (!Array.isArray(items) || items.length === 0) {
    return { received: 0, accepted: 0, added: 0, updated: 0, skippedOlder: 0 };
  }
  const map = loadCatalog();
  let added = 0;
  let updated = 0;
  let skippedOlder = 0;

  for (const raw of items.slice(0, MAX_CATALOG_ENTRIES)) {
    const res = mergeEntryByFreshness(map, raw, source);
    if (res.status === 'added') added++;
    else if (res.status === 'updated') updated++;
    else if (res.status === 'skipped_older') skippedOlder++;
  }

  const accepted = added + updated;
  if (accepted > 0) {
    scheduleFlush();
    scheduleRemotePush(true);
  }
  return {
    received: items.length,
    accepted,
    added,
    updated,
    skippedOlder,
    totalProducts: map.size
  };
}

/**
 * Returns indexed product counts overall and per Top 12 platform, plus safe persistence status.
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

  const remoteConfigured = Boolean(getRemoteConfig());
  return {
    totalProducts: map.size,
    pricedProducts: pricedCount,
    maxCapacity: MAX_CATALOG_ENTRIES,
    byPlatform,
    lastUpdatedAt: newestUpdatedAt,
    persistence: {
      mode: remoteConfigured ? 'remote-redis' : 'local-file',
      remoteConfigured,
      remoteLastSyncedAt,
      remoteLastPushBytes,
      remoteLastError,
      seedCount: loadedSeedCount
    }
  };
}

/**
 * Automated SEO Engine backfill: enriches every existing catalog entry
 * missing `seo` tags or using an outdated schema version, then persists.
 */
export function backfillCatalogSeo({ force = false } = {}) {
  const map = loadCatalog();
  const nowIso = new Date().toISOString();
  let enriched = 0;
  let skipped = 0;

  for (const [key, entry] of map.entries()) {
    const hasCurrentSeo = !force && entry.seo && entry.seo.v === SEO_VERSION && entry.seo.metaTitle && entry.seo.keywords && entry.seo.canonicalPath;
    if (hasCurrentSeo) {
      skipped++;
      continue;
    }
    const tags = buildProductSeoTags(entry, { platforms: TOP_PLATFORMS, nowIso });
    if (tags) {
      map.set(key, { ...entry, seo: tags });
      enriched++;
    } else {
      skipped++;
    }
  }

  if (enriched > 0) {
    scheduleFlush();
  }
  return { total: map.size, enriched, skipped };
}
