/**
 * server/seo.js — Pure SEO helpers for robots.txt, dynamic sitemap.xml, and safe origin resolution.
 *
 * Never hardcodes a fake domain: uses SITE_URL or APP_URL when configured, otherwise safely
 * derives origin from the incoming HTTP request headers.
 */

import { TOP_PLATFORMS } from './platforms.js';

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

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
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
    'Disallow: /forgot-password.html',
    '',
    `Sitemap: ${safeOrigin}/sitemap.xml`,
    ''
  ].join('\n');
}

export function buildSitemapXml(origin, platforms = TOP_PLATFORMS, nowIso = new Date().toISOString().slice(0, 10)) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(nowIso) ? nowIso : new Date().toISOString().slice(0, 10);

  const staticEntries = [
    { loc: '/', changefreq: 'daily', priority: '1.0' },
    { loc: '/deals', changefreq: 'hourly', priority: '0.9' },
    { loc: '/extension', changefreq: 'weekly', priority: '0.7' },
    { loc: '/contact', changefreq: 'monthly', priority: '0.4' },
    { loc: '/privacy', changefreq: 'yearly', priority: '0.3' },
    { loc: '/terms', changefreq: 'yearly', priority: '0.3' }
  ];

  const platformEntries = (Array.isArray(platforms) ? platforms : [])
    .filter(p => p && typeof p.id === 'string' && /^[a-z0-9-]+$/i.test(p.id))
    .map(p => ({
      loc: `/platform/${encodeURIComponent(p.id)}`,
      changefreq: 'daily',
      priority: '0.8'
    }));

  const urls = [...staticEntries, ...platformEntries]
    .map(entry => [
      '  <url>',
      `    <loc>${escapeXml(`${safeOrigin}${entry.loc}`)}</loc>`,
      `    <lastmod>${escapeXml(lastmod)}</lastmod>`,
      `    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`,
      `    <priority>${escapeXml(entry.priority)}</priority>`,
      '  </url>'
    ].join('\n'))
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    '</urlset>',
    ''
  ].join('\n');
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

