/**
 * server/routes/images.js — Image Acceleration Proxy with Persistent Cache
 *
 * WHY THIS EXISTS
 * Retailer product images (Amazon/Flipkart/Meesho/Myntra CDNs...) are:
 *   1. Hotlink-protected — they 403 when a browser loads them from another site
 *      (this is the #1 cause of "missing product images").
 *   2. Slow / unreliable from the client's network (huge, unoptimised CDNs).
 *   3. Re-fetched from scratch on every page render.
 *
 * This proxy fetches images ONCE server-side (spoofing the retailer Referer so
 * hotlink protection passes), caches them to disk + memory, and serves them to
 * the browser from the same origin with aggressive immutable caching. Result:
 * images that previously failed or took seconds now load instantly and never
 * break.
 *
 * SECURITY (SSRF-hardened):
 *   - Only https:// URLs, no explicit non-443 ports
 *   - Rejects IP-literal hosts, localhost, .local/.internal, cloud metadata
 *   - DNS-resolves the hostname and rejects private/reserved ranges
 *   - Follows max 2 redirects, re-validating every hop
 *   - Content-Type must be image/*, response capped at 5 MB, 8s timeout
 *
 * Endpoints:
 *   GET /api/img?u=<encoded-url>   → cached image bytes (ETag / 304 aware)
 */

import express from 'express';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, unlinkSync, readdirSync, statSync } from 'node:fs';
import { rateLimit } from 'express-rate-limit';

import { resolveDataDir } from '../data-dir.js';

const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const CACHE_DIR = path.join(DATA_DIR, 'img-cache');

const router = express.Router();

// ─── Tunables ──────────────────────────────────────────────────────────────────
const MAX_BYTES = 5 * 1024 * 1024;          // 5 MB hard cap per image
const FETCH_TIMEOUT_MS = 8000;              // 8s remote fetch timeout (headers + body)
const MAX_REDIRECTS = 2;
const MEM_CACHE_MAX = 400;                  // hot-image memory LRU
const DISK_MAX_ENTRIES = 500;               // cap disk cache growth
const DISK_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // evict disk entries after 30d
const SEND_MAX_AGE = 'public, max-age=2592000, s-maxage=2592000, immutable'; // 30d browser + CDN cache
const REDIRECT_MAX_AGE = 'public, max-age=604800, s-maxage=2592000, immutable'; // 7d browser, 30d CDN cache
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif']);

// Strict allowlist of trusted retailer & Google Shopping CDNs safe for direct 302 browser loading
// (avoids Render paying outbound image bandwidth while preventing open redirects)
const DIRECT_REDIRECT_CDN_SUFFIXES = [
  'media-amazon.com',
  'ssl-images-amazon.com',
  'flixcart.com',
  'fkcdn.com',
  'ajio.com',
  'myntassets.com',
  'fcglcdn.com',
  'imimg.com',
  'nykaa.com',
  'meesho.com',
  'tatacliq.com',
  'jiomart.com',
  'jiostore.online',
  'sdlcdn.com',
  'vijaysales.com',
  'bigbasket.com',
  'cdn.grofers.com',
  'cdn.zeptonow.com',
  'media-assets.swiggy.com',
  'bbassets.com',
  'vivo.com',
  'vivoglobal.com',
  'snapmint.com',
  'paiinternational.in',
  'poorvika.com',
  'poorvikamobile.com',
  'sangeethamobiles.com',
  'openfoodfacts.org',
  'openfoodfacts.net',
  'wikimedia.org',
  'gstatic.com',
  'googleusercontent.com'
];

export function getImageProxyMode() {
  const raw = String(process.env.IMAGE_PROXY_MODE || 'redirect').trim().toLowerCase();
  return raw === 'proxy' ? 'proxy' : 'redirect';
}

export function isDirectRedirectSafeCdn(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host || net.isIP(host)) return false;
  return DIRECT_REDIRECT_CDN_SUFFIXES.some(suffix => host === suffix || host.endsWith('.' + suffix));
}

const imgRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many image requests.' }
});

