/**
 * server/seo.js — Pure SEO helpers for robots.txt, dynamic product/image sitemap.xml,
 * per-product OpenGraph/Twitter/product meta tags, Schema.org JSON-LD @graph,
 * semantic initial HTML inside #app-root, and safe origin resolution.
 *
 * Strictly uses real verified data — never fabricates prices, ratings, reviews, or specs.
 */

import { productAttributes, attributeKeywords } from '../public/js/product-attributes.js';
import { TOP_PLATFORMS } from './platforms.js';

const DEFAULT_OG_IMAGE_PATH = '/images/haggle-logo.jpg?v=2';
const DEFAULT_ROBOTS = 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
const SITE_KEYWORDS = [
  'price comparison India',
  'compare prices online',
  'Amazon vs Flipkart price',
  'Myntra price tracker',
  'AJIO price tracker',
  'Tata CLiQ deals',
  'JioMart price check',
  'Meesho price comparison',
  'Nykaa deals',
  'Snapdeal price check',
  'Shopsy deals',
  'FirstCry deals',
  'IndiaMART price lookup',
  'price history India',
  'price drop alerts',
  'lowest price online India',
  'Haggle'
].join(', ');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'pack', 'pcs', 'set',
  'new', 'best', 'only', 'all', 'one', 'two', 'size', 'free', 'inch', 'cms', 'off'
]);

function sanitizeOrigin(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
      return `${parsed.protocol}//${parsed.host}`;
    }
    return null;
  } catch {
    return null;
  }
}

function safeHttpsOrHttpUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
    return '';
  } catch {
    return '';
  }
}

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtmlAttr(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function serializeSafeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function formatInrSimple(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '';
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

function toIsoDateOnly(raw, fallback) {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  return fallback;
}

function truncateClean(str = '', maxLen = 160) {
  const clean = String(str || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, Math.max(0, maxLen - 1));
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.55 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/**
 * Generates a URL-safe SEO slug from a product title.
 */
export function slugifySeoText(str = '', maxLen = 64) {
  return String(str || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
}

/**
 * Builds the canonical crawlable path for a product.
 * Keeps `/product/<encodedId>` deterministic and collision-free.
 */
export function buildProductSeoPath(productOrId) {
  const rawId = typeof productOrId === 'string'
    ? productOrId
    : (productOrId?.id || productOrId?.productId || '');
  const cleanId = String(rawId || '').trim();
  if (!cleanId) return '/';
  return `/product/${encodeURIComponent(cleanId)}`;
}

/**
 * Parses `/product/<id>` or `/product/<id>/<slug>` cleanly and returns the decoded productId.
 */
export function parseProductPath(rawPath = '') {
  const clean = String(rawPath || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  const m = clean.match(/^\/product\/([^/]+)(?:\/[^/]+)?$/i);
  if (!m) return null;
  try {
    const id = decodeURIComponent(m[1]).trim();
    return id && id.length <= 240 ? id : null;
  } catch {
    return null;
  }
}

/**
 * Resolves a safe public origin URL without trusting arbitrary CRLF/malformed headers.
 */
export function resolveSiteOrigin(req, env = process.env) {
  const fromEnv = sanitizeOrigin(env?.SITE_URL) || sanitizeOrigin(env?.APP_URL);
  if (fromEnv) return fromEnv;

  const rawProto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'https')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = rawProto === 'http' ? 'http' : 'https';

  const rawHost = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || req?.get?.('host') || '')
    .split(',')[0]
    .trim();
  if (/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)) {
    return `${proto}://${rawHost}`;
  }
  return 'http://localhost:3000';
}

export function buildRobotsTxt(origin) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  return [
    'User-agent: *',
    'Allow: /',
    'Allow: /product/',
    'Allow: /platform/',
    'Allow: /deals',
    'Allow: /grocery',
    'Allow: /grocery/item/',
    'Allow: /api/grocery/item/',
    'Allow: /api/products/detail',
    'Allow: /extension',
    'Allow: /contact',
    'Allow: /privacy',
    'Allow: /terms',
    'Allow: /api/products/deals',
    'Allow: /api/products/platform',
    'Allow: /api/products/catalog/stats',
    'Allow: /api/featured',
    'Allow: /api/stats',
    'Allow: /api/platforms',
    'Allow: /api/img',
    'Disallow: /api/',
    'Disallow: /data/',
    'Disallow: /server/',
    'Disallow: /profile',
    'Disallow: /login',
    'Disallow: /wishlist',
    'Disallow: /alerts',
    'Disallow: /forgot-password.html',
    '',
    `Sitemap: ${safeOrigin}/sitemap.xml`,
    `Sitemap: ${safeOrigin}/sitemap_index.xml`,
    ''
  ].join('\n');
}

/**
 * Generates dynamic XML sitemap with Google Image Sitemap tags (`xmlns:image`)
 * covering static pages, all 12 platforms, and every verified catalog product.
 */
export function buildSitemapXml(
  origin,
  platforms = TOP_PLATFORMS,
  nowIso = new Date().toISOString().slice(0, 10),
  products = []
) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(nowIso) ? nowIso : new Date().toISOString().slice(0, 10);

  const staticEntries = [
    { loc: '/', changefreq: 'daily', priority: '1.0', lastmod },
    { loc: '/deals', changefreq: 'hourly', priority: '0.9', lastmod },
    { loc: '/buses', changefreq: 'daily', priority: '0.8', lastmod },
    { loc: '/grocery', changefreq: 'hourly', priority: '0.9', lastmod },
    { loc: '/extension', changefreq: 'weekly', priority: '0.7', lastmod },
    { loc: '/contact', changefreq: 'monthly', priority: '0.4', lastmod },
    { loc: '/privacy', changefreq: 'yearly', priority: '0.3', lastmod },
    { loc: '/terms', changefreq: 'yearly', priority: '0.3', lastmod }
  ];

  const platformEntries = (Array.isArray(platforms) ? platforms : [])
    .filter(p => p && typeof p.id === 'string' && /^[a-z0-9-]+$/i.test(p.id))
    .map(p => ({
      loc: `/platform/${encodeURIComponent(p.id)}`,
      changefreq: 'daily',
      priority: '0.8',
      lastmod
    }));

  const seenProductLocs = new Set();
  const productEntries = [];
  if (Array.isArray(products)) {
    for (const item of products) {
      if (!item || typeof item !== 'object') continue;
      const pid = String(item.id || item.productId || '').trim();
      if (!pid || pid.length > 200 || /[<>'"\\]/.test(pid)) continue;
      const loc = item.grocery ? `/grocery/item/${encodeURIComponent(pid)}` : buildProductSeoPath(pid);
      if (seenProductLocs.has(loc)) continue;
      seenProductLocs.add(loc);

      const imageUrl = safeHttpsOrHttpUrl(item.image || (Array.isArray(item.images) ? item.images[0] : ''));
      const itemTitle = String(item.name || item.title || '').replace(/\s+/g, ' ').trim().slice(0, 160);
      productEntries.push({
        loc,
        changefreq: 'daily',
        priority: Number(item.storeCount || 1) > 1 ? '0.9' : '0.7',
        lastmod: toIsoDateOnly(item.lastUpdatedAt || item.firstSeenAt, lastmod),
        image: imageUrl && itemTitle ? { loc: imageUrl, title: itemTitle } : null
      });
      if (productEntries.length >= 49000) break;
    }
  }

  return renderUrlsetXml(safeOrigin, lastmod, [...staticEntries, ...platformEntries, ...productEntries]);
}

function renderUrlsetXml(safeOrigin, lastmod, entries = [], includeImageNs = true) {
  const urls = entries
    .map(entry => {
      const lines = [
        '  <url>',
        `    <loc>${escapeXml(`${safeOrigin}${entry.loc}`)}</loc>`,
        `    <lastmod>${escapeXml(entry.lastmod || lastmod)}</lastmod>`,
        `    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`,
        `    <priority>${escapeXml(entry.priority)}</priority>`
      ];
      if (includeImageNs && entry.image?.loc) {
        lines.push(
          '    <image:image>',
          `      <image:loc>${escapeXml(entry.image.loc)}</image:loc>`,
          `      <image:title>${escapeXml(entry.image.title)}</image:title>`,
          '    </image:image>'
        );
      }
      lines.push('  </url>');
      return lines.join('\n');
    })
    .join('\n');

  const urlsetOpen = includeImageNs
    ? '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">'
    : '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    urlsetOpen,
    urls,
    '</urlset>',
    ''
  ].join('\n');
}

/**
 * Generates a W3C sitemap index pointing crawlers to split pages, platforms, and products sitemaps.
 */
export function buildSitemapIndexXml(origin, nowIso = new Date().toISOString().slice(0, 10)) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(nowIso) ? nowIso : new Date().toISOString().slice(0, 10);
  const children = [
    '/sitemap-pages.xml',
    '/sitemap-platforms.xml',
    '/sitemap-products.xml',
    '/sitemap-grocery.xml'
  ];
  const entries = children.map(loc => [
    '  <sitemap>',
    `    <loc>${escapeXml(`${safeOrigin}${loc}`)}</loc>`,
    `    <lastmod>${escapeXml(lastmod)}</lastmod>`,
    '  </sitemap>'
  ].join('\n')).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entries,
    '</sitemapindex>',
    ''
  ].join('\n');
}

