import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildRealPriceChartSeries } from '../public/js/chart-series.js';

test('buildRealPriceChartSeries plots only observed prices and never fabricates intermediate points', () => {
  const now = new Date('2026-12-26T12:00:00Z').getTime();
  const points = [
    { date: '2026-12-20T10:00:00Z', price: 10000, store: 'Amazon' },
    { date: '2026-12-25T10:00:00Z', price: 9500, store: 'Amazon' },
    { date: '2026-12-22T10:00:00Z', price: 9800, store: 'Flipkart' },
    { date: '2026-12-25T11:00:00Z', price: 9400, store: 'Flipkart' }
  ];

  const series = buildRealPriceChartSeries(points, 90, now);
  assert.equal(series.labels.length, 3);
  assert.equal(series.datasets.length, 2);

  const amazon = series.datasets.find(d => d.store === 'Amazon');
  const flipkart = series.datasets.find(d => d.store === 'Flipkart');
  assert.deepEqual(amazon.data, [10000, null, 9500]);
  assert.deepEqual(flipkart.data, [null, 9800, 9400]);

  // Confirm no synthetic values like 10000 * 0.98 = 9800 appear for Amazon
  assert.equal(amazon.observedCount, 2);
  assert.equal(flipkart.observedCount, 2);
});

test('buildRealPriceChartSeries keeps intraday points distinct when all observations are on one day', () => {
  const now = new Date('2026-12-26T12:00:00Z').getTime();
  const points = [
    { date: '2026-12-26T08:00:00Z', price: 12000, store: 'Flipkart' },
    { date: '2026-12-26T11:30:00Z', price: 11499, store: 'Flipkart' }
  ];

  const series = buildRealPriceChartSeries(points, 30, now);
  assert.equal(series.labels.length, 2);
  assert.deepEqual(series.datasets[0].data, [12000, 11499]);
});

test('buildRealPriceChartSeries rejects invalid/non-positive prices cleanly', () => {
  const res = buildRealPriceChartSeries([
    { date: '2026-12-20T00:00:00Z', price: 0, store: 'Amazon' },
    { date: '2026-12-21T00:00:00Z', price: -50, store: 'Amazon' },
    { date: 'bad-date', price: 500, store: 'Amazon' }
  ], 90);
  assert.deepEqual(res, { labels: [], datasets: [] });
});

test('server/index.js removes X-Frame-Options, skips SSE compression, and normalizes 2-arg res.end', () => {
  const src = fs.readFileSync('server/index.js', 'utf8');
  assert.equal(src.includes('X-Frame-Options'), false);
  assert.equal(src.includes('text\\/event-stream'), true);
  assert.equal(src.includes("typeof encoding === 'function' ? encoding : cb"), true);
});

test('public/js/pages/product.js no longer fabricates chart points (no 0.98 multiplier or midpoint synthesis)', () => {
  const src = fs.readFileSync('public/js/pages/product.js', 'utf8');
  assert.equal(src.includes('pFirst * 0.98'), false);
  assert.equal(src.includes('(pMid + pLast) / 2'), false);
  assert.equal(src.includes('buildRealPriceChartSeries'), true);
});

test('server/routes/tts.js exposes GET /status and avoids 503 fallback responses', () => {
  const src = fs.readFileSync('server/routes/tts.js', 'utf8');
  assert.equal(src.includes("router.get('/status'"), true);
  assert.equal(src.includes('res.status(503)'), false);
});
