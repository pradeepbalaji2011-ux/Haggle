import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  buildRefreshQueue,
  interleaveUrlsByPlatform,
  interleaveUrlsByPlatformAndCategory,
  runScheduledRefresh,
  getRefreshStatus,
  setRefreshDepsForTests
} from '../server/refresh-queue.js';
import productsRouter from '../server/routes/products.js';

function startProductsApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/products', productsRouter);
  const server = http.createServer(app);
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('buildRefreshQueue prioritizes alerts -> wishlists -> stale catalog -> trending and strips all PII', () => {
  const now = Date.parse('2026-12-26T12:00:00.000Z');
  const staleIso = '2026-12-25T00:00:00.000Z';
  const freshIso = '2026-12-26T11:30:00.000Z';

  setRefreshDepsForTests({
    getAllUsers: () => [
      {
        id: 'u-secret',
        email: 'private@example.com',
        name: 'Private User',
        phone: '919876543210',
        priceAlerts: [
          {
            name: 'Samsung Galaxy F07 64GB',
            targetPrice: 9999,
            buyUrl: 'https://www.flipkart.com/samsung-galaxy-f07/p/item1'
          }
        ],
        wishlist: [
          {
            name: 'Sony WH-1000XM5 Headphones',
            buyUrl: 'https://www.amazon.in/dp/B09XS7JWHH'
          },
          {
            name: 'Untrusted Site Item',
            buyUrl: 'https://evil-example.com/phish'
          }
        ]
      }
    ],
    exportCatalogEntries: () => [
      {
        name: 'Old Catalog Phone',
        buyUrl: 'https://www.amazon.in/dp/B0OLDPHONE',
        lastUpdatedAt: staleIso
      },
      {
        name: 'Fresh Catalog Phone',
        buyUrl: 'https://www.amazon.in/dp/B0FRESHONE',
        lastUpdatedAt: freshIso
      }
    ]
  });

  try {
    const queue = buildRefreshQueue({ limit: 10, mode: 'all', now });

    // Alerts come first, then wishlist, then stale catalog (fresh skipped, evil URL rejected)
    assert.equal(queue.urls.length, 3);
    assert.equal(queue.urls[0].reason, 'alert');
    assert.equal(queue.urls[0].platformId, 'flipkart');
    assert.equal(queue.urls[1].reason, 'wishlist');
    assert.equal(queue.urls[1].platformId, 'amazon');
    assert.equal(queue.urls[2].reason, 'stale-catalog');
    assert.equal(queue.urls[2].name, 'Old Catalog Phone');

    // No PII or targetPrice leaked anywhere
    const serialized = JSON.stringify(queue);
    assert.equal(serialized.includes('private@example.com'), false);
    assert.equal(serialized.includes('919876543210'), false);
    assert.equal(serialized.includes('u-secret'), false);
    assert.equal(serialized.includes('9999'), false);
    assert.equal(serialized.includes('evil-example.com'), false);

    // Queries include trending discovery items as tier 4
    assert.ok(queue.queries.some(q => q.reason === 'alert'));
    assert.ok(queue.queries.some(q => q.reason === 'wishlist'));
    assert.ok(queue.queries.some(q => q.reason === 'trending'));
  } finally {
    setRefreshDepsForTests(null);
  }
});

test('runScheduledRefresh updates catalog, logs price history, triggers alerts, and enforces cooldown', async () => {
  const searched = [];
  const upserted = [];
  const recorded = [];
  const alerted = [];
  const now = Date.parse('2026-12-26T12:00:00.000Z');

  setRefreshDepsForTests({
    delayMs: 0,
    getAllUsers: () => [
      {
        priceAlerts: [{ name: 'Pixel 9a', buyUrl: 'https://www.flipkart.com/pixel-9a/p/1' }],
        wishlist: []
      }
    ],
    exportCatalogEntries: () => [],
    searchShopping: async (q) => {
      searched.push(q);
      return {
        products: [
          {
            name: 'Google Pixel 9a 128GB',
            price: 39999,
            lowestPrice: 39999,
            store: 'Flipkart',
            platformId: 'flipkart',
            buyUrl: 'https://www.flipkart.com/pixel-9a/p/1'
          }
        ]
      };
    },
    upsertCatalogProducts: (items, source) => {
      upserted.push({ count: items.length, source });
      return { accepted: items.length };
    },
    recordPrices: async (items) => {
      recorded.push(items.length);
      return items.length;
    },
    checkObservedPricesAgainstAlerts: async (items) => {
      alerted.push(items.length);
      return { sentCount: 1 };
    },
    scheduleTrendingRefresh: () => {}
  });

  try {
    const run1 = await runScheduledRefresh({ maxQueries: 2, now });
    assert.equal(run1.ok, true);
    assert.equal(run1.queriesChecked, 2);
    assert.equal(run1.accepted, 2);
    assert.equal(run1.pricePointsRecorded, 2);
    assert.equal(run1.alertsTriggered, 2);
    assert.equal(upserted[0].source, 'auto-refresh');

    const status = getRefreshStatus();
    assert.equal(status.running, false);
    assert.equal(status.lastRun.queriesChecked, 2);

    // Second run inside 2h cooldown skips already-checked queries
    const run2 = await runScheduledRefresh({ maxQueries: 2, now: now + 60 * 1000 });
    assert.equal(run2.ok, true);
    assert.notEqual(run2.queries[0]?.query, run1.queries[0]?.query);
  } finally {
    setRefreshDepsForTests(null);
  }
});

