import { extractColor, extractRam, extractStorage, extractNetworkGen } from '../dedupe.js';

// Product keys can omit variant details. Never join observations across retailers.
export function historyKey(record, model) {
  const store = String(record.platform_id || record.store || '').trim().toLowerCase();
  const title = record.name;
  if (!store || !model || !Number.isFinite(Date.parse(record.recorded_at || record.date))
      || !Number.isFinite(Number(record.price)) || Number(record.price) <= 0) return null;
  return JSON.stringify([store, model, extractColor(title), extractRam(title),
    extractStorage(title), extractNetworkGen(title)]);
}
