/**
 * tests/predictive-search.test.js — Unit tests for pure predictive search engine
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildPredictiveSuggestions, POPULAR_SEARCHES, PREDICTIVE_CATEGORIES } from '../server/suggest.js';

const SAMPLE_PLATFORMS = [
  { id: 'amazon', name: 'Amazon India' },
  { id: 'flipkart', name: 'Flipkart' },
  { id: 'myntra', name: 'Myntra' },
  { id: 'tatacliq', name: 'Tata CLiQ' },
  { id: 'nykaa', name: 'Nykaa' }
];

const SAMPLE_CATALOG = [
  {
    id: 'amz-iphone-16',
    productId: 'amz-iphone-16',
    name: 'Apple iPhone 16 (128 GB) - Ultramarine',
    brand: 'Apple',
    store: 'Amazon India',
    platformId: 'amazon',
    price: 74900,
    image: 'https://m.media-amazon.com/images/I/iphone16.jpg',
    buyUrl: 'https://www.amazon.in/dp/B0TEST1'
  },
  {
    id: 'fk-iphone-16-pro',
    productId: 'fk-iphone-16-pro',
    name: 'Apple iPhone 16 Pro (256 GB) - Natural Titanium',
    brand: 'Apple',
    store: 'Flipkart',
    platformId: 'flipkart',
    price: 119900,
    image: 'https://rukminim2.flixcart.com/image/iphone16pro.jpg',
    buyUrl: 'https://www.flipkart.com/iphone-16-pro/p/itm123'
  },
  {
    id: 'amz-no-price',
    productId: 'amz-no-price',
    name: 'Apple iPhone 16 Silicone Case',
    brand: 'Other / Unknown',
    store: 'Amazon India',
    platformId: 'amazon',
    price: null,
    image: '',
    buyUrl: 'https://www.amazon.in/dp/B0CASE'
  },
  {
    id: 'amz-sony-xm5',
    productId: 'amz-sony-xm5',
    name: 'Sony WH-1000XM5 Wireless Noise Cancelling Headphones',
    brand: 'Sony',
    store: 'Amazon India',
    platformId: 'amazon',
    price: 26990,
    image: 'https://m.media-amazon.com/images/I/xm5.jpg',
    buyUrl: 'https://www.amazon.in/dp/B0XM5'
  },
  {
    id: 'myn-nike-pegasus',
    productId: 'myn-nike-pegasus',
    name: 'Nike Air Zoom Pegasus 41 Running Shoes',
    brand: 'Nike',
    store: 'Myntra',
    platformId: 'myntra',
    price: 10995,
    image: 'https://assets.myntassets.com/pegasus.jpg',
    buyUrl: 'https://www.myntra.com/shoes/nike/123'
  }
];

describe('Predictive Search Engine (server/suggest.js)', () => {
  it('returns popular searches, categories, and featured products on empty query', () => {
    const res = buildPredictiveSuggestions('', SAMPLE_CATALOG, {
      platforms: SAMPLE_PLATFORMS,
      maxProducts: 3,
      maxQueries: 4
    });

    assert.equal(res.query, '');
    assert.ok(Array.isArray(res.suggestions) && res.suggestions.length > 0 && res.suggestions.length <= 4);
    assert.equal(res.suggestions[0], POPULAR_SEARCHES[0]);
    assert.ok(Array.isArray(res.categories) && res.categories.length > 0);
    assert.equal(res.brands.length, 0);
    assert.equal(res.stores.length, 0);
    assert.ok(res.products.length <= 3);
    assert.equal(res.products[0].price > 0, true);
    assert.ok(res.products.every(p => p.price === null || p.price > 0));
  });

  it('filters out placeholder brands and avoids false mid-word category matches', () => {
    const res = buildPredictiveSuggestions('am', SAMPLE_CATALOG, {
      platforms: SAMPLE_PLATFORMS
    });

    assert.equal(res.query, 'am');
    assert.ok(res.stores.some(s => s.id === 'amazon'), 'should match Amazon India store');
    assert.ok(!res.brands.some(b => /other|unknown/i.test(b.name)), 'must not include Other / Unknown brand');
    assert.ok(!res.categories.some(c => c.name === 'Cameras & Accessories' || c.name === 'Gaming & Consoles'), 'short query "am" must not mid-word match Cameras or Gaming');
    assert.ok(res.products.every(p => p.brand === null || !/other|unknown/i.test(p.brand)), 'product brand must exclude Other / Unknown');

    const iphoneRes = buildPredictiveSuggestions('iphone 16', SAMPLE_CATALOG, {
      platforms: SAMPLE_PLATFORMS
    });
    assert.ok(iphoneRes.products.length >= 2, 'should match iPhone 16 products');
    assert.ok(iphoneRes.brands.some(b => b.name.toLowerCase() === 'apple'), 'should include Apple brand');
    assert.ok(iphoneRes.suggestions.length >= 1, 'should include query suggestions');
    const caseItem = iphoneRes.products.find(p => p.productId === 'amz-no-price');
    if (caseItem) {
      assert.equal(caseItem.price, null);
      assert.equal(caseItem.brand, null);
    }
    assert.ok(iphoneRes.products[0].price > 0, 'first matched product should have real price');
  });

  it('supports multi-word filtering and grocery category route', () => {
    const res = buildPredictiveSuggestions('nike running', SAMPLE_CATALOG, {
      platforms: SAMPLE_PLATFORMS
    });
    assert.equal(res.products.length, 1);
    assert.equal(res.products[0].productId, 'myn-nike-pegasus');

    const grocRes = buildPredictiveSuggestions('grocery', SAMPLE_CATALOG, {
      platforms: SAMPLE_PLATFORMS
    });
    const grocCat = grocRes.categories.find(c => c.route === '#/grocery');
    assert.ok(grocCat, 'grocery category should route to #/grocery');
    assert.ok(PREDICTIVE_CATEGORIES.some(c => c.route === '#/grocery'));
  });

  it('handles unmatched queries cleanly without fabricating products', () => {
    const res = buildPredictiveSuggestions('zzzznonexistentproduct', SAMPLE_CATALOG, {
      platforms: SAMPLE_PLATFORMS
    });
    assert.equal(res.products.length, 0);
    assert.equal(res.brands.length, 0);
    assert.equal(res.stores.length, 0);
    assert.equal(res.categories.length, 0);
    assert.deepEqual(res.suggestions, []);
  });
});
