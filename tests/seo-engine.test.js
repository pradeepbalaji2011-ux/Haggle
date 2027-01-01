import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  inferProductCategory,
  buildProductSeoTags,
  computeSeoCoverage,
  buildFullProductSeo
} from '../server/seo-engine.js';
import {
  buildRobotsTxt,
  buildSitemapXml,
  buildSitemapIndexXml,
  buildPagesSitemapXml,
  buildPlatformsSitemapXml,
  buildProductsSitemapXml
} from '../server/seo.js';
import {
  setCatalogFileForTests,
  normalizeCatalogEntry,
  backfillCatalogSeo,
  exportCatalogEntries
} from '../server/catalog.js';
import { renderProductCard } from '../public/js/product-card.js';
import { buildCardSeoMicrodata } from '../public/js/seo-client.js';

test('inferProductCategory classifies real product titles accurately', () => {
  assert.equal(inferProductCategory({ name: 'Apple iPhone 16 128GB 5G Smartphone' }), 'Smartphones & Mobiles');
  assert.equal(inferProductCategory({ name: 'ASUS Vivobook 15 Gaming Laptop' }), 'Laptops & Computers');
  assert.equal(inferProductCategory({ name: 'Sony WH-1000XM5 Wireless Headphones' }), 'Headphones & Audio');
  assert.equal(inferProductCategory({ name: 'Nike Air Max Running Shoes for Men' }), 'Shoes & Footwear');
  assert.equal(inferProductCategory({ name: 'Amul Taaza Toned Milk 1L' }), 'Grocery & Daily Essentials');
  assert.equal(inferProductCategory({ name: 'Minimalist 10% Niacinamide Face Serum' }), 'Beauty & Personal Care');
  assert.equal(inferProductCategory({ name: 'Plain Item XYZ 999' }), 'Online Shopping India');
});

test('buildProductSeoTags produces complete factual metadata and strips placeholder brands', () => {
  const tags = buildProductSeoTags({
    id: 'az-iphone-16',
    name: 'Apple iPhone 16 128GB (Black)',
    brand: 'Other / Unknown',
    platformId: 'amazon',
    store: 'Amazon India',
    price: 74900,
    lowestPrice: 74900,
    inStock: true,
    lastUpdatedAt: '2026-12-01T10:00:00.000Z'
  });

  assert.ok(tags);
  assert.equal(tags.v, 2);
  assert.equal(tags.brand, null);
  assert.equal(tags.category, 'Smartphones & Mobiles');
  assert.equal(tags.canonicalPath, '/product/az-iphone-16');
  assert.equal(tags.priceAmount, 74900);
  assert.equal(tags.priceCurrency, 'INR');
  assert.equal(tags.availability, 'https://schema.org/InStock');
  assert.ok(tags.metaTitle.includes('₹74,900'));
  assert.ok(tags.metaDescription.includes('Amazon India'));
  assert.ok(tags.keywords.includes('iPhone 16'));
  assert.ok(tags.tags.length >= 4);
  assert.ok(tags.imageAlt.includes('74,900'));
});

test('buildFullProductSeo returns both tags and Schema.org JSON-LD bundle', () => {
  const { tags, bundle } = buildFullProductSeo(
    {
      id: 'fk-sony-xm5',
      name: 'Sony WH-1000XM5 Headphones',
      brand: 'Sony',
      platformId: 'flipkart',
      store: 'Flipkart',
      price: 26990,
      image: 'https://rukminim2.flixcart.com/image/xm5.jpg',
      inStock: true
    },
    'https://haggle.in'
  );
  assert.equal(tags.brand, 'Sony');
  assert.equal(bundle.canonicalUrl, 'https://haggle.in/product/fk-sony-xm5');
  assert.equal(bundle.category, 'Headphones & Audio');
  assert.equal(bundle.jsonLd['@context'], 'https://schema.org');
  const productNode = bundle.jsonLd['@graph'].find(n => n['@type'] === 'Product');
  assert.ok(productNode);
  assert.equal(productNode.brand.name, 'Sony');
  assert.equal(productNode.offers.price, 26990);
});

test('normalizeCatalogEntry auto-attaches seo tags for incoming products', () => {
  const entry = normalizeCatalogEntry({
    id: 'fk-test-phone',
    name: 'OnePlus Nord CE4 5G Smartphone',
    brand: 'OnePlus',
    platformId: 'flipkart',
    store: 'Flipkart',
    buyUrl: 'https://www.flipkart.com/oneplus-nord-ce4/p/itm123456',
    price: 24999
  });
  assert.ok(entry);
  assert.ok(entry.seo);
  assert.equal(entry.seo.v, 2);
  assert.equal(entry.seo.category, 'Smartphones & Mobiles');
  assert.equal(entry.seo.priceAmount, 24999);
});

