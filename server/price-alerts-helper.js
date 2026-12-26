/**
 * server/price-alerts-helper.js — Pure validation & normalization helpers for price alerts.
 *
 * Supports both fixed target price alerts (`alertMode: 'target'`) and percentage-drop
 * alerts (`alertMode: 'percent'`, `dropPercent` 1..75), while always storing a numeric
 * `targetPrice` for backward compatibility with the email alert scheduler.
 */

export const MIN_DROP_PERCENT = 1;
export const MAX_DROP_PERCENT = 75;
export const MAX_TARGET_PRICE = 100000000;

export function parseDropPercent(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return NaN;
  const rounded = Math.round(num);
  if (rounded < MIN_DROP_PERCENT || rounded > MAX_DROP_PERCENT) return NaN;
  return rounded;
}

export function computeTargetFromDropPercent(baselinePrice, dropPercent) {
  const base = Number(baselinePrice);
  const pct = parseDropPercent(dropPercent);
  if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(pct)) return null;
  return Math.max(1, Math.round(base * (1 - pct / 100)));
}

/**
 * Validates and normalizes an incoming alert payload.
 * Returns `{ error }` on validation failure or `{ value }` with normalized fields.
 */
export function normalizeAlertInput(alertData) {
  if (!alertData || typeof alertData !== 'object' || Array.isArray(alertData)) {
    return { error: 'Valid alert data is required' };
  }

  const rawId = alertData.productId ?? alertData.id;
  if ((typeof rawId !== 'string' && typeof rawId !== 'number') || !String(rawId).trim() || String(rawId).trim().length > 160) {
    return { error: 'Product ID is required' };
  }

  const rawBaseline = alertData.baselinePrice ?? alertData.currentPrice;
  const baselinePrice = (rawBaseline !== null && rawBaseline !== undefined && rawBaseline !== '' && Number.isFinite(Number(rawBaseline)) && Number(rawBaseline) > 0)
    ? Math.round(Number(rawBaseline))
    : null;

  const parsedDrop = parseDropPercent(alertData.dropPercent);
  if (Number.isNaN(parsedDrop)) {
    return { error: `Drop percentage must be between ${MIN_DROP_PERCENT}% and ${MAX_DROP_PERCENT}%.` };
  }

  let targetPrice = (alertData.targetPrice !== null && alertData.targetPrice !== undefined && alertData.targetPrice !== '')
    ? Number(alertData.targetPrice)
    : NaN;

  if (parsedDrop !== null && baselinePrice !== null) {
    // When setting a percentage-drop alert with a baseline price, always keep targetPrice consistent
    if (!Number.isFinite(targetPrice) || targetPrice <= 0) {
      targetPrice = computeTargetFromDropPercent(baselinePrice, parsedDrop);
    }
  }

  if (!Number.isFinite(targetPrice) || targetPrice <= 0 || targetPrice > MAX_TARGET_PRICE) {
    return { error: 'Please enter a valid target price.' };
  }

  const roundedTarget = Math.round(targetPrice);
  const currentPrice = (alertData.currentPrice !== null && alertData.currentPrice !== undefined && alertData.currentPrice !== '' && Number.isFinite(Number(alertData.currentPrice)) && Number(alertData.currentPrice) > 0)
    ? Math.round(Number(alertData.currentPrice))
    : baselinePrice;

  const alertMode = (parsedDrop !== null && (alertData.alertMode === 'percent' || !alertData.alertMode))
    ? 'percent'
    : 'target';

  return {
    value: {
      productId: String(rawId).trim().slice(0, 160),
      targetPrice: roundedTarget,
      currentPrice,
      baselinePrice: alertMode === 'percent' ? (baselinePrice ?? currentPrice) : baselinePrice,
      dropPercent: alertMode === 'percent' ? parsedDrop : null,
      alertMode
    }
  };
}
