import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSiteOrigin, buildRobotsTxt, buildSitemapXml, isAlternateHostRequest, getSeoRouteMeta, buildInitialRouteHtml, injectSeoHead } from '../server/seo.js';

test('resolveSiteOrigin prefers SITE_URL / APP_URL and blocks malformed hosts', () => {
  assert.equal(
    resolveSiteOrigin({ headers: { host: 'evil.example\r\nX-Injected: 1' } }, { SITE_URL: 'https://haggle.in/' }),
    'https://haggle.in'
  );
  assert.equal(
    resolveSiteOrigin({ headers: { 'x-forwarded-proto': 'https', host: 'haggle-2mki.onrender.com' } }, {}),
    'https://haggle-2mki.onrender.com'
  );
  assert.equal(
    resolveSiteOrigin({ headers: { host: 'bad host/path' } }, {}),
    'http://localhost:3000'
  );
});

test('buildRobotsTxt disallows private routes and links sitemap', () => {
  const txt = buildRobotsTxt('https://haggle.in');
  assert.match(txt, /User-agent:\s*\*/);
  assert.match(txt, /Allow:\s*\/api\/products\/deals/);
  assert.match(txt, /Allow:\s*\/api\/featured/);
  assert.match(txt, /Allow:\s*\/api\/img\b/);
  assert.match(txt, /Disallow:\s*\/api\//);
  assert.match(txt, /Disallow:\s*\/data\//);
  assert.match(txt, /Disallow:\s*\/forgot-password\.html/);
  assert.match(txt, /Sitemap:\s*https:\/\/haggle\.in\/sitemap\.xml/);
});

test('buildSitemapXml emits valid XML containing core public routes and platforms only', () => {
  const xml = buildSitemapXml('https://haggle.in', [
    { id: 'amazon' },
    { id: 'flipkart' },
    { id: 'bad/path' }
  ], '2026-12-26');
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/deals<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/extension<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/platform\/amazon<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/platform\/flipkart<\/loc>/);
  assert.ok(!xml.includes('bad/path'));
  assert.ok(!xml.includes('/api/'));
  assert.ok(!xml.includes('forgot-password'));
});

test('isAlternateHostRequest and injectSeoHead consolidate ranking on primary SITE_URL', () => {
  const env = { SITE_URL: 'https://www.haggledeals.in' };
  assert.equal(isAlternateHostRequest({ headers: { host: 'haggle-2mki.onrender.com' } }, env), true);
  assert.equal(isAlternateHostRequest({ headers: { host: 'www.haggledeals.in' } }, env), false);
  assert.equal(isAlternateHostRequest({ headers: { host: 'haggledeals.in' } }, env), false);
  assert.equal(isAlternateHostRequest({ headers: { host: 'haggle-2mki.onrender.com' } }, {}), false);

  const sample = [
    '<meta name="robots" content="index, follow">',
    '<link id="canonicalLink" rel="canonical" href="/">',
    '<meta id="ogUrlMeta" property="og:url" content="/">',
    '<meta property="og:image" content="/images/haggle-logo.jpg?v=2">',
    '<meta name="twitter:image" content="/images/haggle-logo.jpg?v=2">',
    '"urlTemplate": "/#/search/{search_term_string}"'
  ].join('\n');

  const primary = injectSeoHead(sample, {
    origin: 'https://www.haggledeals.in',
    reqPath: '/platform/amazon',
    isAlternateHost: false
  });
  assert.match(primary, /content="index, follow"/);
  assert.match(primary, /rel="canonical" href="https:\/\/www\.haggledeals\.in\/platform\/amazon"/);
  assert.match(primary, /property="og:image" content="https:\/\/www\.haggledeals\.in\/images\/haggle-logo\.jpg\?v=2"/);
  assert.match(primary, /"urlTemplate": "https:\/\/www\.haggledeals\.in\/#\/search\/\{search_term_string\}"/);

  const mirror = injectSeoHead(sample, {
    origin: 'https://www.haggledeals.in',
    reqPath: '/unknown-path?foo=bar',
    isAlternateHost: true
  });
  assert.match(mirror, /content="noindex, follow"/);
  assert.match(mirror, /rel="canonical" href="https:\/\/www\.haggledeals\.in\/"/);
});

test('getSeoRouteMeta and buildInitialRouteHtml emit unique non-empty HTML for /deals and escape product text', () => {
  const dealsMeta = getSeoRouteMeta('/deals');
  assert.match(dealsMeta.title, /Cross-Store Deals/i);
  assert.notEqual(dealsMeta.title, getSeoRouteMeta('/').title);

  const platformMeta = getSeoRouteMeta('/platform/amazon', [{ id: 'amazon', name: 'Amazon India' }]);
  assert.match(platformMeta.title, /Amazon India/i);

  const ssrHtml = buildInitialRouteHtml({
    reqPath: '/deals',
    dealsPayload: {
      allDeals: [{ name: 'iPhone 16 <script>alert(1)</script>', store: 'Flipkart', platformId: 'flipkart', price: 69999 }],
      stats: { multiStoreCount: 12, dropCount: 4, totalProducts: 85 }
    },
    platforms: [{ id: 'flipkart', name: 'Flipkart' }]
  });
  assert.match(ssrHtml, /<h1>Cross-Store Deals &amp; Price Drops<\/h1>/);
  assert.match(ssrHtml, /₹69,999/);
  assert.ok(!ssrHtml.includes('<script>'));

  const doc = injectSeoHead(
    '<html><head><title>Old</title><meta name="description" content="Old"></head><body><main id="app-root" class="app-root" role="main"></main></body></html>',
    {
      origin: 'https://www.haggledeals.in',
      reqPath: '/deals',
      initialContentHtml: ssrHtml,
      initialDataJson: { ok: true, allDeals: [{ name: '</script><script>alert(1)</script>', price: 999 }] }
    }
  );
  assert.match(doc, /<title>Cross-Store Deals &amp; Price Drops \| Haggle<\/title>/);
  assert.match(doc, /<h1>Cross-Store Deals &amp; Price Drops<\/h1>/);
  assert.match(doc, /id="haggleInitialDeals"/);
  assert.ok(!doc.includes('</script><script>'));
});