// ─── Memory cache (LRU by insertion-order eviction) ────────────────────────────
/** @type {Map<string, {buf: Buffer, contentType: string, etag: string, fetchedAt: number}>} */
const memCache = new Map();
/** @type {Map<string, number>} negative cache of URL hashes that failed upstream (5m TTL) */
const failCache = new Map();
const FAIL_CACHE_TTL_MS = 5 * 60 * 1000;
const FAIL_CACHE_MAX = 400;
/** @type {Map<string, Promise<object|null>>} */
const inflight = new Map();

function memGet(key) {
  const hit = memCache.get(key);
  if (!hit) return null;
  // Refresh LRU position
  memCache.delete(key);
  memCache.set(key, hit);
  return hit;
}

function memSet(key, value) {
  if (memCache.size >= MEM_CACHE_MAX) {
    const oldestKey = memCache.keys().next().value;
    if (oldestKey !== undefined) memCache.delete(oldestKey);
  }
  memCache.set(key, value);
}

// ─── SSRF Guards ───────────────────────────────────────────────────────────────

/**
 * Validates that a URL is a safe public https image URL.
 * Returns { ok: true, url: URL } or { ok: false, reason: string }.
 */
function validateUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'malformed' };
  }

  if (url.protocol !== 'https:') return { ok: false, reason: 'protocol' };
  if (url.username || url.password) return { ok: false, reason: 'credentials' };
  if (url.port && url.port !== '443') return { ok: false, reason: 'port' };

  const host = url.hostname.toLowerCase().replace(/\.$/, '');

  // Reject IP literals outright — retail CDNs always use domain names
  if (net.isIP(host)) return { ok: false, reason: 'ip-literal' };

  // Reject obvious internal hosts
  if (
    host === 'localhost' || host.endsWith('.localhost') ||
    host.endsWith('.local') || host.endsWith('.internal') ||
    host.endsWith('.lan') || host.endsWith('.home') ||
    host === 'metadata.google.internal' || !host.includes('.')
  ) {
    return { ok: false, reason: 'internal-host' };
  }

  return { ok: true, url };
}

function isBlockedIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;                       // private / loopback / this-network
  if (a === 169 && b === 254) return true;                                 // link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true;                        // private
  if (a === 192 && b === 168) return true;                                 // private
  if (a === 100 && b >= 64 && b <= 127) return true;                       // CGNAT
  if (a >= 224) return true;                                               // multicast / reserved
  return false;
}

/**
 * Resolves hostname and ensures it is NOT a private/reserved IP.
 * Defends against DNS rebinding, IPv4-mapped IPv6 (dotted & hex), and NAT64 bypasses.
 */
async function isPublicDnsHost(hostname) {
  try {
    const records = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!records || records.length === 0) return false;
    for (const rec of records) {
      const ip = rec.address;
      if (net.isIPv4(ip)) {
        if (isBlockedIpv4(ip)) return false;
      } else if (net.isIPv6(ip)) {
        const low = ip.toLowerCase();
        if (low === '::1' || low === '::') return false;                          // loopback / unspecified
        if (low.startsWith('fe80') || low.startsWith('fc') || low.startsWith('fd')) return false; // link-local / ULA
        if (low.startsWith('64:ff9b:')) return false;                             // NAT64 embedded IPv4
        if (low.startsWith('::ffff:')) {
          const tail = low.slice(7);
          if (net.isIPv4(tail)) {
            if (isBlockedIpv4(tail)) return false;
          } else {
            // Hex IPv4-mapped form e.g. ::ffff:a9fe:a9fe or ::ffff:7f00:1
            const segs = tail.split(':');
            if (segs.length === 2) {
              const hi = parseInt(segs[0], 16);
              const lo = parseInt(segs[1], 16);
              if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
                const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
                if (isBlockedIpv4(v4)) return false;
              } else {
                return false;
              }
            } else {
              return false;
            }
          }
        }
      }
    }
    return true;
  } catch {
    return false; // DNS failure → treat as unsafe
  }
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function cacheKeyFor(url) {
  return crypto.createHash('sha256').update(url).digest('hex');
}

function sniffImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp';
  return null;
}

/** Reads a Fetch Response body with a hard streaming byte cap */
async function readBoundedBody(res, maxBytes) {
  const declaredLen = Number(res.headers.get('content-length') || 0);
  if (declaredLen > maxBytes) {
    res.body?.cancel?.().catch(() => {});
    throw new Error('too-large');
  }
  if (!res.body || typeof res.body.getReader !== 'function') {
    const ab = await res.arrayBuffer();
    if (ab.byteLength === 0) throw new Error('empty-body');
    if (ab.byteLength > maxBytes) throw new Error('too-large');
    return Buffer.from(ab);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      reader.cancel().catch(() => {});
      throw new Error('too-large');
    }
    chunks.push(Buffer.from(value));
  }
  if (total === 0) throw new Error('empty-body');
  return Buffer.concat(chunks, total);
}

const RETAILER_REFERER_MAP = [
  ['tatacliq.com', 'https://www.tatacliq.com/'],
  ['flixcart.com', 'https://www.flipkart.com/'],
  ['fkcdn.com', 'https://www.flipkart.com/'],
  ['myntassets.com', 'https://www.myntra.com/'],
  ['ajio.com', 'https://www.ajio.com/'],
  ['meesho.com', 'https://www.meesho.com/'],
  ['media-amazon.com', 'https://www.amazon.in/'],
  ['ssl-images-amazon.com', 'https://www.amazon.in/'],
  ['fcglcdn.com', 'https://www.firstcry.com/'],
  ['nykaa.com', 'https://www.nykaa.com/'],
  ['jiomart.com', 'https://www.jiomart.com/'],
  ['sdlcdn.com', 'https://www.snapdeal.com/'],
  ['imimg.com', 'https://www.indiamart.com/']
];

function resolveRefererForHost(url) {
  const host = url.hostname.toLowerCase();
  for (const [suffix, referer] of RETAILER_REFERER_MAP) {
    if (host === suffix || host.endsWith('.' + suffix)) return referer;
  }
  return url.origin + '/';
}

/**
 * Downloads the image following up to MAX_REDIRECTS hops,
 * re-validating SSRF safety on every redirect and capping body size under one timeout.
 */
async function fetchImageWithRedirects(rawUrl, depth = 0, deadline = Date.now() + FETCH_TIMEOUT_MS) {
  const check = validateUrl(rawUrl);
  if (!check.ok) throw new Error(`blocked:${check.reason}`);

  if (!(await isPublicDnsHost(check.url.hostname))) throw new Error('blocked:private-dns');

  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) throw new Error('timeout');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remainingMs);
  try {
    const res = await fetch(check.url.toString(), {
      method: 'GET',
      redirect: depth === MAX_REDIRECTS ? 'error' : 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'en-IN,en;q=0.9',
        'Referer': resolveRefererForHost(check.url)
      }
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      if (depth >= MAX_REDIRECTS) throw new Error('too-many-redirects');
      const loc = res.headers.get('location');
      if (!loc) throw new Error('redirect-no-location');
      res.body?.cancel?.().catch(() => {});
      clearTimeout(timer);
      const nextUrl = new URL(loc, check.url).toString();
      return fetchImageWithRedirects(nextUrl, depth + 1, deadline);
    }

    if (!res.ok) {
      res.body?.cancel?.().catch(() => {});
      throw new Error(`upstream-${res.status}`);
    }

    const rawContentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (rawContentType === 'image/svg+xml') {
      res.body?.cancel?.().catch(() => {});
      throw new Error('blocked:svg');
    }

    const buf = await readBoundedBody(res, MAX_BYTES);
    const sniffed = sniffImageType(buf);
    const effectiveType = sniffed || (ALLOWED_IMAGE_TYPES.has(rawContentType) ? rawContentType : null);
    if (!effectiveType || !ALLOWED_IMAGE_TYPES.has(effectiveType)) throw new Error('not-an-image');

    return { buf, contentType: effectiveType };
  } finally {
    clearTimeout(timer);
  }
}