function formatInrSimple(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '';
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

function normalizeSeoPath(rawPath = '/') {
  const clean = String(rawPath || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/deals' || clean === '/extension' || clean === '/contact') {
    return clean;
  }
  if (/^\/platform\/[a-z0-9-]+$/i.test(clean)) {
    return clean.toLowerCase();
  }
  return '/';
}

/**
 * Route-specific metadata so crawlers see distinct title & description for every sitemap URL.
 */
export function getSeoRouteMeta(reqPath = '/', platforms = TOP_PLATFORMS) {
  const seoPath = normalizeSeoPath(reqPath);
  if (seoPath === '/deals') {
    return {
      path: seoPath,
      title: 'Cross-Store Deals & Price Drops | Haggle',
      description: 'Discover verified cross-store savings and real observed price drops across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ and more Indian retailers.'
    };
  }
  if (seoPath === '/extension') {
    return {
      path: seoPath,
      title: 'Chrome Extension & Sync Status | Haggle',
      description: 'Download the Haggle Companion browser extension to compare live prices on product pages and track real price drops across 12 Indian stores.'
    };
  }
  if (seoPath === '/contact') {
    return {
      path: seoPath,
      title: 'Contact & Support | Haggle',
      description: 'Reach Haggle support to report price inaccuracies, suggest Indian shopping stores, or ask questions about price drop alerts.'
    };
  }
  if (seoPath.startsWith('/platform/')) {
    const id = seoPath.slice('/platform/'.length);
    const match = (Array.isArray(platforms) ? platforms : []).find(p => p && String(p.id).toLowerCase() === id);
    const name = match?.name || id.charAt(0).toUpperCase() + id.slice(1);
    return {
      path: seoPath,
      title: `${name} Price Tracker & Deals | Haggle`,
      description: `Compare live ${name} India prices against 11 other retailers, inspect observed price history, and set instant price drop alerts on Haggle.`
    };
  }
  return {
    path: '/',
    title: 'Haggle — Compare Real Prices Across 12 Indian Stores',
    description: 'Compare live prices across Amazon, Flipkart, Myntra, AJIO, Tata CLiQ and 7 more Indian stores. Track real price history and set drop alerts.'
  };
}

/**
 * Renders lightweight semantic HTML inside #app-root so search crawlers receive
 * unique, non-empty page content immediately before client JavaScript hydrates.
 */
export function buildInitialRouteHtml({ reqPath = '/', dealsPayload = null, platforms = TOP_PLATFORMS } = {}) {
  const seoPath = normalizeSeoPath(reqPath);
  const storeList = (Array.isArray(platforms) ? platforms : TOP_PLATFORMS)
    .filter(p => p && typeof p.id === 'string' && /^[a-z0-9-]+$/i.test(p.id));
  const storeLinksHtml = storeList
    .map(p => `<a href="/platform/${escapeHtmlAttr(p.id)}">${escapeHtmlText(p.name || p.id)}</a>`)
    .join(' · ');

  if (seoPath === '/deals') {
    const allDeals = Array.isArray(dealsPayload?.allDeals) ? dealsPayload.allDeals.slice(0, 24) : [];
    const stats = dealsPayload?.stats || {};
    const listHtml = allDeals.length > 0
      ? `<ul>${allDeals.map(item => {
          const name = escapeHtmlText(String(item?.name || item?.title || 'Product').slice(0, 160));
          const store = escapeHtmlText(String(item?.store || item?.platform || 'Retailer').slice(0, 60));
          const price = formatInrSimple(item?.lowestPrice ?? item?.price);
          const pid = String(item?.platformId || '').toLowerCase();
          const link = /^[a-z0-9-]+$/.test(pid) ? `/platform/${escapeHtmlAttr(pid)}` : '/deals';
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

  if (seoPath === '/extension') {
    return [
      '<section style="padding:32px 20px;max-width:960px;margin:0 auto;">',
      '<h1>Haggle Companion Chrome Extension</h1>',
      '<p>Install the Haggle Companion browser extension to compare live prices directly on product pages across 12 Indian shopping stores and track observed price history.</p>',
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
    return [
      '<section style="padding:32px 20px;max-width:1120px;margin:0 auto;">',
      `<h1>${escapeHtmlText(name)} Price Comparison &amp; Deals</h1>`,
      `<p>Compare real ${escapeHtmlText(name)} India prices against 11 other major Indian shopping platforms, view observed price history, and set instant drop alerts on Haggle.</p>`,
      '<p><a href="/deals">View Cross-Store Deals</a> · <a href="/">Search All 12 Stores</a></p>',
      `<nav aria-label="Connected stores"><p>Other stores: ${storeLinksHtml}</p></nav>`,
      '</section>'
    ].join('\n');
  }

  return [
    '<section style="padding:32px 20px;max-width:1120px;margin:0 auto;">',
    '<h1>Haggle — Compare Real Prices Across 12 Indian Stores</h1>',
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

function serializeSafeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Upgrades raw index.html with route-specific title, description, absolute canonical,
 * OpenGraph, Twitter, JSON-LD URLs, and semantic initial content inside #app-root.
 * Optionally embeds read-only initial JSON data for instant client hydration without waiting on /api/.
 * Adds noindex,follow on alternate mirror hosts (e.g. *.onrender.com) to avoid duplicate indexing.
 */
export function injectSeoHead(html, { origin, reqPath = '/', isAlternateHost = false, initialContentHtml = '', initialDataJson = null, initialDataScriptId = 'haggleInitialDeals', platforms = TOP_PLATFORMS } = {}) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const meta = getSeoRouteMeta(reqPath, platforms);
  const canonicalUrl = `${safeOrigin}${meta.path}`;
  const ogImageUrl = `${safeOrigin}/images/haggle-logo.jpg?v=2`;

  let out = String(html || '');
  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlText(meta.title)}</title>`);
  out = out.replace(
    /<meta\s+name="description"\s+content="[^"]*">/i,
    `<meta name="description" content="${escapeHtmlAttr(meta.description)}">`
  );
  out = out.replace(
    /<meta\s+property="og:title"\s+content="[^"]*">/i,
    `<meta property="og:title" content="${escapeHtmlAttr(meta.title)}">`
  );
  out = out.replace(
    /<meta\s+property="og:description"\s+content="[^"]*">/i,
    `<meta property="og:description" content="${escapeHtmlAttr(meta.description)}">`
  );
  out = out.replace(
    /<meta\s+name="twitter:title"\s+content="[^"]*">/i,
    `<meta name="twitter:title" content="${escapeHtmlAttr(meta.title)}">`
  );
  out = out.replace(
    /<meta\s+name="twitter:description"\s+content="[^"]*">/i,
    `<meta name="twitter:description" content="${escapeHtmlAttr(meta.description)}">`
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
    '"urlTemplate": "/#/search/{search_term_string}"',
    `"urlTemplate": ${JSON.stringify(`${safeOrigin}/#/search/{search_term_string}`)}`
  );
  if (isAlternateHost) {
    out = out.replace(
      /<meta\s+name="robots"\s+content="index,\s*follow">/i,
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

