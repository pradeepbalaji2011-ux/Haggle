import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {
  decodeHtmlEntities,
  isValidProductImageUrl,
  normalizeCatalogEntry
} from '../server/catalog.js';
import {
  JWT_SECRET,
  signSessionToken,
  verifySessionToken,
  revokeToken,
  isTokenRevoked
} from '../server/auth.js';
import { classifyProductCategory } from '../server/category.js';
import { buildRobotsTxt, buildSitemapXml, resolveSiteOrigin } from '../server/seo.js';
import {
  decodeEntities as clientDecodeEntities,
  isValidProductImageUrl as clientIsValidProductImageUrl,
  proxyImg
} from '../public/js/img.js';
import { deduplicateProducts } from '../server/dedupe.js';
import { extractModifiers } from '../server/relevance.js';

describe('Catalog HTML entity decoding & product image filtering', () => {
  it('decodes named, numeric, hex, and double-encoded HTML entities safely', () => {
    assert.equal(decodeHtmlEntities('Fast &amp; Smooth'), 'Fast & Smooth');
    assert.equal(decodeHtmlEntities('6.74&quot; PLS LCD Display'), '6.74" PLS LCD Display');
    assert.equal(decodeHtmlEntities('Men&#39;s &#x27;Pro&#x27; Shoes'), "Men's 'Pro' Shoes");
    assert.equal(decodeHtmlEntities('Audio &amp;quot;Pro&amp;quot;'), 'Audio "Pro"');
    assert.equal(clientDecodeEntities('Fast &amp; Smooth 6.56&quot;'), 'Fast & Smooth 6.56"');
  });

  it('rejects non-product SVGs, star icons, arrows, and placeholder URLs', () => {
    const badUrls = [
      'https://www.tatacliq.com/src/general/components/img/green-filled-star.svg',
      'https://www.tatacliq.com/src/general/components/img/orange-filled-star.svg',
      'https://www.tatacliq.com/src/pdp/components/img/left-arrow-with-border.svg',
      'https://via.placeholder.com/400?text=Product',
      'https://example.com/assets/icons/cart.png',
      'https://example.com/no-image.jpg',
      'javascript:alert(1)',
      ''
    ];
    for (const u of badUrls) {
      assert.equal(isValidProductImageUrl(u), false, `server should reject ${u}`);
      assert.equal(clientIsValidProductImageUrl(u), false, `client should reject ${u}`);
      assert.equal(proxyImg(u), '', `proxyImg should return empty for ${u}`);
    }
  });

  it('preserves real product images including Flipkart/Shopsy enriched-transparent PNGs', () => {
    const goodUrls = [
      'https://rukminim2.flixcart.com/image/612/612/xif0q/headphone/a/b/c/-enriched-transparent-2-original-imah123.png?q=70',
      'https://m.media-amazon.com/images/I/71xyz12345L._SL1500_.jpg',
      'https://assets.myntassets.com/dpr_2,q_60,w_210/assets/images/12345/shoe.jpg',
      'https://img.tatacliq.com/images/i18/437Wx649H/MP000000012345_437Wx649H_20240101.jpeg'
    ];
    for (const u of goodUrls) {
      assert.equal(isValidProductImageUrl(u), true, `server should accept ${u}`);
      assert.equal(clientIsValidProductImageUrl(u), true, `client should accept ${u}`);
      assert.ok(proxyImg(u).startsWith('/api/img?u='), `proxyImg should proxy ${u}`);
    }
  });

  it('normalizes catalog entries by decoding entities and clearing invalid star SVGs', () => {
    const entry = normalizeCatalogEntry({
      id: 'tc-test-1',
      name: 'Samsung Galaxy F70e 5G (6.74&quot; Display &amp; Fast Charging)',
      brand: 'Samsung',
      price: 12999,
      platformId: 'tatacliq',
      store: 'Tata CLiQ',
      buyUrl: 'https://www.tatacliq.com/samsung-galaxy-f70e/p-mp00000012345',
      image: 'https://www.tatacliq.com/src/general/components/img/green-filled-star.svg'
    }, 'test');

    assert.ok(entry);
    assert.equal(entry.name, 'Samsung Galaxy F70e 5G (6.74" Display & Fast Charging)');
    assert.equal(entry.image, null);
  });
});