export function buildPagesSitemapXml(origin, nowIso = new Date().toISOString().slice(0, 10)) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(nowIso) ? nowIso : new Date().toISOString().slice(0, 10);
  const entries = [
    { loc: '/', changefreq: 'daily', priority: '1.0', lastmod },
    { loc: '/deals', changefreq: 'hourly', priority: '0.9', lastmod },
    { loc: '/buses', changefreq: 'daily', priority: '0.8', lastmod },
    { loc: '/grocery', changefreq: 'hourly', priority: '0.9', lastmod },
    { loc: '/extension', changefreq: 'weekly', priority: '0.7', lastmod },
    { loc: '/contact', changefreq: 'monthly', priority: '0.4', lastmod },
    { loc: '/privacy', changefreq: 'yearly', priority: '0.3', lastmod },
    { loc: '/terms', changefreq: 'yearly', priority: '0.3', lastmod }
  ];
  return renderUrlsetXml(safeOrigin, lastmod, entries, false);
}

export function buildPlatformsSitemapXml(
  origin,
  platforms = TOP_PLATFORMS,
  nowIso = new Date().toISOString().slice(0, 10)
) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(nowIso) ? nowIso : new Date().toISOString().slice(0, 10);
  const entries = (Array.isArray(platforms) ? platforms : [])
    .filter(p => p && typeof p.id === 'string' && /^[a-z0-9-]+$/i.test(p.id))
    .map(p => ({
      loc: `/platform/${encodeURIComponent(p.id)}`,
      changefreq: 'daily',
      priority: '0.8',
      lastmod
    }));
  return renderUrlsetXml(safeOrigin, lastmod, entries, false);
}

