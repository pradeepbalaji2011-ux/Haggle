import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import {
  setCatalogFileForTests,
  setRemoteConfigForTests,
  normalizeCatalogEntry,
  upsertCatalogProducts,
  upsertCatalogProductsDetailed,
  getCatalogByPlatform,
  searchCatalog,
  getCatalogStats,
  flushCatalogNow,
  hydrateCatalogFromRemote,
  pushCatalogToRemoteNow,
  exportCatalogEntries,
  restoreCatalogEntries
} from '../server/catalog.js';

function createTempCatalog() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'haggle-catalog-test-'));
  const file = path.join(dir, 'catalog.json');
  setCatalogFileForTests(file);
  return { dir, file };
}

test('Catalog: upserts, deduplicates by URL, and tracks lowest/highest observed price', async () => {
  const tmp = createTempCatalog();
  try {
    const inserted = upsertCatalogProducts([
      {
        name: 'Apple iPhone 16 128GB Black',
        price: 74900,
        store: 'Amazon India',
        buyUrl: 'https://www.amazon.in/dp/B0TEST1234?tag=old-21',
        image: 'https://m.media-amazon.com/images/I/test.jpg',
        rating: 4.5,
        reviews: 1200
      },
      {
        name: 'Apple iPhone 16 128GB Black',
        price: 71900,
        store: 'Amazon India',
        buyUrl: 'https://www.amazon.in/dp/B0TEST1234?utm_source=test',
        image: null
      }
    ], 'search');

    assert.equal(inserted, 2);
    const res = getCatalogByPlatform('amazon');
    assert.equal(res.products.length, 1);
    assert.equal(res.products[0].platformId, 'amazon');
    assert.equal(res.products[0].price, 71900);
    assert.equal(res.products[0].lowestPrice, 71900);
    assert.equal(res.products[0].highestPrice, 74900);
    assert.equal(res.products[0].image, 'https://m.media-amazon.com/images/I/test.jpg');
    assert.equal(res.products[0].rating, 4.5);
    assert.ok(res.lastUpdatedAt);

    await flushCatalogNow();
    // Re-load from disk and verify persistence
    setCatalogFileForTests(tmp.file);
    const reloaded = getCatalogByPlatform('amazon');
    assert.equal(reloaded.products.length, 1);
    assert.equal(reloaded.products[0].price, 71900);
  } finally {
    setCatalogFileForTests(null);
    rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('Catalog: strictly isolates platforms and rejects non-Top-12 or empty stubs', () => {
  const tmp = createTempCatalog();
  try {
    upsertCatalogProducts([
      {
        name: 'Sony WH-1000XM5 Wireless Headphones',
        price: 26990,
        store: 'Flipkart',
        buyUrl: 'https://www.flipkart.com/sony-wh-1000xm5/p/itm123'
      },
      {
        name: 'Unknown Store Gadget',
        price: 1999,
        store: 'RandomUnknownShop',
        buyUrl: 'https://example.com/item'
      },
      {
        name: 'Empty Stub Item',
        price: null,
        store: 'Myntra',
        buyUrl: null
      },
      {
        name: 'Nike Pegasus 41 Running Shoes',
        price: 11895,
        store: 'Myntra',
        buyUrl: 'https://www.myntra.com/sports-shoes/nike/nike-pegasus-41/12345/buy'
      }
    ], 'test');

    const stats = getCatalogStats();
    assert.equal(stats.totalProducts, 2);
    assert.equal(stats.byPlatform.flipkart, 1);
    assert.equal(stats.byPlatform.myntra, 1);
    assert.equal(stats.byPlatform.amazon, 0);

    const fk = getCatalogByPlatform('flipkart');
    assert.equal(fk.products.length, 1);
    assert.equal(fk.products[0].name, 'Sony WH-1000XM5 Wireless Headphones');

    const search = searchCatalog('nike');
    assert.equal(search.products.length, 1);
    assert.equal(search.products[0].platformId, 'myntra');
  } finally {
    setCatalogFileForTests(null);
    rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('Catalog: strips U+FFFD and control characters and blocks non-HTTP schemes', () => {
  const entry = normalizeCatalogEntry({
    name: 'Philips\uFFFD Air\u0007 Fryer  HD9200',
    price: 5999,
    store: 'Flipkart',
    buyUrl: 'javascript:alert(1)',
    image: 'data:image/png;base64,abc'
  }, 'test');

  assert.ok(entry);
  assert.equal(entry.name, 'Philips Air Fryer HD9200');
  assert.equal(entry.buyUrl, null);
  assert.equal(entry.image, null);
});

test('Catalog: loads seed snapshot on cold start and lets newer local prices win', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'haggle-catalog-seed-test-'));
  const file = path.join(dir, 'catalog.json');
  const seedFile = path.join(dir, 'catalog.seed.json');
  try {
    writeFileSync(seedFile, JSON.stringify([
      {
        name: 'Tata CLiQ Watch A',
        price: 5999,
        store: 'Tata CLiQ',
        platformId: 'tatacliq',
        buyUrl: 'https://www.tatacliq.com/watch-a/p-mp0001',
        firstSeenAt: '2026-12-20T10:00:00.000Z',
        lastUpdatedAt: '2026-12-20T10:00:00.000Z'
      },
      {
        name: 'Myntra Sneaker B',
        price: 2999,
        store: 'Myntra',
        platformId: 'myntra',
        buyUrl: 'https://www.myntra.com/shoes/brand/sneaker-b/999/buy',
        firstSeenAt: '2026-12-20T10:00:00.000Z',
        lastUpdatedAt: '2026-12-20T10:00:00.000Z'
      }
    ]), 'utf8');

    // Simulate local catalog having a newer price for Watch A only
    writeFileSync(file, JSON.stringify([
      {
        name: 'Tata CLiQ Watch A',
        price: 5499,
        store: 'Tata CLiQ',
        platformId: 'tatacliq',
        buyUrl: 'https://www.tatacliq.com/watch-a/p-mp0001',
        firstSeenAt: '2026-12-20T10:00:00.000Z',
        lastUpdatedAt: '2026-12-25T10:00:00.000Z'
      }
    ]), 'utf8');

    setCatalogFileForTests(file, seedFile);
    const stats = getCatalogStats();
    assert.equal(stats.totalProducts, 2);
    assert.equal(stats.persistence.seedCount, 2);

    const tc = getCatalogByPlatform('tatacliq');
    assert.equal(tc.products[0].price, 5499);
    assert.equal(tc.products[0].lowestPrice, 5499);
    assert.equal(tc.products[0].highestPrice, 5999);

    const myntra = getCatalogByPlatform('myntra');
    assert.equal(myntra.products.length, 1);
    assert.equal(myntra.products[0].price, 2999);
  } finally {
    setCatalogFileForTests(null);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Catalog: hydrates from and pushes to remote Upstash Redis REST store safely', async () => {
  const tmp = createTempCatalog();
  const calls = [];
  const remoteItem = {
    name: 'JioMart Basmati Rice 5kg',
    price: 649,
    store: 'JioMart',
    platformId: 'jiomart',
    buyUrl: 'https://www.jiomart.com/p/groceries/basmati-5kg/12345',
    firstSeenAt: '2026-12-24T12:00:00.000Z',
    lastUpdatedAt: '2026-12-24T12:00:00.000Z'
  };

  try {
    // Non-HTTPS URL must be rejected
    setRemoteConfigForTests({
      url: 'http://insecure.example.com',
      token: 'secret-token-123456',
      fetchFn: async () => { throw new Error('Should not be called'); }
    });
    assert.equal(getCatalogStats().persistence.remoteConfigured, false);

    // Valid HTTPS mock
    let remoteValue = JSON.stringify([remoteItem]);
    setRemoteConfigForTests({
      url: 'https://mock-upstash.example.com',
      token: 'mock-token-123456',
      key: 'haggle:test:catalog',
      fetchFn: async (url, init) => {
        const body = JSON.parse(init.body);
        calls.push({ url, cmd: body[0], key: body[1] });
        if (body[0] === 'GET') {
          return { ok: true, json: async () => ({ result: remoteValue }) };
        }
        if (body[0] === 'SET') {
          remoteValue = body[2];
          return { ok: true, json: async () => ({ result: 'OK' }) };
        }
        return { ok: false, status: 400 };
      }
    });

    assert.equal(getCatalogStats().persistence.remoteConfigured, true);
    const hy = await hydrateCatalogFromRemote();
    assert.equal(hy.ok, true);
    assert.equal(hy.added, 1);
    assert.equal(getCatalogByPlatform('jiomart').products.length, 1);

    // Push updated catalog upstream
    upsertCatalogProducts([{
      name: 'Nykaa Matte Lipstick',
      price: 599,
      store: 'Nykaa',
      buyUrl: 'https://www.nykaa.com/nykaa-matte-lipstick/p/4567'
    }], 'extension');
    const pushed = await pushCatalogToRemoteNow();
    assert.equal(pushed.ok, true);
    assert.equal(pushed.count, 2);
    const savedRemote = JSON.parse(remoteValue);
    assert.equal(savedRemote.length, 2);
    assert.ok(calls.some(c => c.cmd === 'GET' && c.key === 'haggle:test:catalog'));
    assert.ok(calls.some(c => c.cmd === 'SET' && c.key === 'haggle:test:catalog'));
  } finally {
    setRemoteConfigForTests(null);
    setCatalogFileForTests(null);
    rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('Catalog: export omits internal keys and restore never downgrades newer prices', () => {
  const tmp = createTempCatalog();
  try {
    upsertCatalogProducts([{
      name: 'FirstCry Wooden Toy Set',
      price: 799,
      store: 'FirstCry',
      buyUrl: 'https://www.firstcry.com/brand/wooden-toy-set/1111/product-detail'
    }], 'live');

    const exported = exportCatalogEntries();
    assert.equal(exported.length, 1);
    assert.equal('_key' in exported[0], false);

    // Attempt to restore an OLDER higher price + one brand-new item
    const res = restoreCatalogEntries([
      {
        name: 'FirstCry Wooden Toy Set',
        price: 999,
        store: 'FirstCry',
        buyUrl: 'https://www.firstcry.com/brand/wooden-toy-set/1111/product-detail',
        lastUpdatedAt: '2020-01-01T00:00:00.000Z'
      },
      {
        name: 'Snapdeal Bluetooth Speaker',
        price: 1299,
        store: 'Snapdeal',
        buyUrl: 'https://www.snapdeal.com/product/bluetooth-speaker/987654'
      }
    ], 'restore');

    assert.equal(res.added, 1);
    assert.equal(getCatalogByPlatform('firstcry').products[0].price, 799);
    assert.equal(getCatalogByPlatform('firstcry').products[0].highestPrice, 999);
    assert.equal(getCatalogByPlatform('snapdeal').products.length, 1);
  } finally {
    setCatalogFileForTests(null);
    rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('Catalog: upsertCatalogProductsDetailed tracks added vs updated separately', () => {
  const tmp = createTempCatalog();
  try {
    const r1 = upsertCatalogProductsDetailed([
      {
        name: 'Samsung Galaxy M35 5G 128GB',
        price: 15999,
        store: 'Amazon India',
        buyUrl: 'https://www.amazon.in/dp/B0DETAIL01'
      },
      {
        name: 'Samsung Galaxy M35 5G 128GB',
        price: 14999,
        store: 'Amazon India',
        buyUrl: 'https://www.amazon.in/dp/B0DETAIL01'
      }
    ], 'test');
    assert.equal(r1.accepted, 2);
    assert.equal(r1.added, 1);
    assert.equal(r1.updated, 1);
    assert.equal(r1.totalProducts, 1);
  } finally {
    setCatalogFileForTests(null);
    rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('Catalog: compresses large Upstash snapshots with gzip and reports remote errors', async () => {
  const tmp = createTempCatalog();
  try {
    const items = [];
    for (let i = 0; i < 950; i++) {
      items.push({
        name: `Verified Product Listing Number ${i} Wireless Stereo Edition`,
        price: 1000 + i,
        store: 'Flipkart',
        buyUrl: `https://www.flipkart.com/verified-product-${i}/p/itm${String(i).padStart(10, '0')}`,
        description: `Genuine product listing ${i} with full verified warranty details and multi-seller metadata. `.repeat(6)
      });
    }
    upsertCatalogProducts(items, 'test');

    let stored = null;
    setRemoteConfigForTests({
      url: 'https://mock-upstash.example.com',
      token: 'mock-token-123456',
      key: 'haggle:test:gz',
      fetchFn: async (_url, init) => {
        const body = JSON.parse(init.body);
        if (body[0] === 'SET') {
          stored = body[2];
          return { ok: true, json: async () => ({ result: 'OK' }) };
        }
        if (body[0] === 'GET') {
          return { ok: true, json: async () => ({ result: stored }) };
        }
        return { ok: false, status: 400 };
      }
    });

    const pushed = await pushCatalogToRemoteNow();
    assert.equal(pushed.ok, true);
    assert.ok(typeof stored === 'string' && stored.startsWith('gz:'), 'Large snapshot should be gzip-compressed');
    assert.ok(pushed.bytes < 750 * 1024, 'Compressed payload should stay well under 750 KB');
    assert.equal(getCatalogStats().persistence.remoteLastError, null);

    // Reload from scratch and hydrate from gzipped remote snapshot
    setCatalogFileForTests(tmp.file);
    const hy = await hydrateCatalogFromRemote();
    assert.equal(hy.ok, true);
    assert.equal(hy.total, 950);

    // Verify HTTP failure surfaces in persistence.remoteLastError
    setRemoteConfigForTests({
      url: 'https://mock-upstash.example.com',
      token: 'mock-token-123456',
      key: 'haggle:test:err',
      fetchFn: async () => ({ ok: false, status: 413 })
    });
    const failed = await pushCatalogToRemoteNow();
    assert.equal(failed.ok, false);
    assert.equal(getCatalogStats().persistence.remoteLastError, 'HTTP 413');
  } finally {
    setRemoteConfigForTests(null);
    setCatalogFileForTests(null);
    rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('Reloading a catalogue listing keeps the current price after a rebound', () => {
  const entry = normalizeCatalogEntry({ name: 'Samsung Galaxy S25 5G', platformId: 'amazon',
    price: 55000, lowestPrice: 49000, highestPrice: 60000 });
  assert.equal(entry.price, 55000);
});
