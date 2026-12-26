/**
 * public/js/chart-series.js — Pure Real-Data Price History Chart Series Builder
 *
 * Aligns strictly observed price points onto a shared chronological axis.
 * Never fabricates, guesses, or interpolates fake intermediate prices.
 */

function toTimestamp(pt, fallbackNow) {
  if (!pt || typeof pt !== 'object') return null;
  if (pt.date) {
    const t = new Date(pt.date).getTime();
    if (Number.isFinite(t)) return t;
  }
  if (Number.isFinite(pt.daysAgo)) {
    return fallbackNow - pt.daysAgo * 24 * 60 * 60 * 1000;
  }
  return null;
}

function bucketDateKey(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatAxisLabel(ts) {
  return new Date(ts).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

/**
 * Builds chronological Chart.js labels & per-store datasets from real observed points only.
 * Missing observations on another store's timestamp remain `null` (rendered via `spanGaps: true`).
 *
 * @param {Array<{date?: string, daysAgo?: number, price: number, store?: string}>} points
 * @param {number} daysLimit
 * @param {number} [nowMs]
 * @returns {{ labels: string[], datasets: Array<{ store: string, data: Array<number|null>, observedCount: number }> }}
 */
export function buildRealPriceChartSeries(points = [], daysLimit = 90, nowMs = Date.now()) {
  if (!Array.isArray(points) || points.length === 0) {
    return { labels: [], datasets: [] };
  }

  const valid = [];
  for (const pt of points) {
    const price = Number(pt?.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    const ts = toTimestamp(pt, nowMs);
    if (ts === null) continue;
    const daysAgo = Number.isFinite(pt.daysAgo)
      ? pt.daysAgo
      : Math.max(0, Math.round((nowMs - ts) / (24 * 60 * 60 * 1000)));
    valid.push({
      ts,
      daysAgo,
      price,
      store: String(pt.store || 'Retailer').trim() || 'Retailer'
    });
  }

  if (valid.length === 0) {
    return { labels: [], datasets: [] };
  }

  let filtered = valid.filter(pt => pt.daysAgo <= daysLimit);
  if (filtered.length < 2) {
    filtered = valid;
  }

  // Group into calendar-day buckets to avoid duplicate X-axis labels for same-day observations
  // If multiple observations exist in a single day across the entire dataset (only 1 day total),
  // preserve exact timestamp ordering so users see intraday movement instead of collapsing to 1 point.
  const distinctDays = new Set(filtered.map(pt => bucketDateKey(pt.ts)));
  const useIntradayBuckets = distinctDays.size < 2;

  const keyFor = (pt) => {
    if (!useIntradayBuckets) return bucketDateKey(pt.ts);
    return new Date(pt.ts).toISOString();
  };

  const formatFor = (pt) => {
    if (!useIntradayBuckets) return formatAxisLabel(pt.ts);
    const d = new Date(pt.ts);
    return d.toLocaleString('en-IN', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  filtered.sort((a, b) => a.ts - b.ts);

  const axisOrder = [];
  const axisMeta = new Map();
  const storeValues = new Map();

  for (const pt of filtered) {
    const key = keyFor(pt);
    if (!axisMeta.has(key)) {
      axisMeta.set(key, { ts: pt.ts, label: formatFor(pt) });
      axisOrder.push(key);
    }
    if (!storeValues.has(pt.store)) {
      storeValues.set(pt.store, new Map());
    }
    // Latest observed real price for that store within this bucket
    storeValues.get(pt.store).set(key, pt.price);
  }

  const labels = axisOrder.map(k => axisMeta.get(k).label);
  const datasets = [];
  for (const [store, bucketMap] of storeValues.entries()) {
    const data = axisOrder.map(k => (bucketMap.has(k) ? bucketMap.get(k) : null));
    const observedCount = data.filter(v => v !== null).length;
    datasets.push({ store, data, observedCount });
  }

  return { labels, datasets };
}