export function buildProductsSitemapXml(
  origin,
  products = [],
  nowIso = new Date().toISOString().slice(0, 10)
) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(nowIso) ? nowIso : new Date().toISOString().slice(0, 10);
  const seen = new Set();
  const entries = [];
  if (Array.isArray(products)) {
    for (const item of products) {
      if (!item || typeof item !== 'object') continue;
      const pid = String(item.id || item.productId || '').trim();
      if (!pid || pid.length > 200 || /[<>'"\\]/.test(pid)) continue;
      const loc = item.grocery ? `/grocery/item/${encodeURIComponent(pid)}` : buildProductSeoPath(pid);
      if (seen.has(loc)) continue;
      seen.add(loc);

      const imageUrl = safeHttpsOrHttpUrl(item.image || (Array.isArray(item.images) ? item.images[0] : ''));
      const itemTitle = String(item.seo?.imageAlt || item.name || item.title || '').replace(/\s+/g, ' ').trim().slice(0, 160);
      entries.push({
        loc,
        changefreq: 'daily',
        priority: Number(item.storeCount || 1) > 1 ? '0.9' : '0.7',
        lastmod: toIsoDateOnly(item.lastUpdatedAt || item.firstSeenAt, lastmod),
        image: imageUrl && itemTitle ? { loc: imageUrl, title: itemTitle } : null
      });
      if (entries.length >= 49000) break;
    }
  }
  return renderUrlsetXml(safeOrigin, lastmod, entries, true);
}

function normalizeSeoPath(rawPath = '/') {
  const clean = String(rawPath || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/deals' || clean === '/buses' || clean === '/grocery' || clean === '/extension' || clean === '/contact') {
    return clean;
  }
  if (/^\/platform\/[a-z0-9-]+$/i.test(clean)) {
    return clean.toLowerCase();
  }
  const productId = parseProductPath(clean);
  if (productId) {
    return `/product/${encodeURIComponent(productId)}`;
  }
  return '/';
}

/**
 * Generates deduplicated, strictly factual SEO keywords for a product.
 */
export function buildProductKeywords(product = {}, stores = []) {
  const rawTitle = String(product.name || product.title || '').trim();
  const brand = product.brand && product.brand !== 'Other / Unknown' ? String(product.brand).trim() : '';
  const category = String(product.categoryLabel || product.category || '').trim();
  const storeNames = [...new Set(
    [product.store, ...(Array.isArray(stores) ? stores.map(s => s?.store) : [])]
      .filter(Boolean)
      .map(s => String(s).trim())
  )];

  const kw = [];
  const push = (val) => {
    const clean = String(val || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    if (!kw.some(existing => existing.toLowerCase() === clean.toLowerCase())) {
      kw.push(clean);
    }
  };

  const shortTitle = truncateClean(rawTitle, 68).replace(/…$/, '').trim();
  if (shortTitle) {
    push(shortTitle);
    push(`${shortTitle} price in India`);
    push(`${shortTitle} price history`);
    push(`${shortTitle} lowest price`);
    push(`buy ${shortTitle} online`);
  }
  if (brand) {
    push(brand);
    push(`${brand} India price`);
    if (category) push(`${brand} ${category}`);
  }
  if (category) push(category);
  for (const term of attributeKeywords(product)) push(term);
  for (const s of storeNames.slice(0, 6)) {
    push(`${s} price`);
    if (brand) push(`${brand} on ${s}`);
  }

  // Extract concise high-signal tokens from title (e.g. model codes, RAM/storage, wattage)
  const tokens = rawTitle
    .replace(/[^\w\s+-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 3 && !STOP_WORDS.has(t.toLowerCase()))
    .slice(0, 10);
  for (const t of tokens) push(t);

  push('price comparison India');
  push('price drop alert');
  push('Haggle');

  return kw.slice(0, 24).join(', ');
}

function buildServerProductFaqs(product, stores, lowestPrice, highestPrice, storeLabel) {
  const title = truncateClean(product.name || product.title || 'this product', 90);
  const faqs = [];
  const priced = stores.filter(s => Number.isFinite(Number(s.price)) && Number(s.price) > 0);
  const lowText = formatInrSimple(lowestPrice);
  const highText = formatInrSimple(highestPrice);

  if (lowText && priced.length > 1 && highestPrice > lowestPrice) {
    faqs.push({
      question: `Where is ${title} cheapest in India right now?`,
      answer: `Based on Haggle's latest verified listings, ${title} starts at ${lowText} on ${storeLabel} across ${priced.length} checked Indian stores (up to ${highText}). Always confirm the final price on the store page before buying.`
    });
  } else if (lowText) {
    faqs.push({
      question: `What is the current price of ${title} on ${storeLabel}?`,
      answer: `The latest verified price observed by Haggle for ${title} on ${storeLabel} is ${lowText}. Always check the retailer page for live stock, coupons, and bank offers.`
    });
  }

  faqs.push({
    question: `How can I track price drops for ${title}?`,
    answer: `Set a free target price drop alert on Haggle for ${title} to compare live prices across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ and more Indian stores and buy when the price dips.`
  });

  if (product.delivery) {
    faqs.push({
      question: `How is ${title} delivered?`,
      answer: `Listed delivery info from ${storeLabel}: ${String(product.delivery).trim()}. Final delivery speed and fees depend on your pincode on the retailer checkout page.`
    });
  }

  return faqs;
}

/**
 * Builds complete, strictly factual SEO bundle (meta, OpenGraph product:*,
 * Twitter cards, canonical path, keywords, and Schema.org JSON-LD @graph)
 * for any verified product.
 */
export function buildProductSeoBundle(product, origin = 'http://localhost:3000', platforms = TOP_PLATFORMS) {
  if (!product || typeof product !== 'object') return null;
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const pid = String(product.id || product.productId || '').trim();
  const title = String(product.name || product.title || '').replace(/\s+/g, ' ').trim();
  if (!pid || !title) return null;

  const path = product.grocery ? `/grocery/item/${encodeURIComponent(pid)}` : buildProductSeoPath(pid);
  const canonicalUrl = `${safeOrigin}${path}`;
  const brand = product.brand && product.brand !== 'Other / Unknown' ? String(product.brand).trim() : '';
  const platformId = String(product.platformId || '').toLowerCase().trim();
  const platformObj = (Array.isArray(platforms) ? platforms : TOP_PLATFORMS).find(
    p => p && String(p.id).toLowerCase() === platformId
  );
  const storeName = String(product.store || platformObj?.name || (platformId ? platformId.charAt(0).toUpperCase() + platformId.slice(1) : 'Indian Retailers')).trim();
  const category = String(product.categoryLabel || product.category || product.seo?.category || '').trim();

  const rawStores = Array.isArray(product.stores) && product.stores.length > 0
    ? product.stores
    : [{
        store: storeName,
        platformId,
        price: product.price,
        buyUrl: product.buyUrl,
        inStock: product.inStock !== false && !product.outOfStock,
        delivery: product.delivery
      }];

  const pricedStores = rawStores.filter(s => s?.inStock !== false && !s?.outOfStock && Number.isFinite(Number(s?.price)) && Number(s.price) > 0);
  const prices = pricedStores.map(s => Number(s.price));
  const lowestPrice = prices.length > 0
    ? Math.min(...prices)
    : null;
  const highestPrice = prices.length > 0
    ? Math.max(...prices)
    : null;
  const lowestStore = pricedStores.find(s => Number(s.price) === lowestPrice) || rawStores[0] || {};
  const lowestStoreName = String(lowestStore.store || storeName).trim();

  const images = [...new Set(
    [
      product.image,
      ...(Array.isArray(product.images) ? product.images : [])
    ]
      .map(safeHttpsOrHttpUrl)
      .filter(Boolean)
  )];
  const primaryImage = images[0] || `${safeOrigin}${DEFAULT_OG_IMAGE_PATH}`;
  const isProductImage = images.length > 0;
  const imageAlt = truncateClean(`${title}${lowestPrice ? ` — ${formatInrSimple(lowestPrice)} on ${lowestStoreName}` : ''}`, 125);

  const shortTitle = truncateClean(title, lowestPrice ? 52 : 58);
  const pageTitle = lowestPrice
    ? `${shortTitle} — ${formatInrSimple(lowestPrice)} | Haggle`
    : `${shortTitle} — Compare Prices | Haggle`;

  const description = product.grocery
    ? `Compare ${title} prices on Zepto, Blinkit and Swiggy Instamart. Check offers and delivery for your pincode on Haggle.`
    : lowestPrice
    ? truncateClean(
        `Compare ${title}${brand ? ` by ${brand}` : ''} prices starting at ${formatInrSimple(lowestPrice)} on ${lowestStoreName}. Check price history, specs, and set drop alerts on Haggle.`,
        160
      )
    : truncateClean(
        `Compare live prices, specifications, and observed price history for ${title} across top Indian stores including ${lowestStoreName} on Haggle.`,
        160
      );

  const keywords = buildProductKeywords({ ...product, store: lowestStoreName, brand, categoryLabel: category }, rawStores);
  const inStock = rawStores.some(s => s?.inStock !== false && !s?.outOfStock);
  const priceValidUntil = product.priceValidUntil;

  const offersList = pricedStores.map(s => ({
    '@type': 'Offer',
    priceCurrency: 'INR',
    price: Number(s.price),
    availability: s.inStock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
    itemCondition: 'https://schema.org/NewCondition',
    ...(priceValidUntil ? { priceValidUntil } : {}),
    seller: {
      '@type': 'Organization',
      name: String(s.store || storeName)
    },
    ...(safeHttpsOrHttpUrl(s.buyUrl) ? { url: safeHttpsOrHttpUrl(s.buyUrl) } : { url: canonicalUrl })
  }));

  const realSpecs = Array.isArray(product.specs)
    ? product.specs
    : (product.specs && typeof product.specs === 'object'
        ? Object.entries(product.specs).map(([label, value]) => ({ label, value }))
        : []);
  const additionalProperty = realSpecs
    .filter(s => s && (s.label || s.name) && (s.value !== undefined && s.value !== null && String(s.value).trim()))
    .slice(0, 20)
    .map(s => ({
      '@type': 'PropertyValue',
      name: String(s.label || s.name).trim(),
      value: String(s.value).trim()
    }));

  const ratingVal = Number(product.rating);
  const reviewCount = Number(product.reviews ?? product.reviewsCount);

  const productNode = {
    '@type': 'Product',
    '@id': `${canonicalUrl}#product`,
    name: title,
    url: canonicalUrl,
    sku: pid,
    keywords,
    ...productAttributes(product),
    ...(images.length > 0 ? { image: images.length === 1 ? images[0] : images } : {}),
    description: product.description && !/with live multi-platform price comparison/i.test(String(product.description))
      ? truncateClean(product.description, 400)
      : description,
    ...(brand ? { brand: { '@type': 'Brand', name: brand } } : {}),
    ...(category ? { category } : {}),
    ...(additionalProperty.length > 0 ? { additionalProperty } : {}),
    ...(Number.isFinite(ratingVal) && ratingVal > 0 && Number.isFinite(reviewCount) && reviewCount > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: Number(ratingVal.toFixed(1)),
            reviewCount: Math.floor(reviewCount),
            bestRating: 5,
            worstRating: 1
          }
        }
      : {})
  };

  if (offersList.length > 1) {
    productNode.offers = {
      '@type': 'AggregateOffer',
      url: canonicalUrl,
      priceCurrency: 'INR',
      lowPrice: Number(lowestPrice),
      highPrice: Number(highestPrice),
      offerCount: offersList.length,
      offers: offersList
    };
  } else if (offersList.length === 1) {
    productNode.offers = offersList[0];
  }

  const breadcrumbItems = [
    { '@type': 'ListItem', position: 1, name: 'Home', item: `${safeOrigin}/` }
  ];
  if (platformId && /^[a-z0-9-]+$/i.test(platformId)) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 2,
      name: platformObj?.name || storeName,
      item: `${safeOrigin}/platform/${encodeURIComponent(platformId)}`
    });
  }
  breadcrumbItems.push({
    '@type': 'ListItem',
    position: breadcrumbItems.length + 1,
    name: truncateClean(title, 80),
    item: canonicalUrl
  });

  const faqs = product.grocery ? [] : buildServerProductFaqs(product, pricedStores, lowestPrice, highestPrice, lowestStoreName);
  const graph = [
    productNode,
    {
      '@type': 'BreadcrumbList',
      '@id': `${canonicalUrl}#breadcrumb`,
      itemListElement: breadcrumbItems
    }
  ];
  if (faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${canonicalUrl}#faq`,
      mainEntity: faqs.map(f => ({
        '@type': 'Question',
        name: f.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: f.answer
        }
      }))
    });
  }

  return {
    path,
    canonicalUrl,
    title: pageTitle,
    description,
    keywords,
    ogType: 'product',
    image: primaryImage,
    isProductImage,
    imageAlt,
    lowestPrice,
    highestPrice,
    storeName: lowestStoreName,
    platformId,
    brand,
    category,
    inStock,
    specs: additionalProperty,
    faqs,
    buyUrl: safeHttpsOrHttpUrl(lowestStore.buyUrl || product.buyUrl),
    productMeta: {
      priceAmount: lowestPrice != null ? String(lowestPrice) : '',
      priceCurrency: 'INR',
      brand,
      availability: inStock ? 'in stock' : 'out of stock',
      condition: 'new',
      retailerItemId: pid,
      category,
      store: lowestStoreName
    },
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': graph
    }
  };
}

