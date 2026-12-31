/**
 * server/providers/new-stores.js — Live Zero-API Scrapers for Newly Added Indian Retailers
 *
 * Provides real, ₹0-cost live product lookup without SerpApi quota for retailers
 * that serve public search APIs, SSR __NEXT_DATA__, or XML sitemaps + JSON-LD:
 *   - Vijay Sales (dynamic Unbxd public storefront search)
 *   - Poorvika Mobiles (Typesense SSR __NEXT_DATA__)
 *   - Snapmint (Next.js SSR __NEXT_DATA__ product_masters)
 *   - Pai International (XML sitemap + product JSON-LD)
 *   - Vivo Official Store (shop.vivo.com XML sitemap + product JSON-LD)
 *
 * Note: BigBasket and Sangeetha Mobiles return 403 bot-protection blocks from
 * cloud datacenter IPs and rely on SerpApi or Haggle Companion browser sync.
 */

import { validateAndCleanBuyUrl } from '../links.js';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 5500;
const SHORT_TIMEOUT_MS = 3200;

function parsePositiveNumber(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : null;
  const cleaned = String(raw).replace(/,/g, '').match(/[\d]+(?:\.\d+)?/);
  if (!cleaned) return null;
  const n = Number(cleaned[0]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function decodeHtmlEntities(str = '') {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNextData(html) {
  const m = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function extractProductJsonLd(html) {
  const blocks = String(html || '').matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi);
  for (const match of blocks) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const candidates = Array.isArray(parsed)
        ? parsed
        : (Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed]);
      for (const node of candidates) {
        if (node && (node['@type'] === 'Product' || (Array.isArray(node['@type']) && node['@type'].includes('Product')))) {
          return node;
        }
      }
    } catch {
      // Ignore malformed JSON-LD block and keep scanning
    }
  }
  return null;
}

function tokenizeQuery(query = '') {
  return String(query || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2 && !['the', 'and', 'for', 'with', 'new', 'buy', 'online', 'price', 'india'].includes(t));
}

