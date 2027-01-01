import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';

import { NEW_STORE_SCRAPERS } from '../server/providers/new-stores.js';
import groceryRouter, { GROCERY_STORES, GROCERY_CATEGORIES, matchGroceryStore } from '../server/routes/grocery.js';

function startTestServer(router, mountPath) {
  return new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    app.use(mountPath, router);
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('NEW_STORE_SCRAPERS exports all 5 live zero-quota scrapers', () => {
  const keys = Object.keys(NEW_STORE_SCRAPERS).sort();
  assert.deepEqual(keys, ['paiinternational', 'poorvika', 'snapmint', 'vijaysales', 'vivo']);
  for (const k of keys) {
    assert.equal(typeof NEW_STORE_SCRAPERS[k], 'function');
  }
});

test('GROCERY_STORES is strictly limited to zepto, blinkit, and instamart', () => {
  const ids = GROCERY_STORES.map(s => s.id).sort();
  assert.deepEqual(ids, ['blinkit', 'instamart', 'zepto']);
  assert.ok(GROCERY_CATEGORIES.length >= 10, 'Expected at least 10 grocery categories');
});

test('matchGroceryStore matches only Zepto, Blinkit, and Swiggy Instamart', () => {
  assert.equal(matchGroceryStore('https://www.zeptonow.com/pn/amul-milk/pvid/123')?.id, 'zepto');
  assert.equal(matchGroceryStore('https://blinkit.com/prn/amul-taaza/prid/19512')?.id, 'blinkit');
  assert.equal(matchGroceryStore('https://www.swiggy.com/instamart/item/12345')?.id, 'instamart');
  assert.equal(matchGroceryStore('https://www.swiggy.com/restaurants/burger-king'), null);
  assert.equal(matchGroceryStore('https://www.bigbasket.com/pd/12345/amul-milk/'), null);
  assert.equal(matchGroceryStore('https://www.amazon.in/dp/B09G9BL5CP'), null);
  assert.equal(matchGroceryStore('https://www.flipkart.com/milk/p/itm123'), null);
});

test('/api/grocery endpoints return strictly 3 stores, honest non-fabricated prices, and reject unauthenticated ingest', async () => {
  const { server, baseUrl } = await startTestServer(groceryRouter, '/api/grocery');
  try {
    const metaRes = await fetch(`${baseUrl}/api/grocery/meta`);
    assert.equal(metaRes.status, 200);
    const meta = await metaRes.json();
    assert.deepEqual(meta.stores.map(s => s.id).sort(), ['blinkit', 'instamart', 'zepto']);
    assert.ok(Array.isArray(meta.categories) && meta.categories.length >= 10);

    const searchRes = await fetch(`${baseUrl}/api/grocery/search?category=dairy-bread-eggs`);
    assert.equal(searchRes.status, 200);
    const data = await searchRes.json();
    assert.deepEqual(data.stores.map(s => s.id).sort(), ['blinkit', 'instamart', 'zepto']);
    assert.ok(data.items.length > 0);
    for (const item of data.items) {
      if (!item.hasLivePrice) {
        for (const sid of ['zepto', 'blinkit', 'instamart']) {
          assert.equal(item.prices[sid].price, null);
          assert.equal(item.prices[sid].directSearchOnly, true);
          assert.ok(item.prices[sid].buyUrl.startsWith('https://'));
        }
      }
    }

    const filteredRes = await fetch(`${baseUrl}/api/grocery/search?q=milk&store=zepto`);
    assert.equal(filteredRes.status, 200);
    const filtered = await filteredRes.json();
    assert.deepEqual(filtered.stores.map(s => s.id), ['zepto']);

    const detailRes = await fetch(`${baseUrl}/api/grocery/item/dir-amul-taaza-toned-milk?name=Amul%20Taaza%20Toned%20Milk&unit=500%20ml&category=dairy-bread-eggs`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.name, 'Amul Taaza Toned Milk');
    assert.deepEqual(detail.stores.map(s => s.storeId).sort(), ['blinkit', 'instamart', 'zepto']);
    assert.ok(Array.isArray(detail.priceHistory));
    assert.ok(Array.isArray(detail.related) && detail.related.length > 0);
    assert.ok(typeof detail.image === 'string' || detail.image === null);

    const ingestRes = await fetch(`${baseUrl}/api/grocery/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ storeId: 'zepto', name: 'Milk', price: 30 }] })
    });
    assert.ok([401, 403, 503].includes(ingestRes.status), `Expected unauth ingest rejection, got ${ingestRes.status}`);
  } finally {
    await new Promise((res) => server.close(res));
  }
});

test('product.js "Check availability on other stores" uses dynamic platform eligibility and real Vijay Sales/BigBasket search URLs', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../public/js/pages/product.js', import.meta.url), 'utf8');
  assert.ok(src.includes("vijaysales: (q) => `https://www.vijaysales.com/search-listing?q=${encodeURIComponent(q)}`"));
  assert.ok(src.includes("bigbasket: (q) => `https://www.bigbasket.com/ps/?q=${encodeURIComponent(q)}`"));
  assert.ok(src.includes('platform-eligibility.js'), 'product.js must import shared platform-eligibility.js');
  assert.ok(src.includes('getPlatformCoverageSummary('), 'product.js must compute relevant-only missing stores');
  assert.ok(src.includes('filterOffersByPlatformEligibility('), 'product.js must filter ineligible store offers');

  const { getEligiblePlatformIds } = await import('../public/js/platform-eligibility.js');
  const maggiIds = getEligiblePlatformIds('Maggi 2-Minute Noodles');
  for (const excluded of ['vivo', 'snapmint', 'paiinternational', 'poorvika', 'sangeetha', 'vijaysales', 'nykaa', 'firstcry', 'myntra', 'ajio']) {
    assert.ok(!maggiIds.includes(excluded), `${excluded} must NOT appear for Maggi`);
  }
  const vivoIds = getEligiblePlatformIds('vivo V50 5G 256GB');
  for (const included of ['vivo', 'snapmint', 'paiinternational', 'poorvika', 'sangeetha', 'vijaysales', 'amazon', 'flipkart']) {
    assert.ok(vivoIds.includes(included), `${included} MUST appear for Vivo smartphone`);
  }
});

test('GET /api/grocery/status and authenticated POST /api/grocery/ingest merge 3 stores into one curated row', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { resolveDataDir } = await import('../server/data-dir.js');
  const catalogPath = path.join(resolveDataDir(process.env.DATA_DIR), 'grocery-catalog.json');
  const hadCatalog = fs.existsSync(catalogPath);
  const prevCatalog = hadCatalog ? fs.readFileSync(catalogPath, 'utf8') : null;
  const prevToken = process.env.CATALOG_INGEST_TOKEN;
  process.env.CATALOG_INGEST_TOKEN = 'test-grocery-ingest-token-12345';

  const { server, baseUrl } = await startTestServer(groceryRouter, '/api/grocery');
  try {
    const statusRes = await fetch(`${baseUrl}/api/grocery/status`);
    assert.equal(statusRes.status, 200);
    const status = await statusRes.json();
    assert.equal(status.ok, true);
    assert.equal(typeof status.liveOfferCount, 'number');
    assert.ok(status.storeCounts && 'zepto' in status.storeCounts && 'blinkit' in status.storeCounts && 'instamart' in status.storeCounts);
    assert.ok(status.quickCommerceStatus && 'zepto' in status.quickCommerceStatus && 'blinkit' in status.quickCommerceStatus && 'instamart' in status.quickCommerceStatus);

    const ingestRes = await fetch(`${baseUrl}/api/grocery/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer test-grocery-ingest-token-12345'
      },
      body: JSON.stringify({
        source: 'chrome-extension-test',
        items: [
          {
            storeId: 'zepto',
            name: 'Amul Taaza Toned Milk 500 ml Pouch',
            price: 27,
            buyUrl: 'https://www.zeptonow.com/pn/amul-taaza-toned-milk/pvid/1'
          },
          {
            storeId: 'blinkit',
            name: 'Amul Taaza Toned Fresh Milk 500 ml',
            price: 28,
            buyUrl: 'https://blinkit.com/prn/amul-taaza-toned-milk/prid/2'
          },
          {
            storeId: 'instamart',
            name: 'Amul Taaza Toned Milk Tetra Pack 500 ml',
            price: 29,
            buyUrl: 'https://www.swiggy.com/instamart/item/amul-taaza-3'
          },
          {
            storeId: 'zepto',
            name: 'Amul Gold Full Cream Milk 500 ml',
            price: 34,
            buyUrl: 'https://www.zeptonow.com/pn/amul-gold-milk/pvid/4'
          }
        ]
      })
    });
    assert.equal(ingestRes.status, 200);
    const ingest = await ingestRes.json();
    assert.equal(ingest.ok, true);
    assert.equal(ingest.accepted, 4);

    const searchRes = await fetch(`${baseUrl}/api/grocery/search?category=dairy-bread-eggs`);
    assert.equal(searchRes.status, 200);
    const data = await searchRes.json();
    const taazaRows = data.items.filter(it => it.name === 'Amul Taaza Toned Milk');
    assert.equal(taazaRows.length, 1, 'Expected Amul Taaza Toned Milk to appear exactly once');
    const taaza = taazaRows[0];
    assert.equal(taaza.hasLivePrice, true);
    assert.equal(taaza.prices.zepto.price, 27);
    assert.equal(taaza.prices.blinkit.price, 28);
    assert.equal(taaza.prices.instamart.price, 29);
    assert.equal(taaza.lowestPrice, 27);
    assert.equal(taaza.cheapestStoreId, 'zepto');
    assert.equal(taaza.savings, 2);

    const detailRes = await fetch(`${baseUrl}/api/grocery/item/dir-amul-taaza-toned-milk?name=Amul%20Taaza%20Toned%20Milk&unit=500%20ml&category=dairy-bread-eggs`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.liveAvailable, true);
    assert.equal(detail.lowestPrice, 27);
    assert.equal(detail.savings, 2);
    const byStore = Object.fromEntries(detail.stores.map(s => [s.storeId, s]));
    assert.equal(byStore.zepto.price, 27, 'Amul Gold must not override Amul Taaza');
    assert.equal(byStore.blinkit.price, 28);
    assert.equal(byStore.instamart.price, 29);
  } finally {
    await new Promise((res) => server.close(res));
    if (prevToken === undefined) delete process.env.CATALOG_INGEST_TOKEN;
    else process.env.CATALOG_INGEST_TOKEN = prevToken;
    if (hadCatalog) fs.writeFileSync(catalogPath, prevCatalog);
    else if (fs.existsSync(catalogPath)) fs.unlinkSync(catalogPath);
  }
});