/**
 * Builds rich route-level Schema.org JSON-LD @graph for non-product routes.
 */
export function buildRouteJsonLd({
  origin,
  reqPath = '/',
  platforms = TOP_PLATFORMS,
  dealsPayload = null,
  platformProducts = []
} = {}) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const seoPath = normalizeSeoPath(reqPath);
  const meta = getSeoRouteMeta(seoPath, platforms);
  const canonicalUrl = `${safeOrigin}${meta.path}`;
  const logoUrl = `${safeOrigin}/images/haggle-icon.png?v=2`;

  if (seoPath === '/deals') {
    const deals = Array.isArray(dealsPayload?.allDeals) ? dealsPayload.allDeals.slice(0, 24) : [];
    const itemList = deals.map((item, idx) => {
      const pid = String(item?.id || item?.productId || '').trim();
      const itemUrl = pid ? `${safeOrigin}/product/${encodeURIComponent(pid)}` : `${safeOrigin}/deals`;
      const price = Number(item?.price ?? item?.lowestPrice);
      return {
        '@type': 'ListItem',
        position: idx + 1,
        url: itemUrl,
        name: String(item?.name || item?.title || 'Product').slice(0, 140),
        ...(price > 0
          ? {
              item: {
                '@type': 'Product',
                ...productAttributes(item),
                ...(pid ? { sku: pid } : {}),
                keywords: item.seo?.keywords || buildProductKeywords(item),
                ...(item.seo?.category ? { category: item.seo.category } : {}),
                name: String(item?.name || item?.title || 'Product').slice(0, 140),
                url: itemUrl,
                ...(safeHttpsOrHttpUrl(item?.image) ? { image: safeHttpsOrHttpUrl(item.image) } : {}),
                offers: {
                  '@type': 'Offer',
                  priceCurrency: 'INR',
                  price,
                  availability: 'https://schema.org/InStock',
                  url: itemUrl
                }
              }
            }
          : {})
      };
    });

    return {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'CollectionPage',
          '@id': `${canonicalUrl}#webpage`,
          url: canonicalUrl,
          name: meta.title,
          description: meta.description,
          inLanguage: 'en-IN',
          isPartOf: { '@type': 'WebSite', name: 'Haggle', url: `${safeOrigin}/` }
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${safeOrigin}/` },
            { '@type': 'ListItem', position: 2, name: 'Deals & Price Drops', item: canonicalUrl }
          ]
        },
        ...(itemList.length > 0 ? [{ '@type': 'ItemList', name: 'Verified Cross-Store Deals', itemListElement: itemList }] : [])
      ]
    };
  }

  if (seoPath.startsWith('/platform/')) {
    const id = seoPath.slice('/platform/'.length);
    const match = (Array.isArray(platforms) ? platforms : []).find(p => p && String(p.id).toLowerCase() === id);
    const name = match?.name || id.charAt(0).toUpperCase() + id.slice(1);
    const items = (Array.isArray(platformProducts) ? platformProducts : []).slice(0, 24);
    const itemList = items.map((item, idx) => {
      const pid = String(item?.id || item?.productId || '').trim();
      const itemUrl = pid ? `${safeOrigin}/product/${encodeURIComponent(pid)}` : canonicalUrl;
      const price = Number(item?.price ?? item?.lowestPrice);
      return {
        '@type': 'ListItem',
        position: idx + 1,
        url: itemUrl,
        name: String(item?.name || item?.title || 'Product').slice(0, 140),
        ...(price > 0
          ? {
              item: {
                '@type': 'Product',
                ...productAttributes(item),
                ...(pid ? { sku: pid } : {}),
                keywords: item.seo?.keywords || buildProductKeywords(item),
                ...(item.seo?.category ? { category: item.seo.category } : {}),
                name: String(item?.name || item?.title || 'Product').slice(0, 140),
                url: itemUrl,
                ...(safeHttpsOrHttpUrl(item?.image) ? { image: safeHttpsOrHttpUrl(item.image) } : {}),
                offers: {
                  '@type': 'Offer',
                  priceCurrency: 'INR',
                  price,
                  availability: item?.inStock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
                  seller: { '@type': 'Organization', name },
                  url: itemUrl
                }
              }
            }
          : {})
      };
    });

    return {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'CollectionPage',
          '@id': `${canonicalUrl}#webpage`,
          url: canonicalUrl,
          name: meta.title,
          description: meta.description,
          inLanguage: 'en-IN',
          isPartOf: { '@type': 'WebSite', name: 'Haggle', url: `${safeOrigin}/` }
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${safeOrigin}/` },
            { '@type': 'ListItem', position: 2, name, item: canonicalUrl }
          ]
        },
        ...(itemList.length > 0 ? [{ '@type': 'ItemList', name: `${name} Live Products`, itemListElement: itemList }] : [])
      ]
    };
  }

  if (seoPath === '/extension') {
    return {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'SoftwareApplication',
          name: 'Haggle Companion Chrome Extension',
          applicationCategory: 'BrowserApplication',
          operatingSystem: 'Chrome, Edge, Brave, Arc',
          url: canonicalUrl,
          description: meta.description,
          offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' }
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${safeOrigin}/` },
            { '@type': 'ListItem', position: 2, name: 'Chrome Extension', item: canonicalUrl }
          ]
        }
      ]
    };
  }

  if (seoPath === '/contact') {
    return {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'ContactPage',
          url: canonicalUrl,
          name: meta.title,
          description: meta.description,
          inLanguage: 'en-IN'
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${safeOrigin}/` },
            { '@type': 'ListItem', position: 2, name: 'Contact & Support', item: canonicalUrl }
          ]
        }
      ]
    };
  }

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${safeOrigin}/#organization`,
        name: 'Haggle',
        url: `${safeOrigin}/`,
        logo: { '@type': 'ImageObject', url: logoUrl },
        email: 'haggledeals26@gmail.com',
        areaServed: 'IN'
      },
      {
        '@type': 'WebApplication',
        '@id': `${safeOrigin}/#webapp`,
        name: 'Haggle',
        url: `${safeOrigin}/`,
        applicationCategory: 'ShoppingApplication',
        operatingSystem: 'All',
        inLanguage: 'en-IN',
        description: meta.description,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'INR'
        }
      },
      {
        '@type': 'WebSite',
        '@id': `${safeOrigin}/#website`,
        name: 'Haggle',
        url: `${safeOrigin}/`,
        inLanguage: 'en-IN',
        publisher: { '@id': `${safeOrigin}/#organization` },
        description: 'Live price comparison and price drop tracking across top Indian shopping platforms.',
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${safeOrigin}/#/search/{search_term_string}`
          },
          'query-input': 'required name=search_term_string'
        }
      }
    ]
  };
}