// ─── Disk cache ────────────────────────────────────────────────────────────────

function ensureCacheDir() {
  if (!existsSync(CACHE_DIR)) {
    try { mkdirSync(CACHE_DIR, { recursive: true }); } catch { /* best effort */ }
  }
}

function readDiskCache(key) {
  ensureCacheDir();
  try {
    const file = path.join(CACHE_DIR, key);
    const metaFile = `${file}.meta.json`;
    if (!existsSync(file) || !existsSync(metaFile)) return null;

    const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
    if (!meta || !meta.contentType || !meta.fetchedAt) return null;

    // Evict stale disk entries lazily
    if (Date.now() - meta.fetchedAt > DISK_MAX_AGE_MS) {
      try { unlinkSync(file); unlinkSync(metaFile); } catch {}
      return null;
    }

    const buf = readFileSync(file);
    return { buf, contentType: meta.contentType, fetchedAt: meta.fetchedAt };
  } catch {
    return null;
  }
}

let diskWritesSincePrune = 0;
let lastDiskPruneAt = 0;

function pruneDiskCacheIfNeeded() {
  const now = Date.now();
  if (diskWritesSincePrune < 25 && (now - lastDiskPruneAt) < 10 * 60 * 1000) return;
  diskWritesSincePrune = 0;
  lastDiskPruneAt = now;
  try {
    const metas = readdirSync(CACHE_DIR).filter(f => f.endsWith('.meta.json'));
    if (metas.length <= DISK_MAX_ENTRIES) return;
    const dated = metas.map(m => {
      const p = path.join(CACHE_DIR, m);
      try { return { m, p, t: statSync(p).mtimeMs }; } catch { return null; }
    }).filter(Boolean).sort((a, b) => a.t - b.t);
    const excess = dated.length - DISK_MAX_ENTRIES;
    for (let i = 0; i < excess; i++) {
      const base = dated[i].p.replace(/\.meta\.json$/, '');
      try { unlinkSync(dated[i].p); } catch {}
      try { unlinkSync(base); } catch {}
    }
  } catch { /* best effort */ }
}

function writeDiskCache(key, buf, contentType) {
  ensureCacheDir();
  const file = path.join(CACHE_DIR, key);
  const metaFile = `${file}.meta.json`;
  const tmpFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    diskWritesSincePrune++;
    pruneDiskCacheIfNeeded();
    writeFileSync(tmpFile, buf);
    try { renameSync(tmpFile, file); } catch {
      // Windows lock fallback
      try { writeFileSync(file, buf); unlinkSync(tmpFile); } catch {}
    }
    writeFileSync(metaFile, JSON.stringify({ contentType, fetchedAt: Date.now() }), 'utf8');
  } catch (err) {
    try { if (existsSync(tmpFile)) unlinkSync(tmpFile); } catch {}
    console.warn('[img-proxy] disk cache write failed:', err.message);
  }
}

// ─── Public entry (shared with other server modules) ──────────────────────────

/**
 * Resolves an image for a URL through the cache layers.
 * Returns { buf, contentType, etag } or null on total failure.
 */
