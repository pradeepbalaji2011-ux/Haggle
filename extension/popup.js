/**
 * extension/popup.js — Haggle Companion Popup Controller
 */

const statusDot = document.getElementById('statusDot');
const detectedCount = document.getElementById('detectedCount');
const detectedPreview = document.getElementById('detectedPreview');
const syncNowBtn = document.getElementById('syncNowBtn');
const compareBtn = document.getElementById('compareBtn');
const totalSyncedVal = document.getElementById('totalSyncedVal');
const serverCatalogVal = document.getElementById('serverCatalogVal');
const feedbackBanner = document.getElementById('feedbackBanner');
const settingsPanel = document.getElementById('settingsPanel');
const settingsForm = document.getElementById('settingsForm');
const serverUrlInput = document.getElementById('serverUrlInput');
const ingestTokenInput = document.getElementById('ingestTokenInput');
const autoSyncCheckbox = document.getElementById('autoSyncCheckbox');
const showInlineBadgeCheckbox = document.getElementById('showInlineBadgeCheckbox');
const openAppBtn = document.getElementById('openAppBtn');
const backupCatalogBtn = document.getElementById('backupCatalogBtn');
const restoreCatalogBtn = document.getElementById('restoreCatalogBtn');
const restoreFileInput = document.getElementById('restoreFileInput');
const autoRefreshCheckbox = document.getElementById('autoRefreshCheckbox');
const autoRefreshModeSelect = document.getElementById('autoRefreshModeSelect');
const refreshBadge = document.getElementById('refreshBadge');
const refreshStatusText = document.getElementById('refreshStatusText');
const metricPerMin = document.getElementById('metricPerMin');
const metricQueue = document.getElementById('metricQueue');
const refreshBackoffNote = document.getElementById('refreshBackoffNote');
const refreshNextBtn = document.getElementById('refreshNextBtn');
const clearBackoffsBtn = document.getElementById('clearBackoffsBtn');

let activeTabId = null;
let currentProducts = [];
let currentServerUrl = '';
let statusPollTimer = null;
let keepAlivePort = null;

function formatModeBadge(enabled, mode, intervalMin = 5) {
  if (!enabled) return 'Paused';
  if (mode === 'turbo') return '1/sec · Turbo';
  if (mode === 'balanced') return '1/10s · Balanced';
  return `Every ${intervalMin || 5}m`;
}

function renderRefreshUi(config, rs) {
  const enabled = Boolean(config?.autoRefreshEnabled);
  const mode = config?.autoRefreshMode || rs?.activeMode || 'gentle';
  if (refreshBadge) {
    refreshBadge.textContent = formatModeBadge(enabled, mode, config?.autoRefreshIntervalMin);
  }
  if (autoRefreshModeSelect && autoRefreshModeSelect.value !== mode) {
    autoRefreshModeSelect.value = mode;
  }
  if (!rs) return;
  const perMin = Number(rs.checkedLastMinute || 0);
  const updMin = Number(rs.updatedLastMinute || 0);
  if (metricPerMin) {
    metricPerMin.textContent = updMin > 0
      ? `Last 60s: ${perMin} checked · ${updMin} saved`
      : `Last 60s: ${perMin} check${perMin === 1 ? '' : 's'}`;
  }
  if (metricQueue) {
    metricQueue.textContent = `Queue: ${Number(rs.queueRemaining || 0)}`;
  }
  const now = Date.now();
  const backoffs = Object.entries(rs.platformBackoffs || {}).filter(([, ts]) => Number(ts) > now);
  if (refreshBackoffNote) {
    if (backoffs.length > 0) {
      const names = backoffs
        .map(([pid, ts]) => `${pid} (${Math.max(1, Math.ceil((Number(ts) - now) / 60000))}m)`)
        .join(', ');
      refreshBackoffNote.hidden = false;
      refreshBackoffNote.textContent = `Paused temporarily (CAPTCHA): ${names}. Other stores continue checking.`;
    } else {
      refreshBackoffNote.hidden = true;
    }
  }
  if (clearBackoffsBtn) {
    clearBackoffsBtn.hidden = backoffs.length === 0;
  }
  if (refreshStatusText && rs.lastMessage && rs.lastMessage !== 'Auto-refresh is paused.') {
    refreshStatusText.textContent = rs.lastMessage;
  }
}