/**
 * Route-specific metadata so crawlers see distinct title, description & keywords for every URL.
 */
export function getSeoRouteMeta(reqPath = '/', platforms = TOP_PLATFORMS) {
  const seoPath = normalizeSeoPath(reqPath);
  if (seoPath === '/deals') {
    return {
      path: seoPath,
      title: 'Cross-Store Deals & Price Drops | Haggle',
      description: 'Discover verified cross-store savings and real observed price drops across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ and more Indian retailers.',
      keywords: `deals India, price drops today, cross-store comparison, best online offers, ${SITE_KEYWORDS}`
    };
  }
  if (seoPath === '/buses') return { path: seoPath, title: 'Compare Bus Ticket Prices in India | Haggle',
    description: 'Compare published bus fares by route, date, operator and coach type across Indian booking websites.',
    keywords: 'bus ticket comparison India, sleeper buses, bus fares, Bengaluru to Chennai' };
  if (seoPath === '/grocery') {
    return {
      path: seoPath,
      title: 'Grocery Price Compare — Zepto, Blinkit & Swiggy Instamart | Haggle',
      description: 'Compare everyday grocery prices side by side across Zepto, Blinkit, and Swiggy Instamart in India. Check live availability and unit pricing on Haggle.',
      keywords: `Zepto vs Blinkit vs Instamart, grocery price comparison India, Blinkit price check, Zepto prices, Swiggy Instamart prices, ${SITE_KEYWORDS}`
    };
  }
  if (seoPath === '/extension') {
    return {
      path: seoPath,
      title: 'Chrome Extension & Sync Status | Haggle',
      description: 'Download the Haggle Companion browser extension to compare live prices on product pages and track real price drops across top Indian stores.',
      keywords: `Haggle Chrome extension, price tracker extension India, browser price comparison, ${SITE_KEYWORDS}`
    };
  }
  if (seoPath === '/contact') {
    return {
      path: seoPath,
      title: 'Contact & Support | Haggle',
      description: 'Reach Haggle support to report price inaccuracies, suggest Indian shopping stores, or ask questions about price drop alerts.',
      keywords: 'Haggle support, contact Haggle, report price mismatch, Indian price comparison'
    };
  }
  if (seoPath.startsWith('/platform/')) {
    const id = seoPath.slice('/platform/'.length);
    const match = (Array.isArray(platforms) ? platforms : []).find(p => p && String(p.id).toLowerCase() === id);
    const name = match?.name || id.charAt(0).toUpperCase() + id.slice(1);
    return {
      path: seoPath,
      title: `${name} Price Tracker & Deals | Haggle`,
      description: `Compare live ${name} India prices against other top retailers, inspect observed price history, and set instant price drop alerts on Haggle.`,
      keywords: `${name} price tracker, ${name} India deals, ${name} price comparison, ${name} price history, ${SITE_KEYWORDS}`
    };
  }
  return {
    path: '/',
    title: 'Haggle — Compare Real Prices Across Top Indian Stores',
    description: 'Compare live prices across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ and more top Indian stores. Track real price history and set drop alerts.',
    keywords: SITE_KEYWORDS
  };
}

