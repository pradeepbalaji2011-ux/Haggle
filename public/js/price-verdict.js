/**
 * public/js/price-verdict.js — Pure helpers for price verdicts, history stats, and drop-alert math.
 *
 * All calculations are derived strictly from real observed store/history prices.
 */

export const DROP_PRESETS = [5, 10, 15, 20];

export function computeDropTargetPrice(currentPrice, dropPercent) {
  const base = Number(currentPrice);
  const pct = Number(dropPercent);
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(pct) || pct < 1 || pct > 75) {
    return null;
  }
  return Math.max(1, Math.round(base * (1 - pct / 100)));
}

/**
 * Extracts valid positive numeric price points from either array or { hasData, allPoints } shape.
 */
export function extractHistoryPrices(priceHistory) {
  let pts = [];
  if (Array.isArray(priceHistory)) {
    pts = priceHistory;
  } else if (priceHistory && typeof priceHistory === 'object' && Array.isArray(priceHistory.allPoints)) {
    pts = priceHistory.allPoints;
  }
  // Compare today's lowest quote with the lowest at each observation.
  // Multiple sellers in a single check are not separate history samples.
  const observations = new Map();
  for (const [index, point] of pts.entries()) {
    const price = Number(point?.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    const key = point?.date || index;
    observations.set(key, Math.min(price, observations.get(key) ?? Infinity));
  }
  return [...observations.values()];
}

/**
 * Computes honest price verdict tier and delta metrics from real observed prices.
 *
 * Tiers:
 * - 'atl'   : All-Time Low (requires >=2 history points AND a lower price than max observed)
 * - 'great' : Great Deal (>=5% below average)
 * - 'good'  : Good time to buy (1–4% below average)
 * - 'high'  : Above Average (>=1% above average)
 * - 'fair'  : Fair / Tracked price (no meaningful spread yet or right at average)
 */
export function computePriceVerdict({ lowestPrice, avgPrice, highestPrice, priceHistory } = {}) {
  const low = Number(lowestPrice);
  const hasLow = Number.isFinite(low) && low > 0;
  const histPrices = extractHistoryPrices(priceHistory);
  const histCount = histPrices.length;

  const avgInput = Number(avgPrice);
  const highInput = Number(highestPrice);

  const hasMultiHistory = histCount >= 2;
  const minRecorded = hasMultiHistory ? Math.min(...histPrices, hasLow ? low : Infinity) : (hasLow ? low : null);
  const maxHistory = hasMultiHistory ? Math.max(...histPrices) : null;
  const maxRecorded = Math.max(
    Number.isFinite(highInput) && highInput > 0 ? highInput : 0,
    maxHistory || 0,
    hasLow ? low : 0
  ) || null;
  const avgHistory = hasMultiHistory
    ? Math.round(histPrices.reduce((a, b) => a + b, 0) / histCount)
    : null;
  const effectiveAvg = avgHistory || (Number.isFinite(avgInput) && avgInput > 0 ? Math.round(avgInput) : null);

  let pctBelowAvg = 0;
  let pctAboveAvg = 0;
  if (hasLow && effectiveAvg && effectiveAvg > 0) {
    if (low < effectiveAvg) {
      pctBelowAvg = Math.round(((effectiveAvg - low) / effectiveAvg) * 100);
    } else if (low > effectiveAvg) {
      pctAboveAvg = Math.round(((low - effectiveAvg) / effectiveAvg) * 100);
    }
  }

  const pctBelowHigh = (hasLow && maxRecorded && maxRecorded > low)
    ? Math.round(((maxRecorded - low) / maxRecorded) * 100)
    : 0;

  const awayFromAtl = (hasLow && hasMultiHistory && minRecorded !== null && low > minRecorded)
    ? Math.round(low - minRecorded)
    : 0;

  const isAllTimeLow = Boolean(
    hasLow &&
    hasMultiHistory &&
    minRecorded !== null &&
    low <= minRecorded &&
    maxHistory !== null &&
    maxHistory > minRecorded
  );

  let tier = 'fair';
  let label = 'Price being tracked';
  let icon = '◔';
  let sentence = hasMultiHistory && effectiveAvg
    ? `Current price matches the average of recorded prices.`
    : '';

  if (isAllTimeLow) {
    tier = 'atl';
    label = 'All-Time Low';
    icon = '↓';
    sentence = pctBelowAvg > 0
      ? `Lowest price across ${histCount} recorded checks — ${pctBelowAvg}% below average.`
      : `Lowest price across ${histCount} recorded checks.`;
  } else if (pctBelowAvg >= 5) {
    tier = 'great';
    label = 'Great Deal';
    icon = '✓';
    sentence = `Current price is ${pctBelowAvg}% below the recorded average.`;
  } else if (pctBelowAvg > 0) {
    tier = 'good';
    label = 'Good time to buy';
    icon = '✓';
    sentence = `Current price is ${pctBelowAvg}% below the recorded average.`;
  } else if (pctAboveAvg > 0) {
    tier = 'high';
    label = 'Above Average';
    icon = '↑';
    sentence = `Current price is ${pctAboveAvg}% above the recorded average.`;
  } else if (hasMultiHistory && maxRecorded === minRecorded) {
    tier = 'fair';
    label = 'Steady Price';
    icon = '●';
    sentence = `Price has held steady across ${histCount} recorded checks.`;
  }

  return {
    tier,
    label,
    icon,
    sentence,
    historyCount: histCount,
    minRecorded,
    maxRecorded,
    effectiveAvg,
    pctBelowAvg,
    pctAboveAvg,
    pctBelowHigh,
    awayFromAtl,
    isAllTimeLow
  };
}
