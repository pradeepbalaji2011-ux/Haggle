import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSiteOrigin, buildRobotsTxt, buildSitemapXml, isAlternateHostRequest, getSeoRouteMeta, buildInitialRouteHtml, injectSeoHead, buildProductSeoBundle, parseProductPath, slugifySeoText } from '../server/seo.js';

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
  assert.match(txt, /Allow:\s*\/product\//);
  assert.match(txt, /Allow:\s*\/api\/products\/deals/);
  assert.match(txt, /Allow:\s*\/api\/featured/);
  assert.match(txt, /Allow:\s*\/api\/img\b/);
  assert.match(txt, /Disallow:\s*\/api\//);
  assert.match(txt, /Disallow:\s*\/data\//);
  assert.match(txt, /Disallow:\s*\/forgot-password\.html/);
  assert.match(txt, /Sitemap:\s*https:\/\/haggle\.in\/sitemap\.xml/);
});

test('buildSitemapXml emits valid XML containing core public routes, platforms, and products with image tags', () => {
  const xml = buildSitemapXml('https://haggle.in', [
    { id: 'amazon' },
    { id: 'flipkart' },
    { id: 'bad/path' }
  ], '2026-12-26', [
    {
      id: 'amz-B0TEST123',
      name: 'Sony WH-1000XM5 Headphones',
      image: 'https://m.media-amazon.com/images/I/test.jpg',
      lastUpdatedAt: '2026-12-28T10:00:00Z',
      storeCount: 2
    },
    { id: 'bad<id>', name: 'Invalid' }
  ]);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/deals<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/extension<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/platform\/amazon<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/platform\/flipkart<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/product\/amz-B0TEST123<\/loc>/);
  assert.match(xml, /<image:loc>https:\/\/m\.media-amazon\.com\/images\/I\/test\.jpg<\/image:loc>/);
  assert.match(xml, /<image:title>Sony WH-1000XM5 Headphones<\/image:title>/);
  assert.ok(!xml.includes('bad/path'));
  assert.ok(!xml.includes('bad<id>'));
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
      allDeals: [{ id: 'fk-1', name: 'iPhone 16 <script>alert(1)</script>', store: 'Flipkart', platformId: 'flipkart', price: 69999 }],
      stats: { multiStoreCount: 12, dropCount: 4, totalProducts: 85 }
    },
    platforms: [{ id: 'flipkart', name: 'Flipkart' }]
  });
  assert.match(ssrHtml, /<h1>Cross-Store Deals &amp; Price Drops<\/h1>/);
  assert.match(ssrHtml, /₹69,999/);
  assert.match(ssrHtml, /href="\/product\/fk-1"/);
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

test('parseProductPath, buildProductSeoBundle, and product SSR inject maximum verified SEO tags', () => {
  assert.equal(parseProductPath('/product/amz-B0H1BMBX9R'), 'amz-B0H1BMBX9R');
  assert.equal(parseProductPath('/product/amz-B0H1BMBX9R/realme-narzo'), 'amz-B0H1BMBX9R');
  assert.equal(parseProductPath('/platform/amazon'), null);
  assert.equal(slugifySeoText('realme NARZO 80 Lite & Buds'), 'realme-narzo-80-lite-and-buds');

  const product = {
    id: 'amz-B0H1BMBX9R',
    name: 'realme NARZO 80 Lite 4G (Obsidian Black, 4GB+64GB)',
    brand: 'Realme',
    platformId: 'amazon',
    store: 'Amazon India',
    price: 12999,
    image: 'https://m.media-amazon.com/images/I/test.jpg',
    buyUrl: 'https://www.amazon.in/dp/B0H1BMBX9R',
    rating: 4.1,
    reviews: 2622,
    delivery: 'Amazon Prime',
    inStock: true,
    specs: [{ label: 'Battery', value: '6300mAh' }]
  };

  const bundle = buildProductSeoBundle(product, 'https://www.haggledeals.in');
  assert.equal(bundle.canonicalUrl, 'https://www.haggledeals.in/product/amz-B0H1BMBX9R');
  assert.equal(bundle.ogType, 'product');
  assert.match(bundle.title, /₹12,999/);
  assert.match(bundle.keywords, /Realme/i);
  assert.equal(bundle.productMeta.priceAmount, '12999');
  assert.equal(bundle.productMeta.priceCurrency, 'INR');
  assert.equal(bundle.jsonLd['@graph'].length, 3); // Product + BreadcrumbList + FAQPage
  const productNode = bundle.jsonLd['@graph'].find(n => n['@type'] === 'Product');
  assert.equal(productNode.sku, 'amz-B0H1BMBX9R');
  assert.equal(productNode.offers.priceCurrency, 'INR');
  assert.equal(productNode.aggregateRating.ratingValue, 4.1);
  assert.equal(productNode.additionalProperty[0].name, 'Battery');

  const template = [
    '<html><head>',
    '<title>Home</title>',
    '<meta name="description" content="Home">',
    '<meta name="keywords" content="home">',
    '<meta name="robots" content="index, follow">',
    '<link id="canonicalLink" rel="canonical" href="/">',
    '<meta property="og:type" content="website">',
    '<meta property="og:title" content="Home">',
    '<meta property="og:description" content="Home">',
    '<meta id="ogUrlMeta" property="og:url" content="/">',
    '<meta property="og:image" content="/images/haggle-logo.jpg?v=2">',
    '<meta property="og:image:alt" content="Home">',
    '<meta name="twitter:title" content="Home">',
    '<meta name="twitter:description" content="Home">',
    '<meta name="twitter:image" content="/images/haggle-logo.jpg?v=2">',
    '<meta name="twitter:image:alt" content="Home">',
    '<script type="application/ld+json" id="haggleSiteJsonLd">{}</script>',
    '</head><body><main id="app-root" class="app-root" role="main"></main></body></html>'
  ].join('\n');

  const rendered = injectSeoHead(template, {
    origin: 'https://www.haggledeals.in',
    reqPath: '/product/amz-B0H1BMBX9R',
    product,
    initialContentHtml: buildInitialRouteHtml({
      reqPath: '/product/amz-B0H1BMBX9R',
      product,
      origin: 'https://www.haggledeals.in'
    })
  });

  assert.match(rendered, /property="og:type" content="product"/);
  assert.match(rendered, /property="product:price:amount" content="12999"/);
  assert.match(rendered, /property="product:price:currency" content="INR"/);
  assert.match(rendered, /property="product:brand" content="Realme"/);
  assert.match(rendered, /property="product:availability" content="in stock"/);
  assert.match(rendered, /name="twitter:label1" content="Price"/);
  assert.match(rendered, /name="twitter:data1" content="₹12,999"/);
  assert.match(rendered, /property="og:image:secure_url" content="https:\/\/m\.media-amazon\.com\/images\/I\/test\.jpg"/);
  assert.match(rendered, /id="haggleProductJsonLd"/);
  assert.ok(!rendered.includes('id="haggleSiteJsonLd"'));
  assert.match(rendered, /<h1>realme NARZO 80 Lite 4G/);
});



