import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  normalizeSerperShoppingItem,
  searchShopping as serperSearchShopping,
  clearSerperCacheForTests,
  resetSerperCooldownForTests,
  getSerperStatus
} from '../server/providers/serper.js';
import {
  validateZenRowsTargetUrl,
  fetchVerifiedHtml,
  getZenRowsStatus,
  resetZenRowsCooldownForTests
} from '../server/providers/zenrows.js';
import {
  searchShopping as hybridSearchShopping,
  getHybridProviderStatus,
  resetSerpCooldownForTests
} from '../server/providers/hybrid.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

describe('Serper.dev, ZenRows & Google Cloud Run deployment', () => {
  it('normalizeSerperShoppingItem converts INR shopping entries cleanly', () => {
    const norm = normalizeSerperShoppingItem({
      title: 'Apple iPhone 16 128GB Black',
      source: 'Flipkart',
      link: 'https://www.flipkart.com/apple-iphone-16/p/itm12345',
      price: '₹69,999',
      imageUrl: 'https://rukminim2.flixcart.com/image/iphone16.jpg',
      rating: 4.6,
      ratingCount: 1240,
      delivery: 'Free delivery'
    }, 0);

    assert.ok(norm);
    assert.equal(norm.platformId, 'flipkart');
    assert.equal(norm.price, 69999);
    assert.equal(norm.currency, 'INR');
    assert.equal(norm.brand, 'Apple');
    assert.equal(norm.image, 'https://rukminim2.flixcart.com/image/iphone16.jpg');
    assert.equal(norm.rating, 4.6);
    assert.equal(norm.reviews, 1240);
  });

  it('serper caches repeated requests and activates cooldown on 403/429 quota failures', async () => {
    const prevKey = process.env.SERPER_API_KEY;
    const origFetch = globalThis.fetch;
    let calls = 0;

    try {
      process.env.SERPER_API_KEY = 'test_serper_key_12345';
      clearSerperCacheForTests();
      resetSerperCooldownForTests();

      globalThis.fetch = async () => {
        calls++;
        return new Response(JSON.stringify({
          shopping: [
            {
              title: 'Sony WH-1000XM5 Headphones',
              source: 'Amazon.in',
              link: 'https://www.amazon.in/dp/B09XS7JWHH',
              price: '₹29,990'
            }
          ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };

      const first = await serperSearchShopping('sony xm5', { skipOrganic: true });
      const second = await serperSearchShopping('sony xm5', { skipOrganic: true });
      assert.equal(first.products.length, 1);
      assert.equal(second.products.length, 1);
      assert.equal(calls, 1, 'Repeated Serper query must be served from cache');

      // Quota failure triggers cooldown
      clearSerperCacheForTests();
      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Not enough credits' }), { status: 400 });
      await assert.rejects(() => serperSearchShopping('macbook air m3', { skipOrganic: true }));
      assert.equal(getSerperStatus().cooldownActive, true);
    } finally {
      globalThis.fetch = origFetch;
      clearSerperCacheForTests();
      resetSerperCooldownForTests();
      if (prevKey === undefined) delete process.env.SERPER_API_KEY;
      else process.env.SERPER_API_KEY = prevKey;
    }
  });

  it('hybrid search follows Serper.dev -> SerpApi -> HTML scraper fallback order', async () => {
    const prevSerper = process.env.SERPER_API_KEY;
    const prevSerp = process.env.SERPAPI_KEY;
    try {
      process.env.SERPER_API_KEY = 'test_serper_primary';
      process.env.SERPAPI_KEY = 'test_serpapi_backup';
      resetSerperCooldownForTests();
      resetSerpCooldownForTests();

      assert.equal(getHybridProviderStatus().primaryProvider, 'serper');

      const res1 = await hybridSearchShopping('iphone 16', {
        serperSearch: async () => ({
          products: [{ name: 'Apple iPhone 16', price: 69999, platformId: 'flipkart', store: 'Flipkart' }]
        }),
        serpSearch: async () => { throw new Error('SerpApi must not be called when Serper succeeds'); },
        htmlSearch: async () => { throw new Error('HTML must not be called when Serper succeeds'); }
      });
      assert.equal(res1.activeProvider, 'serper');

      // If Serper fails with 429, hybrid transparently falls back to SerpApi
      const res2 = await hybridSearchShopping('iphone 16', {
        serperSearch: async () => { throw new Error('Serper.dev 429: Not enough credits'); },
        serpSearch: async () => ({
          products: [{ name: 'Apple iPhone 16', price: 70499, platformId: 'amazon', store: 'Amazon India' }]
        }),
        htmlSearch: async () => { throw new Error('HTML must not be called when SerpApi backup succeeds'); }
      });
      assert.equal(res2.activeProvider, 'serpapi');
    } finally {
      resetSerperCooldownForTests();
      resetSerpCooldownForTests();
      if (prevSerper === undefined) delete process.env.SERPER_API_KEY;
      else process.env.SERPER_API_KEY = prevSerper;
      if (prevSerp === undefined) delete process.env.SERPAPI_KEY;
      else process.env.SERPAPI_KEY = prevSerp;
    }
  });

  it('zenrows URL validator allows approved Indian stores and blocks private/internal/unlisted URLs', () => {
    resetZenRowsCooldownForTests();

    assert.equal(validateZenRowsTargetUrl('https://www.amazon.in/dp/B09G9BL5CP').valid, true);
    assert.equal(validateZenRowsTargetUrl('https://www.flipkart.com/iphone/p/itm123').valid, true);
    assert.equal(validateZenRowsTargetUrl('https://www.zeptonow.com/search?query=milk').valid, true);
    assert.equal(validateZenRowsTargetUrl('https://blinkit.com/s/?q=bread').valid, true);
    assert.equal(validateZenRowsTargetUrl('https://www.swiggy.com/instamart/search?query=eggs').valid, true);

    assert.equal(validateZenRowsTargetUrl('http://127.0.0.1/admin').valid, false);
    assert.equal(validateZenRowsTargetUrl('http://localhost:8080/secret').valid, false);
    assert.equal(validateZenRowsTargetUrl('http://169.254.169.254/latest/meta-data/').valid, false);
    assert.equal(validateZenRowsTargetUrl('http://10.0.0.5/internal').valid, false);
    assert.equal(validateZenRowsTargetUrl('http://192.168.1.1/router').valid, false);
    assert.equal(validateZenRowsTargetUrl('https://user:pass@www.amazon.in/dp/B0123').valid, false);
    assert.equal(validateZenRowsTargetUrl('javascript:alert(1)').valid, false);
    assert.equal(validateZenRowsTargetUrl('file:///etc/passwd').valid, false);
    assert.equal(validateZenRowsTargetUrl('https://evil.example.com/steal').valid, false);
  });

  it('zenrows sends credit-safe params, caches responses, and activates cooldown on 402/429', async () => {
    const prevKey = process.env.ZENROWS_API_KEY;
    const prevPrem = process.env.ZENROWS_PREMIUM_PROXY;
    const origFetch = globalThis.fetch;
    const capturedUrls = [];

    try {
      process.env.ZENROWS_API_KEY = 'test_zenrows_key_12345';
      delete process.env.ZENROWS_PREMIUM_PROXY;
      resetZenRowsCooldownForTests();

      globalThis.fetch = async (url) => {
        capturedUrls.push(new URL(String(url)));
        return new Response('<html>ok</html>', { status: 200 });
      };

      const html1 = await fetchVerifiedHtml('https://www.zeptonow.com/search?query=milk', { render: true });
      const html2 = await fetchVerifiedHtml('https://www.zeptonow.com/search?query=milk', { render: true });
      assert.equal(html1, '<html>ok</html>');
      assert.equal(html2, '<html>ok</html>');
      assert.equal(capturedUrls.length, 1, 'Repeated ZenRows URL must be served from cache');
      assert.equal(capturedUrls[0].origin + capturedUrls[0].pathname, 'https://api.zenrows.com/v1/');
      assert.equal(capturedUrls[0].searchParams.get('js_render'), 'true');
      assert.equal(capturedUrls[0].searchParams.get('premium_proxy'), null);
      assert.equal(capturedUrls[0].searchParams.get('proxy_country'), null, 'proxy_country must not be sent without premium_proxy');

      // Explicit premiumProxy adds both premium_proxy and proxy_country=in
      await fetchVerifiedHtml('https://blinkit.com/s/?q=bread', { render: true, premiumProxy: true });
      assert.equal(capturedUrls.length, 2);
      assert.equal(capturedUrls[1].searchParams.get('premium_proxy'), 'true');
      assert.equal(capturedUrls[1].searchParams.get('proxy_country'), 'in');

      // HTTP 402 (credits exhausted) activates cooldown
      resetZenRowsCooldownForTests();
      globalThis.fetch = async () => new Response('Payment required', { status: 402 });
      const failed = await fetchVerifiedHtml('https://www.swiggy.com/instamart/search?query=eggs', { render: true });
      assert.equal(failed, null);
      assert.equal(getZenRowsStatus().cooldownActive, true);
      assert.equal(getZenRowsStatus().cooldownReason, 'http_402');
    } finally {
      globalThis.fetch = origFetch;
      resetZenRowsCooldownForTests();
      if (prevKey === undefined) delete process.env.ZENROWS_API_KEY;
      else process.env.ZENROWS_API_KEY = prevKey;
      if (prevPrem === undefined) delete process.env.ZENROWS_PREMIUM_PROXY;
      else process.env.ZENROWS_PREMIUM_PROXY = prevPrem;
    }
  });

  it('Google Cloud Run deployment files exist and configure PORT=8080', () => {
    const dockerfilePath = path.join(ROOT, 'Dockerfile');
    const dockerignorePath = path.join(ROOT, '.dockerignore');
    const cloudbuildPath = path.join(ROOT, 'cloudbuild.yaml');

    assert.ok(fs.existsSync(dockerfilePath), 'Dockerfile must exist');
    assert.ok(fs.existsSync(dockerignorePath), '.dockerignore must exist');
    assert.ok(fs.existsSync(cloudbuildPath), 'cloudbuild.yaml must exist');

    const df = fs.readFileSync(dockerfilePath, 'utf8');
    assert.ok(df.includes('EXPOSE 8080'));
    assert.ok(df.includes('PORT=8080'));
    assert.ok(df.includes('USER node'));

    const cb = fs.readFileSync(cloudbuildPath, 'utf8');
    assert.ok(cb.includes('asia-south1'));
    assert.ok(cb.includes('--port'));
    assert.ok(cb.includes('8080'));

    const envEx = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
    assert.ok(envEx.includes('SERPER_API_KEY='));
    assert.ok(envEx.includes('ZENROWS_API_KEY='));
    assert.ok(envEx.includes('ZENROWS_PREMIUM_PROXY='));
    assert.ok(!envEx.includes('SCRAPERAPI_KEY='));
  });
});
