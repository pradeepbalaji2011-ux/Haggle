import { saveMonitor } from './grocery-monitor.js';
import 'dotenv/config';
import busRouter, { startBusMonitor } from './routes/buses.js';
import { checkpoint } from './bus-monitor.js';
import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import productsRouter from './routes/products.js';
import authRouter, { handleMeEndpoint } from './auth.js';
import wishlistRouter from './routes/wishlist.js';
import alertsRouter from './routes/alerts.js';
import chatRouter from './routes/chat.js';
import ttsRouter from './routes/tts.js';
import imagesRouter, { getImageProxyMode } from './routes/images.js';
import contactRouter from './routes/contact.js';
import groceryRouter, { groceryDirectory, startGroceryMonitor } from './routes/grocery.js';
import { getFeaturedProducts, getCrossStoreDealsPayload } from './featured.js';
import { getScrapersHealth } from './providers/html-scraper.js';
import { getHybridProviderStatus, searchPlatformProducts, hasSerpApiKey, hasSerperApiKey, SERP_FIRST_PLATFORMS } from './providers/hybrid.js';
import { TOP_PLATFORMS } from './platforms.js';
import { ensureDataDirectory, hydrateUsersFromRemote, getUsersPersistenceStatus, flushUsersRemotePush } from './users.js';
import { startTrendingUpdater } from './chatbot/trending-updater.js';
import { startPriceScheduler, getPriceSchedulerStatus } from './chatbot/scheduler.js';
import { isMailerConfigured, getMailerStatus } from './mailer.js';
import { getPriceHistoryStats, getPriceHistoryPersistenceStatus, hydratePriceHistoryFromRemote, flushPriceHistoryRemotePush } from './db.js';
import { getCatalogStats, upsertCatalogProducts, hydrateCatalogFromRemote, exportCatalogEntries, findCatalogEntry, getCatalogByPlatform, flushCatalogNow, pushCatalogToRemoteNow, backfillCatalogSeo } from './catalog.js';
import { startAutoRefreshScheduler, getRefreshStatus } from './refresh-queue.js';
import { resolveSiteOrigin, buildRobotsTxt, buildSitemapXml, buildSitemapIndexXml, buildPagesSitemapXml, buildPlatformsSitemapXml, buildProductsSitemapXml, isAlternateHostRequest, buildInitialRouteHtml, injectSeoHead, parseProductPath } from './seo.js';
import { computeSeoCoverage, buildFullProductSeo } from './seo-engine.js';
import { applyAffiliateTag, resolveApprovedOutboundUrl, recordOutboundClick, getAffiliateStatus } from './affiliate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.disable('x-powered-by');
// Use TRUST_PROXY_HOPS=2 when proxied through Cloudflare -> Render so req.ip reflects the real visitor IP.
const trustProxyHops = Math.max(1, Math.min(4, Number.parseInt(process.env.TRUST_PROXY_HOPS || '1', 10) || 1));
app.set('trust proxy', trustProxyHops);
const jsonBodyParser = express.json({ limit: '256kb' });
app.use((req, res, next) => {
  // /api/products/catalog/restore uses its own token-gated 4mb parser
  if (req.method === 'POST' && req.path === '/api/products/catalog/restore') {
    return next();
  }
  return jsonBodyParser(req, res, next);
});

// Ensure all responses default to charset=utf-8
app.use((_req, res, next) => {
  res.charset = 'utf-8';
  next();
});

// Baseline security headers on every response (user-data hardening)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' https: http: data: blob:; connect-src 'self' https://cdn.jsdelivr.net https://accounts.google.com; frame-src https://accounts.google.com; media-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'"
  );
  next();
});