describe('Auth JWT revocation & HS256 enforcement', () => {
  it('signs tokens with HS256 and jti, verifies before logout, rejects after revocation', () => {
    const token = signSessionToken({ id: 'u_test_1', email: 'test@example.com', tokenVersion: 0 });
    const decoded = verifySessionToken(token);
    assert.ok(decoded);
    assert.equal(decoded.id, 'u_test_1');
    assert.equal(typeof decoded.jti, 'string');
    assert.equal(isTokenRevoked(decoded.jti), false);

    const revoked = revokeToken(token);
    assert.equal(revoked, true);
    assert.equal(isTokenRevoked(decoded.jti), true);
    assert.equal(verifySessionToken(token), null);
  });

  it('rejects tokens signed with non-HS256 algorithms', () => {
    const hs512Token = jwt.sign({ id: 'u_bad', email: 'bad@example.com', tv: 0 }, JWT_SECRET, { algorithm: 'HS512', expiresIn: '1h' });
    assert.equal(verifySessionToken(hs512Token), null);
  });
});

describe('Category classification edge cases', () => {
  it('classifies DuoPods under audio and laptop sleeves under bags_travel', () => {
    assert.equal(classifyProductCategory({ name: 'Mivi DuoPods Echo TWS Earbuds', brand: 'Mivi' }), 'audio');
    assert.equal(classifyProductCategory({ name: 'GRIPP Cello Laptop Sleeve Case 14 Inch', brand: 'GRIPP' }), 'bags_travel');
    assert.equal(classifyProductCategory({ name: 'GRIPP New Macbook Sleek Protection Cover', brand: 'GRIPP' }), 'bags_travel');
  });
});

describe('SEO robots.txt & sitemap.xml builders', () => {
  it('generates valid robots.txt and sitemap.xml containing core routes and platform pages', () => {
    const resolved = resolveSiteOrigin({ protocol: 'https', get: () => 'haggle.example.in' });
    assert.match(resolved, /^https?:\/\//);

    const origin = 'https://haggle.example.in';
    const robots = buildRobotsTxt(origin);
    assert.match(robots, /User-agent:\s*\*/i);
    assert.match(robots, /Sitemap:\s*https:\/\/haggle\.example\.in\/sitemap\.xml/i);
    assert.match(robots, /Disallow:\s*\/api\//i);

    const sitemap = buildSitemapXml(origin, [{ id: 'amazon' }, { id: 'flipkart' }]);
    assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"[^>]*>/);
    assert.match(sitemap, /https:\/\/haggle\.example\.in\/deals/);
    assert.match(sitemap, /https:\/\/haggle\.example\.in\/platform\/amazon/);
  });
});

describe('Deduplication & relevance regex safety', () => {
  it('handles brands with regex metacharacters and malformed entries without throwing', () => {
    const items = [
      { id: '1', name: 'Test Phone (Blue)', brand: '(test', price: 9999, store: 'Flipkart', platformId: 'flipkart' },
      { id: '2', name: 'Test Shoes', brand: 'test[1', price: 1999, store: 'Myntra', platformId: 'myntra' },
      { id: '3', name: 'Test Earbuds', brand: '+plus', price: 1299, store: 'Amazon India', platformId: 'amazon' },
      { id: '4', name: 'Test Serum', brand: '*star', price: 499, store: 'Nykaa', platformId: 'nykaa' },
      { id: '5', name: 'Test Watch', brand: 'a{2,1}', price: 2499, store: 'AJIO', platformId: 'ajio' },
      { id: '6', name: 'Ai+ Nova 5G', brand: 'Ai+', price: 11999, store: 'Shopsy', platformId: 'shopsy', stores: [null, { store: 'Shopsy', platformId: 'shopsy', price: 11999 }] },
      null,
      'bad-row'
    ];
    const result = deduplicateProducts(items);
    assert.equal(result.length, 6);
    assert.ok(Array.isArray(extractModifiers('Apple iPhone 16 Pro Max')));
  });
});