test('refresh-queue & refresh-status endpoints enforce CATALOG_INGEST_TOKEN auth', async () => {
  const origToken = process.env.CATALOG_INGEST_TOKEN;
  process.env.CATALOG_INGEST_TOKEN = 'test-ingest-secret-token-123456';
  const { server, baseUrl } = await startProductsApp();

  try {
    const unauthQueue = await fetch(`${baseUrl}/api/products/catalog/refresh-queue`);
    assert.equal(unauthQueue.status, 401);

    const badToken = await fetch(`${baseUrl}/api/products/catalog/refresh-queue`, {
      headers: { Authorization: 'Bearer wrong-token-123456789' }
    });
    assert.equal(badToken.status, 403);

    const authQueue = await fetch(`${baseUrl}/api/products/catalog/refresh-queue?limit=5`, {
      headers: { Authorization: `Bearer ${process.env.CATALOG_INGEST_TOKEN}` }
    });
    assert.equal(authQueue.status, 200);
    const data = await authQueue.json();
    assert.equal(data.ok, true);
    assert.ok(Array.isArray(data.urls));
    assert.ok(Array.isArray(data.queries));

    const authStatus = await fetch(`${baseUrl}/api/products/catalog/refresh-status`, {
      headers: { Authorization: `Bearer ${process.env.CATALOG_INGEST_TOKEN}` }
    });
    assert.equal(authStatus.status, 200);
    const statusData = await authStatus.json();
    assert.equal(statusData.ok, true);
    assert.equal(typeof statusData.running, 'boolean');

    const rrQueue = await fetch(`${baseUrl}/api/products/catalog/refresh-queue?limit=60&mode=urls&interleave=true`, {
      headers: { Authorization: `Bearer ${process.env.CATALOG_INGEST_TOKEN}` }
    });
    assert.equal(rrQueue.status, 200);
    const rrData = await rrQueue.json();
    assert.equal(rrData.ok, true);
    assert.equal(rrData.interleaved, true);
    assert.ok(Array.isArray(rrData.platformsIncluded));
  } finally {
    server.close();
    if (origToken === undefined) delete process.env.CATALOG_INGEST_TOKEN;
    else process.env.CATALOG_INGEST_TOKEN = origToken;
  }
});

test('interleaveUrlsByPlatform rotates evenly across all platforms while keeping lane order', () => {
  const input = [
    { platformId: 'amazon', name: 'A1' },
    { platformId: 'amazon', name: 'A2' },
    { platformId: 'amazon', name: 'A3' },
    { platformId: 'flipkart', name: 'F1' },
    { platformId: 'flipkart', name: 'F2' },
    { platformId: 'myntra', name: 'M1' }
  ];
  const out = interleaveUrlsByPlatform(input).map(x => x.name);
  assert.deepEqual(out, ['A1', 'F1', 'M1', 'A2', 'F2', 'A3']);
});

test('buildRefreshQueue with interleave=true alternates stores and supports limit > 50', () => {
  const staleIso = '2026-12-20T00:00:00.000Z';
  const catalog = [];
  for (let i = 1; i <= 30; i++) {
    catalog.push({ name: `Amazon Item ${i}`, buyUrl: `https://www.amazon.in/dp/B000000${String(i).padStart(3, '0')}`, lastUpdatedAt: staleIso });
  }
  for (let i = 1; i <= 30; i++) {
    catalog.push({ name: `Flipkart Item ${i}`, buyUrl: `https://www.flipkart.com/item-${i}/p/itm${i}`, lastUpdatedAt: staleIso });
  }
  setRefreshDepsForTests({
    getAllUsers: () => [],
    exportCatalogEntries: () => catalog
  });
  try {
    const q = buildRefreshQueue({
      limit: 60,
      mode: 'urls',
      interleave: true,
      now: Date.parse('2026-12-26T12:00:00.000Z')
    });
    assert.equal(q.interleaved, true);
    assert.equal(q.urls.length, 60);
    assert.deepEqual(q.platformsIncluded.sort(), ['amazon', 'flipkart']);
    assert.equal(q.urls[0].platformId, 'amazon');
    assert.equal(q.urls[1].platformId, 'flipkart');
    assert.equal(q.urls[2].platformId, 'amazon');
    assert.equal(q.urls[3].platformId, 'flipkart');
  } finally {
    setRefreshDepsForTests(null);
  }
});