// Zero-dependency gzip compression for text/JSON/JS/CSS responses >= 1 KB
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding) || req.method === 'HEAD' || req.headers.range) {
    return next();
  }
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const chunks = [];
  let shouldBuffer = null;

  const isCompressible = () => {
    if (res.getHeader('Content-Encoding') || res.statusCode === 204 || res.statusCode === 304) return false;
    const ct = String(res.getHeader('Content-Type') || '');
    if (/^text\/event-stream/i.test(ct)) return false;
    return /^(text\/|application\/(json|javascript|xml|svg\+xml))/i.test(ct);
  };

  const toBuffer = (chunk, enc) => {
    if (chunk === undefined || chunk === null) return null;
    if (Buffer.isBuffer(chunk)) return chunk;
    return typeof enc === 'string' ? Buffer.from(chunk, enc) : Buffer.from(String(chunk));
  };

  res.write = (chunk, encoding, cb) => {
    const callback = typeof encoding === 'function' ? encoding : cb;
    const enc = typeof encoding === 'string' ? encoding : undefined;
    if (shouldBuffer === null) shouldBuffer = isCompressible();
    if (!shouldBuffer) return enc ? origWrite(chunk, enc, callback) : origWrite(chunk, callback);
    const buf = toBuffer(chunk, enc);
    if (buf) chunks.push(buf);
    if (typeof callback === 'function') callback();
    return true;
  };

  res.end = (chunk, encoding, cb) => {
    const callback = typeof encoding === 'function' ? encoding : cb;
    const enc = typeof encoding === 'string' ? encoding : undefined;
    if (shouldBuffer === null) shouldBuffer = isCompressible();
    if (!shouldBuffer) {
      if (chunk === undefined) return origEnd(callback);
      return enc ? origEnd(chunk, enc, callback) : origEnd(chunk, callback);
    }
    const buf = toBuffer(chunk, enc);
    if (buf) chunks.push(buf);
    const body = Buffer.concat(chunks);
    if (body.length < 1024 || res.headersSent) {
      if (!res.headersSent) res.setHeader('Content-Length', body.length);
      return origEnd(body, callback);
    }
    zlib.gzip(body, { level: 6 }, (err, compressed) => {
      if (err || compressed.length >= body.length || res.headersSent) {
        if (!res.headersSent) res.setHeader('Content-Length', body.length);
        return origEnd(body, callback);
      }
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', compressed.length);
      origEnd(compressed, callback);
    });
  };

  next();
});

// API Routes
app.use('/api/products', productsRouter);
app.use('/api/auth', authRouter);
app.use('/api/wishlist', wishlistRouter);
app.use('/api/alerts', alertsRouter);
app.use('/api/chat', chatRouter);
app.use('/api/tts', ttsRouter);
app.use('/api/contact', contactRouter);
app.use('/api/grocery', groceryRouter);
app.use('/api/buses', busRouter);

// Fast image acceleration proxy (disk-cached, hotlink-protected sources bypassed)
app.use('/api/img', imagesRouter);

// Global /api/me single source of truth for header & profile
app.get('/api/me', handleMeEndpoint);

// Global /api/featured for home page unique cross-category rotating products
app.get('/api/featured', async (req, res) => {
  try {
    const rawExclude = String(req.query?.exclude || '').slice(0, 3000);
    const excludeKeys = rawExclude
      ? rawExclude.split(',').map(s => s.trim().toLowerCase().slice(0, 80)).filter(Boolean).slice(0, 80)
      : [];
    const count = req.query?.count != null ? Number(req.query.count) : 16;
    const fresh = req.query?.fresh === '1' || req.query?.fresh === 'true';
    const data = await getFeaturedProducts({ count, excludeKeys, fresh });
    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
  } catch (err) {
    console.error('[featured] Route error:', err?.message || err);
    res.status(500).json({ error: 'Could not load featured products' });
  }
});

// Platform catalogue for the frontend (name, category, badgeColor)
app.get('/api/platforms', (_req, res) => {
  res.json({
    ok: true,
    count: TOP_PLATFORMS.length,
    platforms: TOP_PLATFORMS.map(p => ({
      id: p.id,
      name: p.name,
      category: p.category,
      badgeColor: p.badgeColor
    }))
  });
});

