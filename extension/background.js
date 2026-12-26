/**
 * extension/background.js — Haggle Companion Service Worker
 *
 * Deduplicates detected products, manages chrome.storage configuration,
 * and syncs verified listings in batches to POST /api/products/catalog/ingest.
 */

const DEFAULT_SERVER_URL = 'https://ais-dev-tzin2xw2ti4ykaneuwvi65-689098973925.asia-east1.run.app';
const DEDUPE_WINDOW_MS = 15 * 60 * 1000;

const recentlySent = new Map(); // key -> timestamp
const tabProducts = new Map(); // tabId -> { products, pageUrl, updatedAt }

const compareCache = new Map(); // key -> { ts, data }
const COMPARE_CACHE_TTL_MS = 5 * 60 * 1000;

const REFRESH_ALARM_NAME = 'haggle-auto-refresh';
const URL_REFRESH_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6h per URL to stay gentle on stores
const ALLOWED_RETAILER_DOMAINS = [
  ['amazon.in', 'amazon', 'Amazon India'],
  ['flipkart.com', 'flipkart', 'Flipkart'],
  ['myntra.com', 'myntra', 'Myntra'],
  ['ajio.com', 'ajio', 'AJIO'],
  ['tatacliq.com', 'tatacliq', 'Tata CLiQ'],
  ['jiomart.com', 'jiomart', 'JioMart'],
  ['nykaa.com', 'nykaa', 'Nykaa'],
  ['nykaaman.com', 'nykaa', 'Nykaa'],
  ['meesho.com', 'meesho', 'Meesho'],
  ['shopsy.in', 'shopsy', 'Shopsy'],
  ['snapdeal.com', 'snapdeal', 'Snapdeal'],
  ['firstcry.com', 'firstcry', 'FirstCry'],
  ['indiamart.com', 'indiamart', 'IndiaMART']
];

async function getConfig() {
  const data = await chrome.storage.sync.get({
    serverUrl: DEFAULT_SERVER_URL,
    ingestToken: '',
    autoSync: true,
    showInlineBadge: true,
    autoRefreshEnabled: false,
    autoRefreshMode: 'gentle',
    autoRefreshIntervalMin: 5
  });
  const mode = ['gentle', 'balanced', 'turbo'].includes(data.autoRefreshMode) ? data.autoRefreshMode : 'gentle';
  const intervalMin = Math.max(1, Math.min(60, Math.round(Number(data.autoRefreshIntervalMin) || 5)));
  return {
    serverUrl: String(data.serverUrl || DEFAULT_SERVER_URL).trim().replace(/\/+$/, ''),
    ingestToken: String(data.ingestToken || '').trim(),
    autoSync: data.autoSync !== false,
    showInlineBadge: data.showInlineBadge !== false,
    autoRefreshEnabled: Boolean(data.autoRefreshEnabled),
    autoRefreshMode: mode,
    autoRefreshIntervalMin: intervalMin
  };
}

const DEFAULT_REFRESH_STATE = {
  lastCheckAt: null,
  lastStatus: 'idle',
  lastMessage: 'Auto-refresh is paused.',
  checkedCount: 0,
  updatedCount: 0,
  blockedCount: 0,
  checkedLastMinute: 0,
  updatedLastMinute: 0,
  queueRemaining: 0,
  activeMode: 'gentle',
  runnerActive: false,
  lastPlatform: null,
  platformBackoffs: {},
  urlCooldowns: {}
};

async function getRefreshState() {
  const data = await chrome.storage.local.get({ refreshState: DEFAULT_REFRESH_STATE });
  return {
    ...DEFAULT_REFRESH_STATE,
    ...(data.refreshState || {}),
    platformBackoffs: { ...(data.refreshState?.platformBackoffs || {}) },
    urlCooldowns: { ...(data.refreshState?.urlCooldowns || {}) }
  };
}

function matchAllowedRetailer(urlStr) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    for (const [domain, platformId, store] of ALLOWED_RETAILER_DOMAINS) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        return { platformId, store, url: parsed.toString() };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function decodeBasicEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x20B9;|&#8377;/gi, '₹')
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePriceNumber(raw) {
  if (raw == null) return null;
  const cleaned = String(raw).replace(/[^0-9.]/g, '');
  const val = Number(cleaned);
  return Number.isFinite(val) && val >= 50 && val <= 10000000 ? Math.round(val) : null;
}