function normalizeImageUrl(raw) {
  if (Array.isArray(raw)) return normalizeImageUrl(raw[0]);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function firstOffer(offers) {
  if (!offers) return null;
  return Array.isArray(offers) ? offers[0] : offers;
}

function isInStockAvailability(val) {
  const s = String(val || '').toLowerCase();
  if (!s) return true;
  if (/out\s*of\s*stock|outofstock|sold\s*out|discontinued|unavailable/.test(s)) return false;
  return true;
}

async function fetchText(url, timeoutMs = DEFAULT_TIMEOUT_MS, accept = 'text/html,application/json;q=0.9,*/*;q=0.8') {
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': accept,
      'Accept-Language': 'en-IN,en;q=0.9'
    },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// ─── 1. Vijay Sales (Dynamic Unbxd Public Search) ────────────────────────────
let _vsConfigCache = { data: null, time: 0 };
const VS_CONFIG_TTL_MS = 12 * 60 * 60 * 1000;

async function getVijaySalesSearchConfig() {
  if (_vsConfigCache.data && Date.now() - _vsConfigCache.time < VS_CONFIG_TTL_MS) {
    return _vsConfigCache.data;
  }
  const html = await fetchText('https://www.vijaysales.com/search-listing?q=mobile', DEFAULT_TIMEOUT_MS);
  const grabHidden = (id) => (
    html.match(new RegExp(`value="([^"]+)"[^>]*id="${id}"`, 'i'))?.[1]
    || html.match(new RegExp(`id="${id}"[^>]*value="([^"]+)"`, 'i'))?.[1]
    || null
  );
  const apiKey = grabHidden('unbxd-apiKey');
  const siteKey = grabHidden('unbxd-siteKey');
  if (!apiKey || !siteKey || !/^[a-zA-Z0-9_-]{8,80}$/.test(apiKey) || !/^[a-zA-Z0-9_-]{8,120}$/.test(siteKey)) {
    throw new Error('Vijay Sales search config unavailable');
  }
  const cfg = { apiKey, siteKey };
  _vsConfigCache = { data: cfg, time: Date.now() };
  return cfg;
}

export async function scrapeVijaySales(query = 'smartphone') {
  const cleanQ = String(query || '').trim() || 'smartphone';
  try {
    const { apiKey, siteKey } = await getVijaySalesSearchConfig();
    const apiUrl = `https://search.unbxd.io/${encodeURIComponent(apiKey)}/${encodeURIComponent(siteKey)}/search?q=${encodeURIComponent(cleanQ)}&rows=24&start=0`;
    const text = await fetchText(apiUrl, DEFAULT_TIMEOUT_MS, 'application/json');
    const json = JSON.parse(text);
    const items = Array.isArray(json?.response?.products) ? json.response.products : [];
    const out = [];
    for (const p of items) {
      const name = decodeHtmlEntities(p.title || p.title1 || p.modelName || '');
      if (!name) continue;
      const rawUrl = typeof p.productUrl === 'string'
        ? (p.productUrl.startsWith('http') ? p.productUrl : `https://www.vijaysales.com${p.productUrl.startsWith('/') ? '' : '/'}${p.productUrl}`)
        : '';
      const check = validateAndCleanBuyUrl(rawUrl, 'Vijay Sales');
      if (!check.valid || !check.cleanUrl) continue;

      const offerPrice = parsePositiveNumber(p.offerPrice);
      const basePrice = parsePositiveNumber(p.price);
      const price = offerPrice && (!basePrice || offerPrice <= basePrice) ? offerPrice : (basePrice || offerPrice);
      if (!price) continue;

      const mrp = parsePositiveNumber(p.mrp);
      const brand = Array.isArray(p.brand) ? String(p.brand[0] || '') : String(p.brand || '');
      const rating = parsePositiveNumber(p.aggregateAverageRating);
      const reviews = parsePositiveNumber(p.aggregateReviewCount || p.aggregateRatingCount);
      const image = normalizeImageUrl(p.imageUrl || p.smallImage || p.thumbnailImage);

      out.push({
        id: `vs-${String(p.sku || p.uniqueId || out.length)}`,
        productId: null,
        pageToken: null,
        name,
        brand: brand || 'Vijay Sales',
        image,
        price,
        mrp: mrp && mrp > price ? mrp : null,
        currency: 'INR',
        store: 'Vijay Sales',
        platformId: 'vijaysales',
        badgeColor: '#E11D48',
        buyUrl: check.cleanUrl,
        rating: rating && rating <= 5 ? rating : null,
        reviews: reviews ? Math.floor(reviews) : null,
        delivery: p.isCod ? 'Delivery & store pickup' : 'Check pincode on Vijay Sales',
        inStock: p.isEcomEnable !== false && p.isEcomEnable !== 'false' && String(p.status || '1') !== '0'
      });
    }
    return out;
  } catch (err) {
    console.warn(`[new-stores] Vijay Sales scrape failed: ${err?.message || err}`);
    return [];
  }
}

// ─── 2. Poorvika Mobiles (Typesense SSR __NEXT_DATA__) ───────────────────────
export async function scrapePoorvika(query = 'smartphone') {
  const cleanQ = String(query || '').trim() || 'smartphone';
  try {
    const html = await fetchText(`https://www.poorvika.com/s?q=${encodeURIComponent(cleanQ)}`, DEFAULT_TIMEOUT_MS);
    const nextData = extractNextData(html);
    const hits = nextData?.props?.pageProps?.data?.results?.[0]?.hits;
    if (!Array.isArray(hits)) return [];

    const out = [];
    for (const hit of hits.slice(0, 28)) {
      const doc = hit?.document;
      if (!doc) continue;
      const name = decodeHtmlEntities(doc.name || '');
      const slug = String(doc.slug || '').replace(/^\/+|\/+$/g, '');
      if (!name || !slug) continue;

      const rawUrl = `https://www.poorvika.com/${slug}/p`;
      const check = validateAndCleanBuyUrl(rawUrl, 'Poorvika Mobiles');
      if (!check.valid || !check.cleanUrl) continue;

      const price = parsePositiveNumber(doc.special_price) || parsePositiveNumber(doc.selling_price) || parsePositiveNumber(doc.price);
      if (!price) continue;
      const mrp = parsePositiveNumber(doc.mrp) || parsePositiveNumber(doc.price);
      const rating = parsePositiveNumber(doc.rating || doc.star_rating);
      const reviews = parsePositiveNumber(doc.review_count);

      out.push({
        id: `pv-${String(doc.id || doc.product_id || out.length)}`,
        productId: null,
        pageToken: null,
        name,
        brand: decodeHtmlEntities(doc.brand_name || (Array.isArray(doc.brands) ? doc.brands[0] : '') || 'Poorvika Mobiles'),
        image: normalizeImageUrl(doc.image || doc.thumb),
        price,
        mrp: mrp && mrp > price ? mrp : null,
        currency: 'INR',
        store: 'Poorvika Mobiles',
        platformId: 'poorvika',
        badgeColor: '#EA580C',
        buyUrl: check.cleanUrl,
        rating: rating && rating > 0 && rating <= 5 ? rating : null,
        reviews: reviews ? Math.floor(reviews) : null,
        delivery: 'Poorvika India delivery',
        inStock: isInStockAvailability(doc.availability || doc.stock_status)
      });
    }
    return out;
  } catch (err) {
    console.warn(`[new-stores] Poorvika scrape failed: ${err?.message || err}`);
    return [];
  }
}

// ─── 3. Snapmint (Next.js SSR __NEXT_DATA__ product_masters) ────────────────
export async function scrapeSnapmint(query = 'smartphone') {
  const cleanQ = String(query || '').trim() || 'smartphone';
  try {
    const html = await fetchText(`https://snapmint.com/search?q=${encodeURIComponent(cleanQ)}`, DEFAULT_TIMEOUT_MS);
    const nextData = extractNextData(html);
    const masters = nextData?.props?.pageProps?.productRes?.product_masters;
    if (!Array.isArray(masters)) return [];

    const out = [];
    for (const pm of masters.slice(0, 28)) {
      if (!pm || pm.active === false) continue;
      const name = decodeHtmlEntities(pm.name || pm.brief_name || '');
      const slug = String(pm.slug || '').replace(/^\/+|\/+$/g, '');
      if (!name || !slug) continue;

      const rawUrl = `https://snapmint.com/p/${slug}`;
      const check = validateAndCleanBuyUrl(rawUrl, 'Snapmint');
      if (!check.valid || !check.cleanUrl) continue;

      const price = parsePositiveNumber(pm.selling_price) || parsePositiveNumber(pm.price);
      if (!price) continue;
      const mrp = parsePositiveNumber(pm.mrp);
      const firstAsset = Array.isArray(pm.product_assets) ? pm.product_assets[0] : null;
      const image = normalizeImageUrl(firstAsset?.large_image || firstAsset?.image || pm.product_url);
      const rating = parsePositiveNumber(pm.rating?.aggregate_rating);
      const reviews = parsePositiveNumber(pm.rating?.total_reviews || pm.rating?.total_ratings);

      out.push({
        id: `sm-${String(pm.id || out.length)}`,
        productId: null,
        pageToken: null,
        name,
        brand: decodeHtmlEntities(pm.brand_master?.name || 'Snapmint'),
        image,
        price,
        mrp: mrp && mrp > price ? mrp : null,
        currency: 'INR',
        store: 'Snapmint',
        platformId: 'snapmint',
        badgeColor: '#16A34A',
        buyUrl: check.cleanUrl,
        rating: rating && rating > 0 && rating <= 5 ? rating : null,
        reviews: reviews ? Math.floor(reviews) : null,
        delivery: pm.delivery_time ? String(pm.delivery_time) : 'EMI & direct delivery on Snapmint',
        inStock: true
      });
    }
    return out;
  } catch (err) {
    console.warn(`[new-stores] Snapmint scrape failed: ${err?.message || err}`);
    return [];
  }
}

// ─── 4. Pai International (XML Sitemap + Product JSON-LD) ────────────────────
let _paiSitemapCache = { urls: [], time: 0 };
const SITEMAP_TTL_MS = 6 * 60 * 60 * 1000;

async function getPaiProductUrls() {
  if (_paiSitemapCache.urls.length > 0 && Date.now() - _paiSitemapCache.time < SITEMAP_TTL_MS) {
    return _paiSitemapCache.urls;
  }
  const xml = await fetchText('https://www.paiinternational.in/sitemap.xml', 7000, 'application/xml,text/xml,*/*');
  const urls = [];
  for (const m of xml.matchAll(/<loc>(https:\/\/www\.paiinternational\.in\/product-details\/[^<]+)<\/loc>/gi)) {
    urls.push(m[1].trim());
  }
  if (urls.length > 0) {
    _paiSitemapCache = { urls, time: Date.now() };
  }
  return urls;
}

async function fetchJsonLdProduct(url, platformMeta) {
  const html = await fetchText(url, SHORT_TIMEOUT_MS);
  const ld = extractProductJsonLd(html);
  if (!ld) return null;

  const offer = firstOffer(ld.offers);
  const price = parsePositiveNumber(offer?.price ?? offer?.lowPrice);
  const name = decodeHtmlEntities(ld.name || '');
  if (!name || !price) return null;

  const check = validateAndCleanBuyUrl(offer?.url || url, platformMeta.name);
  if (!check.valid || !check.cleanUrl) return null;

  const brand = typeof ld.brand === 'string' ? ld.brand : (ld.brand?.name || platformMeta.name);
  const agg = ld.aggregateRating;
  const rating = parsePositiveNumber(agg?.ratingValue);
  const reviews = parsePositiveNumber(agg?.reviewCount || agg?.ratingCount);

  return {
    id: `${platformMeta.prefix}-${encodeURIComponent(String(ld.sku || url)).slice(-24)}`,
    productId: null,
    pageToken: null,
    name,
    brand: decodeHtmlEntities(brand),
    image: normalizeImageUrl(ld.image),
    price,
    mrp: null,
    currency: 'INR',
    store: platformMeta.name,
    platformId: platformMeta.id,
    badgeColor: platformMeta.badgeColor,
    buyUrl: check.cleanUrl,
    rating: rating && rating <= 5 ? rating : null,
    reviews: reviews ? Math.floor(reviews) : null,
    delivery: platformMeta.delivery,
    inStock: isInStockAvailability(offer?.availability)
  };
}

export async function scrapePaiInternational(query = 'smartphone') {
  const tokens = tokenizeQuery(query);
  try {
    const allUrls = await getPaiProductUrls();
    if (allUrls.length === 0) return [];

    let candidates;
    if (tokens.length === 0) {
      candidates = allUrls.slice(0, 10);
    } else {
      candidates = allUrls
        .map(url => {
          const slug = url.toLowerCase();
          let score = 0;
          for (const tok of tokens) {
            if (slug.includes(tok)) score += 1;
          }
          return { url, score };
        })
        .filter(x => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)
        .map(x => x.url);
    }

    // Fallback to fresh phone/appliance picks when a broad category word like "smartphones" misses exact slug wording
    if (candidates.length === 0 && /phone|mobile|smart/i.test(query)) {
      candidates = allUrls.filter(u => /5g|iphone|samsung|oneplus|vivo|redmi|oppo|realme|motorola/i.test(u)).slice(0, 10);
    }
    if (candidates.length === 0 && /tv|television/i.test(query)) {
      candidates = allUrls.filter(u => /tv|led|oled|qled/i.test(u)).slice(0, 10);
    }
    if (candidates.length === 0 && /laptop/i.test(query)) {
      candidates = allUrls.filter(u => /laptop|macbook|hp-|dell-|lenovo|asus/i.test(u)).slice(0, 10);
    }
    if (candidates.length === 0 && /fridge|refrigerator/i.test(query)) {
      candidates = allUrls.filter(u => /refrigerator|fridge/i.test(u)).slice(0, 10);
    }
    if (candidates.length === 0 && /mixer|kitchen|microwave|appliance/i.test(query)) {
      candidates = allUrls.filter(u => /mixer|microwave|grinder|oven|kettle|air-fryer/i.test(u)).slice(0, 10);
    }

    if (candidates.length === 0) return [];

    const settled = await Promise.allSettled(
      candidates.slice(0, 8).map(url => fetchJsonLdProduct(url, {
        id: 'paiinternational',
        name: 'Pai International',
        prefix: 'pai',
        badgeColor: '#DC2626',
        delivery: 'Pai International delivery'
      }))
    );
    return settled.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
  } catch (err) {
    console.warn(`[new-stores] Pai International scrape failed: ${err?.message || err}`);
    return [];
  }
}

// ─── 5. Vivo Official Store (shop.vivo.com Sitemap + JSON-LD Catalog Cache) ───
let _vivoCatalogCache = { items: [], time: 0 };

async function loadVivoOfficialCatalog() {
  if (_vivoCatalogCache.items.length > 0 && Date.now() - _vivoCatalogCache.time < SITEMAP_TTL_MS) {
    return _vivoCatalogCache.items;
  }
  const xml = await fetchText('https://shop.vivo.com/in/sitemap.xml', DEFAULT_TIMEOUT_MS, 'application/xml,text/xml,*/*');
  const productUrls = [];
  for (const m of xml.matchAll(/<loc>(https:\/\/shop\.vivo\.com\/in\/product\/\d+)<\/loc>/gi)) {
    productUrls.push(m[1].trim());
  }
  const settled = await Promise.allSettled(
    productUrls.slice(0, 18).map(url => fetchJsonLdProduct(url, {
      id: 'vivo',
      name: 'Vivo',
      prefix: 'vv',
      badgeColor: '#415FFF',
      delivery: 'Official Vivo India Store'
    }))
  );
  const items = settled.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
  if (items.length > 0) {
    _vivoCatalogCache = { items, time: Date.now() };
  }
  return items;
}

export async function scrapeVivo(query = '') {
  const cleanQ = String(query || '').trim().toLowerCase();
  try {
    const items = await loadVivoOfficialCatalog();
    if (!cleanQ || /^(vivo|phone|phones|smartphone|smartphones|popular|mobile|mobiles)$/i.test(cleanQ)) {
      return items;
    }
    const tokens = tokenizeQuery(cleanQ).filter(t => t !== 'vivo');
    if (tokens.length === 0) return items;
    const matched = items.filter(p => {
      const hay = `${p.name} ${p.brand}`.toLowerCase();
      return tokens.some(t => hay.includes(t));
    });
    return matched;
  } catch (err) {
    console.warn(`[new-stores] Vivo scrape failed: ${err?.message || err}`);
    return [];
  }
}

export const NEW_STORE_SCRAPERS = {
  vijaysales: scrapeVijaySales,
  poorvika: scrapePoorvika,
  snapmint: scrapeSnapmint,
  paiinternational: scrapePaiInternational,
  vivo: scrapeVivo
};