/**
 * Renders lightweight semantic HTML inside #app-root so search crawlers receive
 * unique, rich, non-empty page content immediately before client JavaScript hydrates.
 */
export function buildInitialRouteHtml({
  reqPath = '/',
  dealsPayload = null,
  platforms = TOP_PLATFORMS,
  product = null,
  platformProducts = [],
  origin = 'http://localhost:3000'
} = {}) {
  const seoPath = normalizeSeoPath(reqPath);
  const storeList = (Array.isArray(platforms) ? platforms : TOP_PLATFORMS)
    .filter(p => p && typeof p.id === 'string' && /^[a-z0-9-]+$/i.test(p.id));
  const storeLinksHtml = storeList
    .map(p => `<a href="/platform/${escapeHtmlAttr(p.id)}">${escapeHtmlText(p.name || p.id)}</a>`)
    .join(' · ');

  if (product?.grocery) {
    const info = buildProductSeoBundle(product, origin, storeList);
    return `<article><a href="/grocery">Grocery</a><h1>${escapeHtmlText(product.name)}</h1><p>${escapeHtmlText(info.description)}</p></article>`;
  }
  if (product && seoPath.startsWith('/product/')) {
    const bundle = buildProductSeoBundle(product, origin, storeList);
    if (bundle) {
      const priceText = formatInrSimple(bundle.lowestPrice);
      const imgHtml = bundle.isProductImage
        ? `<img src="${escapeHtmlAttr(bundle.image)}" alt="${escapeHtmlAttr(bundle.imageAlt)}" width="320" height="320" style="max-width:320px;height:auto;object-fit:contain;" />`
        : '';
      const specsHtml = bundle.specs.length > 0
        ? `<section><h2>Specifications</h2><dl>${bundle.specs.map(s => `<dt>${escapeHtmlText(s.name)}</dt><dd>${escapeHtmlText(s.value)}</dd>`).join('')}</dl></section>`
        : '';
      const faqHtml = bundle.faqs.length > 0
        ? `<section><h2>Frequently Asked Questions</h2>${bundle.faqs.map(f => `<details><summary>${escapeHtmlText(f.question)}</summary><p>${escapeHtmlText(f.answer)}</p></details>`).join('')}</section>`
        : '';
      const storeHref = bundle.platformId && /^[a-z0-9-]+$/i.test(bundle.platformId)
        ? `<a href="/platform/${escapeHtmlAttr(bundle.platformId)}">${escapeHtmlText(bundle.storeName)}</a>`
        : escapeHtmlText(bundle.storeName);

      return [
        '<article style="padding:32px 20px;max-width:1120px;margin:0 auto;">',
        `<nav aria-label="Breadcrumb"><a href="/">Home</a> / ${storeHref} / <span>${escapeHtmlText(truncateClean(product.name || product.title || '', 80))}</span></nav>`,
        `<h1>${escapeHtmlText(product.name || product.title || 'Product')}</h1>`,
        bundle.brand ? `<p>Brand: <strong>${escapeHtmlText(bundle.brand)}</strong></p>` : '',
        imgHtml,
        priceText
          ? `<p>Lowest observed price: <strong>${escapeHtmlText(priceText)}</strong> on ${escapeHtmlText(bundle.storeName)} (${bundle.inStock ? 'In stock' : 'Out of stock'}).</p>`
          : `<p>Compare live offers and observed price history on ${escapeHtmlText(bundle.storeName)} and 11 more Indian retailers.</p>`,
        `<p>${escapeHtmlText(bundle.description)}</p>`,
        bundle.buyUrl ? `<p><a href="${escapeHtmlAttr(bundle.buyUrl)}" rel="noopener sponsored">Check live price on ${escapeHtmlText(bundle.storeName)}</a></p>` : '',
        specsHtml,
        faqHtml,
        `<nav aria-label="Connected stores"><p>Compare across all stores: ${storeLinksHtml}</p></nav>`,
        '</article>'
      ].filter(Boolean).join('\n');
    }
  }

  if (seoPath === '/deals') {
    const allDeals = Array.isArray(dealsPayload?.allDeals) ? dealsPayload.allDeals.slice(0, 24) : [];
    const stats = dealsPayload?.stats || {};
    const listHtml = allDeals.length > 0
      ? `<ul>${allDeals.map(item => {
          const name = escapeHtmlText(String(item?.name || item?.title || 'Product').slice(0, 160));
          const store = escapeHtmlText(String(item?.store || item?.platform || 'Retailer').slice(0, 60));
          const price = formatInrSimple(item?.price ?? item?.lowestPrice);
          const pid = String(item?.id || item?.productId || '').trim();
          const platformId = String(item?.platformId || '').toLowerCase();
          const link = pid
            ? `/product/${escapeHtmlAttr(encodeURIComponent(pid))}`
            : (/^[a-z0-9-]+$/.test(platformId) ? `/platform/${escapeHtmlAttr(platformId)}` : '/deals');
          return `<li><a href="${link}">${name}</a>${price ? ` — ${escapeHtmlText(price)}` : ''} (${store})</li>`;
        }).join('')}</ul>`
      : '<p>Live cross-store matches update automatically as prices are indexed across connected Indian retailers.</p>';

    return [
      '<section class="search-page-container deals-page" style="padding:32px 20px;max-width:1120px;margin:0 auto;">',
      '<h1>Cross-Store Deals &amp; Price Drops</h1>',
      '<p>Verified live listings matched across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ, JioMart, Nykaa, Meesho, Snapdeal, Shopsy, FirstCry, and IndiaMART — zero fabricated MRP discounts.</p>',
      `<p>Multi-store matches: ${Number(stats.multiStoreCount || 0).toLocaleString('en-IN')} · Observed drops: ${Number(stats.dropCount || 0).toLocaleString('en-IN')} · Indexed products: ${Number(stats.totalProducts || 0).toLocaleString('en-IN')}</p>`,
      listHtml,
      `<nav aria-label="Connected stores"><p>Browse by store: ${storeLinksHtml}</p></nav>`,
      '</section>'
    ].join('\n');
  }

  if (seoPath === '/buses') return '<article><h1>Compare bus tickets in India</h1><p>Choose your travel date and compare departure times, operators, stops and published fares.</p></article>';
  if (seoPath === '/grocery') {
    return [
      '<section style="padding:32px 20px;max-width:1120px;margin:0 auto;">',
      '<h1>Grocery Price Comparison — Zepto, Blinkit &amp; Swiggy Instamart</h1>',
      '<p>Compare everyday Indian grocery essentials, fresh produce, dairy, and pantry staples side by side across Zepto, Blinkit, and Swiggy Instamart.</p>',
      '<p><a href="/deals">Cross-Store Deals</a> · <a href="/">Search All Products</a></p>',
      `<nav aria-label="Connected stores"><p>Also compare across: ${storeLinksHtml}</p></nav>`,
      '</section>'
    ].join('\n');
  }

  if (seoPath === '/extension') {
    return [
      '<section style="padding:32px 20px;max-width:960px;margin:0 auto;">',
      '<h1>Haggle Companion Chrome Extension</h1>',
      '<p>Install the Haggle Companion browser extension to compare live prices directly on product pages across top Indian shopping stores and track observed price history.</p>',
      '<p><a href="/deals">Browse Cross-Store Deals</a> · <a href="/">Search Products</a></p>',
      `<nav aria-label="Connected stores"><p>Supported stores: ${storeLinksHtml}</p></nav>`,
      '</section>'
    ].join('\n');
  }

  if (seoPath === '/contact') {
    return [
      '<section style="padding:32px 20px;max-width:960px;margin:0 auto;">',
      '<h1>Contact &amp; Support — Haggle</h1>',
      '<p>Questions about price comparison, drop alerts, or reporting a listing mismatch? Email us at <a href="mailto:haggledeals26@gmail.com">haggledeals26@gmail.com</a>.</p>',
      '<p><a href="/">Back to Haggle Home</a> · <a href="/deals">Cross-Store Deals</a></p>',
      '</section>'
    ].join('\n');
  }

  if (seoPath.startsWith('/platform/')) {
    const id = seoPath.slice('/platform/'.length);
    const match = storeList.find(p => String(p.id).toLowerCase() === id);
    const name = match?.name || id.charAt(0).toUpperCase() + id.slice(1);
    const items = (Array.isArray(platformProducts) ? platformProducts : []).slice(0, 36);
    const listHtml = items.length > 0
      ? `<ul>${items.map(item => {
          const itemName = escapeHtmlText(String(item?.name || item?.title || 'Product').slice(0, 160));
          const price = formatInrSimple(item?.price ?? item?.lowestPrice);
          const pid = String(item?.id || item?.productId || '').trim();
          const href = pid ? `/product/${escapeHtmlAttr(encodeURIComponent(pid))}` : `/platform/${escapeHtmlAttr(id)}`;
          return `<li><a href="${href}">${itemName}</a>${price ? ` — ${escapeHtmlText(price)}` : ''}</li>`;
        }).join('')}</ul>`
      : '';
    return [
      '<section style="padding:32px 20px;max-width:1120px;margin:0 auto;">',
      `<h1>${escapeHtmlText(name)} Price Comparison &amp; Deals</h1>`,
      `<p>Compare real ${escapeHtmlText(name)} India prices against other top Indian shopping platforms, view observed price history, and set instant drop alerts on Haggle.</p>`,
      listHtml,
      '<p><a href="/deals">View Cross-Store Deals</a> · <a href="/">Search Top Stores</a></p>',
      `<nav aria-label="Connected stores"><p>Other stores: ${storeLinksHtml}</p></nav>`,
      '</section>'
    ].filter(Boolean).join('\n');
  }

  return [
    '<section style="padding:32px 20px;max-width:1120px;margin:0 auto;">',
    '<h1>Haggle — Compare Real Prices Across Top Indian Stores</h1>',
    '<p>Search once across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ, JioMart, Nykaa, Meesho, Snapdeal, Shopsy, FirstCry, and IndiaMART. Track genuine price history and set drop alerts.</p>',
    `<p><a href="/deals">Cross-Store Deals &amp; Price Drops</a> · <a href="/extension">Chrome Extension</a> · <a href="/contact">Contact</a></p>`,
    `<nav aria-label="Connected stores"><p>${storeLinksHtml}</p></nav>`,
    '</section>'
  ].join('\n');
}

