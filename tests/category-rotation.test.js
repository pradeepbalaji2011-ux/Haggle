import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyProductCategory,
  getProductUniqueKey,
  interleaveByCategory,
  selectUniqueDiverseProducts
} from '../server/category.js';
import { buildCrossStoreDeals } from '../server/featured.js';
import { DEFAULT_POPULAR_QUERIES } from '../server/refresh-queue.js';

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('classifyProductCategory accurately categorizes real Indian retail products', () => {
  assert.equal(classifyProductCategory({ name: 'Apple iPhone 16 (128 GB)' }), 'smartphones');
  assert.equal(classifyProductCategory({ name: 'Nike Uplift SC Men Running Shoes' }), 'footwear');
  assert.equal(classifyProductCategory({ name: 'Sony WH-1000XM5 Wireless Headphones' }), 'audio');
  assert.equal(classifyProductCategory({ name: 'Minimalist Vitamin C Face Serum 30ml' }), 'beauty');
  assert.equal(classifyProductCategory({ name: 'Babyhug Dancing Crawling Caterpillar Toy' }), 'baby_kids');
  assert.equal(classifyProductCategory({ name: 'Philips Digital Air Fryer 4.1L' }), 'home_kitchen');
  assert.equal(classifyProductCategory({ name: 'MacBook Air M3 Laptop 13 inch' }), 'laptops');
  assert.equal(classifyProductCategory({ name: 'Noise ColorFit Smartwatch' }), 'wearables');
  assert.equal(classifyProductCategory({ name: 'Roadster Cotton Kurta Men' }), 'fashion');
  assert.equal(classifyProductCategory({ name: 'American Tourister Backpack 32L' }), 'bags_travel');
  assert.equal(classifyProductCategory({ name: 'LG 55 inch 4K Smart TV' }), 'tv_appliances');
  assert.equal(classifyProductCategory({ name: 'Boldfit Yoga Mat 6mm' }), 'sports_fitness');
  // Real catalog phone titles mentioning camera/battery specs must stay in Mobiles
  assert.equal(classifyProductCategory({ name: 'Karbonn Rebel (Champagne, 4GB+128GB Storage) 50MP Camera' }), 'smartphones');
  assert.equal(classifyProductCategory({ name: 'Samsung Galaxy F70e 5G (Limelight Green, 6000mAh Battery)' }), 'smartphones');
  assert.equal(classifyProductCategory({ name: 'HMD Vibe2 Pro 5G (Cosmic Purple, 128 GB)' }), 'smartphones');
  assert.equal(classifyProductCategory({ name: 'Motorola g37 Power (Pantone, 50MP AI Camera)' }), 'smartphones');
  assert.equal(classifyProductCategory({ name: 'Canon EOS 1500D DSLR Camera' }), 'cameras');
  // Store fallback when title is ambiguous
  assert.equal(classifyProductCategory({ name: 'Everyday Classic Item', platformId: 'firstcry' }), 'baby_kids');
  assert.equal(classifyProductCategory({ name: 'Luxury Gift Set', platformId: 'nykaa' }), 'beauty');
});

