/**
 * public/js/pages/extension.js — Haggle Companion Download & Live Sync Status Page (#/extension)
 */

import { fetchExtensionStatus } from '../api.js';
import { escapeHtml } from '../product-card.js?v=2';

const PLATFORM_LABELS = [
  { id: 'amazon', name: 'Amazon India', color: '#FF9900' },
  { id: 'flipkart', name: 'Flipkart', color: '#2874F0' },
  { id: 'myntra', name: 'Myntra', color: '#FF3F6C' },
  { id: 'meesho', name: 'Meesho', color: '#E91E63' },
  { id: 'ajio', name: 'AJIO', color: '#2C4152' },
  { id: 'jiomart', name: 'JioMart', color: '#0078AD' },
  { id: 'shopsy', name: 'Shopsy', color: '#7C3AED' },
  { id: 'snapdeal', name: 'Snapdeal', color: '#E40046' },
  { id: 'tatacliq', name: 'Tata CLiQ', color: '#0F172A' },
  { id: 'nykaa', name: 'Nykaa', color: '#FC2779' },
  { id: 'firstcry', name: 'FirstCry', color: '#FF6F61' },
  { id: 'indiamart', name: 'IndiaMART', color: '#00A699' },
  { id: 'vijaysales', name: 'Vijay Sales', color: '#E11D48' },
  { id: 'bigbasket', name: 'BigBasket', color: '#689F38' },
  { id: 'vivo', name: 'Vivo', color: '#415FFF' },
  { id: 'snapmint', name: 'Snapmint', color: '#16A34A' },
  { id: 'paiinternational', name: 'Pai International', color: '#DC2626' },
  { id: 'poorvika', name: 'Poorvika Mobiles', color: '#EA580C' },
  { id: 'sangeetha', name: 'Sangeetha Mobiles', color: '#0F172A' }
];

