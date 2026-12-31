/**
 * tests/links.test.js
 *
 * Automated tests for server/links.js, server/platforms.js, and server/affiliate.js.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { validateAndCleanBuyUrl, unwrapTrackingUrl, isExactProductPath } from '../server/links.js';
import { matchPlatform, TOP_PLATFORMS, TOTAL_PLATFORMS } from '../server/platforms.js';

test('Platforms: Exactly 19 platforms configured including newly added Indian retailers', () => {
  assert.equal(TOP_PLATFORMS.length, 19);
  assert.equal(TOTAL_PLATFORMS, 19);
  const ids = new Set(TOP_PLATFORMS.map(p => p.id));
  for (const id of ['vijaysales', 'bigbasket', 'vivo', 'snapmint', 'paiinternational', 'poorvika', 'sangeetha']) {
    assert.ok(ids.has(id), `Expected platform ${id} to be registered`);
  }
});

test('Links: Valid Amazon India product page passes validation and receives affiliate tag', () => {
  process.env.AMAZON_AFFILIATE_TAG = 'haggle-test';
  const url = 'https://www.amazon.in/Apple-iPhone-16-128-GB/dp/B0DGJ9B5DX';
  const result = validateAndCleanBuyUrl(url, 'Amazon India');

  assert.equal(result.valid, true);
  assert.equal(result.platform.id, 'amazon');
  assert.ok(result.cleanUrl.includes('amazon.in'));
  assert.ok(result.cleanUrl.includes('tag=haggle-test'), 'Affiliate tag must be present when env var is set');
  delete process.env.AMAZON_AFFILIATE_TAG;
});

test('Links: Valid Flipkart product page passes validation', () => {
  const url = 'https://www.flipkart.com/apple-iphone-16-black-128-gb/p/itm123456789?pid=MOB12345';
  const result = validateAndCleanBuyUrl(url, 'Flipkart');

  assert.equal(result.valid, true);
  assert.equal(result.platform.id, 'flipkart');
  assert.ok(result.cleanUrl.includes('flipkart.com'));
});

test('Links: Bare homepages are rejected and dropped', () => {
  const amazonHome = validateAndCleanBuyUrl('https://www.amazon.in/', 'Amazon India');
  assert.equal(amazonHome.valid, false, 'Bare Amazon homepage must be rejected');

  const flipkartHome = validateAndCleanBuyUrl('https://www.flipkart.com', 'Flipkart');
  assert.equal(flipkartHome.valid, false, 'Bare Flipkart homepage must be rejected');
});

test('Links: Bare search URLs are rejected and dropped', () => {
  const amazonSearch = validateAndCleanBuyUrl('https://www.amazon.in/s?k=iphone+16', 'Amazon India');
  assert.equal(amazonSearch.valid, false, 'Amazon search URL must be rejected');

  const flipkartSearch = validateAndCleanBuyUrl('https://www.flipkart.com/search?q=iphone+16', 'Flipkart');
  assert.equal(flipkartSearch.valid, false, 'Flipkart search URL must be rejected');
});

test('Links: Non-approved stores outside approved platforms are rejected', () => {
  const foreignStore = validateAndCleanBuyUrl('https://www.ebay.com/itm/123456', 'eBay');
  assert.equal(foreignStore.valid, false, 'eBay is not in approved Indian platforms');
});

test('Links: Google redirects are unwrapped to destination retailer URL', () => {
  const redirect = 'https://www.google.com/url?url=https://www.amazon.in/dp/B0DGJ9B5DX&rct=j&q=&esrc=s';
  const unwrapped = unwrapTrackingUrl(redirect);
  assert.ok(unwrapped.startsWith('https://www.amazon.in/dp/B0DGJ9B5DX'));

  const result = validateAndCleanBuyUrl(redirect, 'Amazon India');
  assert.equal(result.valid, true);
  assert.ok(result.cleanUrl.includes('amazon.in/dp/B0DGJ9B5DX'));
});

test('Links: All 7 new Indian retailers accept valid product URLs and reject bare home/search URLs', () => {
  const validCases = [
    ['https://www.vijaysales.com/p/228140/vivo-v40-5g-256gb', 'Vijay Sales', 'vijaysales'],
    ['https://www.bigbasket.com/pd/40328910/apple-iphone-16-128gb/', 'BigBasket', 'bigbasket'],
    ['https://shop.vivo.com/in/product/10275', 'Vivo', 'vivo'],
    ['https://snapmint.com/p/vivo-v40-5g-256gb', 'Snapmint', 'snapmint'],
    ['https://www.paiinternational.in/products/vivo-v40-5g-8gb-256gb', 'Pai International', 'paiinternational'],
    ['https://www.poorvika.com/vivo-v40-5g-titanium-grey-8gb-256gb/p', 'Poorvika Mobiles', 'poorvika'],
    ['https://www.sangeethamobiles.com/product-details/vivo-v40-5g/12345', 'Sangeetha Mobiles', 'sangeetha']
  ];
  for (const [url, store, expectedId] of validCases) {
    const res = validateAndCleanBuyUrl(url, store);
    assert.equal(res.valid, true, `Expected valid product URL for ${expectedId}: ${url}`);
    assert.equal(res.platform.id, expectedId);
  }

  const invalidCases = [
    ['https://www.vijaysales.com/', 'Vijay Sales'],
    ['https://www.vijaysales.com/search/vivo', 'Vijay Sales'],
    ['https://www.bigbasket.com/', 'BigBasket'],
    ['https://www.bigbasket.com/ps/?q=vivo', 'BigBasket'],
    ['https://shop.vivo.com/in/search?keyword=v40', 'Vivo'],
    ['https://snapmint.com/', 'Snapmint'],
    ['https://snapmint.com/search?q=vivo', 'Snapmint'],
    ['https://www.paiinternational.in/', 'Pai International'],
    ['https://www.paiinternational.in/search?q=vivo', 'Pai International'],
    ['https://www.poorvika.com/', 'Poorvika Mobiles'],
    ['https://www.poorvika.com/search?q=vivo', 'Poorvika Mobiles'],
    ['https://www.sangeethamobiles.com/', 'Sangeetha Mobiles'],
    ['https://www.sangeethamobiles.com/search?q=vivo', 'Sangeetha Mobiles']
  ];
  for (const [url, store] of invalidCases) {
    const res = validateAndCleanBuyUrl(url, store);
    assert.equal(res.valid, false, `Expected invalid homepage/search URL to be rejected: ${url}`);
  }
});

test('Platforms: Pai International alias does not falsely match unrelated words like paint or repair', () => {
  assert.equal(matchPlatform('https://www.asianpaints.com/product/wall-paint', 'Asian Paints'), null);
  assert.equal(matchPlatform('https://www.repairshop.in/phone/fix', 'Phone Repair'), null);
  assert.equal(matchPlatform('https://www.paiinternational.in/products/tv', 'Pai International')?.id, 'paiinternational');
});
