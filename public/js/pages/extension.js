/**
 * public/js/pages/extension.js — Haggle Companion Download & Live Sync Status Page (#/extension)
 */

import { fetchExtensionStatus } from '../api.js';
import { escapeHtml } from '../product-card.js';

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
  { id: 'indiamart', name: 'IndiaMART', color: '#00A699' }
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

  const version = status?.version || '1.2.0';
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
      <a href="#/platform/${encodeURIComponent(p.id)}" style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px 12px; border-radius:10px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff); text-decoration:none; color:inherit;">
        <span style="display:flex; align-items:center; gap:8px; font-weight:600; font-size:0.86rem;">
          <span style="width:9px; height:9px; border-radius:50%; background:${escapeHtml(p.color)}; flex-shrink:0;"></span>
          <span>${escapeHtml(p.name)}</span>
        </span>
        <span style="font-family:var(--font-mono, monospace); font-size:0.8rem; font-weight:700; color:${count > 0 ? '#059669' : 'var(--text-muted, #64748b)'};">
          ${count}
        </span>
      </a>
    `;
  }).join('');

  container.innerHTML = `
    <div class="contact-page-container" style="max-width:1040px; margin:0 auto; padding:28px 18px 56px;">
      <!-- Hero Download Card -->
      <section style="display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:20px; padding:26px; border-radius:16px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff); margin-bottom:22px;">
        <div style="max-width:600px;">
          <div style="display:flex; align-items:center; gap:10px; margin-bottom:10px;">
            <img src="/images/haggle-icon.png?v=2" alt="Haggle" width="38" height="38" style="border-radius:10px; border:1px solid var(--border, #e2e8f0);" />
            <div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <h1 style="margin:0; font-size:1.55rem; font-weight:800; letter-spacing:-0.02em;">Haggle Companion Extension</h1>
                <span style="display:inline-flex; align-items:center; padding:3px 9px; border-radius:999px; background:rgba(16,185,129,0.12); color:#059669; font-size:0.75rem; font-weight:700;">v${escapeHtml(version)}</span>
              </div>
              <p style="margin:2px 0 0; font-size:0.86rem; color:var(--text-muted, #64748b);">Chrome / Edge / Brave · ${escapeHtml(zipSize)} ZIP · Works across 12 Indian stores</p>
            </div>
          </div>
          <p style="margin:10px 0 0; font-size:0.95rem; line-height:1.55; color:var(--text-secondary, #334155);">
            Compare prices right inside Amazon, Flipkart, and Myntra product pages, auto-feed real prices into Haggle's Price History &amp; Email Alerts, and choose Gentle (5m), Balanced (10s), or Turbo (1/sec) round-robin auto-check across all 12 stores.
          </p>
        </div>

        <div style="display:flex; flex-direction:column; gap:8px; min-width:220px;">
          <a href="${escapeHtml(downloadUrl)}" download="haggle-companion-extension.zip" style="display:inline-flex; align-items:center; justify-content:center; gap:8px; padding:12px 18px; border-radius:10px; background:#0F52BA; color:#fff; font-weight:700; font-size:0.92rem; text-decoration:none;">
            <span>Download Extension (.zip)</span>
            <span aria-hidden="true">↓</span>
          </a>
          <a href="#/deals" style="display:inline-flex; align-items:center; justify-content:center; padding:9px 14px; border-radius:10px; border:1px solid var(--border-strong, #cbd5e1); background:var(--bg-subtle, transparent); color:var(--text-main, #334155); font-weight:600; font-size:0.84rem; text-decoration:none;">
            Browse Live Cross-Store Deals →
          </a>
        </div>
      </section>

      <!-- Live Stats Row -->
      <section style="display:grid; grid-template-columns:repeat(auto-fit, minmax(210px, 1fr)); gap:14px; margin-bottom:22px;">
        <div style="padding:18px; border-radius:14px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff);">
          <div style="font-size:0.74rem; font-weight:700; letter-spacing:0.06em; color:var(--text-muted, #64748b); text-transform:uppercase;">Verified Listings</div>
          <div style="font-size:1.7rem; font-weight:800; margin-top:4px; font-variant-numeric:tabular-nums;">${catalogTotal.toLocaleString('en-IN')}</div>
          <div style="font-size:0.8rem; color:#059669; margin-top:2px;">${activePlatformCount} of 12 stores active</div>
        </div>

        <div style="padding:18px; border-radius:14px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff);">
          <div style="font-size:0.74rem; font-weight:700; letter-spacing:0.06em; color:var(--text-muted, #64748b); text-transform:uppercase;">Refresh Queue</div>
          <div style="font-size:1.7rem; font-weight:800; margin-top:4px; font-variant-numeric:tabular-nums;">${(qCounts.alerts || 0) + (qCounts.wishlists || 0) + (qCounts.staleCatalog || 0)}</div>
          <div style="font-size:0.8rem; color:var(--text-muted, #64748b); margin-top:2px;">${qCounts.alerts || 0} alerts · ${qCounts.wishlists || 0} wishlists · ${qCounts.staleCatalog || 0} stale</div>
        </div>

        <div style="padding:18px; border-radius:14px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff);">
          <div style="font-size:0.74rem; font-weight:700; letter-spacing:0.06em; color:var(--text-muted, #64748b); text-transform:uppercase;">Last Cloud Sweep</div>
          <div style="font-size:1.15rem; font-weight:800; margin-top:9px;">${escapeHtml(formatTimeAgo(refresh.lastRunAt))}</div>
          <div style="font-size:0.8rem; color:var(--text-muted, #64748b); margin-top:4px;">${refresh.autoRefreshEnabled ? `Auto every ${refresh.intervalMinutes} min` : 'Triggered by GitHub Actions (6h)'}</div>
        </div>

        <div style="padding:18px; border-radius:14px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff);">
          <div style="font-size:0.74rem; font-weight:700; letter-spacing:0.06em; color:var(--text-muted, #64748b); text-transform:uppercase;">Affiliate Coverage</div>
          <div style="font-size:1.7rem; font-weight:800; margin-top:4px; font-variant-numeric:tabular-nums;">${affiliate.configuredCount}/${affiliate.totalPlatforms}</div>
          <div style="font-size:0.8rem; color:var(--text-muted, #64748b); margin-top:2px;">${affiliate.cuelinksConfigured ? 'CueLinks fallback active' : (affiliate.directCount > 0 ? `${affiliate.directCount} direct partner tags` : 'Ready for partner tags')}</div>
        </div>
      </section>

      <!-- Setup Steps & Features -->
      <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(290px, 1fr)); gap:18px; margin-bottom:22px;">
        <section style="padding:20px; border-radius:14px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff);">
          <h2 style="margin:0 0 12px; font-size:1.05rem; font-weight:800;">Install in 30 Seconds</h2>
          <ol style="margin:0; padding-left:18px; display:flex; flex-direction:column; gap:9px; font-size:0.88rem; color:var(--text-secondary, #334155); line-height:1.5;">
            <li>Click <strong>Download Extension (.zip)</strong> above and unzip the folder.</li>
            <li>Open <code style="padding:1px 5px; border-radius:4px; background:var(--bg-subtle); color:var(--text-main);">chrome://extensions</code>, turn ON <strong>Developer mode</strong> (top right), and click <strong>Load unpacked</strong>.</li>
            <li>Select the unzipped folder (with <code style="padding:1px 5px; border-radius:4px; background:var(--bg-subtle); color:var(--text-main);">manifest.json</code> inside), confirm version <strong>v${escapeHtml(version)}</strong>, then open the popup to add your Server URL &amp; <code style="padding:1px 5px; border-radius:4px; background:var(--bg-subtle); color:var(--text-main);">CATALOG_INGEST_TOKEN</code>.</li>
            <li>Toggle <strong>Enable automatic price checking</strong> ON, pick <strong>Gentle (5m)</strong>, <strong>Balanced (10s)</strong>, or <strong>Turbo (1/sec · ~60/min)</strong>, or click <strong>Check next now</strong>.</li>
          </ol>
        </section>

        <section style="padding:20px; border-radius:14px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff);">
          <h2 style="margin:0 0 12px; font-size:1.05rem; font-weight:800;">What v${escapeHtml(version)} Includes</h2>
          <ul style="margin:0; padding-left:18px; display:flex; flex-direction:column; gap:9px; font-size:0.88rem; color:var(--text-secondary, #334155); line-height:1.5;">
            <li><strong>Round-Robin Turbo Auto-Check:</strong> Cycles 1 product/sec across all connected platforms (~60/min) with batched syncing and automatic 10-min per-store CAPTCHA backoff.</li>
            <li><strong>Inline Comparison Badge:</strong> Shows if another store beats the price right on the product page.</li>
            <li><strong>Myntra + Multi-Store Reader:</strong> Extracts real prices from <code style="padding:1px 5px; border-radius:4px; background:var(--bg-subtle); color:var(--text-main);">window.__myx</code>, JSON-LD, and store metadata across all 12 platforms.</li>
            <li><strong>Privacy First:</strong> Only reads supported shopping pages, never logs browsing history, and never exposes account details.</li>
          </ul>
        </section>
      </div>

      <!-- Platform Coverage Grid -->
      <section style="padding:20px; border-radius:14px; border:1px solid var(--border, #e2e8f0); background:var(--bg-surface, #fff);">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-bottom:14px;">
          <h2 style="margin:0; font-size:1.05rem; font-weight:800;">Indexed Listings by Platform</h2>
          <span style="font-size:0.8rem; color:var(--text-muted, #64748b);">Click any store to browse live verified items</span>
        </div>
        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:10px;">
          ${platformGridHtml}
        </div>
      </section>
    </div>
  `;
}