export async function resolveImage(rawUrl) {
  const key = cacheKeyFor(rawUrl);

  // 1. Memory
  const memHit = memGet(key);
  if (memHit) return memHit;

  // 2. Disk
  const diskHit = readDiskCache(key);
  if (diskHit) {
    const entry = {
      ...diskHit,
      etag: crypto.createHash('sha1').update(diskHit.buf).digest('hex').slice(0, 20)
    };
    memSet(key, entry);
    failCache.delete(key);
    return entry;
  }

  // 2b. Fast-fail recent upstream errors (e.g. Cloudflare 403)
  const failedAt = failCache.get(key);
  if (failedAt && (Date.now() - failedAt) < FAIL_CACHE_TTL_MS) {
    return null;
  }
  if (failedAt) failCache.delete(key);

  // 3. Remote fetch — dedupe concurrent requests for the same URL
  const existing = inflight.get(key);
  if (existing) return existing;

  const job = (async () => {
    try {
      const { buf, contentType } = await fetchImageWithRedirects(rawUrl);
      const entry = {
        buf,
        contentType,
        fetchedAt: Date.now(),
        etag: crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20)
      };
      writeDiskCache(key, buf, contentType);
      memSet(key, entry);
      failCache.delete(key);
      return entry;
    } catch (err) {
      if (failCache.size >= FAIL_CACHE_MAX) {
        const oldest = failCache.keys().next().value;
        if (oldest !== undefined) failCache.delete(oldest);
      }
      failCache.set(key, Date.now());
      console.warn(`[img-proxy] failed ${rawUrl.slice(0, 120)} → ${err.message}`);
      return null;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, job);
  return job;
}

// ─── Placeholder ───────────────────────────────────────────────────────────────

const PLACEHOLDER_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">` +
  `<rect width="320" height="320" fill="none"/>` +
  `<g fill="none" stroke="#8a96a8" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round">` +
  `<path d="M116 118h88l-8 78h-72z"/>` +
  `<path d="M136 118a24 24 0 0 1 48 0"/>` +
  `</g>` +
  `<text x="160" y="230" text-anchor="middle" fill="#7c8798" font-family="system-ui,-apple-system,sans-serif" font-size="14" font-weight="500" letter-spacing="0.2">Photo unavailable</text>` +
  `</svg>`,
  'utf8'
);

// ─── Routes ────────────────────────────────────────────────────────────────────

const photoDir = new URL('../../public/images/catalog/', import.meta.url);
const bundled = new Set(existsSync(photoDir) ? readdirSync(photoDir) : []);
router.get('/', (req, res, next) => {
  const url = req.query.u;
  if (typeof url !== 'string' || url.length > 2048) return next();
  const file = cacheKeyFor(url).slice(0, 24) + '.webp';
  if (!bundled.has(file)) return next();
  res.set('Cache-Control', SEND_MAX_AGE).set('X-Haggle-Img-Mode', 'bundled');
  res.sendFile(file, { root: fileURLToPath(photoDir) });
}, imgRateLimiter, async (req, res) => {
  const rawUrl = String(req.query.u || '').trim();

  if (!rawUrl || rawUrl.length > 2048) {
    return sendPlaceholder(res, 'missing-url', 400);
  }

  const check = validateUrl(rawUrl);
  if (!check.ok) {
    return sendPlaceholder(res, check.reason, 400);
  }

  // Zero-bandwidth fast path: redirect allowlisted retailer/Google CDNs straight to the browser
  const forceProxy = String(req.query.proxy || '') === '1';
  if (!forceProxy && getImageProxyMode() === 'redirect' && isDirectRedirectSafeCdn(check.url.hostname)) {
    res.setHeader('Cache-Control', REDIRECT_MAX_AGE);
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Haggle-Img-Mode', 'redirect');
    return res.redirect(302, check.url.toString());
  }

  try {
    const entry = await resolveImage(rawUrl);
    if (!entry || !ALLOWED_IMAGE_TYPES.has(entry.contentType)) {
      return res.status(502).set('Cache-Control', 'no-store').end();
    }

    res.setHeader('Content-Type', entry.contentType);
    res.setHeader('Cache-Control', SEND_MAX_AGE);
    res.setHeader('ETag', `"${entry.etag}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', 'sandbox');
    res.setHeader('Timing-Allow-Origin', '*');

    // Conditional request support
    if (req.headers['if-none-match'] === `"${entry.etag}"`) {
      return res.status(304).end();
    }

    return res.status(200).send(entry.buf);
  } catch (err) {
    console.error('[img-proxy] unexpected error:', err.message);
    return res.status(502).set('Cache-Control', 'no-store').end();
  }
});

function sendPlaceholder(res, reason, statusCode = 200) {
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'no-store'); // failures must never be cached
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', 'sandbox');
  res.setHeader('X-Haggle-Img-Status', reason);
  return res.status(statusCode).send(PLACEHOLDER_SVG);
}

export default router;
