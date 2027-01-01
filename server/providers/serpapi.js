import { eligibleDetailOffer } from '../offer-quality.js';
/**
 * server/providers/serpapi.js — SerpApi Google Shopping & Google Product Adapter
 *
 * Fetches real shopping data from SerpApi.
 * Strictly avoids generating fake homepage/search links.
 * All outbound links must unwrap to real, direct product pages on the Top 20 Indian platforms.
 */

import { validateAndCleanBuyUrl, unwrapTrackingUrl } from '../links.js';
import {
  TOP_PLATFORMS,
  matchPlatform,
  getEligiblePlatformIds,
  filterOffersByPlatformEligibility,
  getPlatformCoverageSummary
} from '../platforms.js';
import { getPriceHistory, recordPrices, getFormattedPriceHistory } from '../db.js';
import { filterRelevantProducts } from '../relevance.js';

const API_URL = 'https://serpapi.com/search.json';
const MAX_RESULTS = 40;

const KNOWN_BRANDS = [
  'Apple', 'Samsung', 'OnePlus', 'Xiaomi', 'Redmi', 'POCO', 'Realme', 'Oppo', 'Vivo',
  'Motorola', 'Google', 'Nothing', 'Sony', 'LG', 'HP', 'Dell', 'Lenovo', 'Acer', 'Asus',
  'MSI', 'Intel', 'AMD', 'Canon', 'Nikon', 'Bose', 'JBL', 'boAt', 'Boat', 'Noise',
  'Fire-Boltt', 'Zebronics', 'Portronics', 'Boult', 'Philips', 'Logitech', 'SanDisk',
  'Seagate', 'Western Digital', 'TP-Link', 'Karbonn', 'Micromax', 'Lava', 'Infinix', 'Tecno',
  'Colgate', 'Oral-B', 'Sensodyne', 'Perfora', 'Agaro', 'Dabur', 'Patanjali', 'Pepsodent',
  'Closeup', 'Nivea', 'Dove', 'Pears', 'Lux', 'Lifebuoy', 'Dettol', 'Himalaya', 'Mamaearth',
  'WOW', 'Garnier', "L'Oreal", "L'Oréal", "Pond's", 'Gillette', 'Beardo', 'Head & Shoulders',
  'Pantene', 'Sunsilk', 'Tresemme', 'Parachute', 'Vaseline', 'Amul', 'Nestle', 'Nestlé',
  'Britannia', 'Parle', 'ITC', 'Aashirvaad', 'Tata', 'Fortune', 'Saffola', 'Cadbury',
  'Whirlpool', 'Bosch', 'Haier', 'Godrej', 'IFB', 'Voltas', 'Blue Star', 'Daikin',
  'Panasonic', 'Bajaj', 'Havells', 'Crompton', 'Orient', 'Usha', 'Prestige', 'Butterfly',
  'Pigeon', 'Hawkins', 'Milton', 'Cello', 'Borosil', 'Wonderchef', 'Kent', 'Aquaguard',
  'Dyson', 'Morphy Richards', 'Lifelong',
  'Nike', 'Adidas', 'Puma', 'Reebok', 'Skechers', 'Under Armour', 'Asics', 'Woodland',
  'Bata', 'Sparx', 'Campus', 'Crocs', "Levi's", 'Pepe Jeans', 'Zara', 'H&M', 'Allen Solly',
  'Van Heusen', 'Peter England', 'Louis Philippe', 'Raymond', 'Fastrack', 'Titan', 'Casio'
];

async function requestSerpApi(params) {
  if (!process.env.SERPAPI_KEY || process.env.SERPAPI_KEY === 'put_your_api_key_here') {
    const error = new Error('SERPAPI_KEY is not configured in .env');
    error.publicMessage = 'Live product search is not configured yet. Add your SerpApi key to .env.';
    throw error;
  }

  const url = new URL(API_URL);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, String(value));
  }

  url.searchParams.set('gl', 'in');
  url.searchParams.set('hl', 'en');
  url.searchParams.set('api_key', process.env.SERPAPI_KEY);

  const response = await fetch(url, {
    signal: AbortSignal.timeout(20000)
  });

  const data = await response.json();

  if (!response.ok || data.error) {
    const error = new Error(data.error || 'SerpApi request failed.');
    error.publicMessage = 'Product search failed. Check your SerpApi key, quota, and API access.';
    throw error;
  }

  return data;
}

function parsePrice(value) {
  if (value == null) return null;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string') return null;

  const match = value.replace(/,/g, '').match(/[\d]+(?:\.\d+)?/);
  if (!match) return null;

  const price = Number(match[0]);
  return Number.isFinite(price) && price >= 0 ? price : null;
}

function getPrice(item) {
  const value = item.extracted_price;
  if (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return parsePrice(item.price);
}

function detectBrand(title, explicitBrand) {
  if (typeof explicitBrand === 'string' && explicitBrand.trim()) {
    return explicitBrand.trim();
  }
  const text = String(title || '').trim();
  if (!text) return 'Other / Unknown';

  const lowerText = text.toLowerCase();
  const sorted = [...KNOWN_BRANDS].sort((a, b) => b.length - a.length);

  for (const brand of sorted) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
    if (regex.test(lowerText)) {
      return brand;
    }
  }

  return 'Other / Unknown';
}

const AD_TRACKING_PARAMS = [
  'srsltid', 'gclid', 'gbraid', 'wbraid', 'cmpid',
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
  'gad_source', 'gad_campaign', 'gclsr'
];

