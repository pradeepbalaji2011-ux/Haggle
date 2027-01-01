import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCatalogEntry } from '../server/catalog.js';
import { deduplicateProducts } from '../server/dedupe.js';
import { eligibleDetailOffer, summarizeOffers, conflictsWithVariant, supplementDetailOffers } from '../server/offer-quality.js';
import { buildCrossStoreDeals } from '../server/featured.js';
import { buildProductSeoBundle } from '../server/seo.js';
import { isValidGroceryOffer } from '../server/routes/grocery.js';
import { computePriceVerdict } from '../public/js/price-verdict.js';
import { dedupeAndAnnotateStores } from '../public/js/product-insights.js';

const name = 'Apple iPhone 16 128GB Black';
const amazon = { id: 'a', name, store: 'Amazon India', platformId: 'amazon', price: 65000, buyUrl: 'https://www.amazon.in/dp/B000000000' };
const flipkart = { id: 'f', name, store: 'Flipkart', platformId: 'flipkart', price: 60000 };

test('The lowest price keeps the winning ID and never inherits another store link', () => {
  const [result] = deduplicateProducts([amazon, flipkart]);
  assert.equal(result.id, 'f');
  assert.equal(result.buyUrl, null);
  assert.equal(result.price, 60000);
  assert.equal(result.savings, 5000);
});

test('Deals require two known stores with available prices, including nested listings', () => {
  const unknown = { ...flipkart, platformId: null, store: 'Unknown' };
  for (const other of [unknown, { ...flipkart, inStock: false }, { ...flipkart, outOfStock: true }]) {
    for (const catalogItems of [[amazon, other], [{ ...amazon, stores: [amazon, other] }]]) {
      assert.equal(buildCrossStoreDeals({ catalogItems }).multiStoreDeals.length, 0);
    }
  }
  assert.equal(buildCrossStoreDeals({ catalogItems: [amazon, flipkart] }).multiStoreDeals.length, 1);
});

test('Detail comparison rejects conflicting explicit model, storage, colour and network variants', () => {
  for (const alt of ['iPhone 16 Pro 128GB Black', 'iPhone 16 256 GB Black', 'iPhone 16 128GB Pink', 'iPhone 15 128GB Black']) {
    assert.equal(eligibleDetailOffer(name, { ...flipkart, title: alt }), false, alt);
  }
  assert.ok(conflictsWithVariant('Redmi Note 13 4G', 'Redmi Note 13 5G'));
  assert.ok(eligibleDetailOffer(name, { ...amazon, title: 'Apple iPhone 16 (Black, 128 GB)' }));
});

test('Old JioMart placeholder and unrelated product slugs cannot enter the catalogue', () => {
  const row = { platformId: 'jiomart', store: 'JioMart', price: 79, buyUrl: 'https://www.jiomart.com/product/johnsons-cotton-buds-150-swabs-mffmu6-7508216' };
  for (const name of ['Pineapple Queen 1 pc (Approx 700 g - 1200 g)', 'Product', 'Black Product']) {
    assert.equal(normalizeCatalogEntry({ ...row, name }), null);
  }
  assert.ok(normalizeCatalogEntry({ ...row, name: 'Johnsons Cotton Buds 150 Swabs' }));
});

test('API, visible offers and metadata agree on unavailable stores', () => {
  const unavailable = { ...flipkart, inStock: false };
  const stores = [unavailable, amazon];
  assert.equal(summarizeOffers(stores).lowestPrice, amazon.price);
  assert.equal(summarizeOffers([unavailable]).lowestPrice, null);
  assert.equal(summarizeOffers(stores).savings, 0);
  const annotated = dedupeAndAnnotateStores(stores);
  assert.equal(annotated[0].store, amazon.store);
  assert.equal(annotated[1].isBestPrice, false);
  const bundle = buildProductSeoBundle({ ...amazon, stores });
  assert.equal(bundle.lowestPrice, amazon.price);
  assert.equal(bundle.productMeta.priceAmount, '65000');
  const soldOut = buildProductSeoBundle({ ...unavailable, lowestPrice: 42 });
  assert.equal(soldOut.lowestPrice, null);
  assert.equal(soldOut.productMeta.priceAmount, '');
  assert.equal(soldOut.jsonLd['@graph'].find(n => n['@type'] === 'Product').offers, undefined);
});

