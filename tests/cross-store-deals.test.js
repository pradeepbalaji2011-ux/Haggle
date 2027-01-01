import test from 'node:test';
import assert from 'node:assert/strict';
import { deduplicateProducts } from '../server/dedupe.js';
import { buildCrossStoreDeals, compareProductAgainstCatalog } from '../server/featured.js';

test('Cross-store dedupe merges same product across stores despite warranty/punctuation wording', () => {
  const merged = deduplicateProducts([
    {
      name: 'Apple iPhone 16 (128 GB) - Black with 1 Year Warranty',
      price: 74900,
      store: 'Amazon India',
      platformId: 'amazon',
      buyUrl: 'https://www.amazon.in/dp/B0TEST1'
    },
    {
      name: 'APPLE iPhone 16 128GB Black',
      price: 71900,
      store: 'Tata CLiQ',
      platformId: 'tatacliq',
      buyUrl: 'https://www.tatacliq.com/apple-iphone-16-128gb/p-mp1'
    },
    {
      name: 'Apple iPhone 16 (Black, 128 GB)',
      price: 72999,
      store: 'Flipkart',
      platformId: 'flipkart',
      buyUrl: 'https://www.flipkart.com/apple-iphone-16/p/itm1'
    }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].storeCount, 3);
  assert.equal(merged[0].lowestPrice, 71900);
  assert.equal(merged[0].highestPrice, 74900);
  assert.equal(merged[0].savings, 3000);
  assert.equal(merged[0].platformId, 'tatacliq');
  assert.equal(merged[0].hasMultipleOffers, true);
});

test('Cross-store dedupe isolates variants, model numbers, and extreme accessory price mismatches', () => {
  const merged = deduplicateProducts([
    {
      name: 'Apple iPhone 16 128GB Black',
      price: 71900,
      store: 'Amazon India',
      platformId: 'amazon'
    },
    {
      name: 'Apple iPhone 16 Pro 128GB Black',
      price: 112900,
      store: 'Tata CLiQ',
      platformId: 'tatacliq'
    },
    {
      name: 'Apple iPhone 16 128GB Black',
      price: 499,
      store: 'Shopsy',
      platformId: 'shopsy'
    },
    {
      name: 'Nike Pegasus 41 Running Shoes',
      price: 11895,
      store: 'Myntra',
      platformId: 'myntra'
    },
    {
      name: 'Nike Pegasus 40 Running Shoes',
      price: 8995,
      store: 'AJIO',
      platformId: 'ajio'
    }
  ]);

  // Expected: iPhone 16 (71900), iPhone 16 Pro (112900), iPhone 16 accessory/cheap (499), Pegasus 41, Pegasus 40
  assert.equal(merged.length, 5);
});

test('buildCrossStoreDeals returns real multi-store savings and observed drops while blocking bogus >75% drops', () => {
  const result = buildCrossStoreDeals({
    catalogItems: [
      {
        name: 'Sony WH-1000XM5 Wireless Headphones',
        price: 26990,
        highestPrice: 29990,
        store: 'Amazon India',
        platformId: 'amazon',
        buyUrl: 'https://www.amazon.in/dp/B0SONY1'
      },
      {
        name: 'Sony WH-1000XM5 Wireless Headphones (Black)',
        price: 25490,
        highestPrice: 25490,
        store: 'Tata CLiQ',
        platformId: 'tatacliq',
        buyUrl: 'https://www.tatacliq.com/sony-xm5/p-mp1'
      },
      {
        name: 'Nike Air Zoom Pegasus 41',
        price: 9999,
        highestPrice: 12999,
        store: 'Myntra',
        platformId: 'myntra',
        buyUrl: 'https://www.myntra.com/shoes/nike/pegasus-41/1/buy'
      }
    ],
    trendingDrops: [
      {
        name: 'Bogus Mismatch Item',
        price: 200,
        oldPrice: 20000,
        drop: 19800,
        dropPercent: 99,
        store: 'Flipkart'
      }
    ]
  });

  assert.equal(result.stats.multiStoreCount, 1);
  assert.equal(result.multiStoreDeals[0].savings, 1500);
  assert.equal(result.multiStoreDeals[0].lowestPrice, 25490);
  assert.equal(result.multiStoreDeals[0].platformId, 'tatacliq');

  // Bogus 99% drop must be rejected; genuine Nike drop (23%) kept
  assert.ok(result.priceDrops.some(d => d.name.includes('Pegasus 41')));
  assert.ok(!result.priceDrops.some(d => d.name.includes('Bogus')));
});

