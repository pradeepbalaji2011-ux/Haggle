import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import {
  setCatalogFileForTests,
  normalizeCatalogEntry,
  upsertCatalogProducts,
  getCatalogByPlatform,
  searchCatalog,
  getCatalogStats,
  flushCatalogNow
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