function startLiveTelemetry() {
  if (!keepAlivePort) {
    try {
      keepAlivePort = chrome.runtime.connect({ name: 'haggle-popup-keepalive' });
      keepAlivePort.onDisconnect.addListener(() => { keepAlivePort = null; });
    } catch {}
  }
  if (statusPollTimer) return;
  let pollTick = 0;
  statusPollTimer = setInterval(async () => {
    try {
      const st = await chrome.runtime.sendMessage({ type: 'HAGGLE_GET_TAB_STATE', tabId: activeTabId });
      if (st?.config || st?.refreshState) renderRefreshUi(st.config, st.refreshState);
      if (st?.local) totalSyncedVal.textContent = String(st.local.totalSynced || 0);
      pollTick++;
      if (pollTick % 10 === 0 && currentServerUrl) {
        refreshServerStats(currentServerUrl, ingestTokenInput.value.trim()).catch(() => {});
      }
    } catch {}
  }, 1000);
}

function formatINR(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 'Check price';
  return '₹' + Math.round(num).toLocaleString('en-IN');
}

function showFeedback(text, kind = 'neutral') {
  if (!feedbackBanner) return;
  feedbackBanner.hidden = !text;
  feedbackBanner.textContent = text || '';
  feedbackBanner.className = 'hc-feedback' + (kind === 'ok' ? ' is-ok' : kind === 'err' ? ' is-err' : '');
}

function setStatusDot(kind, title) {
  if (!statusDot) return;
  statusDot.className = 'hc-status-dot' + (kind ? ` is-${kind}` : '');
  statusDot.title = title || '';
}

function renderDetected(products) {
  currentProducts = Array.isArray(products) ? products : [];
  document.getElementById('groceryLocation').hidden = !currentProducts.some(p => p.channel === 'grocery');
  detectedCount.textContent = `${currentProducts.length} ${currentProducts.length === 1 ? 'item' : 'items'}`;
  compareBtn.disabled = currentProducts.length === 0;
  syncNowBtn.disabled = currentProducts.length === 0;

  detectedPreview.textContent = '';
  if (currentProducts.length === 0) {
    detectedPreview.textContent = 'Open a product or search page on any of the 12 supported Indian retailers to sync real prices.';
    return;
  }

  const first = currentProducts[0];
  const titleEl = document.createElement('div');
  titleEl.className = 'hc-item-title';
  titleEl.textContent = first.name || 'Product';

  const metaEl = document.createElement('div');
  metaEl.className = 'hc-item-meta';

  const storeEl = document.createElement('span');
  storeEl.textContent = currentProducts.length > 1
    ? `${first.store} (+${currentProducts.length - 1} more)`
    : (first.store || 'Retailer');

  const priceEl = document.createElement('span');
  priceEl.className = 'hc-item-price';
  priceEl.textContent = formatINR(first.price);

  metaEl.append(storeEl, priceEl);
  detectedPreview.append(titleEl, metaEl);
}