// Global real-data stats for the home page stats band (cached 5 min)
let statsCache = { data: null, timestamp: 0 };
app.get('/api/stats', (_req, res) => {
  const fallback = { ok: true, platforms: TOP_PLATFORMS.length, realListings: 0, storeOffers: 0, recordedPoints: 0 };
  try {
    const now = Date.now();
    if (statsCache.data && (now - statsCache.timestamp) < 5 * 60 * 1000) {
      return res.json(statsCache.data);
    }
    const { realListings, storeOffers, recordedPoints } = getPriceHistoryStats();
    const stats = {
      ok: true,
      platforms: TOP_PLATFORMS.length,
      realListings,
      storeOffers,
      recordedPoints
    };
    statsCache = { data: stats, timestamp: now };
    res.json(stats);
  } catch {
    res.json(fallback);
  }
});

// Safe affiliate outbound redirect (strictly allowlisted to the 12 approved Indian retailers)
app.get('/api/go', (req, res) => {
  const rawUrl = String(req.query.url || '');
  const platformHint = String(req.query.platform || '');
  const approved = resolveApprovedOutboundUrl(rawUrl, platformHint);
  if (!approved) {
    return res.status(400).json({ ok: false, error: 'Destination must be an approved Indian shopping platform.' });
  }
  const tagged = applyAffiliateTag(approved.url, approved.platform.id);
  recordOutboundClick(approved.platform.id);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.redirect(302, tagged);
});

// Safe, non-secret affiliate coverage & click summary
app.get('/api/affiliate/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, ...getAffiliateStatus() });
});

// Automated SEO Engine status & per-product SEO metadata endpoints
app.get('/api/seo/status', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=60');
  let entries = [];
  try {
    entries = exportCatalogEntries();
  } catch {
    entries = [];
  }
  const coverage = computeSeoCoverage(entries, resolveSiteOrigin(req));
  res.json({ ok: true, ...coverage });
});

app.get('/api/seo/product/:id', (req, res) => {
  const pid = String(req.params.id || '').trim();
  if (!pid || pid.length > 240) {
    return res.status(400).json({ ok: false, error: 'Invalid product ID' });
  }
  const entry = findCatalogEntry({ productId: pid });
  if (!entry) {
    return res.status(404).json({ ok: false, error: 'Product not found in catalog' });
  }
  const { tags, bundle } = buildFullProductSeo(entry, resolveSiteOrigin(req), TOP_PLATFORMS);
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({ ok: true, productId: entry.id, seo: tags, bundle });
});