test('selectUniqueDiverseProducts returns unique items across different categories and avoids repeats', () => {
  const pool = [
    { id: '1', name: 'Samsung Galaxy S25 256GB', price: 79999, store: 'Amazon India', platformId: 'amazon' },
    { id: '2', name: 'Samsung Galaxy S25 256GB', price: 78999, store: 'Flipkart', platformId: 'flipkart' }, // duplicate
    { id: '3', name: 'OnePlus 13 5G Smartphone', price: 69999, store: 'Amazon India', platformId: 'amazon' },
    { id: '4', name: 'iPhone 16 128GB', price: 74900, store: 'Flipkart', platformId: 'flipkart' },
    { id: '5', name: 'Nike Running Shoes Men', price: 4299, store: 'Myntra', platformId: 'myntra' },
    { id: '6', name: 'Puma Sneakers Unisex', price: 3199, store: 'AJIO', platformId: 'ajio' },
    { id: '7', name: 'Minimalist Vitamin C Serum', price: 599, store: 'Nykaa', platformId: 'nykaa' },
    { id: '8', name: 'Lakme Matte Lipstick', price: 349, store: 'Nykaa', platformId: 'nykaa' },
    { id: '9', name: 'Philips Air Fryer 4L', price: 6499, store: 'Amazon India', platformId: 'amazon' },
    { id: '10', name: 'Prestige Mixer Grinder', price: 2999, store: 'JioMart', platformId: 'jiomart' },
    { id: '11', name: 'Babyhug Soft Bath Toy', price: 499, store: 'FirstCry', platformId: 'firstcry' },
    { id: '12', name: 'Fiddlerz Kids Learning Toy', price: 699, store: 'FirstCry', platformId: 'firstcry' },
    { id: '13', name: 'Sony WH-1000XM5 Headphones', price: 26990, store: 'Tata CLiQ', platformId: 'tatacliq' },
    { id: '14', name: 'boAt Airdopes 141 Earbuds', price: 1199, store: 'Flipkart', platformId: 'flipkart' }
  ];

  const first = selectUniqueDiverseProducts(pool, { count: 4, rng: makeSeededRng(7) });
  assert.equal(first.products.length, 4);
  // First 4 must all be from different categories
  assert.equal(new Set(first.products.map(p => p.category)).size, 4);
  // Unique product keys
  const firstKeys = first.products.map(getProductUniqueKey);
  assert.equal(new Set(firstKeys).size, 4);

  // Second batch excluding firstKeys must return 4 completely different products from different categories
  const second = selectUniqueDiverseProducts(pool, { count: 4, excludeKeys: firstKeys, rng: makeSeededRng(13) });
  assert.equal(second.products.length, 4);
  assert.equal(second.poolExhausted, false);
  const secondKeys = second.products.map(getProductUniqueKey);
  for (const k of secondKeys) {
    assert.equal(firstKeys.includes(k), false, `expected second batch not to repeat "${k}"`);
  }
  assert.equal(new Set(second.products.map(p => p.category)).size, 4);

  // Duplicate Samsung S25 should only appear once across entire pool selection
  const full = selectUniqueDiverseProducts(pool, { count: 20, rng: makeSeededRng(3) });
  const samsungMatches = full.products.filter(p => /samsung galaxy s25/i.test(p.name));
  assert.equal(samsungMatches.length, 1);
});

test('interleaveByCategory spreads deals across categories without clustering', () => {
  const items = [
    { name: 'Phone A', price: 10000, platformId: 'amazon' },
    { name: 'Phone B', price: 12000, platformId: 'flipkart' },
    { name: 'Phone C', price: 14000, platformId: 'amazon' },
    { name: 'Nike Shoes', price: 3000, platformId: 'myntra' },
    { name: 'Puma Shoes', price: 2500, platformId: 'ajio' },
    { name: 'Baby Stroller', price: 5000, platformId: 'firstcry' }
  ];
  const out = interleaveByCategory(items);
  // First 3 should come from 3 distinct categories
  assert.equal(new Set(out.slice(0, 3).map(p => p.category)).size, 3);
});

test('buildCrossStoreDeals attaches category metadata and interleaves allDeals', () => {
  const deals = buildCrossStoreDeals({
    catalogItems: [
      { id: 'a', name: 'OnePlus 13 5G Phone', price: 65000, platformId: 'amazon', store: 'Amazon India', buyUrl: 'https://www.amazon.in/dp/1' },
      { id: 'b', name: 'Vivo X200 5G Phone', price: 62000, platformId: 'flipkart', store: 'Flipkart', buyUrl: 'https://www.flipkart.com/p/2' },
      { id: 'c', name: 'Nike Running Shoes', price: 4500, platformId: 'myntra', store: 'Myntra', buyUrl: 'https://www.myntra.com/shoes/nike/3/buy' },
      { id: 'd', name: 'Minimalist Vitamin C Serum', price: 599, platformId: 'nykaa', store: 'Nykaa', buyUrl: 'https://www.nykaa.com/serum/p/4' }
    ]
  });
  assert.ok(deals.allDeals.length >= 4);
  assert.ok(deals.stats.categoryCount >= 3);
  assert.equal(new Set(deals.allDeals.slice(0, 3).map(p => p.category)).size, 3);
});

test('DEFAULT_POPULAR_QUERIES spans many distinct shopping categories', () => {
  const cats = new Set(DEFAULT_POPULAR_QUERIES.map(q => classifyProductCategory({ name: q })));
  assert.ok(cats.size >= 8, `expected >= 8 categories in DEFAULT_POPULAR_QUERIES, got ${cats.size}`);
});