test('backfillCatalogSeo enriches existing catalog entries missing seo tags', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-seo-'));
  const tmpFile = path.join(tmpDir, 'catalog.json');
  try {
    fs.writeFileSync(tmpFile, JSON.stringify([
      {
        id: 'legacy-1',
        name: 'Samsung Galaxy S25 Ultra 256GB',
        brand: 'Samsung',
        platformId: 'amazon',
        store: 'Amazon India',
        buyUrl: 'https://www.amazon.in/dp/B0TEST1234',
        price: 129999,
        firstSeenAt: '2026-10-01T00:00:00.000Z',
        lastUpdatedAt: '2026-10-02T00:00:00.000Z'
      }
    ]));
    setCatalogFileForTests(tmpFile, null);
    const stats = backfillCatalogSeo();
    assert.equal(stats.total, 1);
    assert.ok(stats.enriched + stats.skipped === 1);
    const entries = exportCatalogEntries();
    assert.equal(entries.length, 1);
    assert.ok(entries[0].seo);
    assert.equal(entries[0].seo.category, 'Smartphones & Mobiles');
    const cov = computeSeoCoverage(entries, 'https://haggle.in');
    assert.equal(cov.coveragePct, 100);
    assert.equal(cov.sitemaps.sitemapIndex, 'https://haggle.in/sitemap_index.xml');
  } finally {
    setCatalogFileForTests(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('robots.txt allows /grocery and references both sitemap.xml and sitemap_index.xml', () => {
  const robots = buildRobotsTxt('https://haggle.in');
  assert.match(robots, /Allow: \/grocery/);
  assert.match(robots, /Allow: \/api\/img/);
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Sitemap: https:\/\/haggle\.in\/sitemap\.xml/);
  assert.match(robots, /Sitemap: https:\/\/haggle\.in\/sitemap_index\.xml/);
});

test('sitemap index and split sitemaps emit valid XML with /grocery and product images', () => {
  const products = [
    {
      id: 'p-1',
      name: 'Sony XM5 & ANC <Edition>',
      image: 'https://m.media-amazon.com/images/I/xm5.jpg',
      storeCount: 2,
      lastUpdatedAt: '2026-12-01T00:00:00.000Z',
      seo: { imageAlt: 'Sony XM5 & ANC <Edition> — ₹26,990 on Amazon India' }
    }
  ];

  const idx = buildSitemapIndexXml('https://haggle.in', '2026-12-01');
  assert.match(idx, /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(idx, /https:\/\/haggle\.in\/sitemap-pages\.xml/);
  assert.match(idx, /https:\/\/haggle\.in\/sitemap-platforms\.xml/);
  assert.match(idx, /https:\/\/haggle\.in\/sitemap-products\.xml/);

  const pages = buildPagesSitemapXml('https://haggle.in', '2026-12-01');
  assert.match(pages, /https:\/\/haggle\.in\/grocery/);

  const combined = buildSitemapXml('https://haggle.in', [{ id: 'amazon', name: 'Amazon India' }], '2026-12-01', products);
  assert.match(combined, /https:\/\/haggle\.in\/grocery/);

  const platforms = buildPlatformsSitemapXml('https://haggle.in', [{ id: 'amazon' }, { id: 'flipkart' }], '2026-12-01');
  assert.match(platforms, /https:\/\/haggle\.in\/platform\/amazon/);
  assert.match(platforms, /https:\/\/haggle\.in\/platform\/flipkart/);

  const prodXml = buildProductsSitemapXml('https://haggle.in', products, '2026-12-01');
  assert.match(prodXml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
  assert.match(prodXml, /https:\/\/haggle\.in\/product\/p-1/);
  assert.match(prodXml, /Sony XM5 &amp; ANC &lt;Edition&gt;/);
  assert.ok(!prodXml.includes('<Edition>'));
});

test('renderProductCard emits complete Schema.org Product microdata and escapes XSS', () => {
  const html = renderProductCard({
    id: 'xss-1',
    name: 'Test "Phone" <script>alert(1)</script>',
    brand: 'Samsung',
    store: 'Amazon India',
    price: 19999,
    image: 'https://m.media-amazon.com/images/I/test.jpg',
    rating: 4.5,
    reviews: 120,
    inStock: true
  });

  assert.match(html, /itemscope itemtype="https:\/\/schema\.org\/Product"/);
  assert.match(html, /itemprop="sku"/);
  assert.match(html, /itemprop="keywords"/);
  assert.match(html, /itemprop="category"/);
  assert.match(html, /itemprop="description"/);
  assert.match(html, /itemprop="priceCurrency" content="INR"/);
  assert.match(html, /itemprop="price" content="19999"/);
  assert.match(html, /https:\/\/schema\.org\/InStock/);
  assert.match(html, /itemprop="aggregateRating"/);
  assert.match(html, /itemprop="image"/);
  assert.match(html, /data-seo-category=/);
  assert.ok(!html.includes('<script>alert(1)</script>'));
});

test('buildCardSeoMicrodata omits brand microdata for placeholder brand values', () => {
  const seo = buildCardSeoMicrodata({
    prodId: 'p-2',
    name: 'Cotton Kurta',
    brand: 'Other / Unknown',
    store: 'Myntra',
    price: 999
  });
  assert.equal(seo.brand, '');
  assert.ok(!seo.microdataHtml.includes('itemprop="brand"'));
  assert.equal(seo.category, 'Fashion & Apparel');
});

test('green Buy buttons and dark emerald pills enforce white text instead of dark --text-snow', () => {
  const css = fs.readFileSync(path.join(process.cwd(), 'public/css/styles.css'), 'utf8');
  assert.match(css, /\.wishlist-buy-link\s*\{[^}]*color:\s*#FFFFFF\s*!important/i);
  assert.match(css, /\.alert-buy-btn\s*\{[^}]*color:\s*#FFFFFF\s*!important/i);
  assert.match(css, /\.search-page-submit\s*\{[^}]*color:\s*#FFFFFF/i);
  assert.match(css, /\.store-badge-pill\.toprated\s*\{[^}]*color:\s*#FFFFFF/i);
});

test('Fashion includes wearables and interleaves sections even when footwear dominates', async () => {
  const { fashionResults } = await import('../public/js/fashion.js');
  const names = ['Running shoes', 'Black sandals', 'Sneakers', 'Summer dresses', 'Silver earrings',
    'Jeans', 'Shirt', 'Phone case', 'Shoe rack', 'Camera ring light', 'Handbag'];
  const rows = fashionResults(names.map(name => ({ name, price: 500, lowestPrice: 200 })));
  assert.deepEqual(rows.slice(0, 4).map(p => p.name), ['Summer dresses', 'Running shoes', 'Silver earrings', 'Jeans']);
  assert.equal(rows.length, 8);
  assert.ok(rows.every(p => p.lowestPrice === 500));
});

test('Verified attributes survive ingestion and agree across cards, metadata and structured data', () => {
  const item = normalizeCatalogEntry({
    id: 'test-blue-shirt', productId: 'other-id', name: 'Blue cotton shirt', price: 799.5,
    platformId: 'amazon', buyUrl: 'https://www.amazon.in/dp/B0TEST1234',
    gtin: '4006381333931', size: 'XL', specs: { Colour: 'Navy', Fabric: 'Cotton', Pattern: 'A & B' }
  });
  const { tags, bundle } = buildFullProductSeo({ ...item, lowestPrice: 499 }, 'https://haggledeals.in');
  assert.equal(tags.priceAmount, 799.5);
  assert.equal(bundle.jsonLd['@graph'][0].gtin, '4006381333931');
  assert.equal(tags.attributes.color, 'Navy');
  assert.equal(tags.attributes.size, 'XL');
  assert.ok(tags.keywords.includes('Navy'));
  const html = renderProductCard(item);
  assert.match(html, /itemprop="material" content="Cotton"/);
  assert.match(html, /itemprop="pattern" content="A &amp; B"/);
  assert.match(html, /href="\/product\/test-blue-shirt"/);
  assert.doesNotMatch(html, /priceValidUntil/);
  assert.ok(!buildProductSeoTags({ name: 'Shirt', id: 'foo', gtin: '12345678' }).attributes.gtin);
});

test('All curated groceries have unique sitemap URLs and location-neutral product data', async () => {
  const { groceryDirectory, GROCERY_CATEGORIES } = await import('../server/routes/grocery.js');
  const items = groceryDirectory();
  const xml = buildProductsSitemapXml('https://www.haggledeals.in', items);
  assert.equal(new Set(items.map(p => p.id)).size, GROCERY_CATEGORIES.flatMap(c => c.items).length);
  assert.match(buildSitemapIndexXml('https://www.haggledeals.in'), /sitemap-grocery.xml/);
  for (const item of items) {
    const { bundle } = buildFullProductSeo(item, 'https://www.haggledeals.in');
    assert.ok(xml.includes('<loc>' + bundle.canonicalUrl + '</loc>'));
    assert.ok(bundle.canonicalUrl.includes('/grocery/item/'));
    assert.ok(!bundle.jsonLd['@graph'][0].offers);
  }
});

test('Distinct listings sharing a retailer ID get separate, resolvable sitemap URLs', async () => {
  const { findCatalogEntry, upsertCatalogProducts } = await import('../server/catalog.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-listings-'));
  try {
    setCatalogFileForTests(path.join(dir, 'catalog.json'), null);
    const listings = ['Black', 'Red'].map((color, i) => ({
      name: color + ' Running Shoes', id: 'Shared ID', platformId: 'amazon',
      buyUrl: 'https://www.amazon.in/dp/B0TEST123' + i, price: 800 + i
    }));
    upsertCatalogProducts(listings);
    upsertCatalogProducts(listings);
    const entries = exportCatalogEntries();
    assert.equal(entries.length, 2);
    assert.equal(new Set(entries.map(p => p.id)).size, 2);
    const xml = buildProductsSitemapXml('https://example.com', entries);
    for (const p of entries) {
      assert.ok(xml.includes(p.seo.canonicalPath));
      assert.equal(findCatalogEntry({productId: p.id}).name, p.name);
    }
  } finally {
    setCatalogFileForTests(null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