test('interleaveUrlsByPlatformAndCategory deduplicates products and rotates both categories and platforms', () => {
  const input = [
    { platformId: 'amazon', name: 'Samsung Galaxy S25 256GB', priority: 3 },
    { platformId: 'flipkart', name: 'Samsung Galaxy S25 256GB', priority: 3 }, // duplicate product
    { platformId: 'amazon', name: 'OnePlus 13 5G Smartphone', priority: 3 },
    { platformId: 'flipkart', name: 'Nike Running Shoes Men', priority: 3 },
    { platformId: 'myntra', name: 'Roadster Cotton Kurta Men', priority: 3 },
    { platformId: 'nykaa', name: 'Minimalist Vitamin C Serum', priority: 3 },
    { platformId: 'firstcry', name: 'Babyhug Soft Bath Toy', priority: 3 },
    { platformId: 'ajio', name: 'Puma Sneakers Unisex', priority: 3 }
  ];
  const out = interleaveUrlsByPlatformAndCategory(input);
  // Duplicate Samsung S25 dropped
  assert.equal(out.filter(x => /samsung galaxy s25/i.test(x.name)).length, 1);
  // First 5 picks must have distinct categories and no back-to-back same store
  for (let i = 1; i < 5; i++) {
    assert.notEqual(out[i].category, out[i - 1].category, `category repeated at index ${i}`);
    assert.notEqual(out[i].platformId, out[i - 1].platformId, `platform repeated at index ${i}`);
  }

  // Excluding first two keys pushes them behind unseen unique items
  const exclude = [out[0].uniqueKey, out[1].uniqueKey];
  const next = interleaveUrlsByPlatformAndCategory(input, { excludeKeys: exclude });
  assert.equal(exclude.includes(next[0].uniqueKey), false);
  assert.equal(exclude.includes(next[1].uniqueKey), false);
});

test('buildRefreshQueue with diversify=true spreads Turbo queue across categories and excludes seen keys', () => {
  const staleIso = '2026-12-20T00:00:00.000Z';
  const freshIso = '2026-12-26T11:50:00.000Z';
  const catalog = [
    { name: 'Redmi Note 14 5G 128GB', buyUrl: 'https://www.amazon.in/dp/B0PHONE1', lastUpdatedAt: staleIso },
    { name: 'Realme Narzo 70 5G 128GB', buyUrl: 'https://www.flipkart.com/narzo/p/itm2', lastUpdatedAt: staleIso },
    { name: 'Nike Running Shoes Men', buyUrl: 'https://www.myntra.com/shoes/nike/3/buy', lastUpdatedAt: freshIso },
    { name: 'Minimalist Vitamin C Serum', buyUrl: 'https://www.nykaa.com/serum/p/4', lastUpdatedAt: freshIso },
    { name: 'Babyhug Soft Toy', buyUrl: 'https://www.firstcry.com/toy/5/product-detail', lastUpdatedAt: freshIso }
  ];
  setRefreshDepsForTests({
    getAllUsers: () => [],
    exportCatalogEntries: () => catalog
  });
  try {
    const q = buildRefreshQueue({
      limit: 10,
      mode: 'urls',
      interleave: true,
      diversify: true,
      now: Date.parse('2026-12-26T12:00:00.000Z')
    });
    assert.equal(q.diversified, true);
    assert.equal(q.urls.length, 5);
    assert.ok(q.categoriesIncluded.length >= 4);
    assert.notEqual(q.urls[0].category, q.urls[1].category);
    assert.ok(q.urls[0].categoryLabel);
    assert.ok(q.urls[0].uniqueKey);

    const q2 = buildRefreshQueue({
      limit: 10,
      mode: 'urls',
      interleave: true,
      diversify: true,
      excludeKeys: [q.urls[0].uniqueKey],
      now: Date.parse('2026-12-26T12:00:00.000Z')
    });
    assert.notEqual(q2.urls[0].uniqueKey, q.urls[0].uniqueKey);
  } finally {
    setRefreshDepsForTests(null);
  }
});