// Safe public status endpoint for the Haggle Companion download & sync page (#/extension)
app.get('/api/extension/status', (_req, res) => {
  let version = '1.2.6';
  let zipSizeBytes = 0;
  try {
    const manifestPath = path.join(__dirname, '../extension/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (manifest && typeof manifest.version === 'string') version = manifest.version;
  } catch {}
  try {
    const zipPath = path.join(__dirname, '../public/downloads/haggle-companion-extension.zip');
    zipSizeBytes = fs.statSync(zipPath).size;
  } catch {}

  const catalog = getCatalogStats();
  const refresh = getRefreshStatus();
  const affiliate = getAffiliateStatus();

  res.setHeader('Cache-Control', 'public, max-age=30');
  res.json({
    ok: true,
    version,
    downloadUrl: '/downloads/haggle-companion-extension.zip',
    zipSizeBytes,
    catalogTotal: catalog.totalProducts || 0,
    catalogByPlatform: catalog.byPlatform || {},
    refresh: {
      running: Boolean(refresh.running),
      autoRefreshEnabled: Boolean(refresh.autoRefreshEnabled),
      intervalMinutes: refresh.intervalMinutes,
      queueCounts: refresh.queueCounts,
      lastRunAt: refresh.lastRun?.lastRunAt || null,
      lastQueriesChecked: refresh.lastRun?.queriesChecked || 0,
      lastAccepted: refresh.lastRun?.accepted || 0,
      lastAlertsTriggered: refresh.lastRun?.alertsTriggered || 0
    },
    affiliate: {
      configuredCount: affiliate.configuredCount,
      directCount: affiliate.directCount,
      totalPlatforms: affiliate.totalPlatforms,
      cuelinksConfigured: affiliate.cuelinksConfigured
    }
  });
});

// Health check endpoint
app.get('/api/health', (_req, res) => {
  const scrapers = getScrapersHealth();
  const entries = Object.entries(scrapers);
  const blocked = entries.filter(([_, s]) => s.status === 'blocked').map(([id]) => id);
  const responding = entries.filter(([_, s]) => s.status === 'ok').map(([id]) => id);

  const providerStatus = getHybridProviderStatus();
  const catalogStats = getCatalogStats();
  const zeroItemPlatforms = TOP_PLATFORMS
    .map(p => p.id)
    .filter(id => !(catalogStats.byPlatform?.[id] > 0));

  res.json({
    ok: true,
    engine: 'haggle-modular',
    provider: providerStatus.mode,
    providerStatus,
    scheduler: getPriceSchedulerStatus(),
    imageProxyMode: getImageProxyMode(),
    usersPersistence: getUsersPersistenceStatus(),
    catalogPersistence: catalogStats.persistence,
    priceHistoryPersistence: getPriceHistoryPersistenceStatus(),
    zeroItemPlatforms,
    emailConfigured: isMailerConfigured(),
    emailStatus: getMailerStatus(),
    affiliateCoverage: {
      configuredCount: getAffiliateStatus().configuredCount,
      totalPlatforms: TOP_PLATFORMS.length,
      cuelinksConfigured: getAffiliateStatus().cuelinksConfigured
    },
    scrapers,
    notice: blocked.length > 0
      ? `Some stores are temporarily unavailable (${blocked.join(', ')}). Responding stores: ${responding.join(', ') || 'none'}`
      : null
  });
});

// Return JSON 404 for unknown API routes (must be before SPA catch-all)
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Never fall through to the SPA shell for sensitive/internal paths — return hard 404
app.all(/^\/(data|server|node_modules|\.env|\.git)(\/|$)/i, (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// SEO: dynamic robots.txt & sitemap.xml (uses SITE_URL / APP_URL or request origin)
app.get('/robot.txt', (_req, res) => res.redirect(301, '/robots.txt'));
app.get('/sitemap-index.xml', (_req, res) => res.redirect(301, '/sitemap_index.xml'));
app.get('/sitemap-grocery.xml', (req, res) => {
  res.set('Cache-Control', 'public, max-age=3600').type('application/xml')
    .send(buildProductsSitemapXml(resolveSiteOrigin(req), groceryDirectory()));
});
app.get('/robots.txt', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(buildRobotsTxt(resolveSiteOrigin(req)));
});

app.get('/sitemap.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  let catalogProducts = [];
  try {
    catalogProducts = exportCatalogEntries();
  } catch {
    catalogProducts = [];
  }
  res.send(buildSitemapXml(resolveSiteOrigin(req), TOP_PLATFORMS, new Date().toISOString().slice(0, 10), [...catalogProducts, ...groceryDirectory()]));
});

app.get('/sitemap_index.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(buildSitemapIndexXml(resolveSiteOrigin(req), new Date().toISOString().slice(0, 10)));
});

app.get('/sitemap-pages.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(buildPagesSitemapXml(resolveSiteOrigin(req), new Date().toISOString().slice(0, 10)));
});

app.get('/sitemap-platforms.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(buildPlatformsSitemapXml(resolveSiteOrigin(req), TOP_PLATFORMS, new Date().toISOString().slice(0, 10)));
});

app.get('/sitemap-products.xml', (req, res) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  let catalogProducts = [];
  try {
    catalogProducts = exportCatalogEntries();
  } catch {
    catalogProducts = [];
  }
  res.send(buildProductsSitemapXml(resolveSiteOrigin(req), catalogProducts, new Date().toISOString().slice(0, 10)));
});

