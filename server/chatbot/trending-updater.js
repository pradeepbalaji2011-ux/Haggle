/**
 * server/chatbot/trending-updater.js
 * Background job that updates data/trending.json every 30 minutes.
 * Uses Haggle's own database (price_history.json + SQLite) to build context.
 */

import { historyKey } from './history-key.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

import { resolveDataDir } from '../data-dir.js';

const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const trendingPath = path.join(DATA_DIR, 'trending.json');
const priceHistoryPath = path.join(DATA_DIR, 'price_history.json');

const POPULAR_SEARCHES = [
  'iPhone 16', 'Samsung Galaxy S25', 'Sony WH-1000XM5',
  'MacBook Air M3', 'Smart TV 55 inch', 'OnePlus 12',
  'boAt Airdopes 141', 'Realme Narzo 70', 'iPad Air M2',
  'Xiaomi 14 Civi'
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

function computeBiggestDrops(history) {
  if (!Array.isArray(history) || history.length === 0) return [];
  const grouped = new Map();
  for (const rec of history) {
    if (!rec || !rec.name || !Number.isFinite(Number(rec.price))) continue;
    const key = historyKey(rec, String(rec.name).toLowerCase().trim());
    if (!key) continue;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(rec);
  }

  const drops = [];
  for (const [productKey, records] of grouped.entries()) {
    if (records.length < 2) continue;
    const sorted = [...records].sort(
      (a, b) => new Date(b.recorded_at || b.date) - new Date(a.recorded_at || a.date)
    );
    const latest = sorted[0];
    const earlier = sorted.slice(1).find(r => {
      const ts = new Date(r.recorded_at || r.date).getTime();
      return Number.isFinite(ts) && (Date.now() - ts) > 24 * 60 * 60 * 1000;
    }) || sorted[sorted.length - 1];
    if (latest && earlier && Number(earlier.price) > Number(latest.price)) {
      const drop = Number(earlier.price) - Number(latest.price);
      const pct = Math.round((drop / Number(earlier.price)) * 100);
      if (pct >= 3 && pct <= 75) {
        drops.push({
          name: latest.name || productKey,
          price: Number(latest.price),
          oldPrice: Number(earlier.price),
          drop,
          dropPercent: pct,
          store: latest.store || 'Various'
        });
      }
    }
  }
  return drops.sort((a, b) => b.dropPercent - a.dropPercent).slice(0, 10);
}

export function updateTrending() {
  try {
    const history = readPriceHistory();
    const biggestDrops = computeBiggestDrops(history);

    let existingMostWishlisted = [];
    try {
      const existing = JSON.parse(fs.readFileSync(trendingPath, 'utf8'));
      if (Array.isArray(existing?.mostWishlisted)) {
        existingMostWishlisted = existing.mostWishlisted;
      }
    } catch {}

    const trending = {
      updatedAt: new Date().toISOString(),
      trending: POPULAR_SEARCHES.slice(0, 10).map(name => ({ name })),
      biggestDrops,
      mostWishlisted: existingMostWishlisted,
      recentSearches: POPULAR_SEARCHES
    };

    const tmpFile = `${trendingPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(trending, null, 2), 'utf8');
    try {
      fs.renameSync(tmpFile, trendingPath);
    } catch {
      fs.copyFileSync(tmpFile, trendingPath);
      try { fs.unlinkSync(tmpFile); } catch {}
    }
    console.log(`[chatbot] Trending data updated — ${biggestDrops.length} price drops found`);
  } catch (err) {
    console.warn('[chatbot] Could not update trending data:', err.message);
  }
}

/**
 * Start background update job (runs every 30 minutes)
 */
export function startTrendingUpdater() {
  updateTrending(); // Run immediately on startup
  const timer = setInterval(updateTrending, 30 * 60 * 1000); // Then every 30 min
  if (timer.unref) timer.unref();
  console.log('[chatbot] Trending updater started (30-min interval)');
  return timer;
}

/**
 * Get trending data as a formatted string for AI context injection
 */
export function getTrendingContext() {
  try {
    const data = JSON.parse(fs.readFileSync(trendingPath, 'utf8'));
    let ctx = `HAGGLE LIVE DATA (as of ${new Date(data.updatedAt).toLocaleString('en-IN')}):\n`;
    if (data.recentSearches?.length > 0) {
      ctx += `\nTop searched products: ${data.recentSearches.slice(0, 8).join(', ')}`;
    }
    if (data.biggestDrops?.length > 0) {
      ctx += `\n\nBiggest recent price drops:\n`;
      data.biggestDrops.slice(0, 5).forEach(d => {
        ctx += `- ${d.name}: was ₹${d.oldPrice?.toLocaleString('en-IN')}, now ₹${d.price?.toLocaleString('en-IN')} (${d.dropPercent}% drop at ${d.store})\n`;
      });
    }
    return ctx;
  } catch {
    return 'HAGGLE DATA: Price comparison across top verified Indian platforms including Amazon, Flipkart, Meesho, Myntra, and more.';
  }
}
