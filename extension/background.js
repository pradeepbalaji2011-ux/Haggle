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
  ['amazon.in', 'amazon', 'Amazon'],
  ['flipkart.com', 'flipkart', 'Flipkart'],
  ['myntra.com', 'myntra', 'Myntra'],
  ['ajio.com', 'ajio', 'Ajio'],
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
    autoRefreshIntervalMin: 5
  });
  const intervalMin = Math.max(2, Math.min(60, Math.round(Number(data.autoRefreshIntervalMin) || 5)));
  return {
    serverUrl: String(data.serverUrl || DEFAULT_SERVER_URL).trim().replace(/\/+$/, ''),
    ingestToken: String(data.ingestToken || '').trim(),
    autoSync: data.autoSync !== false,
    showInlineBadge: data.showInlineBadge !== false,
    autoRefreshEnabled: Boolean(data.autoRefreshEnabled),
    autoRefreshIntervalMin: intervalMin
  };
}

async function getRefreshState() {
  const data = await chrome.storage.local.get({
    refreshState: {
      lastCheckAt: null,
      lastStatus: 'idle',
      lastMessage: 'Auto-refresh is paused.',
      checkedCount: 0,
      blockedCount: 0,
      urlCooldowns: {}
    }
  });
  return data.refreshState || {
    lastCheckAt: null,
    lastStatus: 'idle',
    lastMessage: 'Auto-refresh is paused.',
    checkedCount: 0,
    blockedCount: 0,
    urlCooldowns: {}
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

function extractProductFromHtml(html, urlStr, fallbackName = '') {
  const retailer = matchAllowedRetailer(urlStr);
  if (!retailer || !html) return null;

  let name = '';
  let price = null;
  let image = '';
  let brand = '';

  // 1. Parse JSON-LD structured data (safest, highest accuracy across Indian retailers)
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
    } catch {
      // Skip malformed JSON-LD block
    }
  }

  // 2. Fallback to OpenGraph / product meta tags
  const getMeta = (pattern) => {
    const m = html.match(pattern);
    return m ? decodeBasicEntities(m[1]) : '';
  };
  if (!name) {
    name = getMeta(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)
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
      || getMeta(/<meta[^>]+itemprop=["']price["'][^>]+content=["']([^"']+)["']/i);
    price = parsePriceNumber(metaPrice);
  }
  if (!price && retailer.platformId === 'amazon') {
    const amzPrice = html.match(/class=["']a-price-whole["'][^>]*>([\d,]+)/i);
    if (amzPrice) price = parsePriceNumber(amzPrice[1]);
  }
  if (!price && retailer.platformId === 'flipkart') {
    const fkPrice = html.match(/["']finalPrice["']\s*:\s*\{\s*["']currency["']\s*:\s*["']INR["']\s*,\s*["']decimalValue["']\s*:\s*["']?([\d.]+)/i);
    if (fkPrice) price = parsePriceNumber(fkPrice[1]);
  }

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

let refreshTickRunning = false;
async function runNextRefreshTick(manual = false) {
  if (refreshTickRunning) {
    return { ok: false, busy: true, message: 'Already checking a tracked product.' };
  }
  refreshTickRunning = true;
  try {
    const config = await getConfig();
    if (!config.ingestToken) {
      const msg = 'Add your CATALOG_INGEST_TOKEN in settings first.';
      await chrome.storage.local.set({
        refreshState: { ...(await getRefreshState()), lastStatus: 'unconfigured', lastMessage: msg }
      });
      return { ok: false, status: 'unconfigured', message: msg };
    }
    if (!manual && !config.autoRefreshEnabled) {
      return { ok: true, skipped: true, message: 'Auto-refresh is paused.' };
    }

    const state = await getRefreshState();
    const now = Date.now();
    const cooldowns = { ...(state.urlCooldowns || {}) };
    // Prune expired cooldowns
    for (const [k, ts] of Object.entries(cooldowns)) {
      if (now - Number(ts) > URL_REFRESH_COOLDOWN_MS) delete cooldowns[k];
    }

    const qRes = await fetch(`${config.serverUrl}/api/products/catalog/refresh-queue?limit=10&mode=urls`, {
      headers: { 'Authorization': `Bearer ${config.ingestToken}` }
    });
    const qData = await qRes.json().catch(() => ({}));
    if (!qRes.ok || !qData.ok) {
      const msg = qData.error || `Queue fetch failed (HTTP ${qRes.status}).`;
      await chrome.storage.local.set({
        refreshState: { ...state, urlCooldowns: cooldowns, lastCheckAt: new Date(now).toISOString(), lastStatus: 'error', lastMessage: msg }
      });
      return { ok: false, message: msg };
    }

    const candidates = (Array.isArray(qData.urls) ? qData.urls : [])
      .filter(item => item && item.url && matchAllowedRetailer(item.url))
      .filter(item => manual || !cooldowns[item.url]);

    if (candidates.length === 0) {
      const msg = 'All tracked product links were checked recently.';
      await chrome.storage.local.set({
        refreshState: { ...state, urlCooldowns: cooldowns, lastCheckAt: new Date(now).toISOString(), lastStatus: 'idle', lastMessage: msg }
      });
      return { ok: true, skipped: true, message: msg };
    }

    const target = candidates[0];
    cooldowns[target.url] = now;

    let res;
    let html = '';
    try {
      res = await fetch(target.url, {
        credentials: 'omit',
        signal: AbortSignal.timeout(12000)
      });
      html = await res.text();
    } catch {
      const msg = `Could not reach ${target.store} for "${(target.name || 'item').slice(0, 36)}".`;
      await chrome.storage.local.set({
        refreshState: { ...state, urlCooldowns: cooldowns, lastCheckAt: new Date(now).toISOString(), lastStatus: 'warn', lastMessage: msg }
      });
      return { ok: false, message: msg };
    }

    if (detectBlockPage(html, res.status)) {
      const msg = `${target.store} blocked background check (CAPTCHA). Open it manually if needed.`;
      await chrome.storage.local.set({
        refreshState: {
          ...state,
          urlCooldowns: cooldowns,
          blockedCount: (Number(state.blockedCount) || 0) + 1,
          lastCheckAt: new Date(now).toISOString(),
          lastStatus: 'blocked',
          lastMessage: msg
        }
      });
      return { ok: false, blocked: true, message: msg };
    }

    const extracted = extractProductFromHtml(html, target.url, target.name);
    if (!extracted) {
      const msg = `No live price found on ${target.store} for "${(target.name || 'item').slice(0, 36)}".`;
      await chrome.storage.local.set({
        refreshState: { ...state, urlCooldowns: cooldowns, lastCheckAt: new Date(now).toISOString(), lastStatus: 'warn', lastMessage: msg }
      });
      return { ok: false, message: msg };
    }

    const syncRes = await syncProducts([extracted], 'chrome-extension-auto-refresh', true);
    if (syncRes?.ok) {
      const msg = `Updated ${extracted.store}: ₹${extracted.price.toLocaleString('en-IN')} — ${extracted.name.slice(0, 40)}`;
      await chrome.storage.local.set({
        refreshState: {
          ...state,
          urlCooldowns: cooldowns,
          checkedCount: (Number(state.checkedCount) || 0) + 1,
          lastCheckAt: new Date(now).toISOString(),
          lastStatus: 'ok',
          lastMessage: msg
        }
      });
      return { ok: true, product: extracted, sync: syncRes, message: msg };
    }

    const errMsg = syncRes?.error || 'Could not save refreshed price to Haggle.';
    await chrome.storage.local.set({
      refreshState: { ...state, urlCooldowns: cooldowns, lastCheckAt: new Date(now).toISOString(), lastStatus: 'error', lastMessage: errMsg }
    });
    return { ok: false, message: errMsg };
  } finally {
    refreshTickRunning = false;
  }
}

async function syncAlarmSchedule() {
  try {
    const config = await getConfig();
    await chrome.alarms.clear(REFRESH_ALARM_NAME);
    if (config.autoRefreshEnabled && config.ingestToken) {
      chrome.alarms.create(REFRESH_ALARM_NAME, {
        delayInMinutes: config.autoRefreshIntervalMin,
        periodInMinutes: config.autoRefreshIntervalMin
      });
    }
  } catch {}
}

chrome.runtime.onInstalled.addListener(() => { syncAlarmSchedule(); });
chrome.runtime.onStartup.addListener(() => { syncAlarmSchedule(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && (changes.autoRefreshEnabled || changes.autoRefreshIntervalMin || changes.ingestToken)) {
    syncAlarmSchedule();
  }
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === REFRESH_ALARM_NAME) {
    runNextRefreshTick(false).catch(() => {});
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
      const [config, local, refreshState] = await Promise.all([getConfig(), getLocalState(), getRefreshState()]);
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