function formatKb(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '62 KB';
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function formatTimeAgo(iso) {
  if (!iso) return 'Waiting for next scheduled sweep';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Waiting for next scheduled sweep';
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export async function renderExtensionPage(container) {
  if (!container) return;

  container.innerHTML = `
    <div class="profile-page-loading">
      <div class="spinner"></div>
      <p>Loading Haggle Companion status...</p>
    </div>
  `;

  let status = null;
  try {
    status = await fetchExtensionStatus();
  } catch {
    status = null;
  }

  const version = status?.version || '1.2.6';
  const downloadUrl = status?.downloadUrl || '/downloads/haggle-companion-extension.zip';
  const zipSize = formatKb(status?.zipSizeBytes);
  const catalogTotal = Number(status?.catalogTotal || 0);
  const byPlatform = status?.catalogByPlatform || {};
  const refresh = status?.refresh || {};
  const qCounts = refresh.queueCounts || { alerts: 0, wishlists: 0, staleCatalog: 0, trending: 10 };
  const affiliate = status?.affiliate || { configuredCount: 0, directCount: 0, totalPlatforms: 12, cuelinksConfigured: false };

  const activePlatformCount = PLATFORM_LABELS.filter(p => Number(byPlatform[p.id] || 0) > 0).length;

  const platformGridHtml = PLATFORM_LABELS.map(p => {
    const count = Number(byPlatform[p.id] || 0);
    return `
      <a href="#/platform/${encodeURIComponent(p.id)}" class="ext-store-tile">
        <span class="ext-store-name">${escapeHtml(p.name)}</span>
        <span class="ext-store-count ${count > 0 ? 'has-items' : ''}">${count.toLocaleString('en-IN')}</span>
      </a>
    `;
  }).join('');

  container.innerHTML = `
    <div class="ext-page">
      <!-- Hero Download Card -->
      <section class="ext-hero">
        <div class="ext-hero-copy">
          <div class="ext-brand-row">
            <img src="/images/haggle-icon.png?v=2" alt="Haggle" width="40" height="40" class="ext-logo" />
            <div>
              <div class="ext-title-row">
                <h1 class="ext-title">Haggle Companion</h1>
                <span class="ext-version">v${escapeHtml(version)}</span>
              </div>
              <p class="ext-meta">Chrome, Edge &amp; Brave &middot; ${escapeHtml(zipSize)} archive &middot; Top Indian stores</p>
            </div>
          </div>
          <p class="ext-lead">
            Compare live prices directly inside Amazon, Flipkart, and Myntra product pages, sync real grocery prices from Zepto, Blinkit, and Swiggy Instamart, and feed verified snapshots into price history and drop alerts.
          </p>
        </div>

        <div class="ext-hero-actions">
          <a href="${escapeHtml(downloadUrl)}" download="haggle-companion-extension.zip" class="ext-download-btn">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Download Extension (.zip)</span>
          </a>
          <a href="#/deals" class="ext-secondary-btn">Browse cross-store deals</a>
        </div>
      </section>

      <!-- Live Stats Row -->
      <section class="ext-stats-grid" aria-label="Catalog and sync statistics">
        <div class="ext-stat-card">
          <div class="ext-stat-label">Verified listings</div>
          <div class="ext-stat-value">${catalogTotal.toLocaleString('en-IN')}</div>
          <div class="ext-stat-sub is-positive">${activePlatformCount} top stores active</div>
        </div>

        <div class="ext-stat-card">
          <div class="ext-stat-label">Refresh queue</div>
          <div class="ext-stat-value">${((qCounts.alerts || 0) + (qCounts.wishlists || 0) + (qCounts.staleCatalog || 0)).toLocaleString('en-IN')}</div>
          <div class="ext-stat-sub">${qCounts.alerts || 0} alerts &middot; ${qCounts.wishlists || 0} saved &middot; ${qCounts.staleCatalog || 0} stale</div>
        </div>

        <div class="ext-stat-card">
          <div class="ext-stat-label">Last cloud sweep</div>
          <div class="ext-stat-value ext-stat-value-sm">${escapeHtml(formatTimeAgo(refresh.lastRunAt))}</div>
          <div class="ext-stat-sub">${refresh.autoRefreshEnabled ? `Auto every ${refresh.intervalMinutes} min` : 'Scheduled every 6 hours'}</div>
        </div>

        <div class="ext-stat-card">
          <div class="ext-stat-label">Affiliate coverage</div>
          <div class="ext-stat-value">${affiliate.configuredCount}/${affiliate.totalPlatforms}</div>
          <div class="ext-stat-sub">${affiliate.cuelinksConfigured ? 'CueLinks fallback active' : (affiliate.directCount > 0 ? `${affiliate.directCount} direct partner tags` : 'Direct store links active')}</div>
        </div>
      </section>

      <!-- Setup Steps & Features -->
      <div class="ext-columns">
        <section class="ext-panel">
          <h2 class="ext-panel-title">Install in under a minute</h2>
          <p>Already installed? Extract the new ZIP into the same folder, then open <code>chrome://extensions</code> and click Reload on Haggle Companion.</p>
          <ol class="ext-list">
            <li>Download <strong>haggle-companion-extension.zip</strong> above and extract the folder.</li>
            <li>Open <code class="ext-code">chrome://extensions</code>, enable <strong>Developer mode</strong>, and click <strong>Load unpacked</strong>.</li>
            <li>Select the extracted folder containing <code class="ext-code">manifest.json</code> (version <strong>v${escapeHtml(version)}</strong>), then open the extension popup to enter your server URL and ingest token.</li>
            <li>Enable automatic checking, pick <strong>Gentle (5m)</strong>, <strong>Balanced (10s)</strong>, or <strong>Turbo (1/sec)</strong>, or click <strong>Check next now</strong>.</li>
          </ol>
        </section>

        <section class="ext-panel">
          <h2 class="ext-panel-title">Included in v${escapeHtml(version)}</h2>
          <ul class="ext-list">
            <li><strong>Local grocery sync</strong> lets authorised operators enter the store’s selected pincode when syncing visible grocery cards.</li>
            <li><strong>Cross-category Turbo rotation:</strong> Cycles unseen products across different categories and stores with per-store spacing and automatic 3m &rarr; 10m &rarr; 20m challenge backoff.</li>
            <li><strong>Multi-store parser:</strong> Reads real prices from embedded JSON, server-rendered state, and structured metadata while filtering non-product UI icons.</li>
            <li><strong>Accurate challenge handling:</strong> Distinguishes real CAPTCHA gates from normal scripts and flags client-rendered pages for browser-tab sync.</li>
            <li><strong>Minimal permissions:</strong> Only inspects supported retail pages and never records unrelated browsing history or account data.</li>
          </ul>
        </section>
      </div>

      <!-- Platform Coverage Grid -->
      <section class="ext-panel">
        <div class="ext-panel-head">
          <h2 class="ext-panel-title">Indexed listings by platform</h2>
          <span class="ext-panel-note">Select a store to browse its verified products</span>
        </div>
        <div class="ext-store-grid">
          ${platformGridHtml}
        </div>
      </section>
    </div>
  `;
}