test('compareProductAgainstCatalog detects cheaper other-store offers and blocks wrong variants/accessories', () => {
  const catalogItems = [
    {
      name: 'Apple iPhone 16 128GB Black',
      price: 71900,
      store: 'Tata CLiQ',
      platformId: 'tatacliq',
      buyUrl: 'https://www.tatacliq.com/apple-iphone-16/p-mp1'
    },
    {
      name: 'Apple iPhone 16 Pro 128GB Black',
      price: 69000, // even if mispriced low, Pro MUST NOT match base iPhone 16
      store: 'Myntra',
      platformId: 'myntra',
      buyUrl: 'https://www.myntra.com/iphone-16-pro/1'
    },
    {
      name: 'Apple iPhone 16 128GB Black',
      price: 499, // bogus accessory price MUST be blocked by 3.5x ratio guard
      store: 'Shopsy',
      platformId: 'shopsy',
      buyUrl: 'https://www.shopsy.in/case/p/itm1'
    },
    {
      name: 'Apple iPhone 16 (Black, 128 GB)',
      price: 72999,
      store: 'Flipkart',
      platformId: 'flipkart',
      buyUrl: 'https://www.flipkart.com/iphone-16/p/itm1'
    }
  ];

  // Viewing Amazon at ₹74,900 -> Tata CLiQ at ₹71,900 saves ₹3,000
  const cheaper = compareProductAgainstCatalog({
    query: 'Apple iPhone 16 (128 GB) - Black with 1 Year Warranty',
    price: 74900,
    platformId: 'amazon',
    catalogItems
  });
  assert.equal(cheaper.isCheaperElsewhere, true);
  assert.equal(cheaper.savings, 3000);
  assert.equal(cheaper.bestOffer.platformId, 'tatacliq');
  assert.equal(cheaper.matchCount, 2);

  // Viewing Tata CLiQ at ₹71,900 -> already lowest verified price
  const lowest = compareProductAgainstCatalog({
    query: 'Apple iPhone 16 128GB Black',
    price: 71900,
    platformId: 'tatacliq',
    catalogItems
  });
  assert.equal(lowest.isCheaperElsewhere, false);
  assert.equal(lowest.savings, 0);
  assert.equal(lowest.bestOffer.platformId, 'flipkart');
  assert.equal(lowest.matchCount, 1);
});

test('Current spread stays separate from historical lows, highs and stock', () => {
  const name = 'Samsung Galaxy S25 5G (Mint, 256 GB)';
  const a = { name, price: 50000, lowestPrice: 40000, store: 'Amazon', platformId: 'amazon' };
  const b = { name, price: 55000, store: 'Flipkart', platformId: 'flipkart' };
  const unavailable = { name, price: 20000, store: 'Croma', inStock: false };
  const result = buildCrossStoreDeals({ catalogItems: [a, b, unavailable] });
  assert.equal(result.multiStoreDeals[0].savings, 5000);
  assert.deepEqual(result.priceDrops, []);
  const [drop] = buildCrossStoreDeals({ catalogItems: [a, { ...b, highestPrice: 60000 }] }).priceDrops;
  assert.equal(drop.store, 'Flipkart');
  assert.equal(drop.price, 55000);
  assert.equal(drop.drop, 5000);
});

test('Conflicting phone variants cannot merge through incomplete titles or retailer IDs', () => {
  const offers = variants => variants.map((variant, i) => ({
    name: 'Samsung Galaxy S25 5G 128GB ' + variant, store: 'Store' + i,
    price: 50000 + i, productId: '123456789'
  }));
  for (const pair of [['Icyblue', 'Mint'], ['Navy', 'Silver Shadow'], ['6GB RAM', 'Black, 8, GB'], ['RAM: 8GB', '12GB RAM']]) {
    assert.equal(deduplicateProducts(offers(pair)).length, 2);
    assert.equal(deduplicateProducts(offers(['', ...pair])).length, 2);
  }
  assert.equal(deduplicateProducts(offers(['Icy Blue', 'Icyblue'])).length, 1);
});

test('Same-title store histories remain distinct and generic labels do not create savings', () => {
  const catalogItems = ['Amazon', 'Flipkart'].map((store, i) => ({
    name: 'Mixer Grinder', price: 2000 + i * 500, highestPrice: 3000, store
  }));
  const result = buildCrossStoreDeals({ catalogItems });
  assert.equal(result.multiStoreDeals.length, 0);
  assert.equal(result.priceDrops.length, 2);
});