// Static files & frontend SPA fallback (index: false so index.html gets absolute SEO tags)
app.use(express.static(path.join(__dirname, '../public'), {
  index: false,
  setHeaders: (res, filePath) => {
    if (/sw\.js$/i.test(filePath)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Service-Worker-Allowed', '/');
    } else if (/\.m?js$/i.test(filePath)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache'); // always revalidate (etag keeps it cheap) so updates appear instantly
    } else if (/\.css$/i.test(filePath)) {
      res.setHeader('Content-Type', 'text/css; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache'); // always revalidate so style updates appear instantly
    } else if (/\.html$/i.test(filePath)) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache'); // always fresh entry HTML
    } else if (/\.webmanifest$/i.test(filePath)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
    } else if (/\.json$/i.test(filePath)) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    } else if (/\.(png|jpe?g|gif|svg|webp|ico|woff2?)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=604800'); // static logos/fonts 7d
    }
  }
}));
const indexHtmlPath = path.join(__dirname, '../public/index.html');
let cachedIndexHtml = null;
function loadIndexHtml() {
  if (process.env.NODE_ENV === 'production' && cachedIndexHtml) return cachedIndexHtml;
  const raw = fs.readFileSync(indexHtmlPath, 'utf8');
  if (process.env.NODE_ENV === 'production') cachedIndexHtml = raw;
  return raw;
}
app.get('/privacy', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, '../public/privacy.html'));
});
app.get('/terms', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, '../public/terms.html'));
});
app.get('*', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  try {
    const cleanPath = String(req.path || '/').replace(/\/+$/, '') || '/';
    const origin = resolveSiteOrigin(req);
    let dealsPayload = null;
    let product = null;
    let platformProducts = [];
    let noindex = false;

    const productIdFromPath = parseProductPath(cleanPath);
    if (cleanPath.startsWith('/grocery/item/')) {
      product = groceryDirectory().find(item => '/grocery/item/' + item.id === cleanPath);
      if (!product) { noindex = true; res.status(404); }
    } else if (productIdFromPath) {
      try {
        product = findCatalogEntry({ productId: productIdFromPath });
        if (!product) {
          return res.status(404).type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8">
            <meta name="robots" content="noindex"><meta name="viewport" content="width=device-width, initial-scale=1">
            <title>Product unavailable | Haggle</title><main><h1>Product unavailable</h1>
            <p>This listing is no longer in the catalogue. <a href="/">Search Haggle</a> for current offers.</p></main></html>`);
        }
      } catch {
        product = null;
        noindex = true;
      }
    } else if (cleanPath === '/deals') {
      try {
        dealsPayload = getCrossStoreDealsPayload();
      } catch {
        dealsPayload = null;
      }
    } else if (/^\/platform\/[a-z0-9-]+$/i.test(cleanPath)) {
      const pid = cleanPath.slice('/platform/'.length).toLowerCase();
      try {
        platformProducts = getCatalogByPlatform(pid, '', 36).products || [];
      } catch {
        platformProducts = [];
      }
    }

    const initialContentHtml = buildInitialRouteHtml({
      reqPath: cleanPath,
      dealsPayload,
      platforms: TOP_PLATFORMS,
      product,
      platformProducts,
      origin
    });
    const html = injectSeoHead(loadIndexHtml(), {
      origin,
      reqPath: cleanPath,
      isAlternateHost: isAlternateHostRequest(req),
      noindex,
      initialContentHtml,
      initialDataJson: product || (cleanPath === '/deals' && dealsPayload?.ok ? dealsPayload : null),
      initialDataScriptId: product ? 'haggleInitialProduct' : 'haggleInitialDeals',
      platforms: TOP_PLATFORMS,
      product,
      platformProducts,
      dealsPayload
    });
    res.send(html);
  } catch {
    res.sendFile(indexHtmlPath);
  }
});

// Global error handler (prevents leaking stack traces on malformed JSON or unexpected errors)
app.use((err, _req, res, _next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload is too large.' });
  }
  console.error('[server] Unhandled error:', err?.message || err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Internal server error' });
});

const port = Number(process.env.PORT || 3000);

// Prioritize the 5 SerpApi-first stores that previously had 0/stub coverage, then the rest
const LIVE_WARMUP_PLATFORMS = [
  'nykaa', 'meesho', 'jiomart', 'snapdeal', 'tatacliq',
  'amazon', 'flipkart', 'ajio', 'shopsy', 'firstcry', 'indiamart', 'myntra',
  'vijaysales', 'bigbasket', 'vivo', 'snapmint', 'paiinternational', 'poorvika', 'sangeetha'
];
const MAX_WARMUP_PER_BOOT = 5;

function sleep(ms) {
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

function scheduleCatalogWarmup() {
  if (String(process.env.ENABLE_STARTUP_WARMUP || 'true').trim().toLowerCase() === 'false') {
    console.log('[warmup] Startup catalog warmup disabled via ENABLE_STARTUP_WARMUP=false.');
    return;
  }

  const timer = setTimeout(async () => {
    try {
      const stats = getCatalogStats();
      const hybridStatus = getHybridProviderStatus();
      const canUseSerp = (hasSerperApiKey() && !hybridStatus.serperCooldownActive)
        || (hasSerpApiKey() && !hybridStatus.serpApiCooldownActive);
      const missing = LIVE_WARMUP_PLATFORMS
        .filter(id => !(stats.byPlatform?.[id] > 0))
        .filter(id => !SERP_FIRST_PLATFORMS.has(id) || canUseSerp)
        .slice(0, MAX_WARMUP_PER_BOOT);
      if (missing.length === 0) return;

      let warmed = 0;
      for (let i = 0; i < missing.length; i++) {
        const platformId = missing[i];
        try {
          const result = await searchPlatformProducts(platformId, '');
          const products = Array.isArray(result?.products) ? result.products : [];
          if (products.length > 0) {
            warmed += upsertCatalogProducts(products, 'warmup');
          }
        } catch {
          // Non-fatal: continue warming remaining platforms
        }
        if (i < missing.length - 1) {
          await sleep(2500);
        }
      }

      if (warmed > 0) {
        console.info(`[warmup] Indexed ${warmed} initial live listing(s) for: ${missing.join(', ')}`);
      }
    } catch {
      // Never crash server from background warm-up
    }
  }, 5000);
  if (typeof timer.unref === 'function') timer.unref();
}

async function startServer() {
  try {
    ensureDataDirectory();
    console.log('✓ Haggle database and storage initialized.');

    // Hydrate users/wishlists/alerts, catalog & price history from optional remote Upstash Redis snapshot before warm-up
    await hydrateUsersFromRemote().catch(() => {});
    await hydrateCatalogFromRemote().catch(() => {});
    await hydratePriceHistoryFromRemote().catch(() => {});

    // Run automated SEO Engine backfill across all existing catalog products
    try {
      const seoStats = backfillCatalogSeo();
      console.log(`✓ SEO Engine ready: ${seoStats.enriched} enriched, ${seoStats.skipped} already indexed (${seoStats.total} total).`);
    } catch (err) {
      console.warn('[seo-engine] Startup backfill warning:', err?.message || err);
    }

    // Start background trending, price tracker & optional catalog auto-refresh scheduler
    startTrendingUpdater();
    startPriceScheduler();
    startAutoRefreshScheduler();
    await Promise.all([startBusMonitor(),startGroceryMonitor()]);

    const server = app.listen(port, '0.0.0.0', () => {
      console.log(`Haggle running at http://localhost:${port}`);
      scheduleCatalogWarmup();
    });

    const shutdown = () => {
      Promise.allSettled([
        checkpoint(true),
        saveMonitor(true),
        flushUsersRemotePush(),
        flushCatalogNow().then(() => pushCatalogToRemoteNow()),
        flushPriceHistoryRemotePush()
      ]).catch(() => {});
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 5000).unref();
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch (err) {
    console.error('Failed to initialize Haggle server:', err);
    process.exit(1);
  }
}

startServer();
