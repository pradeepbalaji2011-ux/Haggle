import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_SCHEDULER_INTERVAL_MS,
  isPriceSchedulerEnabled,
  resolveSchedulerIntervalMs,
  getPriceSchedulerStatus,
  startPriceScheduler
} from '../server/chatbot/scheduler.js';
import {
  NON_WORKING_DIRECT_SCRAPERS,
  scrapeNykaa,
  scrapeMeesho,
  scrapeTataCLiQ
} from '../server/providers/html-scraper.js';
import {
  SERP_FIRST_PLATFORMS,
  searchShopping,
  searchPlatformProducts,
  resetSerpCooldownForTests
} from '../server/providers/hybrid.js';
import {
  isDirectRedirectSafeCdn,
  getImageProxyMode
} from '../server/routes/images.js';
import { getPriceHistoryPersistenceStatus } from '../server/db.js';

describe('Bandwidth & Platform Coverage Optimizations', () => {
  it('scheduler is disabled by default with a 12h default and 1h minimum floor', () => {
    const prevEnabled = process.env.ENABLE_PRICE_SCHEDULER;
    const prevInterval = process.env.PRICE_SCHEDULER_INTERVAL_MS;
    try {
      delete process.env.ENABLE_PRICE_SCHEDULER;
      delete process.env.PRICE_SCHEDULER_INTERVAL_MS;

      assert.equal(isPriceSchedulerEnabled(), false);
      assert.equal(DEFAULT_SCHEDULER_INTERVAL_MS, 12 * 60 * 60 * 1000);
      assert.equal(resolveSchedulerIntervalMs(), 12 * 60 * 60 * 1000);
      // Enforces 1h minimum even if someone configures 5 minutes
      assert.equal(resolveSchedulerIntervalMs(5 * 60 * 1000), 60 * 60 * 1000);
      assert.equal(getPriceSchedulerStatus().enabled, false);
      assert.equal(startPriceScheduler(), null);
    } finally {
      if (prevEnabled === undefined) delete process.env.ENABLE_PRICE_SCHEDULER;
      else process.env.ENABLE_PRICE_SCHEDULER = prevEnabled;
      if (prevInterval === undefined) delete process.env.PRICE_SCHEDULER_INTERVAL_MS;
      else process.env.PRICE_SCHEDULER_INTERVAL_MS = prevInterval;
    }
  });

  it('dead stub scrapers (nykaa, meesho, tatacliq) return empty arrays immediately', async () => {
    assert.ok(NON_WORKING_DIRECT_SCRAPERS.has('nykaa'));
    assert.ok(NON_WORKING_DIRECT_SCRAPERS.has('meesho'));
    assert.ok(NON_WORKING_DIRECT_SCRAPERS.has('tatacliq'));

    const origFetch = globalThis.fetch;
    let fetched = 0;
    globalThis.fetch = async () => {
      fetched++;
      throw new Error('Stub scrapers must not initiate network requests');
    };
    try {
      assert.deepEqual(await scrapeNykaa('lipstick'), []);
      assert.deepEqual(await scrapeMeesho('kurta'), []);
      assert.deepEqual(await scrapeTataCLiQ('headphones'), []);
      assert.equal(fetched, 0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('hybrid searchPlatformProducts routes SerpApi-first platforms directly to SerpApi without calling stub scrapers', async () => {
    const prevKey = process.env.SERPAPI_KEY;
    try {
      process.env.SERPAPI_KEY = 'test_key_for_platform_routing_12345';
      resetSerpCooldownForTests();

      for (const pid of ['nykaa', 'meesho', 'jiomart', 'snapdeal', 'tatacliq']) {
        assert.ok(SERP_FIRST_PLATFORMS.has(pid), `${pid} should be marked SerpApi-first`);
      }

      let liveCalled = false;
      const result = await searchPlatformProducts('nykaa', 'lipstick', {
        serpByPlatform: async () => ({
          products: [
            {
              name: 'Maybelline Matte Lipstick',
              price: 499,
              store: 'Nykaa',
              platformId: 'nykaa',
              buyUrl: 'https://www.nykaa.com/maybelline-matte-lipstick/p/12345'
            }
          ]
        }),
        liveScraper: async () => {
          liveCalled = true;
          return [];
        }
      });

      assert.equal(liveCalled, false, 'Dead direct scraper should never be called for Nykaa when SerpApi is active');
      assert.equal(result.activeProvider, 'serpapi');
      assert.equal(result.products.length, 1);
      assert.equal(result.products[0].platformId, 'nykaa');
    } finally {
      resetSerpCooldownForTests();
      if (prevKey === undefined) delete process.env.SERPAPI_KEY;
      else process.env.SERPAPI_KEY = prevKey;
    }
  });

  it('hybrid searchShopping skips redundant HTML scrapes when SerpApi already covers 5+ Top 12 platforms', async () => {
    const prevKey = process.env.SERPAPI_KEY;
    try {
      process.env.SERPAPI_KEY = 'test_key_for_skip_scrape_12345';
      resetSerpCooldownForTests();

      const res = await searchShopping('iphone 16', {
        serpSearch: async () => ({
          products: [
            { name: 'Apple iPhone 16 128GB', price: 72999, platformId: 'amazon', store: 'Amazon India' },
            { name: 'Apple iPhone 16 128GB', price: 72499, platformId: 'flipkart', store: 'Flipkart' },
            { name: 'Apple iPhone 16 128GB', price: 73499, platformId: 'jiomart', store: 'JioMart' },
            { name: 'Apple iPhone 16 128GB', price: 73999, platformId: 'tatacliq', store: 'Tata CLiQ' },
            { name: 'Apple iPhone 16 128GB', price: 73299, platformId: 'shopsy', store: 'Shopsy' }
          ]
        }),
        htmlSearch: async () => {
          throw new Error('Should not scrape HTML when SerpApi covers 5+ platforms');
        }
      });

      assert.equal(res.activeProvider, 'serpapi');
      assert.equal(res.products.length, 5);
    } finally {
      resetSerpCooldownForTests();
      if (prevKey === undefined) delete process.env.SERPAPI_KEY;
      else process.env.SERPAPI_KEY = prevKey;
    }
  });

  it('image proxy redirect allowlist permits trusted retailer/Google CDNs and blocks spoofed/internal hosts', () => {
    const prevMode = process.env.IMAGE_PROXY_MODE;
    try {
      delete process.env.IMAGE_PROXY_MODE;
      assert.equal(getImageProxyMode(), 'redirect');
      process.env.IMAGE_PROXY_MODE = 'proxy';
      assert.equal(getImageProxyMode(), 'proxy');
    } finally {
      if (prevMode === undefined) delete process.env.IMAGE_PROXY_MODE;
      else process.env.IMAGE_PROXY_MODE = prevMode;
    }

    assert.equal(isDirectRedirectSafeCdn('m.media-amazon.com'), true);
    assert.equal(isDirectRedirectSafeCdn('rukminim2.flixcart.com'), true);
    assert.equal(isDirectRedirectSafeCdn('assets.myntassets.com'), true);
    assert.equal(isDirectRedirectSafeCdn('assets.ajio.com'), true);
    assert.equal(isDirectRedirectSafeCdn('cdn.fcglcdn.com'), true);
    assert.equal(isDirectRedirectSafeCdn('5.imimg.com'), true);
    assert.equal(isDirectRedirectSafeCdn('images-static.nykaa.com'), true);
    assert.equal(isDirectRedirectSafeCdn('images.meesho.com'), true);
    assert.equal(isDirectRedirectSafeCdn('img.tatacliq.com'), true);
    assert.equal(isDirectRedirectSafeCdn('encrypted-tbn0.gstatic.com'), true);

    assert.equal(isDirectRedirectSafeCdn('evil-flixcart.com'), false);
    assert.equal(isDirectRedirectSafeCdn('media-amazon.com.attacker.test'), false);
    assert.equal(isDirectRedirectSafeCdn('127.0.0.1'), false);
    assert.equal(isDirectRedirectSafeCdn('169.254.169.254'), false);
    assert.equal(isDirectRedirectSafeCdn('localhost'), false);
    assert.equal(isDirectRedirectSafeCdn('example.com'), false);
  });

  it('db persistence status accurately reports mode and maxCapacity', () => {
    const status = getPriceHistoryPersistenceStatus();
    assert.equal(typeof status.remoteConfigured, 'boolean');
    assert.ok(status.mode === 'remote-redis' || status.mode === 'local-file');
    assert.ok(status.maxCapacity >= 1000);
  });
});
