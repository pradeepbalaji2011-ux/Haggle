import test from 'node:test';
import assert from 'node:assert/strict';
import { beautifyTitleFromSlug, normalizeCatalogEntry } from '../server/catalog.js';
import { extractRam, extractStorage, extractNetworkGen, deduplicateProducts } from '../server/dedupe.js';
import { normalizeProductKey, isVariantCompatible } from '../server/db.js';

test('beautifyTitleFromSlug repairs bare Myntra and Tata CLiQ brand-only titles from URL slug', () => {
  const myntra = beautifyTitleFromSlug(
    'HRX by Hrithik Roshan',
    'https://www.myntra.com/sports-shoes/hrx+by+hrithik+roshan/hrx-by-hrithik-roshan-women-running-shoes/44099327/buy',
    'Other / Unknown',
    'myntra'
  );
  assert.equal(myntra.repaired, true);
  assert.equal(myntra.brand, 'HRX by Hrithik Roshan');
  assert.match(myntra.name, /Women Running Shoes/i);

  const tatacliq = beautifyTitleFromSlug(
    'GRIPP',
    'https://www.tatacliq.com/gripp-cello-laptop-sleeve-case-for-macbook-13-3-inch-blue/p-mp000000008542670',
    'Other / Unknown',
    'tatacliq'
  );
  assert.equal(tatacliq.repaired, true);
  assert.equal(tatacliq.brand, 'GRIPP');
  assert.match(tatacliq.name, /Laptop Sleeve Case/i);

  // Full titles stay untouched
  const intact = beautifyTitleFromSlug(
    'Apple iPhone 16 128GB Black',
    'https://www.amazon.in/dp/B0TEST1234',
    'Apple',
    'amazon'
  );
  assert.equal(intact.repaired, false);
  assert.equal(intact.name, 'Apple iPhone 16 128GB Black');
});

test('normalizeCatalogEntry automatically upgrades bare brand-only names during ingestion', () => {
  const entry = normalizeCatalogEntry({
    name: 'Campus',
    price: 999,
    store: 'Myntra',
    platformId: 'myntra',
    buyUrl: 'https://www.myntra.com/sports-shoes/campus/campus-flyro-ch-kids-mesh-running-shoes/36712012/buy'
  }, 'extension');
  assert.ok(entry);
  assert.equal(entry.brand, 'Campus');
  assert.match(entry.name, /Flyro Ch Kids Mesh Running Shoes/i);
});

test('extractRam and extractStorage properly separate RAM from storage including slash notation', () => {
  assert.equal(extractRam('OnePlus 12R 16GB RAM 256GB Iron Gray'), '16gb');
  assert.equal(extractStorage('OnePlus 12R 16GB RAM 256GB Iron Gray'), '256gb');

  assert.equal(extractRam('Redmi Note 13 5G (8GB/128GB)'), '8gb');
  assert.equal(extractStorage('Redmi Note 13 5G (8GB/128GB)'), '128gb');

  assert.equal(extractNetworkGen('Redmi Note 13 5G 128GB'), '5g');
  assert.equal(extractNetworkGen('Redmi Note 13 4G 128GB'), '4g');
});

test('deduplicateProducts isolates differing RAM, storage, 4G/5G, and explicit color variants across stores', () => {
  const merged = deduplicateProducts([
    { name: 'OnePlus 12R 8GB RAM 128GB Black', price: 39999, store: 'Amazon India', platformId: 'amazon' },
    { name: 'OnePlus 12R 16GB RAM 256GB Black', price: 45999, store: 'Flipkart', platformId: 'flipkart' },
    { name: 'OnePlus 12R 8GB RAM 256GB Black', price: 42999, store: 'Tata CLiQ', platformId: 'tatacliq' },
    { name: 'Redmi Note 13 4G 8GB/128GB Black', price: 14999, store: 'Amazon India', platformId: 'amazon' },
    { name: 'Redmi Note 13 5G 8GB/128GB Black', price: 16999, store: 'Flipkart', platformId: 'flipkart' },
    { name: 'Apple iPhone 16 128GB Black', price: 72999, store: 'Amazon India', platformId: 'amazon' },
    { name: 'Apple iPhone 16 128GB Pink', price: 71999, store: 'Flipkart', platformId: 'flipkart' }
  ]);
  assert.equal(merged.length, 7);
});

test('isVariantCompatible rejects 4G vs 5G and 128GB vs 256GB mismatches', () => {
  assert.equal(
    isVariantCompatible(
      normalizeProductKey('Redmi Note 13 4G 128GB'),
      normalizeProductKey('Redmi Note 13 5G 128GB')
    ),
    false
  );
  assert.equal(
    isVariantCompatible(
      normalizeProductKey('iPhone 16 128GB'),
      normalizeProductKey('iPhone 16 256GB')
    ),
    false
  );
  assert.equal(
    isVariantCompatible(
      normalizeProductKey('Apple iPhone 16 128GB Black'),
      normalizeProductKey('iPhone 16 128GB Black')
    ),
    true
  );
});