async function refreshServerStats(serverUrl, ingestToken = '') {
  if (!serverUrl) return { ok: false, error: 'Missing server URL.' };
  const res = await chrome.runtime.sendMessage({
    type: 'HAGGLE_TEST_CONNECTION',
    serverUrl,
    ingestToken
  });
  if (res?.ok && res.stats) {
    serverCatalogVal.textContent = String(res.stats.totalProducts ?? 0);
    return { ok: true, stats: res.stats, ingestStatus: res.ingestStatus };
  }
  serverCatalogVal.textContent = '—';
  return { ok: false, error: res?.error || 'Could not reach Haggle server at that URL.' };
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id || null;

  const state = await chrome.runtime.sendMessage({
    type: 'HAGGLE_GET_TAB_STATE',
    tabId: activeTabId
  });

  if (state?.config) {
    currentServerUrl = state.config.serverUrl;
    serverUrlInput.value = state.config.serverUrl;
    ingestTokenInput.value = state.config.ingestToken;
    autoSyncCheckbox.checked = Boolean(state.config.autoSync);
    if (showInlineBadgeCheckbox) showInlineBadgeCheckbox.checked = state.config.showInlineBadge !== false;
    if (autoRefreshCheckbox) autoRefreshCheckbox.checked = Boolean(state.config.autoRefreshEnabled);
    renderRefreshUi(state.config, state.refreshState);
    if (!state.config.ingestToken) {
      settingsPanel.open = true;
      setStatusDot('warn', 'Token not configured');
    }
    if (state.config.autoRefreshEnabled && state.config.autoRefreshMode !== 'gentle') {
      startLiveTelemetry();
    }
  } else if (state?.refreshState) {
    renderRefreshUi(null, state.refreshState);
  }

  if (state?.local) {
    totalSyncedVal.textContent = String(state.local.totalSynced || 0);
    if (state.local.lastStatus === 'synced') {
      setStatusDot('ok', state.local.lastMessage);
    } else if (state.local.lastStatus === 'error') {
      setStatusDot('err', state.local.lastMessage);
      showFeedback(state.local.lastMessage, 'err');
    } else if (state.local.lastStatus === 'unconfigured') {
      setStatusDot('warn', state.local.lastMessage);
    }
  }

  let products = state?.tab?.products || [];
  // Ask active tab directly if background hasn't recorded it yet
  if (products.length === 0 && activeTabId) {
    try {
      const live = await chrome.tabs.sendMessage(activeTabId, { type: 'HAGGLE_EXTRACT_NOW' });
      if (live?.ok && Array.isArray(live.products)) {
        products = live.products;
      }
    } catch {}
  }
  renderDetected(products);

  if (currentServerUrl) {
    refreshServerStats(currentServerUrl, ingestTokenInput.value.trim()).then(check => {
      if (check?.ok && check.ingestStatus === 'missing_server_token') {
        setStatusDot('warn', 'Server token missing');
        showFeedback('Server connected, but CATALOG_INGEST_TOKEN is NOT set on Render yet. Add it in Render Environment and redeploy.', 'err');
      } else if (check?.ok && check.ingestStatus === 'invalid_token') {
        setStatusDot('err', 'Token mismatch');
        showFeedback('Ingest token does not match CATALOG_INGEST_TOKEN on the server.', 'err');
      }
    }).catch(() => {});
  }
}

syncNowBtn.addEventListener('click', async () => {
  if (!activeTabId) return;
  syncNowBtn.disabled = true;
  showFeedback('Syncing verified product data...');

  try {
    let products = currentProducts;
    if (products.length === 0) {
      const live = await chrome.tabs.sendMessage(activeTabId, { type: 'HAGGLE_EXTRACT_NOW' }).catch(() => null);
      if (live?.ok && Array.isArray(live.products)) {
        products = live.products;
        renderDetected(products);
      }
    }
    const pin = document.getElementById('groceryLocation').hidden ? '' : document.getElementById('groceryPin').value.trim();
    if (pin) {
      if (!/^[1-9]\d{5}$/.test(pin)) return showFeedback('Enter a valid six-digit pincode.', 'err');
      const live = await chrome.tabs.sendMessage(activeTabId, { type: 'HAGGLE_EXTRACT_NOW', localCards: true }).catch(() => null);
      if (!live?.products?.length || live.products.some(p => p.channel !== 'grocery' || p.platformId !== products[0]?.platformId)) {
        return showFeedback('No visible grocery cards with a clear pack size and price. Open a store listing and try again.', 'err');
      }
      products = live.products.map(p => ({ ...p, pincode: pin }));
    }
    const res = await chrome.runtime.sendMessage({
      type: 'HAGGLE_SYNC_MANUAL',
      tabId: activeTabId,
      products
    });

    if (res?.ok) {
      setStatusDot('ok', 'Synced');
      const extras = [];
      if (res.pricePointsRecorded > 0) extras.push(`${res.pricePointsRecorded} price pt${res.pricePointsRecorded === 1 ? '' : 's'}`);
      if (res.alertsTriggered > 0) extras.push(`${res.alertsTriggered} alert${res.alertsTriggered === 1 ? '' : 's'} sent`);
      showFeedback(`Synced ${res.accepted ?? 0} verified listing${res.accepted === 1 ? '' : 's'}${extras.length ? ` (${extras.join(', ')})` : ''}.`, 'ok');
      const state = await chrome.runtime.sendMessage({ type: 'HAGGLE_GET_TAB_STATE', tabId: activeTabId });
      totalSyncedVal.textContent = String(state?.local?.totalSynced || 0);
      await refreshServerStats(currentServerUrl, ingestTokenInput.value.trim());
    } else {
      setStatusDot(res?.status === 'unconfigured' ? 'warn' : 'err', res?.error || 'Sync failed');
      showFeedback(res?.error || 'Could not sync this page.', 'err');
      if (res?.status === 'unconfigured') settingsPanel.open = true;
    }
  } finally {
    syncNowBtn.disabled = currentProducts.length === 0;
  }
});