/**
 * Returns true when an incoming HTTP request targets a legacy/mirror host
 * (e.g. *.onrender.com) while SITE_URL is configured to a custom primary domain.
 */
export function isAlternateHostRequest(req, env = process.env) {
  const canonicalOrigin = sanitizeOrigin(env?.SITE_URL);
  if (!canonicalOrigin) return false;
  const canonicalHost = new URL(canonicalOrigin).hostname.toLowerCase().replace(/^www\./, '');
  const rawHost = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || req?.get?.('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
  if (!rawHost || !/^[a-z0-9.-]+$/i.test(rawHost)) return false;
  const reqApex = rawHost.replace(/^www\./, '');
  return reqApex !== canonicalHost;
}

/**
 * Upgrades raw index.html with complete route-specific or product-specific SEO tags:
 * title, description, keywords, robots, canonical, OpenGraph (incl. product:*),
 * Twitter Cards (incl. label/data), Schema.org JSON-LD @graph, and semantic HTML inside #app-root.
 */
export function injectSeoHead(html, {
  origin,
  reqPath = '/',
  isAlternateHost = false,
  noindex = false,
  initialContentHtml = '',
  initialDataJson = null,
  initialDataScriptId = 'haggleInitialDeals',
  platforms = TOP_PLATFORMS,
  product = null,
  platformProducts = [],
  dealsPayload = null
} = {}) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const productBundle = product ? buildProductSeoBundle(product, safeOrigin, platforms) : null;
  const routeMeta = productBundle || getSeoRouteMeta(reqPath, platforms);
  const canonicalUrl = productBundle ? productBundle.canonicalUrl : `${safeOrigin}${routeMeta.path}`;
  const ogImageUrl = productBundle ? productBundle.image : `${safeOrigin}${DEFAULT_OG_IMAGE_PATH}`;
  const ogImageAlt = productBundle
    ? productBundle.imageAlt
    : `${routeMeta.title}`;
  const ogType = productBundle ? 'product' : 'website';

  let out = String(html || '');
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlText(routeMeta.title)}</title>`);
  out = out.replace(
    /<meta\s+name="description"\s+content="[^"]*">/i,
    `<meta name="description" content="${escapeHtmlAttr(routeMeta.description)}">`
  );
  out = out.replace(
    /<meta\s+property="og:type"\s+content="[^"]*">/i,
    `<meta property="og:type" content="${escapeHtmlAttr(ogType)}">`
  );
  out = out.replace(
    /<meta\s+property="og:title"\s+content="[^"]*">/i,
    `<meta property="og:title" content="${escapeHtmlAttr(routeMeta.title)}">`
  );
  out = out.replace(
    /<meta\s+property="og:description"\s+content="[^"]*">/i,
    `<meta property="og:description" content="${escapeHtmlAttr(routeMeta.description)}">`
  );
  out = out.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*">/i,
    `<meta name="twitter:title" content="${escapeHtmlAttr(routeMeta.title)}">`
  );
  out = out.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*">/i,
    `<meta name="twitter:description" content="${escapeHtmlAttr(routeMeta.description)}">`
  );
  out = out.replace(
    /<link\s+id="canonicalLink"\s+rel="canonical"\s+href="[^"]*">/i,
    `<link id="canonicalLink" rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}">`
  );
  out = out.replace(
    /<meta\s+id="ogUrlMeta"\s+property="og:url"\s+content="[^"]*">/i,
    `<meta id="ogUrlMeta" property="og:url" content="${escapeHtmlAttr(canonicalUrl)}">`
  );
  out = out.replace(
    /<meta\s+property="og:image"\s+content="\/images\/haggle-logo\.jpg\?v=2">/i,
    `<meta property="og:image" content="${escapeHtmlAttr(ogImageUrl)}">`
  );
  out = out.replace(
    /<meta\s+name="twitter:image"\s+content="\/images\/haggle-logo\.jpg\?v=2">/i,
    `<meta name="twitter:image" content="${escapeHtmlAttr(ogImageUrl)}">`
  );
  out = out.replace(
    /<meta\s+property="og:image:alt"\s+content="[^"]*">/i,
    `<meta property="og:image:alt" content="${escapeHtmlAttr(ogImageAlt)}">`
  );
  out = out.replace(
    /<meta\s+name="twitter:image:alt"\s+content="[^"]*">/i,
    `<meta name="twitter:image:alt" content="${escapeHtmlAttr(ogImageAlt)}">`
  );
  if (routeMeta.keywords) {
    if (/<meta\s+name="keywords"\s+content="[^"]*">/i.test(out)) {
      out = out.replace(
        /<meta\s+name="keywords"\s+content="[^"]*">/i,
        `<meta name="keywords" content="${escapeHtmlAttr(routeMeta.keywords)}">`
      );
    }
  }
  out = out.replace(
    '"urlTemplate": "/#/search/{search_term_string}"',
    `"urlTemplate": ${JSON.stringify(`${safeOrigin}/#/search/{search_term_string}`)}`
  );

  // Inject product-specific OpenGraph / Twitter / secure image tags before </head>
  const extraHeadTags = [];
  if (productBundle) {
    if (ogImageUrl.startsWith('https://')) {
      extraHeadTags.push(`<meta property="og:image:secure_url" content="${escapeHtmlAttr(ogImageUrl)}" data-haggle-product-meta="1">`);
    }
    const pm = productBundle.productMeta;
    for (const [key, value] of Object.entries(productAttributes(product))) {
      extraHeadTags.push(`<meta property="product:${key}" content="${escapeHtmlAttr(value)}" data-haggle-product-meta="1">`);
    }
    if (pm.priceAmount) {
      extraHeadTags.push(`<meta property="product:price:amount" content="${escapeHtmlAttr(pm.priceAmount)}" data-haggle-product-meta="1">`);
      extraHeadTags.push(`<meta property="product:price:currency" content="INR" data-haggle-product-meta="1">`);
      extraHeadTags.push(`<meta name="twitter:label1" content="Price" data-haggle-product-meta="1">`);
      extraHeadTags.push(`<meta name="twitter:data1" content="${escapeHtmlAttr(formatInrSimple(pm.priceAmount))}" data-haggle-product-meta="1">`);
    }
    if (pm.store && !product.grocery) {
      extraHeadTags.push(`<meta name="twitter:label2" content="Store" data-haggle-product-meta="1">`);
      extraHeadTags.push(`<meta name="twitter:data2" content="${escapeHtmlAttr(pm.store)}" data-haggle-product-meta="1">`);
    }
    if (pm.brand) {
      extraHeadTags.push(`<meta property="product:brand" content="${escapeHtmlAttr(pm.brand)}" data-haggle-product-meta="1">`);
    }
    if (!product.grocery) extraHeadTags.push(`<meta property="product:availability" content="${escapeHtmlAttr(pm.availability)}" data-haggle-product-meta="1">`);
    if (!product.grocery) extraHeadTags.push(`<meta property="product:condition" content="new" data-haggle-product-meta="1">`);
    extraHeadTags.push(`<meta property="product:retailer_item_id" content="${escapeHtmlAttr(pm.retailerItemId)}" data-haggle-product-meta="1">`);
    if (pm.category) {
      extraHeadTags.push(`<meta property="product:category" content="${escapeHtmlAttr(pm.category)}" data-haggle-product-meta="1">`);
    }
  }

  const jsonLdObj = productBundle
    ? productBundle.jsonLd
    : buildRouteJsonLd({ origin: safeOrigin, reqPath, platforms, dealsPayload, platformProducts });
  if (jsonLdObj) {
    const safeLd = serializeSafeJsonForScript(jsonLdObj);
    const ldId = productBundle ? 'haggleProductJsonLd' : 'haggleSiteJsonLd';
    if (/<script\s+type="application\/ld\+json"\s+id="haggleSiteJsonLd">[\s\S]*?<\/script>/i.test(out)) {
      out = out.replace(
        /<script\s+type="application\/ld\+json"\s+id="haggleSiteJsonLd">[\s\S]*?<\/script>/i,
        `<script type="application/ld+json" id="${ldId}">${safeLd}</script>`
      );
    } else {
      extraHeadTags.push(`<script type="application/ld+json" id="${ldId}">${safeLd}</script>`);
    }
  }

  if (extraHeadTags.length > 0) {
    out = out.replace(/<\/head>/i, `  ${extraHeadTags.join('\n  ')}\n</head>`);
  }

  if (isAlternateHost || noindex) {
    out = out.replace(
      /<meta\s+name="robots"\s+content="[^"]*">/i,
      '<meta name="robots" content="noindex, follow">'
    );
  }
  if (initialContentHtml) {
    out = out.replace(
      /<main\s+id="app-root"[^>]*>[\s\S]*?<\/main>/i,
      `<main id="app-root" class="app-root" role="main">\n${initialContentHtml}\n  </main>`
    );
  }
  if (initialDataJson && typeof initialDataJson === 'object' && /^[a-z0-9-]+$/i.test(initialDataScriptId)) {
    const safeJson = serializeSafeJsonForScript(initialDataJson);
    out = out.replace(
      /<\/body>/i,
      `  <script type="application/json" id="${initialDataScriptId}">${safeJson}</script>\n</body>`
    );
  }
  return out;
}

export { DEFAULT_ROBOTS, DEFAULT_OG_IMAGE_PATH, SITE_KEYWORDS };
