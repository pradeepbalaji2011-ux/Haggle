import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeFlipkartAffiliateItem,
  searchFlipkartAffiliate,
  getFlipkartAffiliateStatus,
  resetFlipkartAffiliateForTests
} from '../server/providers/flipkart-affiliate.js';
import {
  normalizeAmazonCreatorsItem,
  searchAmazonCreators,
  getAmazonCreatorsStatus,
  resetAmazonCreatorsForTests
} from '../server/providers/amazon-creators.js';
import { searchShopping as hybridSearchShopping } from '../server/providers/hybrid.js';

describe('Official Flipkart Affiliate & Amazon Creators APIs', () => {
  it('normalizeFlipkartAffiliateItem parses official INR price, HTTPS image, and rejects untrusted URLs', () => {
    const item = normalizeFlipkartAffiliateItem({
      productBaseInfoV1: {
        productId: 'MOB123456',
        title: 'Apple iPhone 16 128GB Black',
        productBrand: 'Apple',
        imageUrls: {
          '200x200': 'http://img.fkcdn.com/200.jpg',
          '800x800': 'http://img.fkcdn.com/800.jpg'
        },
        maximumRetailPrice: { amount: 79900, currency: 'INR' },
        flipkartSellingPrice: { amount: 72999, currency: 'INR' },
        flipkartSpecialPrice: { amount: 69999, currency: 'INR' },
        productUrl: 'https://dl.flipkart.com/dl/apple-iphone-16/p/itm123?affid=haggle',
        inStock: true,
        isAvailable: true
      },
      productShippingInfoV1: {
        sellerAverageRating: 4.6,
        sellerNoOfRatings: 3400,
        estimatedDeliveryTime: '2-3 days'
      }
    });

    assert.ok(item);
    assert.equal(item.platformId, 'flipkart');
    assert.equal(item.price, 69999);
    assert.equal(item.mrp, 79900);
    assert.equal(item.image, 'https://img.fkcdn.com/800.jpg');
    assert.equal(item.rating, 4.6);
    assert.equal(item.sourceApi, 'flipkart-affiliate');

    // Reject spoofed lookalike domain
    const bad = normalizeFlipkartAffiliateItem({
      productBaseInfoV1: {
        productId: 'BAD1',
        title: 'Spoof Phone',
        flipkartSellingPrice: { amount: 1000, currency: 'INR' },
        productUrl: 'https://evilflipkart.com/item'
      }
    });
    assert.equal(bad, null);
  });

  it('searchFlipkartAffiliate sends official headers, caches responses, and cools down on 401/429', async () => {
    const prevId = process.env.FLIPKART_AFFILIATE_ID;
    const prevTok = process.env.FLIPKART_AFFILIATE_TOKEN;
    const origFetch = globalThis.fetch;
    let calls = 0;
    let seenHeaders = null;

    try {
      process.env.FLIPKART_AFFILIATE_ID = 'fk_test_id';
      process.env.FLIPKART_AFFILIATE_TOKEN = 'fk_test_token';
      resetFlipkartAffiliateForTests();

      globalThis.fetch = async (_url, opts) => {
        calls++;
        seenHeaders = opts?.headers || {};
        return new Response(JSON.stringify({
          productInfoList: [{
            productBaseInfoV1: {
              productId: 'MOB999',
              title: 'Samsung Galaxy S25 256GB',
              productBrand: 'Samsung',
              flipkartSpecialPrice: { amount: 74999, currency: 'INR' },
              productUrl: 'https://www.flipkart.com/samsung-s25/p/itm999?affid=fk_test_id'
            }
          }]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };

      const r1 = await searchFlipkartAffiliate('samsung s25');
      const r2 = await searchFlipkartAffiliate('samsung s25');
      assert.equal(r1.products.length, 1);
      assert.equal(r2.products.length, 1);
      assert.equal(calls, 1, 'Repeated query should hit cache');
      assert.equal(seenHeaders['Fk-Affiliate-Id'], 'fk_test_id');
      assert.equal(seenHeaders['Fk-Affiliate-Token'], 'fk_test_token');

      resetFlipkartAffiliateForTests();
      globalThis.fetch = async () => new Response('Unauthorized', { status: 401 });
      const fail = await searchFlipkartAffiliate('sony xm5');
      assert.equal(fail.products.length, 0);
      assert.equal(getFlipkartAffiliateStatus().cooldownActive, true);
    } finally {
      globalThis.fetch = origFetch;
      resetFlipkartAffiliateForTests();
      if (prevId === undefined) delete process.env.FLIPKART_AFFILIATE_ID;
      else process.env.FLIPKART_AFFILIATE_ID = prevId;
      if (prevTok === undefined) delete process.env.FLIPKART_AFFILIATE_TOKEN;
      else process.env.FLIPKART_AFFILIATE_TOKEN = prevTok;
    }
  });

  it('normalizeAmazonCreatorsItem parses offersV2 and rejects untrusted domains', () => {
    const item = normalizeAmazonCreatorsItem({
      asin: 'B09XS7JWHH',
      detailPageURL: 'https://www.amazon.in/dp/B09XS7JWHH?tag=haggledeals-21',
      itemInfo: {
        title: { displayValue: 'Sony WH-1000XM5 Wireless Headphones' },
        byLineInfo: { brand: { displayValue: 'Sony' } }
      },
      images: {
        primary: { large: { url: 'https://m.media-amazon.com/images/I/sony.jpg' } }
      },
      offersV2: {
        listings: [{
          price: { money: { amount: 29990, currency: 'INR' } },
          availability: { type: 'IN_STOCK' }
        }]
      }
    });

    assert.ok(item);
    assert.equal(item.platformId, 'amazon');
    assert.equal(item.price, 29990);
    assert.equal(item.brand, 'Sony');
    assert.equal(item.inStock, true);
    assert.equal(item.sourceApi, 'amazon-creators');

    const bad = normalizeAmazonCreatorsItem({
      asin: 'BAD',
      detailPageURL: 'https://evilamazon.in/dp/BAD',
      itemInfo: { title: { displayValue: 'Fake Item' } },
      offersV2: { listings: [{ price: { money: { amount: 999 } } }] }
    });
    assert.equal(bad, null);
  });

  it('searchAmazonCreators fetches OAuth token once, targets www.amazon.in, caches results, and cools down on 403', async () => {
    const prevId = process.env.AMAZON_CREATORS_CREDENTIAL_ID;
    const prevSec = process.env.AMAZON_CREATORS_CREDENTIAL_SECRET;
    const prevTag = process.env.AMAZON_AFFILIATE_TAG;
    const origFetch = globalThis.fetch;
    let tokenCalls = 0;
    let apiCalls = 0;
    let seenMarketplace = null;
    let seenScope = null;

    try {
      process.env.AMAZON_CREATORS_CREDENTIAL_ID = 'amz_cred_id';
      process.env.AMAZON_CREATORS_CREDENTIAL_SECRET = 'amz_cred_secret';
      process.env.AMAZON_AFFILIATE_TAG = 'haggledeals-21';
      resetAmazonCreatorsForTests();

      globalThis.fetch = async (url, opts) => {
        const u = String(url);
        if (u.includes('/auth/o2/token')) {
          tokenCalls++;
          seenScope = new URLSearchParams(opts?.body || '').get('scope');
          return new Response(JSON.stringify({ access_token: 'tok_abc', expires_in: 3600 }), { status: 200 });
        }
        apiCalls++;
        seenMarketplace = opts?.headers?.['x-marketplace'];
        return new Response(JSON.stringify({
          searchResult: {
            items: [{
              asin: 'B0TEST1234',
              detailPageURL: 'https://www.amazon.in/dp/B0TEST1234?tag=haggledeals-21',
              itemInfo: { title: { displayValue: 'Apple MacBook Air M3' } },
              offersV2: { listings: [{ price: { money: { amount: 99990 } } }] }
            }]
          }
        }), { status: 200 });
      };

      const r1 = await searchAmazonCreators('macbook air m3');
      const r2 = await searchAmazonCreators('macbook air m3');
      assert.equal(r1.products.length, 1);
      assert.equal(r2.products.length, 1);
      assert.equal(tokenCalls, 1);
      assert.equal(apiCalls, 1);
      assert.equal(seenScope, 'creatorsapi::default');
      assert.equal(seenMarketplace, 'www.amazon.in');

      resetAmazonCreatorsForTests();
      globalThis.fetch = async () => new Response('Forbidden', { status: 403 });
      const fail = await searchAmazonCreators('iphone 16');
      assert.equal(fail.products.length, 0);
      assert.equal(getAmazonCreatorsStatus().cooldownActive, true);
    } finally {
      globalThis.fetch = origFetch;
      resetAmazonCreatorsForTests();
      if (prevId === undefined) delete process.env.AMAZON_CREATORS_CREDENTIAL_ID;
      else process.env.AMAZON_CREATORS_CREDENTIAL_ID = prevId;
      if (prevSec === undefined) delete process.env.AMAZON_CREATORS_CREDENTIAL_SECRET;
      else process.env.AMAZON_CREATORS_CREDENTIAL_SECRET = prevSec;
      if (prevTag === undefined) delete process.env.AMAZON_AFFILIATE_TAG;
      else process.env.AMAZON_AFFILIATE_TAG = prevTag;
    }
  });

  it('hybrid search merges official Flipkart/Amazon offers ahead of paid search results', async () => {
    const prevSerper = process.env.SERPER_API_KEY;
    try {
      process.env.SERPER_API_KEY = 'test_serper_for_merge';
      const out = await hybridSearchShopping('iphone 16', {
        flipkartAffiliateSearch: async () => ({
          products: [{ name: 'Apple iPhone 16 128GB', price: 69999, platformId: 'flipkart', store: 'Flipkart', sourceApi: 'flipkart-affiliate' }]
        }),
        amazonCreatorsSearch: async () => ({
          products: [{ name: 'Apple iPhone 16 128GB', price: 70499, platformId: 'amazon', store: 'Amazon India', sourceApi: 'amazon-creators' }]
        }),
        serperSearch: async () => ({
          products: [{ name: 'Apple iPhone 16 128GB', price: 71999, platformId: 'jiomart', store: 'JioMart' }]
        }),
        htmlSearch: async () => ({ products: [] })
      });

      assert.equal(out.officialAffiliateCount, 2);
      assert.equal(out.products.length, 3);
      assert.equal(out.products[0].sourceApi, 'flipkart-affiliate');
      assert.equal(out.products[1].sourceApi, 'amazon-creators');
    } finally {
      if (prevSerper === undefined) delete process.env.SERPER_API_KEY;
      else process.env.SERPER_API_KEY = prevSerper;
    }
  });
});