compareBtn.addEventListener('click', () => {
  const first = currentProducts[0];
  if (!first?.name || !currentServerUrl) return;
  const url = `${currentServerUrl.replace(/\/+$/, '')}/#/search/${encodeURIComponent(first.name)}`;
  chrome.tabs.create({ url });
});

openAppBtn.addEventListener('click', () => {
  const target = (serverUrlInput.value || currentServerUrl || '').trim().replace(/\/+$/, '');
  if (target) chrome.tabs.create({ url: target });
});

async function saveAutoRefreshSettings() {
  const enabled = Boolean(autoRefreshCheckbox?.checked);
  const mode = autoRefreshModeSelect?.value || 'gentle';
  await chrome.storage.sync.set({ autoRefreshEnabled: enabled, autoRefreshMode: mode });
  if (refreshBadge) refreshBadge.textContent = formatModeBadge(enabled, mode, 5);
  if (refreshStatusText) {
    if (!enabled) {
      refreshStatusText.textContent = 'Auto-refresh is paused.';
    } else if (mode === 'turbo') {
      refreshStatusText.textContent = 'Turbo active: checks 1 product/sec (~60/min) round-robin across all stores while popup stays open.';
    } else if (mode === 'balanced') {
      refreshStatusText.textContent = 'Balanced active: checks 1 product every 10 sec (~6/min) round-robin across all stores.';
    } else {
      refreshStatusText.textContent = 'Gentle active: checks 1 stale tracked product every 5 min while Chrome is open.';
    }
  }
  if (enabled && mode !== 'gentle') {
    startLiveTelemetry();
  }
}

autoRefreshCheckbox?.addEventListener('change', () => { saveAutoRefreshSettings().catch(() => {}); });
autoRefreshModeSelect?.addEventListener('change', () => { saveAutoRefreshSettings().catch(() => {}); });

clearBackoffsBtn?.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'HAGGLE_CLEAR_BACKOFFS' }).catch(() => null);
  if (res?.ok) {
    showFeedback('Cleared store cooldowns — resuming all platforms.', 'ok');
    const st = await chrome.runtime.sendMessage({ type: 'HAGGLE_GET_TAB_STATE', tabId: activeTabId });
    renderRefreshUi(st?.config, st?.refreshState);
  }
});

refreshNextBtn?.addEventListener('click', async () => {
  refreshNextBtn.disabled = true;
  if (refreshStatusText) refreshStatusText.textContent = 'Checking next stale tracked product...';
  try {
    const res = await chrome.runtime.sendMessage({ type: 'HAGGLE_REFRESH_NEXT_NOW' });
    if (refreshStatusText) refreshStatusText.textContent = res?.message || 'Done.';
    if (res?.ok && !res?.skipped) {
      showFeedback(res.message || 'Refreshed tracked product price.', 'ok');
      const state = await chrome.runtime.sendMessage({ type: 'HAGGLE_GET_TAB_STATE', tabId: activeTabId });
      totalSyncedVal.textContent = String(state?.local?.totalSynced || 0);
      await refreshServerStats(currentServerUrl, ingestTokenInput.value.trim());
    } else if (res?.status === 'unconfigured') {
      settingsPanel.open = true;
      showFeedback(res.message, 'err');
    } else if (!res?.ok) {
      showFeedback(res?.message || 'Could not refresh next product.', 'err');
    }
  } finally {
    refreshNextBtn.disabled = false;
  }
});

settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const serverUrl = serverUrlInput.value.trim().replace(/\/+$/, '');
  const ingestToken = ingestTokenInput.value.trim();
  const autoSync = autoSyncCheckbox.checked;
  const showInlineBadge = showInlineBadgeCheckbox ? showInlineBadgeCheckbox.checked : true;

  if (!serverUrl) return;
  try {
    const parsed = new URL(serverUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      showFeedback('Server URL must start with https:// or http://', 'err');
      return;
    }
    // Request optional host permission for custom server domains
    const originPattern = `${parsed.origin}/*`;
    const granted = await chrome.permissions.contains({ origins: [originPattern] });
    if (!granted) {
      await chrome.permissions.request({ origins: [originPattern] }).catch(() => false);
    }
  } catch {
    showFeedback('Enter a valid Haggle server URL.', 'err');
    return;
  }

  await chrome.storage.sync.set({ serverUrl, ingestToken, autoSync, showInlineBadge });
  currentServerUrl = serverUrl;

  const check = await refreshServerStats(serverUrl, ingestToken);
  if (check.ok && check.stats) {
    if (check.ingestStatus === 'ready') {
      setStatusDot('ok', 'Connected & sync unlocked');
      showFeedback(`Connected & sync unlocked! Catalog currently holds ${check.stats.totalProducts} verified listings.`, 'ok');
    } else if (check.ingestStatus === 'missing_server_token') {
      setStatusDot('warn', 'Server token missing');
      showFeedback(`Connected (${check.stats.totalProducts} listings), BUT CATALOG_INGEST_TOKEN is NOT set on your server yet. Add it in Render → Environment to enable syncing.`, 'err');
    } else if (check.ingestStatus === 'invalid_token') {
      setStatusDot('err', 'Token mismatch');
      showFeedback('Connected to server, but your Ingest Token does not match CATALOG_INGEST_TOKEN on the server.', 'err');
    } else {
      setStatusDot('warn', 'Add token to sync');
      showFeedback(`Connected (${check.stats.totalProducts} listings). Add your CATALOG_INGEST_TOKEN to enable syncing.`, 'ok');
    }
  } else {
    setStatusDot('err', 'Connection failed');
    const is404 = /\b404\b/.test(check.error || '');
    showFeedback(
      is404
        ? 'Server is online, but missing the new catalog API (HTTP 404). Push/deploy the latest Haggle code to Render, then retry.'
        : (check.error || 'Saved settings, but could not reach Haggle server at that URL.'),
      'err'
    );
  }
});

backupCatalogBtn?.addEventListener('click', async () => {
  const serverUrl = (serverUrlInput.value || currentServerUrl || '').trim().replace(/\/+$/, '');
  const ingestToken = ingestTokenInput.value.trim();
  if (!serverUrl || !ingestToken) {
    showFeedback('Save your Server URL and Ingest Token first to download a backup.', 'err');
    return;
  }
  backupCatalogBtn.disabled = true;
  showFeedback('Downloading verified catalog backup...');
  try {
    const res = await fetch(`${serverUrl}/api/products/catalog/export`, {
      headers: { 'Authorization': `Bearer ${ingestToken}` }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showFeedback(data.error || `Backup failed (HTTP ${res.status}).`, 'err');
      return;
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `haggle-catalog-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showFeedback(`Backed up ${data.count ?? 0} verified listings.`, 'ok');
  } catch (err) {
    showFeedback(err?.message || 'Could not download backup.', 'err');
  } finally {
    backupCatalogBtn.disabled = false;
  }
});

restoreCatalogBtn?.addEventListener('click', () => {
  const serverUrl = (serverUrlInput.value || currentServerUrl || '').trim().replace(/\/+$/, '');
  const ingestToken = ingestTokenInput.value.trim();
  if (!serverUrl || !ingestToken) {
    showFeedback('Save your Server URL and Ingest Token first to restore a backup.', 'err');
    return;
  }
  restoreFileInput?.click();
});

restoreFileInput?.addEventListener('change', async () => {
  const file = restoreFileInput.files?.[0];
  restoreFileInput.value = '';
  if (!file) return;
  const serverUrl = (serverUrlInput.value || currentServerUrl || '').trim().replace(/\/+$/, '');
  const ingestToken = ingestTokenInput.value.trim();
  restoreCatalogBtn.disabled = true;
  showFeedback('Restoring catalog backup...');
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const products = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.products) ? parsed.products : []);
    if (products.length === 0) {
      showFeedback('Selected JSON file contains no product listings.', 'err');
      return;
    }
    const res = await fetch(`${serverUrl}/api/products/catalog/restore`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ingestToken}`
      },
      body: JSON.stringify({ products })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      showFeedback(data.error || `Restore failed (HTTP ${res.status}).`, 'err');
      return;
    }
    showFeedback(`Restored! Added ${data.added ?? 0}, updated ${data.updated ?? 0} (${data.totalProducts ?? 0} total).`, 'ok');
    await refreshServerStats(serverUrl, ingestToken);
  } catch (err) {
    showFeedback(err?.message || 'Invalid backup JSON file.', 'err');
  } finally {
    restoreCatalogBtn.disabled = false;
  }
});

init().catch(() => {
  showFeedback('Open a supported retailer tab to begin.', 'neutral');
});
