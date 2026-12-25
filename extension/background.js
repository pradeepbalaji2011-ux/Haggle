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

async function getConfig() {
  const data = await chrome.storage.sync.get({
    serverUrl: DEFAULT_SERVER_URL,
    ingestToken: '',
    autoSync: true,
    showInlineBadge: true
  });
  return {
    serverUrl: String(data.serverUrl || DEFAULT_SERVER_URL).trim().replace(/\/+$/, ''),
    ingestToken: String(data.ingestToken || '').trim(),
    autoSync: data.autoSync !== false,
    showInlineBadge: data.showInlineBadge !== false
  };
}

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
      const [config, local] = await Promise.all([getConfig(), getLocalState()]);
      const entry = tabId ? tabProducts.get(tabId) : null;
      sendResponse({
        config,
        local,
        tab: entry || { products: [], pageUrl: '' }
      });
    })();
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