function detectBlockPage(html, status) {
  if (status === 403 || status === 429 || status === 503) return true;
  if (!html || html.length < 1500) return true;
  return /validateCaptcha|Robot Check|Type the characters you see|captcha-delivery|cf-browser-verification|Access Denied/i.test(html);
}

function extractBalancedJson(html, marker) {
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length && i < start + 600000; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractMyntraFromMyx(html) {
  const data = extractBalancedJson(html, 'window.__myx = ');
  const pdp = data?.pdpData;
  if (pdp && typeof pdp === 'object') {
    const price = parsePriceNumber(
      pdp.price?.discounted ??
      pdp.discounts?.discountedPrice ??
      pdp.price?.mrp ??
      pdp.sizes?.[0]?.sizeSellerData?.[0]?.discountedPrice ??
      pdp.sizes?.[0]?.sizeSellerData?.[0]?.mrp
    );
    const pdpName = decodeBasicEntities(pdp.name || '');
    const pdpBrand = decodeBasicEntities(pdp.brand?.name || '');
    const name = pdpName && pdpBrand && !pdpName.toLowerCase().startsWith(pdpBrand.toLowerCase())
      ? `${pdpBrand} ${pdpName}`
      : (pdpName || pdpBrand);
    const imgRaw = pdp.media?.albums?.[0]?.images?.[0]?.src || '';
    const image = /^https?:\/\//i.test(imgRaw)
      ? imgRaw.replace('http://', 'https://').replace(/h_[^,]+,q_[^,]+,w_[^/]+/, 'h_480,q_90,w_360')
      : '';
    if (price) return { name: name.slice(0, 200), price, image, brand: pdpBrand.slice(0, 80) };
  }
  const rxPrice = html.match(/"price"\s*:\s*\{[^{}]{0,220}?"discounted"\s*:\s*(\d{2,7})/i)
    || html.match(/"discountedPrice"\s*:\s*(\d{2,7})/i)
    || html.match(/"pdpData"[\s\S]{0,1200}?"mrp"\s*:\s*(\d{2,7})/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  const rxName = html.match(/"pdpData"\s*:\s*\{[^{}]{0,400}?"name"\s*:\s*"([^"]{5,180})"/i);
  return {
    name: rxName ? decodeBasicEntities(rxName[1]) : '',
    price,
    image: '',
    brand: ''
  };
}

function extractProductFromHtml(html, urlStr, fallbackName = '') {
  const retailer = matchAllowedRetailer(urlStr);
  if (!retailer || !html) return null;

  let name = '';
  let price = null;
  let image = '';
  let brand = '';

  if (retailer.platformId === 'myntra') {
    const myx = extractMyntraFromMyx(html);
    if (myx) {
      if (myx.name) name = myx.name;
      if (myx.price) price = myx.price;
      if (myx.image) image = myx.image;
      if (myx.brand) brand = myx.brand;
    }
  }

  const ldRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = ldRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const nodes = Array.isArray(parsed)
        ? parsed
        : (Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed]);
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const typeStr = String(Array.isArray(node['@type']) ? node['@type'].join(' ') : (node['@type'] || ''));
        if (!/Product/i.test(typeStr)) continue;
        if (!name && typeof node.name === 'string') name = decodeBasicEntities(node.name).slice(0, 200);
        if (!brand && node.brand) {
          brand = decodeBasicEntities(typeof node.brand === 'string' ? node.brand : (node.brand.name || '')).slice(0, 80);
        }
        if (!image && node.image) {
          const imgRaw = Array.isArray(node.image) ? node.image[0] : (typeof node.image === 'string' ? node.image : node.image.url);
          if (typeof imgRaw === 'string' && /^https?:\/\//i.test(imgRaw)) image = imgRaw;
        }
        if (!price && node.offers) {
          const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
          for (const offer of offers) {
            const p = parsePriceNumber(offer?.price ?? offer?.lowPrice);
            if (p) {
              price = p;
              break;
            }
          }
        }
      }
    } catch {}
  }

  const getMeta = (pattern) => {
    const m = html.match(pattern);
    return m ? decodeBasicEntities(m[1]) : '';
  };
  if (!name) {
    name = getMeta(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)
      || getMeta(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i)
      || fallbackName;
  }
  if (!image) {
    const ogImg = getMeta(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (/^https?:\/\//i.test(ogImg)) image = ogImg;
  }
  if (!price) {
    const metaPrice = getMeta(/<meta[^>]+property=["']product:price:amount["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']product:price:amount["']/i)
      || getMeta(/<meta[^>]+property=["']og:price:amount["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:price:amount["']/i)
      || getMeta(/<meta[^>]+itemprop=["']price["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+name=["']twitter:data1["'][^>]+content=["']([^"']+)["']/i);
    price = parsePriceNumber(metaPrice);
  }

  if (!price && retailer.platformId === 'amazon') {
    const amzPrice = html.match(/class=["']a-price-whole["'][^>]*>([\d,]+)/i)
      || html.match(/"priceAmount"\s*:\s*([\d.]+)/i)
      || html.match(/id=["']priceblock_(?:our|deal)price["'][^>]*>[^<]*?([\d,]+(?:\.\d{1,2})?)/i);
    if (amzPrice) price = parsePriceNumber(amzPrice[1]);
  }
  if (!price && (retailer.platformId === 'flipkart' || retailer.platformId === 'shopsy')) {
    const fkPrice = html.match(/"finalPrice"\s*:\s*\{\s*"currency"\s*:\s*"INR"\s*,\s*"decimalValue"\s*:\s*"?([\d.]+)/i)
      || html.match(/"sellingPrice"\s*:\s*\{[^{}]{0,120}?"(?:amount|value|decimalValue)"\s*:\s*"?([\d.]+)/i)
      || html.match(/class=["'][^"']*(?:Nx9bqj|_30jeq3)[^"']*["'][^>]*>\s*(?:&#8377;|₹)\s*([\d,]+)/i);
    if (fkPrice) price = parsePriceNumber(fkPrice[1]);
  }
  if (!price) {
    const genericJsonPrice = html.match(/"(?:discountedPrice|sellingPrice|salePrice|offerPrice|final_price|special_price)"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i);
    if (genericJsonPrice) price = parsePriceNumber(genericJsonPrice[1]);
  }

  if (!name) name = fallbackName;
  if (!name || !price) return null;
  return {
    name: name.slice(0, 200),
    title: name.slice(0, 200),
    price,
    lowestPrice: price,
    store: retailer.store,
    platformId: retailer.platformId,
    buyUrl: retailer.url,
    image: image || '',
    brand: brand || ''
  };
}

// ─── High-Speed Round-Robin Auto-Check Engine (v1.2.0) ─────────────────────────
const MODE_INTERVAL_MS = {
  turbo: 1000,      // 1 product / sec (~60 checks/min across all platforms)
  balanced: 10000,  // 1 product / 10 sec (~6 checks/min across all platforms)
  gentle: 5 * 60 * 1000
};
const PLATFORM_BACKOFF_MS = 10 * 60 * 1000; // 10 min pause per blocked store
const QUEUE_REFILL_TTL_MS = 2 * 60 * 1000;
const BATCH_MAX_SIZE = 5;
const BATCH_FLUSH_MS = 5000;
const MAX_CONCURRENT_CHECKS = 3;

let refreshQueueBuffer = [];
let refreshQueueFetchedAt = 0;
let fastLoopTimer = null;
let batchFlushTimer = null;
let pendingIngestBatch = [];
let activeFetches = 0;
let recentCheckTs = [];
let recentUpdateTs = [];
let persistThrottleTimer = null;
let runtimeState = null;

function pruneRollingMinute(arr, now = Date.now()) {
  const cutoff = now - 60000;
  while (arr.length > 0 && arr[0] < cutoff) arr.shift();
  return arr.length;
}

function pruneBackoffs(backoffs, now = Date.now()) {
  const next = {};
  for (const [pid, until] of Object.entries(backoffs || {})) {
    if (Number(until) > now) next[pid] = Number(until);
  }
  return next;
}

function isPlatformBackedOff(backoffs, platformId, now = Date.now()) {
  return Number(backoffs?.[platformId] || 0) > now;
}

async function ensureRuntimeState() {
  if (!runtimeState) {
    runtimeState = await getRefreshState();
  }
  return runtimeState;
}

function schedulePersistRefreshState() {
  if (persistThrottleTimer) return;
  persistThrottleTimer = setTimeout(async () => {
    persistThrottleTimer = null;
    if (!runtimeState) return;
    const now = Date.now();
    runtimeState.checkedLastMinute = pruneRollingMinute(recentCheckTs, now);
    runtimeState.updatedLastMinute = pruneRollingMinute(recentUpdateTs, now);
    runtimeState.queueRemaining = refreshQueueBuffer.length;
    runtimeState.platformBackoffs = pruneBackoffs(runtimeState.platformBackoffs, now);
    await chrome.storage.local.set({ refreshState: runtimeState }).catch(() => {});
  }, 600);
}

async function flushPendingBatch() {
  if (batchFlushTimer) {
    clearTimeout(batchFlushTimer);
    batchFlushTimer = null;
  }
  if (pendingIngestBatch.length === 0) return { ok: true, accepted: 0 };
  const batch = pendingIngestBatch.splice(0, 100);
  const res = await syncProducts(batch, 'chrome-extension-auto-refresh', true);
  if (res?.ok) {
    const state = await ensureRuntimeState();
    const now = Date.now();
    const accepted = Number(res.accepted || batch.length);
    state.updatedCount = (Number(state.updatedCount) || 0) + accepted;
    for (let i = 0; i < accepted; i++) recentUpdateTs.push(now);
    state.updatedLastMinute = pruneRollingMinute(recentUpdateTs, now);
    schedulePersistRefreshState();
  }
  return res;
}

function enqueueForBatchSync(product) {
  pendingIngestBatch.push(product);
  if (pendingIngestBatch.length >= BATCH_MAX_SIZE) {
    flushPendingBatch().catch(() => {});
  } else if (!batchFlushTimer) {
    batchFlushTimer = setTimeout(() => {
      flushPendingBatch().catch(() => {});
    }, BATCH_FLUSH_MS);
  }
}

async function refillRoundRobinQueue(config, force = false) {
  const now = Date.now();
  if (!force && refreshQueueBuffer.length >= 10 && (now - refreshQueueFetchedAt) < QUEUE_REFILL_TTL_MS) {
    return refreshQueueBuffer;
  }
  const qRes = await fetch(`${config.serverUrl}/api/products/catalog/refresh-queue?limit=120&mode=urls&interleave=true`, {
    headers: { 'Authorization': `Bearer ${config.ingestToken}` }
  });
  const qData = await qRes.json().catch(() => ({}));
  if (!qRes.ok || !qData.ok) {
    throw new Error(qData.error || `Queue fetch failed (HTTP ${qRes.status}).`);
  }
  const valid = (Array.isArray(qData.urls) ? qData.urls : [])
    .filter(item => item && item.url && matchAllowedRetailer(item.url));
  refreshQueueBuffer = valid;
  refreshQueueFetchedAt = now;
  const state = await ensureRuntimeState();
  state.queueRemaining = valid.length;
  return valid;
}

function pickNextTarget(queue, backoffs, cooldowns, cooldownWindowMs, now) {
  let fallbackIdx = -1;
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (isPlatformBackedOff(backoffs, item.platformId, now)) continue;
    const lastTs = Number(cooldowns[item.url] || 0);
    if (now - lastTs >= cooldownWindowMs) {
      return queue.splice(i, 1)[0];
    }
    if (fallbackIdx === -1) fallbackIdx = i;
  }
  // In turbo/balanced mode, recycle healthy platforms once queue cycle completes
  if (fallbackIdx !== -1 && cooldownWindowMs < URL_REFRESH_COOLDOWN_MS) {
    return queue.splice(fallbackIdx, 1)[0];
  }
  return null;
}

let refreshTickRunning = false;
async function checkOneTarget(target, config, mode, batchSync = false) {
  const state = await ensureRuntimeState();
  const now = Date.now();
  state.urlCooldowns[target.url] = now;
  state.lastPlatform = target.store || target.platformId;
  state.lastCheckAt = new Date(now).toISOString();
  state.checkedCount = (Number(state.checkedCount) || 0) + 1;
  recentCheckTs.push(now);
  state.checkedLastMinute = pruneRollingMinute(recentCheckTs, now);

  let res;
  let html = '';
  try {
    res = await fetch(target.url, {
      credentials: 'omit',
      signal: AbortSignal.timeout(8000)
    });
    html = await res.text();
  } catch {
    state.lastStatus = 'warn';
    state.lastMessage = `Could not reach ${target.store} for "${(target.name || 'item').slice(0, 32)}".`;
    schedulePersistRefreshState();
    return { ok: false, message: state.lastMessage };
  }

  if (detectBlockPage(html, res.status)) {
    state.blockedCount = (Number(state.blockedCount) || 0) + 1;
    state.platformBackoffs[target.platformId] = now + PLATFORM_BACKOFF_MS;
    state.lastStatus = 'blocked';
    state.lastMessage = `${target.store} paused 10m (CAPTCHA) — continuing other platforms.`;
    schedulePersistRefreshState();
    return { ok: false, blocked: true, message: state.lastMessage };
  }

  const extracted = extractProductFromHtml(html, target.url, target.name);
  if (!extracted) {
    state.lastStatus = 'warn';
    state.lastMessage = `No live price on ${target.store} for "${(target.name || 'item').slice(0, 32)}".`;
    schedulePersistRefreshState();
    return { ok: false, message: state.lastMessage };
  }

  if (batchSync) {
    enqueueForBatchSync(extracted);
    state.lastStatus = 'ok';
    state.lastMessage = `Checked ${extracted.store}: ₹${extracted.price.toLocaleString('en-IN')} — ${extracted.name.slice(0, 34)}`;
    schedulePersistRefreshState();
    return { ok: true, product: extracted, message: state.lastMessage };
  }

  const syncRes = await syncProducts([extracted], 'chrome-extension-auto-refresh', true);
  if (syncRes?.ok) {
    state.updatedCount = (Number(state.updatedCount) || 0) + 1;
    recentUpdateTs.push(Date.now());
    state.updatedLastMinute = pruneRollingMinute(recentUpdateTs);
    state.lastStatus = 'ok';
    state.lastMessage = `Updated ${extracted.store}: ₹${extracted.price.toLocaleString('en-IN')} — ${extracted.name.slice(0, 36)}`;
    schedulePersistRefreshState();
    return { ok: true, product: extracted, sync: syncRes, message: state.lastMessage };
  }
  state.lastStatus = 'error';
  state.lastMessage = syncRes?.error || 'Could not save refreshed price to Haggle.';
  schedulePersistRefreshState();
  return { ok: false, message: state.lastMessage };
}

async function runNextRefreshTick(manual = false) {
  if (refreshTickRunning) {
    return { ok: false, busy: true, message: 'Already checking a tracked product.' };
  }
  refreshTickRunning = true;
  try {
    const config = await getConfig();
    const state = await ensureRuntimeState();
    if (!config.ingestToken) {
      const msg = 'Add your CATALOG_INGEST_TOKEN in settings first.';
      state.lastStatus = 'unconfigured';
      state.lastMessage = msg;
      await chrome.storage.local.set({ refreshState: state });
      return { ok: false, status: 'unconfigured', message: msg };
    }
    if (!manual && !config.autoRefreshEnabled) {
      return { ok: true, skipped: true, message: 'Auto-refresh is paused.' };
    }

    const now = Date.now();
    state.platformBackoffs = pruneBackoffs(state.platformBackoffs, now);
    for (const [k, ts] of Object.entries(state.urlCooldowns)) {
      if (now - Number(ts) > URL_REFRESH_COOLDOWN_MS) delete state.urlCooldowns[k];
    }

    try {
      await refillRoundRobinQueue(config, manual && refreshQueueBuffer.length === 0);
    } catch (err) {
      state.lastStatus = 'error';
      state.lastMessage = err?.message || 'Queue fetch failed.';
      await chrome.storage.local.set({ refreshState: state });
      return { ok: false, message: state.lastMessage };
    }

    const cooldownWindow = manual ? 0 : (config.autoRefreshMode === 'gentle' ? URL_REFRESH_COOLDOWN_MS : 60 * 1000);
    const maxAttempts = manual ? 3 : 1;
    let lastResult = { ok: false, message: 'All tracked product links are cooling down or paused.' };

    for (let i = 0; i < maxAttempts; i++) {
      const target = pickNextTarget(refreshQueueBuffer, state.platformBackoffs, state.urlCooldowns, cooldownWindow, Date.now());
      if (!target) {
        if (manual) {
          state.lastMessage = lastResult.message;
          await chrome.storage.local.set({ refreshState: state });
          return lastResult;
        }
        state.lastStatus = 'idle';
        state.lastMessage = 'All stores cooling down or checked recently.';
        schedulePersistRefreshState();
        return { ok: true, skipped: true, message: state.lastMessage };
      }
      lastResult = await checkOneTarget(target, config, config.autoRefreshMode, false);
      if (lastResult.ok) return lastResult;
    }
    return lastResult;
  } finally {
    refreshTickRunning = false;
  }
}

async function runFastLoopStep() {
  fastLoopTimer = null;
  const config = await getConfig();
  const state = await ensureRuntimeState();
  state.activeMode = config.autoRefreshMode;

  if (!config.autoRefreshEnabled || !config.ingestToken || config.autoRefreshMode === 'gentle') {
    state.runnerActive = false;
    await flushPendingBatch().catch(() => {});
    schedulePersistRefreshState();
    return;
  }

  state.runnerActive = true;
  const intervalMs = MODE_INTERVAL_MS[config.autoRefreshMode] || 10000;
  const now = Date.now();
  state.platformBackoffs = pruneBackoffs(state.platformBackoffs, now);
  for (const [k, ts] of Object.entries(state.urlCooldowns)) {
    if (now - Number(ts) > 30 * 60 * 1000) delete state.urlCooldowns[k];
  }

  if (activeFetches < MAX_CONCURRENT_CHECKS) {
    try {
      await refillRoundRobinQueue(config, false);
      const target = pickNextTarget(refreshQueueBuffer, state.platformBackoffs, state.urlCooldowns, 30 * 1000, Date.now());
      if (target) {
        activeFetches++;
        checkOneTarget(target, config, config.autoRefreshMode, true)
          .catch(() => {})
          .finally(() => {
            activeFetches = Math.max(0, activeFetches - 1);
          });
      } else {
        state.lastStatus = 'idle';
        state.lastMessage = 'All active stores backed off briefly — retrying automatically.';
        schedulePersistRefreshState();
      }
    } catch (err) {
      state.lastStatus = 'error';
      state.lastMessage = err?.message || 'Could not load refresh queue.';
      schedulePersistRefreshState();
    }
  }

  fastLoopTimer = setTimeout(() => {
    runFastLoopStep().catch(() => {});
  }, intervalMs);
}

async function syncAlarmSchedule() {
  try {
    const config = await getConfig();
    const state = await ensureRuntimeState();
    state.activeMode = config.autoRefreshMode;

    if (fastLoopTimer) {
      clearTimeout(fastLoopTimer);
      fastLoopTimer = null;
    }
    await chrome.alarms.clear(REFRESH_ALARM_NAME);

    if (!config.autoRefreshEnabled || !config.ingestToken) {
      state.runnerActive = false;
      await flushPendingBatch().catch(() => {});
      schedulePersistRefreshState();
      return;
    }

    if (config.autoRefreshMode === 'gentle') {
      state.runnerActive = false;
      chrome.alarms.create(REFRESH_ALARM_NAME, {
        delayInMinutes: config.autoRefreshIntervalMin,
        periodInMinutes: config.autoRefreshIntervalMin
      });
    } else {
      // Backup 1-min alarm wakes the service worker if Chrome suspended it
      chrome.alarms.create(REFRESH_ALARM_NAME, {
        delayInMinutes: 1,
        periodInMinutes: 1
      });
      state.runnerActive = true;
      runFastLoopStep().catch(() => {});
    }
    schedulePersistRefreshState();
  } catch {}
}

chrome.runtime.onInstalled.addListener(() => { syncAlarmSchedule(); });
chrome.runtime.onStartup.addListener(() => { syncAlarmSchedule(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && (changes.autoRefreshEnabled || changes.autoRefreshMode || changes.autoRefreshIntervalMin || changes.ingestToken)) {
    syncAlarmSchedule();
  }
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === REFRESH_ALARM_NAME) {
    getConfig().then(cfg => {
      if (!cfg.autoRefreshEnabled || !cfg.ingestToken) return;
      if (cfg.autoRefreshMode === 'gentle') {
        runNextRefreshTick(false).catch(() => {});
      } else if (!fastLoopTimer) {
        runFastLoopStep().catch(() => {});
      }
    }).catch(() => {});
  }
});
chrome.runtime.onConnect.addListener((port) => {
  if (port?.name === 'haggle-popup-keepalive') {
    getConfig().then(cfg => {
      if (cfg.autoRefreshEnabled && cfg.ingestToken && cfg.autoRefreshMode !== 'gentle' && !fastLoopTimer) {
        runFastLoopStep().catch(() => {});
      }
    }).catch(() => {});
    port.onDisconnect.addListener(() => {
      // Flush pending batch neatly if user closes the popup during a burst
      flushPendingBatch().catch(() => {});
    });
  }
});

async function getLocalState() {
  const data = await chrome.storage.local.get({
    totalSynced: 0,
    recentItems: [],
    lastStatus: 'ready',
    lastMessage: 'Waiting for a supported product page.'
  });
  return data;
}

function dedupeKey(p) {
  return `${p.platformId || p.store}::${p.buyUrl || p.name}::${p.price ?? 'null'}`;
}

function pruneSentCache() {
  const now = Date.now();
  for (const [k, ts] of recentlySent.entries()) {
    if (now - ts > DEDUPE_WINDOW_MS) recentlySent.delete(k);
  }
}

async function syncProducts(products, source = 'extension', force = false) {
  if (!Array.isArray(products) || products.length === 0) {
    return { ok: false, skipped: true, reason: 'No products found on this page.' };
  }

  const config = await getConfig();
  if (!config.ingestToken) {
    await chrome.storage.local.set({
      lastStatus: 'unconfigured',
      lastMessage: 'Add your CATALOG_INGEST_TOKEN in settings to enable syncing.'
    });
    return { ok: false, status: 'unconfigured', error: 'Set your ingestion token first.' };
  }

  pruneSentCache();
  const toSend = force
    ? products
    : products.filter(p => !recentlySent.has(dedupeKey(p)));

  if (toSend.length === 0) {
    return { ok: true, skipped: true, accepted: 0, message: 'Already synced recently.' };
  }

  try {
    const endpoint = `${config.serverUrl}/api/products/catalog/ingest`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.ingestToken}`
      },
      body: JSON.stringify({
        source,
        products: toSend.slice(0, 100)
      })
    });

    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) {
      const errMsg = body.error || `Server returned HTTP ${res.status}`;
      await chrome.storage.local.set({
        lastStatus: 'error',
        lastMessage: errMsg
      });
      return { ok: false, error: errMsg, httpStatus: res.status };
    }

    const now = Date.now();
    for (const p of toSend) {
      recentlySent.set(dedupeKey(p), now);
    }

    const state = await getLocalState();
    const accepted = Number(body.accepted || 0);
    const pricePointsRecorded = Number(body.pricePointsRecorded || 0);
    const alertsTriggered = Number(body.alertsTriggered || 0);
    const updatedRecent = [
      ...toSend.slice(0, 10).map(p => ({
        name: p.name,
        store: p.store,
        platformId: p.platformId,
        price: p.price,
        buyUrl: p.buyUrl,
        syncedAt: new Date(now).toISOString()
      })),
      ...(Array.isArray(state.recentItems) ? state.recentItems : [])
    ].slice(0, 20);

    const extras = [];
    if (pricePointsRecorded > 0) extras.push(`${pricePointsRecorded} price point${pricePointsRecorded === 1 ? '' : 's'} logged`);
    if (alertsTriggered > 0) extras.push(`${alertsTriggered} alert email${alertsTriggered === 1 ? '' : 's'} sent`);
    const summaryMsg = `Synced ${accepted} verified listing${accepted === 1 ? '' : 's'}${extras.length ? ` (${extras.join(', ')})` : ''}.`;

    await chrome.storage.local.set({
      totalSynced: (Number(state.totalSynced) || 0) + accepted,
      recentItems: updatedRecent,
      lastStatus: 'synced',
      lastMessage: summaryMsg
    });

    return { ok: true, accepted, received: toSend.length, pricePointsRecorded, alertsTriggered };
  } catch (err) {
    const errMsg = err?.message || 'Network error reaching Haggle server.';
    await chrome.storage.local.set({
      lastStatus: 'error',
      lastMessage: errMsg
    });
    return { ok: false, error: errMsg };
  }
}

function updateBadge(tabId, count) {
  if (!tabId) return;
  try {
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#0F52BA' });
    chrome.action.setBadgeText({ tabId, text: count > 0 ? String(Math.min(count, 99)) : '' });
  } catch {}
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'HAGGLE_DETECTED_PRODUCTS') {
    const products = Array.isArray(msg.products) ? msg.products : [];
    const tabId = sender?.tab?.id;
    if (tabId) {
      tabProducts.set(tabId, {
        products,
        pageUrl: msg.pageUrl || '',
        updatedAt: Date.now()
      });
      updateBadge(tabId, products.length);
    }

    (async () => {
      const config = await getConfig();
      if (config.autoSync && products.length > 0) {
        const res = await syncProducts(products, 'chrome-extension', Boolean(msg.force));
        sendResponse(res);
      } else {
        sendResponse({ ok: true, skipped: true, count: products.length });
      }
    })();
    return true;
  }

  if (msg?.type === 'HAGGLE_GET_TAB_STATE') {
    const tabId = msg.tabId;
    (async () => {
      const [config, local, state] = await Promise.all([getConfig(), getLocalState(), ensureRuntimeState()]);
      const now = Date.now();
      const refreshState = {
        ...state,
        checkedLastMinute: pruneRollingMinute(recentCheckTs, now),
        updatedLastMinute: pruneRollingMinute(recentUpdateTs, now),
        queueRemaining: refreshQueueBuffer.length,
        platformBackoffs: pruneBackoffs(state.platformBackoffs, now)
      };
      const entry = tabId ? tabProducts.get(tabId) : null;
      sendResponse({
        config,
        local,
        refreshState,
        tab: entry || { products: [], pageUrl: '' }
      });
    })();
    return true;
  }

  if (msg?.type === 'HAGGLE_CLEAR_BACKOFFS') {
    (async () => {
      const state = await ensureRuntimeState();
      state.platformBackoffs = {};
      state.lastStatus = 'idle';
      state.lastMessage = 'Cleared paused store cooldowns — resuming all platforms.';
      await chrome.storage.local.set({ refreshState: state });
      sendResponse({ ok: true, refreshState: state });
    })();
    return true;
  }

  if (msg?.type === 'HAGGLE_REFRESH_NEXT_NOW') {
    runNextRefreshTick(true)
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, message: err?.message || 'Refresh failed.' }));
    return true;
  }

  if (msg?.type === 'HAGGLE_SYNC_MANUAL') {
    (async () => {
      const products = Array.isArray(msg.products) ? msg.products : [];
      const res = await syncProducts(products, 'chrome-extension-manual', true);
      if (msg.tabId) updateBadge(msg.tabId, products.length);
      sendResponse(res);
    })();
    return true;
  }

  if (msg?.type === 'HAGGLE_TEST_CONNECTION') {
    (async () => {
      const serverUrl = String(msg.serverUrl || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
      const ingestToken = typeof msg.ingestToken === 'string' ? msg.ingestToken.trim() : '';
      try {
        const r = await fetch(`${serverUrl}/api/products/catalog/stats`);
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data.ok) {
          sendResponse({ ok: false, error: `HTTP ${r.status} from ${serverUrl}` });
          return;
        }

        // Probe ingest auth so the popup immediately knows whether syncing is truly unlocked
        let ingestStatus = 'unchecked';
        if (ingestToken) {
          try {
            const probe = await fetch(`${serverUrl}/api/products/catalog/ingest`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${ingestToken}`
              },
              body: JSON.stringify({ products: [] })
            });
            if (probe.status === 400) {
              ingestStatus = 'ready'; // Auth passed, empty array rejected cleanly
            } else if (probe.status === 503) {
              ingestStatus = 'missing_server_token';
            } else if (probe.status === 401 || probe.status === 403) {
              ingestStatus = 'invalid_token';
            } else {
              ingestStatus = `http_${probe.status}`;
            }
          } catch {
            ingestStatus = 'network_error';
          }
        } else {
          ingestStatus = 'no_local_token';
        }

        sendResponse({ ok: true, stats: data, ingestStatus });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Could not reach server.' });
      }
    })();
    return true;
  }

  if (msg?.type === 'HAGGLE_COMPARE_CURRENT') {
    (async () => {
      const config = await getConfig();
      if (!config.showInlineBadge) {
        sendResponse({ ok: true, disabled: true });
        return;
      }
      const query = String(msg.query || '').trim().slice(0, 200);
      const price = Number(msg.price);
      const platformId = String(msg.platformId || '').trim().toLowerCase();
      if (!query || !config.serverUrl) {
        sendResponse({ ok: false, error: 'Missing query or server URL' });
        return;
      }

      const cacheKey = `${config.serverUrl}|${platformId}|${query.toLowerCase()}|${Number.isFinite(price) && price > 0 ? Math.round(price) : ''}`;
      const hit = compareCache.get(cacheKey);
      if (hit && (Date.now() - hit.ts) < COMPARE_CACHE_TTL_MS) {
        sendResponse({ ok: true, serverUrl: config.serverUrl, ...hit.data });
        return;
      }

      try {
        const params = new URLSearchParams({ q: query });
        if (Number.isFinite(price) && price > 0) params.set('price', String(price));
        if (platformId) params.set('platformId', platformId);
        const r = await fetch(`${config.serverUrl}/api/products/compare?${params.toString()}`);
        const data = await r.json().catch(() => null);
        if (!r.ok || !data?.ok) {
          sendResponse({ ok: false, error: `HTTP ${r.status}` });
          return;
        }
        if (compareCache.size > 100) compareCache.clear();
        compareCache.set(cacheKey, { ts: Date.now(), data });
        sendResponse({ ok: true, serverUrl: config.serverUrl, ...data });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'Compare request failed' });
      }
    })();
    return true;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabProducts.delete(tabId);
});