test('A higher competing offer alone does not establish a historical drop', () => {
  const input = { lowestPrice: 60, highestPrice: 100, priceHistory: [{ price: 60 }, { price: 60 }] };
  assert.equal(computePriceVerdict(input).isAllTimeLow, false);
  input.priceHistory[0].price = 65;
  assert.equal(computePriceVerdict(input).isAllTimeLow, true);
});

test('Grocery offers cannot send shoppers to a different store', () => {
  const row = { name: 'Toned milk', storeId: 'blinkit', price: 30 };
  assert.equal(isValidGroceryOffer({ ...row, buyUrl: 'https://www.zepto.com/search' }), false);
  assert.equal(isValidGroceryOffer({ ...row, buyUrl: 'https://example.org/item' }), false);
  assert.equal(isValidGroceryOffer({ ...row, buyUrl: 'https://blinkit.com/prn/x/prid/42' }), true);
  assert.equal(isValidGroceryOffer(row), true);
});

test('Missing detail offers use dated exact matches without overriding live prices or sold-out notices', () => {
  const saved = { ...flipkart, lastUpdatedAt: '2026-11-21T08:00:00Z' };
  const wrong = { ...saved, name: 'Apple iPhone 16 256GB Black', price: 50000, platformId: 'croma' };
  const restored = supplementDetailOffers(amazon, [], [saved, wrong]);
  assert.equal(restored.length, 2);
  assert.equal(restored[0].lastUpdatedAt, saved.lastUpdatedAt);
  assert.ok(restored.every(s => s.fromCard));
  const latest = { ...flipkart, price: 64000 };
  assert.equal(supplementDetailOffers(amazon, [latest], [saved])[0].price, latest.price);
  const stores = supplementDetailOffers(amazon, [{ ...latest, inStock: false }], [saved]);
  assert.equal(summarizeOffers(stores).lowestPrice, amazon.price);
});

test('Descriptive product links must agree with the explicit phone capacity and laptop generation', () => {
  for (const [name, path] of [
    ['Oppo F35 Pro 5G (8GB RAM, 128GB ROM, Sunrise Orange)', 'oppo-f35-pro-5g-sunrise-orange-256-gb'],
    ['Apple MacBook Air (M3,24GB RAM,1TB SSD)', 'apple-macbook-air-m5-2026-m5-16-gb-512-gb-ssd'],
    ['Samsung Galaxy S25 5G (Navy, 128 GB)', 'samsung-galaxy-s25-5g-icyblue-128-gb']
  ]) {
    assert.equal(normalizeCatalogEntry({ ...flipkart, name, buyUrl: 'https://www.flipkart.com/' + path + '/p/itm0c6d1929c2018' }), null);
  }
  assert.ok(eligibleDetailOffer(name, { ...flipkart, buyUrl: 'https://www.flipkart.com/apple-iphone-16-black-128-gb/p/itm0c6d1929c2018' }));
});

test('A missing RAM label can match a consistent card, while explicit RAM conflicts stay separate', () => {
  const anchor = { ...flipkart, name: 'realme P4 Lite 5G (Mosaic Green, 128 GB)', price: 16121, brand: 'Realme' };
  const other = { ...anchor, id: 's', name: anchor.name + ' (4 GB RAM)', platformId: 'snapmint', store: 'Snapmint', price: 17499 };
  assert.equal(supplementDetailOffers(anchor, [], [other]).length, 2);
  assert.equal(supplementDetailOffers({ ...anchor, name: anchor.name + ' (6 GB RAM)' }, [], [other]).length, 1);
});

test('A translated colour conflict or unspecified capacity cannot win a phone comparison', () => {
  const title = 'realme P4 Lite 5G (Mosaic Green, 128 GB)';
  assert.equal(eligibleDetailOffer(title, { ...amazon, title: 'realme P4 Lite 5G (मोज़ेक नीला, 128GB स्टोरेज)' }), false);
  assert.equal(eligibleDetailOffer(title, { ...amazon, title: 'realme P4 Lite 5G' }), false);
  assert.equal(eligibleDetailOffer(title, { ...amazon, title: 'realme P4 Lite 5G (मोज़ेक हरा, 128GB स्टोरेज)' }), true);
});