/**
 * Unwraps redirects and preserves any valid, non-Google direct product URL
 * (including retailers outside the hardcoded 12 platforms, such as brand stores).
 */
function extractDirectRetailerUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const unwrapped = unwrapTrackingUrl(rawUrl);
  if (!unwrapped) return null;
  try {
    const parsed = new URL(unwrapped);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (
      host === 'google.com' ||
      host.endsWith('.google.com') ||
      host.startsWith('google.') ||
      host.includes('googleadservices') ||
      host.includes('doubleclick.net')
    ) {
      return null;
    }
    const pathname = parsed.pathname || '/';
    if (pathname === '/' && !parsed.search) return null;
    for (const p of AD_TRACKING_PARAMS) {
      parsed.searchParams.delete(p);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Normalizes an item from Google Shopping response
 */
function normalizeShoppingItem(item) {
  if (!item || !item.title) return null;

  // Only use actual store links (link / offer_link) for URL validation.
  // product_link is a Google internal URL (google.com/search?ibp=oshop&...)
  // and must NOT be fed into validateAndCleanBuyUrl.
  const directUrl = item.link || item.offer_link;

  let buyUrl = null;
  let storeName = item.source || 'Unknown';
  let platform = null;
  let badgeColor = '#059669';

  if (directUrl) {
    // We have an actual store link – validate against Top 12 first (adds affiliate tags)
    const linkCheck = validateAndCleanBuyUrl(directUrl, item.source);
    if (linkCheck.valid && linkCheck.cleanUrl) {
      buyUrl = linkCheck.cleanUrl;
      storeName = linkCheck.storeName || storeName;
      platform = linkCheck.platform || null;
      badgeColor = linkCheck.badgeColor || badgeColor;
    } else {
      // Retailer outside Top 12 (e.g. brand official store / desertcart / ubuy)
      // Preserve the real, unwrapped direct product URL instead of dropping it to null.
      platform = matchPlatform(null, item.source);
      storeName = platform ? platform.name : (item.source || 'Retailer');
      badgeColor = platform?.badgeColor || '#64748B';
      buyUrl = extractDirectRetailerUrl(directUrl);
    }
  } else {
    // No direct store URL – match the source name against Top 12 platforms if available
    platform = matchPlatform(null, item.source);
    storeName = platform ? platform.name : (item.source || 'Retailer');
    badgeColor = platform?.badgeColor || '#64748B';
  }

  const price = getPrice(item);
  const image = item.thumbnail || item.serpapi_thumbnail || null;
  const brand = detectBrand(item.title, item.brand);

  return {
    id: String(item.product_id || `${item.position || 'item'}-${item.title}-${storeName}`),
    productId: item.product_id ? String(item.product_id) : null,
    pageToken: item.immersive_product_page_token || null,
    name: item.title,
    brand,
    image,
    price,
    currency: 'INR',
    store: storeName,
    platformId: platform?.id || null,
    badgeColor,
    buyUrl,
    rating: item.rating != null ? Number(item.rating) : null,
    reviews: item.reviews != null ? Number(item.reviews) : null,
    delivery: item.delivery || null,
    inStock: true
  };
}

const TOP12_ORGANIC_GROUPS = [
  ['amazon', 'flipkart'],
  ['jiomart', 'tatacliq', 'myntra', 'ajio'],
  ['vijaysales', 'poorvika', 'sangeetha', 'paiinternational', 'vivo', 'snapmint'],
  ['nykaa', 'meesho', 'shopsy', 'firstcry', 'snapdeal', 'indiamart', 'bigbasket']
];

function buildCoreSearchQuery(rawTitle = '') {
  let q = String(rawTitle || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(with camera control|camera control|built for apple intelligence|5g mobile phone|mobile phone|smartphone|only on flipkart|no cost emi|official store|india warranty|manufacturer warranty|buy online|latest edition|brand new)\b/gi, ' ')
    .replace(/\b(desert titanium|natural titanium|white titanium|black titanium|phantom black|cosmic black|space black|space grey|space gray|midnight blue|ultramarine|starlight|midnight|obsidian|graphite|titanium|cobalt violet|marble gray|amber yellow|onyx black|black|white|blue|pink|teal|green|yellow|purple|red|gold|silver|grey|gray|lavender|cream|mint|coral|orange|bronze)\b/gi, ' ')
    .replace(/[|:,;–—]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Keep concise first 6 meaningful words so cross-platform matching succeeds
  const words = q.split(' ').filter(Boolean);
  if (words.length > 6) {
    q = words.slice(0, 6).join(' ');
  }
  return q || String(rawTitle || '').trim();
}

const PLATFORM_BY_ID = new Map(TOP_PLATFORMS.map(p => [p.id, p]));

function getDistinctTop12Ids(items = []) {
  const ids = new Set();
  for (const item of items) {
    if (item && item.platformId && PLATFORM_BY_ID.has(item.platformId)) {
      ids.add(item.platformId);
    }
  }
  return ids;
}

function getMissingTop12Ids(items = [], query = '') {
  const present = getDistinctTop12Ids(items);
  const eligibleIds = query ? getEligiblePlatformIds(query) : TOP_PLATFORMS.map(p => p.id);
  return eligibleIds.filter(id => !present.has(id));
}

function extractRichSnippetPrice(r) {
  const extPrice = r?.rich_snippet?.top?.detected_extensions?.price
    ?? r?.rich_snippet?.bottom?.detected_extensions?.price
    ?? null;
  const parsedExt = parsePrice(extPrice);
  if (parsedExt && parsedExt > 0) return parsedExt;

  // Inspect extensions arrays (e.g. ["₹69,900", "In stock"])
  const extLists = [
    ...(Array.isArray(r?.rich_snippet?.top?.extensions) ? r.rich_snippet.top.extensions : []),
    ...(Array.isArray(r?.rich_snippet?.bottom?.extensions) ? r.rich_snippet.bottom.extensions : [])
  ];
  for (const ext of extLists) {
    const m = String(ext || '').match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i);
    if (m) {
      const p = parsePrice(m[1]);
      if (p && p > 0) return p;
    }
  }

  const snippetMatch = String(r?.snippet || '').match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i);
  if (snippetMatch) {
    const p = parsePrice(snippetMatch[1]);
    if (p && p > 0) return p;
  }

  return null;
}

function cleanOrganicTitle(rawTitle, fallback) {
  return String(rawTitle || fallback)
    .replace(/\s*[-|:–—]\s*(Amazon\.in|Amazon India|Flipkart\.com|Flipkart|Myntra|AJIO\.com|AJIO|Nykaa|Tata CLiQ|JioMart|Snapdeal|Meesho|Shopsy|FirstCry|IndiaMART|Vijay Sales|BigBasket|Vivo India|Vivo Store|Vivo|Snapmint|Pai International|Poorvika Mobiles?|Sangeetha Mobiles?).*$/i, '')
    .replace(/\s*Buy Online.*$/i, '')
    .trim() || fallback;
}

/**
 * Queries Google organic results across balanced Top 12 platform groups
 * so Amazon/Flipkart never crowd out the other 10 Indian marketplaces.
 * Only queries groups that contain at least one missing platform ID.
 */
async function searchOrganicTop12Groups(query, targetPlatformIds = null) {
  const cleanQ = String(query || '').trim();
  if (!cleanQ) return [];

  const eligibleIds = getEligiblePlatformIds(cleanQ);
  const eligibleSet = new Set(eligibleIds);
  const targetSet = Array.isArray(targetPlatformIds) && targetPlatformIds.length > 0
    ? new Set(targetPlatformIds.filter(id => eligibleSet.has(id)))
    : eligibleSet;

  // Pick balanced groups covering strictly the eligible missing platforms
  const groupsToQuery = TOP12_ORGANIC_GROUPS
    .map(group => group.filter(id => targetSet.has(id)))
    .filter(group => group.length > 0);

  if (groupsToQuery.length === 0) return [];

  const fetchGroup = async (platformIds, groupIdx) => {
    const domains = platformIds
      .map(id => PLATFORM_BY_ID.get(id)?.domain)
      .filter(Boolean);
    if (domains.length === 0) return [];

    const siteFilter = `(${domains.map(d => `site:${d}`).join(' OR ')})`;
    try {
      const data = await requestSerpApi({
        engine: 'google',
        google_domain: 'google.co.in',
        q: `${cleanQ} ${siteFilter}`,
        num: 20
      });
      const out = [];
      const organic = Array.isArray(data.organic_results) ? data.organic_results : [];
      for (let i = 0; i < organic.length; i++) {
        const r = organic[i];
        const check = validateAndCleanBuyUrl(r.link, r.source || '');
        if (!check.valid || !check.cleanUrl || !check.platform) continue;

        const price = extractRichSnippetPrice(r);
        const title = cleanOrganicTitle(r.title, cleanQ);
        const ratingRaw = r.rich_snippet?.top?.detected_extensions?.rating
          ?? r.rich_snippet?.bottom?.detected_extensions?.rating
          ?? null;
        const reviewsRaw = r.rich_snippet?.top?.detected_extensions?.reviews
          ?? r.rich_snippet?.bottom?.detected_extensions?.reviews
          ?? null;

        out.push({
          id: `org-${check.platform.id}-${groupIdx}-${i}`,
          productId: null,
          pageToken: null,
          name: title,
          brand: detectBrand(title),
          image: r.thumbnail || null,
          price: price && price > 0 ? price : null,
          currency: 'INR',
          store: check.storeName,
          platformId: check.platform.id,
          badgeColor: check.badgeColor || check.platform.badgeColor || '#059669',
          buyUrl: check.cleanUrl,
          rating: ratingRaw != null && Number.isFinite(Number(ratingRaw)) ? Number(ratingRaw) : null,
          reviews: reviewsRaw != null && Number.isFinite(Number(reviewsRaw)) ? Number(reviewsRaw) : null,
          delivery: 'Check on platform',
          inStock: true
        });
      }
      return out;
    } catch {
      return [];
    }
  };

  const results = await Promise.all(groupsToQuery.map((grp, idx) => fetchGroup(grp, idx)));
  return results.flat();
}

const PLATFORM_DEFAULT_QUERIES = {
  amazon: { organic: 'smartphones OR laptops OR headphones OR smartwatch', shopping: 'smartphone laptop headphones' },
  flipkart: { organic: 'smartphones OR laptops OR earbuds OR smart tv', shopping: 'smartphone earbuds laptop' },
  meesho: { organic: 'kurta OR saree OR shoes OR dress', shopping: 'kurta saree shoes' },
  shopsy: { organic: 'earbuds OR smartwatch OR shoes OR kurta', shopping: 'earbuds smartwatch shoes' },
  indiamart: { organic: 'mixer grinder OR led light OR water purifier OR power tools', shopping: 'mixer grinder led light' },
  myntra: { organic: 'running shoes OR t-shirt OR kurta OR jeans', shopping: 'running shoes kurta shirt' },
  ajio: { organic: 'sneakers OR t-shirt OR dress OR jacket', shopping: 'sneakers t-shirt jeans' },
  nykaa: { organic: 'lipstick OR face serum OR moisturizer OR perfume', shopping: 'lipstick serum moisturizer' },
  tatacliq: { organic: 'smartphones OR headphones OR smartwatch OR shoes', shopping: 'headphones smartwatch shoes' },
  jiomart: { organic: 'smartphone OR mixer grinder OR earbuds OR smart tv', shopping: 'smartphone earbuds mixer grinder' },
  firstcry: { organic: 'baby toys OR stroller OR kids wear OR diapers', shopping: 'baby toys stroller diapers' },
  snapdeal: { organic: 'running shoes OR earbuds OR smartwatch OR trimmer', shopping: 'shoes earbuds smartwatch' }
};

function isLikelyProductPage(rawUrl = '') {
  try {
    const parsed = new URL(rawUrl);
    const path = (parsed.pathname || '/').toLowerCase();
    if (path === '/' || path.length < 2) return false;
    const blockedSegments = [
      '/help', '/gp/help', '/customer-service', '/customerservice', '/login', '/signin',
      '/signup', '/register', '/cart', '/checkout', '/account', '/wishlist', '/about',
      '/privacy', '/terms', '/faq', '/contact', '/careers', '/press', '/store-locator',
      '/return-policy', '/shipping-policy', '/seller', '/affiliate', '/gift-card'
    ];
    if (blockedSegments.some(seg => path === seg || path.startsWith(seg + '/'))) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch real, verified products strictly from a single Top 12 Indian platform.
 * Combines site-scoped Google organic results and strictly platform-filtered
 * Google Shopping results so cards have real prices, images, and direct links.
 */
export async function searchByPlatform(platformId, query = '') {
  const normalizedId = String(platformId || '').toLowerCase().trim();
  const platform = PLATFORM_BY_ID.get(normalizedId);
  if (!platform) {
    return { platform: null, query: String(query || '').trim(), currency: 'INR', products: [], count: 0, provider: 'SerpApi' };
  }

  const userQuery = String(query || '').trim();
  const defaults = PLATFORM_DEFAULT_QUERIES[platform.id] || {
    organic: 'best selling products',
    shopping: 'popular products'
  };
  const organicQuery = userQuery || defaults.organic;
  const shoppingQuery = userQuery || defaults.shopping;

  const [organicRes, shoppingRes] = await Promise.allSettled([
    requestSerpApi({
      engine: 'google',
      google_domain: 'google.co.in',
      q: `${organicQuery} site:${platform.domain}`,
      num: 20
    }),
    requestSerpApi({
      engine: 'google_shopping',
      q: userQuery ? `${userQuery} ${platform.name}` : `${shoppingQuery} ${platform.name}`,
      location: 'India'
    })
  ]);

  const candidates = [];

  // 1. Strictly platform-matched Google Shopping items (rich thumbnails + prices)
  if (shoppingRes.status === 'fulfilled') {
    const items = (shoppingRes.value?.shopping_results || []).slice(0, MAX_RESULTS);
    for (const item of items) {
      const norm = normalizeShoppingItem(item);
      if (!norm) continue;
      const urlMatched = norm.buyUrl ? matchPlatform(norm.buyUrl, norm.store)?.id : null;
      const strictId = urlMatched || norm.platformId;
      if (strictId !== platform.id) continue;
      // If a direct buyUrl exists, verify it belongs to this platform
      if (norm.buyUrl && urlMatched && urlMatched !== platform.id) continue;
      candidates.push({
        ...norm,
        store: platform.name,
        platformId: platform.id,
        badgeColor: platform.badgeColor
      });
    }
  }

  // 2. Site-scoped Google organic results (strict domain validation)
  if (organicRes.status === 'fulfilled') {
    const organic = Array.isArray(organicRes.value?.organic_results) ? organicRes.value.organic_results : [];
    for (let i = 0; i < organic.length; i++) {
      const r = organic[i];
      if (!r?.link || !isLikelyProductPage(r.link)) continue;
      const check = validateAndCleanBuyUrl(r.link, platform.name);
      if (!check.valid || !check.cleanUrl || check.platform?.id !== platform.id) continue;

      const price = extractRichSnippetPrice(r);
      const title = cleanOrganicTitle(r.title, userQuery || platform.name);
      if (!title || title.length < 4) continue;
      // Skip generic retailer homepage titles
      const lowerTitle = title.toLowerCase();
      if (lowerTitle === platform.name.toLowerCase() || lowerTitle === platform.domain.toLowerCase()) continue;

      const ratingRaw = r.rich_snippet?.top?.detected_extensions?.rating
        ?? r.rich_snippet?.bottom?.detected_extensions?.rating
        ?? null;
      const reviewsRaw = r.rich_snippet?.top?.detected_extensions?.reviews
        ?? r.rich_snippet?.bottom?.detected_extensions?.reviews
        ?? null;

      candidates.push({
        id: `plat-${platform.id}-${i}-${encodeURIComponent(check.cleanUrl).slice(-20)}`,
        productId: null,
        pageToken: null,
        name: title,
        brand: detectBrand(title),
        image: r.thumbnail || null,
        price: price && price > 0 ? price : null,
        currency: 'INR',
        store: platform.name,
        platformId: platform.id,
        badgeColor: platform.badgeColor,
        buyUrl: check.cleanUrl,
        rating: ratingRaw != null && Number.isFinite(Number(ratingRaw)) ? Number(ratingRaw) : null,
        reviews: reviewsRaw != null && Number.isFinite(Number(reviewsRaw)) ? Number(reviewsRaw) : null,
        delivery: 'Check on platform',
        inStock: true
      });
    }
  }

  // If both upstream requests failed, throw so hybrid falls back cleanly
  if (organicRes.status === 'rejected' && shoppingRes.status === 'rejected') {
    throw organicRes.reason || shoppingRes.reason || new Error('SerpApi platform search failed');
  }

  return {
    platform,
    query: userQuery,
    currency: 'INR',
    products: candidates,
    count: candidates.length,
    provider: `${platform.name} via SerpApi`
  };
}

/**
 * Search Google Shopping via SerpApi
 */
export async function searchShopping(query, options = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return {
      query: cleanQuery,
      currency: 'INR',
      products: [],
      count: 0,
      provider: 'Google Shopping via SerpApi'
    };
  }

  const searchData = await requestSerpApi({
    engine: 'google_shopping',
    q: cleanQuery,
    location: 'India'
  });

  const results = (searchData.shopping_results || []).slice(0, MAX_RESULTS);
  const products = [];
  const seenKeys = new Set();

  const pushUnique = (norm) => {
    if (!norm) return;
    const platKey = norm.platformId ? `${norm.platformId}::${norm.name.toLowerCase()}` : `${String(norm.store || '').toLowerCase()}::${norm.name.toLowerCase()}`;
    if (seenKeys.has(platKey)) return;
    if (norm.productId && seenKeys.has(`pid::${norm.productId}`)) return;
    products.push(norm);
    seenKeys.add(platKey);
    if (norm.productId) seenKeys.add(`pid::${norm.productId}`);
  };

  for (const item of results) {
    pushUnique(normalizeShoppingItem(item));
  }

  // Evaluate BOTH total relevant count AND distinct Top 12 platform coverage
  let relevantProducts = filterRelevantProducts(products, cleanQuery);
  let top12Found = getDistinctTop12Ids(relevantProducts);

  if (relevantProducts.length < 3 || top12Found.size < 3) {
    // Try google_shopping_light (often yields cleaner Indian marketplace hits)
    try {
      const lightData = await requestSerpApi({
        engine: 'google_shopping_light',
        q: cleanQuery
      });
      for (const item of (lightData.shopping_results || []).slice(0, MAX_RESULTS)) {
        pushUnique(normalizeShoppingItem(item));
      }
      relevantProducts = filterRelevantProducts(products, cleanQuery);
      top12Found = getDistinctTop12Ids(relevantProducts);
    } catch {}
  }

  // Run balanced grouped organic search across MISSING Top 12 platforms
  // whenever fewer than 6 distinct Top 12 platforms are represented.
  if (!options.skipOrganic && top12Found.size < 6) {
    const missingIds = getMissingTop12Ids(relevantProducts, cleanQuery);
    const organicItems = await searchOrganicTop12Groups(cleanQuery, missingIds);
    // Keep up to 2 best results per Top 12 platform so every matched platform appears cleanly
    const perPlatCount = new Map();
    for (const item of organicItems) {
      const pid = item.platformId || 'other';
      const cnt = perPlatCount.get(pid) || 0;
      if (cnt >= 2) continue;
      perPlatCount.set(pid, cnt + 1);
      pushUnique(item);
    }
  }

  if (products.length > 0) {
    recordPrices(products.filter(p => p.price && Number.isFinite(p.price))).catch(() => {});
  }

  return {
    query: cleanQuery,
    currency: 'INR',
    products,
    count: products.length,
    provider: 'Google Shopping via SerpApi'
  };
}

/**
 * Fetch product offers and multi-seller pricing for a specific product ID
 */
export async function getProductOffers(productId) {
  const cleanId = String(productId || '').trim();
  if (!cleanId) {
    return { productId: '', productTitle: null, stores: [] };
  }

  const detailData = await requestSerpApi({
    engine: 'google_product',
    product_id: cleanId,
    offer_view: 'true'
  });

  const rawStores = detailData.product_results?.stores || [];
  const stores = [];

  for (let i = 0; i < rawStores.length; i++) {
    const s = rawStores[i];
    const linkCheck = validateAndCleanBuyUrl(s.link, s.name);
    if (!linkCheck.valid || !linkCheck.cleanUrl) continue;

    const price = s.extracted_price ?? parsePrice(s.price);

    stores.push({
      id: `${cleanId}-store-${i}`,
      store: linkCheck.storeName,
      platformId: linkCheck.platform?.id,
      badgeColor: linkCheck.badgeColor,
      title: s.title || detailData.product_results?.title || 'Product Offer',
      price: Number.isFinite(price) ? price : null,
      currency: 'INR',
      buyUrl: linkCheck.cleanUrl,
      delivery: s.delivery || s.details_and_offers?.[0] || 'Standard delivery',
      rating: s.rating != null ? Number(s.rating) : null,
      reviews: s.reviews != null ? Number(s.reviews) : null,
      inStock: s.out_of_stock ? false : true
    });
  }

  stores.sort((a, b) => {
    if (a.price === null && b.price === null) return 0;
    if (a.price === null) return 1;
    if (b.price === null) return -1;
    return a.price - b.price;
  });

  return {
    productId: cleanId,
    productTitle: detailData.product_results?.title || null,
    stores
  };
}

/**
 * Full Product Detail with store comparison, Top 20 platform note, and price history.
 *
 * Resolution strategy (in order):
 * 1. google_immersive_product via pageToken → returns real store links (amazon.in, flipkart, etc.)
 * 2. google_product via product_id → returns seller offers (often small stores)
 * 3. Fallback search using the product title
 * 4. Single-offer fallback from the search result card data passed via options
 */
export async function getProductDetail(productId, options = {}) {
  const cleanId = String(productId || '').trim();
  const searchTitle = options.title || cleanId;
  const stores = [];
  let detailData = null;

  // ─── Strategy 1: Immersive Product API (best source for Top 20 store links) ───
  if (options.pageToken) {
    try {
      const immersiveData = await requestSerpApi({
        engine: 'google_immersive_product',
        page_token: options.pageToken
      });

      if (immersiveData?.product_results) {
        detailData = immersiveData;
      }

      const immersiveStores = immersiveData?.product_results?.stores || [];
      for (let i = 0; i < immersiveStores.length; i++) {
        const s = immersiveStores[i];
        if (!s.link) continue;

        const linkCheck = validateAndCleanBuyUrl(s.link, s.name);
        const directBuyUrl = (linkCheck.valid && linkCheck.cleanUrl)
          ? linkCheck.cleanUrl
          : extractDirectRetailerUrl(s.link);
        if (!directBuyUrl) continue;

        const price = s.extracted_price ?? parsePrice(s.price);
        stores.push({
          id: `${cleanId}-imm-${i}`,
          store: linkCheck.valid ? linkCheck.storeName : (s.name || 'Retailer'),
          platformId: linkCheck.valid ? linkCheck.platform?.id : null,
          badgeColor: linkCheck.valid ? linkCheck.badgeColor : '#64748B',
          title: s.title || searchTitle,
          price: Number.isFinite(price) ? price : null,
          currency: 'INR',
          buyUrl: directBuyUrl,
          delivery: s.shipping === 'Free' ? 'Free delivery' : (s.details_and_offers?.[0] || 'Standard delivery'),
          rating: s.rating != null ? Number(s.rating) : null,
          reviews: s.reviews != null ? Number(s.reviews) : null,
          inStock: !(s.out_of_stock)
        });
      }
    } catch (e) {
      console.error('Immersive product API error:', e.message);
    }
  }

  // ─── Strategy 2: Google Product API (if we have a numeric product_id) ───
  if (stores.length === 0 && cleanId && /^\d+$/.test(cleanId)) {
    try {
      detailData = await requestSerpApi({
        engine: 'google_product',
        product_id: cleanId,
        offer_view: 'true'
      });

      const rawStores = detailData?.product_results?.stores || [];
      for (let i = 0; i < rawStores.length; i++) {
        const s = rawStores[i];
        if (!s.link) continue;

        const linkCheck = validateAndCleanBuyUrl(s.link, s.name);
        const directBuyUrl = (linkCheck.valid && linkCheck.cleanUrl)
          ? linkCheck.cleanUrl
          : extractDirectRetailerUrl(s.link);
        if (!directBuyUrl) continue;

        const price = s.extracted_price ?? parsePrice(s.price);
        stores.push({
          id: `${cleanId}-store-${i}`,
          store: linkCheck.valid ? linkCheck.storeName : (s.name || 'Retailer'),
          platformId: linkCheck.valid ? linkCheck.platform?.id : null,
          badgeColor: linkCheck.valid ? linkCheck.badgeColor : '#64748B',
          title: s.title || detailData?.product_results?.title || searchTitle,
          price: Number.isFinite(price) ? price : null,
          currency: 'INR',
          buyUrl: directBuyUrl,
          delivery: s.delivery || s.details_and_offers?.[0] || 'Standard delivery',
          rating: s.rating != null ? Number(s.rating) : null,
          reviews: s.reviews != null ? Number(s.reviews) : null,
          inStock: !(s.out_of_stock)
        });
      }
    } catch {
      detailData = null;
    }
  }

  // ─── Strategy 3: Direct verified card offer (if card had a valid buyUrl) ───
  if (stores.length === 0 && options.buyUrl) {
    const linkCheck = validateAndCleanBuyUrl(options.buyUrl, options.store);
    if (linkCheck.valid && linkCheck.cleanUrl) {
      const numPrice = options.price ? Number(String(options.price).replace(/[^\d.]/g, '')) : null;
      stores.push({
        fromCard: true,
        id: `${cleanId}-direct`,
        store: linkCheck.storeName,
        platformId: linkCheck.platform?.id,
        badgeColor: linkCheck.badgeColor,
        title: searchTitle,
        price: Number.isFinite(numPrice) ? numPrice : null,
        currency: 'INR',
        buyUrl: linkCheck.cleanUrl,
        delivery: options.delivery || 'Official retailer dispatch',
        rating: options.rating != null ? Number(options.rating) : null,
        reviews: options.reviews != null ? Number(options.reviews) : null,
        inStock: options.inStock !== false
      });
    }
  }

  // ─── Strategy 4: Supplement missing Top 12 platforms across all 12 stores ───
  const getStoreKey = (s) => s?.platformId ? `plat:${s.platformId}` : String(s?.store || '').toLowerCase().trim();
  const upsertStore = (candidate) => {
    const key = getStoreKey(candidate);
    if (!key) return;
    const idx = stores.findIndex(s => getStoreKey(s) === key);
    if (idx === -1) {
      stores.push(candidate);
      return;
    }
    const existing = stores[idx];
    const hasBetterPrice = candidate.price != null && (existing.price == null || candidate.price < existing.price);
    const fillsMissingUrl = !existing.buyUrl && Boolean(candidate.buyUrl) && (candidate.price == null || existing.price == null || candidate.price <= existing.price);
    if (hasBetterPrice) {
      stores[idx] = {
        ...candidate,
        buyUrl: candidate.buyUrl || null,
        platformId: candidate.platformId || existing.platformId || null,
        rating: candidate.rating ?? existing.rating ?? null,
        reviews: candidate.reviews ?? existing.reviews ?? null
      };
    } else if (fillsMissingUrl) {
      stores[idx] = { ...existing, buyUrl: candidate.buyUrl };
    } else if (!existing.buyUrl && candidate.buyUrl) {
      // Attach verified direct URL while keeping existing lower price
      stores[idx] = { ...existing, buyUrl: candidate.buyUrl };
    }
  };

  if (searchTitle) {
    const coreQuery = buildCoreSearchQuery(searchTitle);
    const missingTop12 = getMissingTop12Ids(stores, searchTitle);
    const needShoppingFallback = stores.length < 3 || getDistinctTop12Ids(stores).size < 3;
    const needOrganicTop12 = missingTop12.length >= 2;

    const tasks = [];
    if (needShoppingFallback) {
      tasks.push(
        searchShopping(coreQuery, { skipOrganic: true })
          .then(res => ({ type: 'shopping', items: res.products || [] }))
          .catch(() => ({ type: 'shopping', items: [] }))
      );
    }
    if (needOrganicTop12) {
      tasks.push(
        searchOrganicTop12Groups(coreQuery, missingTop12)
          .then(items => ({ type: 'organic', items: items || [] }))
          .catch(() => ({ type: 'organic', items: [] }))
      );
    }

    const settled = await Promise.all(tasks);
    for (const res of settled) {
      if (res.type === 'shopping') {
        const fallbackProducts = res.items;
        // If we still have 0 stores and a fallback product has a pageToken, resolve immersive offers
        const productWithToken = fallbackProducts.find(p => p.pageToken);
        if (stores.length === 0 && productWithToken && productWithToken.pageToken) {
          try {
            const immData = await requestSerpApi({
              engine: 'google_immersive_product',
              page_token: productWithToken.pageToken
            });
            if (immData?.product_results) {
              detailData = immData;
            }
            const immStores = immData?.product_results?.stores || [];
            for (let i = 0; i < immStores.length; i++) {
              const s = immStores[i];
              if (!s.link) continue;
              const linkCheck = validateAndCleanBuyUrl(s.link, s.name);
              const directBuyUrl = (linkCheck.valid && linkCheck.cleanUrl)
                ? linkCheck.cleanUrl
                : extractDirectRetailerUrl(s.link);
              if (!directBuyUrl) continue;
              const price = s.extracted_price ?? parsePrice(s.price);
              upsertStore({
                id: `${cleanId}-imm-fb-${i}`,
                store: linkCheck.valid ? linkCheck.storeName : (s.name || 'Retailer'),
                platformId: linkCheck.valid ? linkCheck.platform?.id : null,
                badgeColor: linkCheck.valid ? linkCheck.badgeColor : '#64748B',
                title: s.title || searchTitle,
                price: Number.isFinite(price) ? price : null,
                currency: 'INR',
                buyUrl: directBuyUrl,
                delivery: s.shipping === 'Free' ? 'Free delivery' : (s.details_and_offers?.[0] || 'Standard delivery'),
                rating: s.rating != null ? Number(s.rating) : null,
                reviews: s.reviews != null ? Number(s.reviews) : null,
                inStock: !(s.out_of_stock)
              });
            }
          } catch {}
        }

        const relevantFb = filterRelevantProducts(fallbackProducts, coreQuery);
        for (let i = 0; i < relevantFb.length; i++) {
          const p = relevantFb[i];
          // Require a verified direct buyUrl OR a real Top 12 platform match with a price
          if (!p.buyUrl && !(p.platformId && p.price)) continue;
          upsertStore({
            id: `${cleanId}-fb-${i}`,
            store: p.store || 'Unknown',
            platformId: p.platformId || null,
            badgeColor: p.badgeColor || '#059669',
            title: p.name || searchTitle,
            price: p.price,
            currency: 'INR',
            buyUrl: p.buyUrl || null,
            delivery: p.delivery || 'Standard shipping',
            rating: p.rating,
            reviews: p.reviews,
            inStock: Boolean(p.buyUrl)
          });
        }
      } else if (res.type === 'organic') {
        const relevantOrg = filterRelevantProducts(res.items, coreQuery);
        const candidates = relevantOrg.length > 0 ? relevantOrg : res.items;
        for (let i = 0; i < candidates.length; i++) {
          const o = candidates[i];
          if (!o.buyUrl || !o.platformId) continue;
          upsertStore({
            id: `${cleanId}-org-${o.platformId}-${i}`,
            store: o.store,
            platformId: o.platformId,
            badgeColor: o.badgeColor,
            title: o.name || searchTitle,
            price: o.price,
            currency: 'INR',
            buyUrl: o.buyUrl,
            delivery: o.delivery || 'Check on platform',
            rating: o.rating,
            reviews: o.reviews,
            inStock: true
          });
        }
      }
    }
  }

  // ─── Strategy 4: Single offer from the card's own data ───
  if (stores.length === 0 && (options.price || options.store || options.buyUrl)) {
    let cleanBuyUrl = null;
    let platform = null;

    if (options.buyUrl) {
      const linkCheck = validateAndCleanBuyUrl(options.buyUrl, options.store);
      if (linkCheck.valid && linkCheck.cleanUrl) {
        cleanBuyUrl = linkCheck.cleanUrl;
        platform = linkCheck.platform;
      }
    }

    if (!platform && options.store) {
      platform = matchPlatform(null, options.store);
    }

    const numPrice = options.price ? Number(String(options.price).replace(/[^\d.]/g, '')) : null;
    stores.push({
      fromCard: true,
      id: `${cleanId}-initial`,
      store: platform?.name || options.store || 'Retailer',
      platformId: platform?.id || null,
      badgeColor: platform?.badgeColor || '#059669',
      title: searchTitle,
      price: Number.isFinite(numPrice) && numPrice > 0 ? numPrice : null,
      currency: 'INR',
      buyUrl: cleanBuyUrl || null,
      delivery: options.delivery || 'Official retailer dispatch',
      rating: options.rating != null && Number.isFinite(Number(options.rating)) ? Number(options.rating) : null,
      reviews: options.reviews != null && Number.isFinite(Number(options.reviews)) ? Number(options.reviews) : null,
      inStock: options.inStock !== false
    });
  }

  // Sort stores: priced lowest-first (prefer Top 12 + direct URL on ties), then unpriced Top 12 links
  stores.sort((a, b) => {
    if (a.price === null && b.price === null) {
      const aTop = a.platformId ? 0 : 1;
      const bTop = b.platformId ? 0 : 1;
      if (aTop !== bTop) return aTop - bTop;
      return (b.buyUrl ? 1 : 0) - (a.buyUrl ? 1 : 0);
    }
    if (a.price === null) return 1;
    if (b.price === null) return -1;
    if (a.price !== b.price) return a.price - b.price;
    const aTop = a.platformId ? 0 : 1;
    const bTop = b.platformId ? 0 : 1;
    if (aTop !== bTop) return aTop - bTop;
    return (b.buyUrl ? 1 : 0) - (a.buyUrl ? 1 : 0);
  });

  const pr = detailData?.product_results || {};
  const finalTitle = pr.title || options.title || searchTitle || 'Product Details';
  const brand = detectBrand(finalTitle, pr.brand || options.brand);

  const detailContext = { name: finalTitle, brand };
  const eligibleStores = filterOffersByPlatformEligibility(stores.filter(s => eligibleDetailOffer(finalTitle, s)), detailContext, { allowEmptyFallback: false });
  const coverage = getPlatformCoverageSummary(eligibleStores, detailContext);

  const validPrices = eligibleStores.filter(s => s.inStock !== false).map(s => s.price).filter(p => Number.isFinite(p) && p > 0);
  const fallbackOptPrice = options.price ? Number(String(options.price).replace(/[^\d.]/g, '')) : NaN;
  const lowestPrice = validPrices.length > 0
    ? Math.min(...validPrices)
    : (options.inStock !== false && Number.isFinite(fallbackOptPrice) && fallbackOptPrice > 0 ? fallbackOptPrice : null);
  const highestPrice = validPrices.length > 0 ? Math.max(...validPrices) : lowestPrice;
  const avgPrice = validPrices.length > 0
    ? Math.round(validPrices.reduce((sum, p) => sum + p, 0) / validPrices.length)
    : lowestPrice;
  const savings = (lowestPrice && highestPrice && highestPrice > lowestPrice) ? (highestPrice - lowestPrice) : 0;

  const uniquePlatforms = new Set(eligibleStores.map(s => s.store));
  const comparedCount = uniquePlatforms.size;

  let thumbnails = Array.isArray(pr.thumbnails) && pr.thumbnails.length > 0
    ? pr.thumbnails.filter(t => typeof t === 'string' && /^https?:\/\//i.test(t.trim()))
    : [];
  if (thumbnails.length === 0 && typeof options.image === 'string' && /^https?:\/\//i.test(options.image.trim())) {
    thumbnails = [options.image.trim()];
  }

  const priceHistory = await getFormattedPriceHistory(finalTitle, 200);

  if (eligibleStores.length > 0) {
    recordPrices(
      eligibleStores
        .filter(s => !s.fromCard && s.inStock !== false && s.price && Number.isFinite(s.price))
        .map(s => ({
          productId: cleanId,
          name: s.title || finalTitle,
          store: s.store,
          price: s.price,
          currency: 'INR'
        }))
    ).catch(() => {});
  }

  return {
    productId: cleanId,
    title: finalTitle,
    brand,
    category: coverage.category,
    categoryLabel: coverage.categoryLabel,
    description: pr.about_the_product?.description || `${finalTitle} with live multi-platform price comparison across verified Indian retailers.`,
    features: pr.about_the_product?.features || pr.product_attributes || [
      { title: 'Brand', value: brand },
      { title: 'Product Name', value: finalTitle },
      { title: 'Warranty', value: 'Manufacturer warranty applicable at checkout' }
    ],
    thumbnails,
    lowestPrice,
    highestPrice,
    avgPrice,
    savings,
    currency: 'INR',
    rating: pr.rating != null ? Number(pr.rating) : (options.rating != null ? Number(options.rating) : null),
    reviewsCount: pr.reviews != null ? Number(pr.reviews) : (options.reviews != null ? Number(options.reviews) : null),
    stores: eligibleStores,
    comparedCount,
    totalPlatforms: coverage.total,
    top12Coverage: {
      matchedCount: coverage.matchedCount,
      total: coverage.total,
      matchedIds: coverage.matchedIds,
      missingIds: coverage.missingIds
    },
    comparedPlatformsNote: `Compared across ${coverage.matchedCount} of ${coverage.total} relevant platforms (${comparedCount} store${comparedCount === 1 ? '' : 's'} total)`,
    priceHistory,
    availabilityStatus: eligibleStores.length > 0 ? 'AVAILABLE' : 'Currently not available on any platform'
  };
}
