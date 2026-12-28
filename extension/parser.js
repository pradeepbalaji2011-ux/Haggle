/**
 * extension/parser.js — Pure HTML Price Extractor & Block Detector (All 12 Indian Stores)
 *
 * Shared by extension/background.js (MV3 module worker) and Node unit tests.
 * Extracts only real, visible/embedded product data from retailer HTML.
 * Never fabricates prices, ratings, or titles.
 */

export const ALLOWED_RETAILER_DOMAINS = [
  ['amazon.in', 'amazon', 'Amazon India'],
  ['flipkart.com', 'flipkart', 'Flipkart'],
  ['myntra.com', 'myntra', 'Myntra'],
  ['ajio.com', 'ajio', 'AJIO'],
  ['tatacliq.com', 'tatacliq', 'Tata CLiQ'],
  ['jiomart.com', 'jiomart', 'JioMart'],
  ['nykaa.com', 'nykaa', 'Nykaa'],
  ['nykaaman.com', 'nykaa', 'Nykaa'],
  ['meesho.com', 'meesho', 'Meesho'],
  ['shopsy.in', 'shopsy', 'Shopsy'],
  ['snapdeal.com', 'snapdeal', 'Snapdeal'],
  ['firstcry.com', 'firstcry', 'FirstCry'],
  ['indiamart.com', 'indiamart', 'IndiaMART']
];

export function matchAllowedRetailer(urlStr) {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    for (const [domain, platformId, store] of ALLOWED_RETAILER_DOMAINS) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        return { platformId, store, url: parsed.toString() };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function decodeBasicEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x20B9;|&#8377;/gi, '₹')
    .replace(/\\u002F/gi, '/')
    .replace(/\\u0026/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts the FIRST valid INR price number from a string or number.
 * Properly handles ranges like "₹1,199.00 — ₹1,499.00" instead of concatenating digits.
 */
export function parsePriceNumber(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 50 && raw <= 10000000 ? Math.round(raw) : null;
  }
  const str = String(raw).replace(/,/g, '');
  const m = str.match(/(\d+(?:\.\d{1,2})?)/);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) && val >= 50 && val <= 10000000 ? Math.round(val) : null;
}

/**
 * Accurate bot/CAPTCHA page detector that avoids false positives on normal product HTML.
 * Only flags real HTTP block statuses, tiny empty shells, or explicit challenge titles/forms.
 */
export function detectBlockPage(html, status) {
  if (status === 403 || status === 429 || status === 503) return true;
  if (!html || html.length < 1200) return true;

  // Check <title> explicitly (normal product pages never use challenge titles)
  const titleMatch = html.match(/<title[^>]*>([\s\S]{0,160}?)<\/title>/i);
  const title = titleMatch ? decodeBasicEntities(titleMatch[1]) : '';
  if (title && /^(?:robot check|access denied|attention required|just a moment|pardon our interruption|are you a human|security check|request blocked|sorry!\s*something went wrong)/i.test(title)) {
    return true;
  }

  // Real Amazon / Cloudflare / PerimeterX challenge widgets (not arbitrary JS strings)
  if (/action=["']\/errors\/validateCaptcha["']/i.test(html) || /id=["']captchacharacters["']/i.test(html)) {
    return true;
  }
  if (/id=["']challenge-form["']/i.test(html) || /id=["']cf-challenge-running["']/i.test(html) || /window\._pxAppId\s*=\s*['"][^'"]+['"][\s\S]{0,500}px-captcha/i.test(html)) {
    return true;
  }
  if (/type the characters you see in this image/i.test(html) || /enter the characters you see below/i.test(html)) {
    return true;
  }

  // Tiny shell with Access Denied text
  if (html.length < 8000 && /access denied|you don't have permission to access/i.test(html)) {
    return true;
  }
  return false;
}

function extractBalancedJsonFromIndex(html, start) {
  if (start < 0 || start >= html.length || html[start] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length && i < start + 900000; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractBalancedJsonByRegex(html, markerRegex) {
  const m = markerRegex.exec(html);
  if (!m) return null;
  const braceIdx = html.indexOf('{', m.index + m[0].length - 1);
  if (braceIdx === -1) return null;
  return extractBalancedJsonFromIndex(html, braceIdx);
}

function extractNextData(html) {
  const m = html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return null;
  try {
    return JSON.parse(m[1].trim());
  } catch {
    return null;
  }
}

const NON_PRODUCT_IMAGE_RE = /\.svg(\?|$|#)|filled-star|empty-star|\/general\/components\/img\/|\/pdp\/components\/img\/|\/icons?\/|via\.placeholder\.com|placeholder\.(?:png|jpe?g|gif|webp)|sprite|1x1|no[-_]?image|default[-_]?(?:img|image|prod)|blank\.gif|pixel\.gif/i;

function normalizeImageUrl(raw) {
  if (typeof raw !== 'string') return '';
  let url = raw.trim();
  if (/^\/\//.test(url)) url = `https:${url}`;
  if (!/^https?:\/\//i.test(url)) return '';
  url = url.replace(/^http:\/\//i, 'https://');
  if (NON_PRODUCT_IMAGE_RE.test(url)) return '';
  return url;
}

function findDeepKey(obj, predicate, maxDepth = 7) {
  if (!obj || typeof obj !== 'object' || maxDepth <= 0) return null;
  if (Array.isArray(obj)) {
    for (let i = 0; i < Math.min(obj.length, 25); i++) {
      const hit = findDeepKey(obj[i], predicate, maxDepth - 1);
      if (hit !== null) return hit;
    }
    return null;
  }
  if (predicate(obj)) return obj;
  const keys = Object.keys(obj);
  for (let i = 0; i < Math.min(keys.length, 60); i++) {
    const val = obj[keys[i]];
    if (val && typeof val === 'object') {
      const hit = findDeepKey(val, predicate, maxDepth - 1);
      if (hit !== null) return hit;
    }
  }
  return null;
}

function extractMyntraFromMyx(html) {
  const data = extractBalancedJsonByRegex(html, /window\.__myx\s*=\s*\{/);
  const pdp = data?.pdpData;
  if (pdp && typeof pdp === 'object') {
    const price = parsePriceNumber(
      pdp.price?.discounted ??
      pdp.discounts?.discountedPrice ??
      pdp.price?.mrp ??
      pdp.sizes?.[0]?.sizeSellerData?.[0]?.discountedPrice ??
      pdp.sizes?.[0]?.sizeSellerData?.[0]?.mrp
    );
    const pdpName = decodeBasicEntities(pdp.name || '');
    const pdpBrand = decodeBasicEntities(pdp.brand?.name || '');
    const name = pdpName && pdpBrand && !pdpName.toLowerCase().startsWith(pdpBrand.toLowerCase())
      ? `${pdpBrand} ${pdpName}`
      : (pdpName || pdpBrand);
    const albumImgs = (pdp.media?.albums?.[0]?.images || [])
      .map(i => i?.src ? normalizeImageUrl(i.src).replace(/h_[^,]+,q_[^,]+,w_[^/]+/, 'h_720,q_90,w_540') : '')
      .filter(Boolean)
      .slice(0, 6);
    const image = albumImgs[0] || '';
    const mrp = parsePriceNumber(pdp.price?.mrp ?? pdp.mrp);
    const specs = [];
    if (pdp.articleAttributes && typeof pdp.articleAttributes === 'object') {
      for (const [k, v] of Object.entries(pdp.articleAttributes)) {
        if (typeof v === 'string' && v.trim() && specs.length < 18) {
          specs.push({ label: decodeBasicEntities(k).slice(0, 60), value: decodeBasicEntities(v).slice(0, 140) });
        }
      }
    }
    const description = Array.isArray(pdp.productDetails)
      ? decodeBasicEntities(pdp.productDetails.map(d => String(d?.description || '').replace(/<[^>]+>/g, ' ')).join(' ')).slice(0, 800)
      : '';
    if (price) {
      return {
        name: name.slice(0, 200),
        price,
        mrp: mrp && mrp > price ? mrp : null,
        image,
        images: albumImgs,
        description,
        specs,
        brand: pdpBrand.slice(0, 80)
      };
    }
  }
  const rxPrice = html.match(/"price"\s*:\s*\{[^{}]{0,260}?"discounted"\s*:\s*(\d{2,7})/i)
    || html.match(/"discountedPrice"\s*:\s*(\d{2,7})/i)
    || html.match(/"pdpData"[\s\S]{0,1600}?"mrp"\s*:\s*(\d{2,7})/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  const rxName = html.match(/"pdpData"\s*:\s*\{[^{}]{0,500}?"name"\s*:\s*"([^"]{5,180})"/i);
  return { name: rxName ? decodeBasicEntities(rxName[1]) : '', price, image: '', brand: '' };
}

function extractMeesho(html) {
  const nextData = extractNextData(html);
  if (nextData) {
    const product = findDeepKey(
      nextData,
      (o) => Boolean((o.min_catalog_price || o.min_product_price || o.discounted_price || o.price) && (o.name || o.product_name))
    );
    if (product) {
      const price = parsePriceNumber(
        product.min_product_price ?? product.discounted_price ?? product.min_catalog_price ?? product.price
      );
      const name = decodeBasicEntities(product.name || product.product_name || '');
      const rawImg = Array.isArray(product.images) ? product.images[0] : (product.image || '');
      if (price) return { name, price, image: normalizeImageUrl(rawImg), brand: '' };
    }
  }
  const rxPrice = html.match(/"(?:min_product_price|discounted_price|min_catalog_price|product_price)"\s*:\s*"?(\d{2,7})"?/i);
  const rxName = html.match(/"product_name"\s*:\s*"([^"]{4,180})"/i) || html.match(/"name"\s*:\s*"([^"]{6,180})"/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  return { name: rxName ? decodeBasicEntities(rxName[1]) : '', price, image: '', brand: '' };
}

function extractAjio(html) {
  const state = extractBalancedJsonByRegex(html, /window\.__PRELOADED_STATE__\s*=\s*\{/);
  const pdp = state?.product?.productDetails;
  if (pdp && typeof pdp === 'object') {
    const price = parsePriceNumber(
      pdp.offerPrice?.value ?? pdp.price?.value ?? pdp.wasPriceData?.value
    );
    const brand = decodeBasicEntities(pdp.brandName || '');
    const title = decodeBasicEntities(pdp.name || '');
    const name = title && brand && !title.toLowerCase().startsWith(brand.toLowerCase())
      ? `${brand} ${title}`
      : (title || brand);
    const imgRaw = pdp.images?.[0]?.url || '';
    if (price) return { name, price, image: normalizeImageUrl(imgRaw), brand };
  }
  const rxPrice = html.match(/"price"\s*:\s*\{[^{}]{0,200}?"value"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i)
    || html.match(/"offerPrice"\s*:\s*\{[^{}]{0,160}?"value"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i)
    || html.match(/class=["'][^"']*prod-sp[^"']*["'][^>]*>[^0-9]{0,20}([\d,]+(?:\.\d{1,2})?)/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  return { name: '', price, image: '', brand: '' };
}

function extractTataCliq(html) {
  const nextData = extractNextData(html);
  const state = nextData || extractBalancedJsonByRegex(html, /window\.__(?:INITIAL|PRELOADED)_STATE__\s*=\s*\{/);
  if (state) {
    const prod = findDeepKey(
      state,
      (o) => Boolean((o.winningSellerPrice || o.price || o.salesPrice || o.mrpPrice) && (o.productTitle || o.productName || o.name))
    );
    if (prod) {
      const price = parsePriceNumber(
        prod.winningSellerPrice?.doubleValue ??
        prod.winningSellerPrice?.value ??
        prod.salesPrice?.doubleValue ??
        prod.price?.sellingPrice?.doubleValue ??
        prod.price?.doubleValue ??
        prod.mrpPrice?.doubleValue ??
        (typeof prod.price === 'number' || typeof prod.price === 'string' ? prod.price : null)
      );
      const name = decodeBasicEntities(prod.productTitle || prod.productName || prod.name || '');
      const brand = decodeBasicEntities(prod.brandname || prod.brandName || '');
      const rawImg = Array.isArray(prod.galleryImagesList) ? prod.galleryImagesList[0]?.galleryImages?.[0]?.value : '';
      if (price) return { name, price, image: normalizeImageUrl(rawImg), brand };
    }
  }
  const rxPrice = html.match(/"(?:winningSellerPrice|salesPrice|sellingPrice)"\s*:\s*\{[^{}]{0,180}?"(?:doubleValue|value)"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i)
    || html.match(/"mrpPrice"\s*:\s*\{[^{}]{0,120}?"doubleValue"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  return { name: '', price, image: '', brand: '' };
}

function extractNykaa(html) {
  const state = extractBalancedJsonByRegex(html, /window\.__PRELOADED_STATE__\s*=\s*\{/);
  const pdp = state?.productPage?.product;
  if (pdp && typeof pdp === 'object') {
    const price = parsePriceNumber(pdp.offerPrice ?? pdp.finalPrice ?? pdp.price ?? pdp.mrp);
    const name = decodeBasicEntities(pdp.name || '');
    const brand = decodeBasicEntities(pdp.brandName || '');
    const image = normalizeImageUrl(pdp.imageUrl || (Array.isArray(pdp.media) ? pdp.media[0]?.url : ''));
    if (price) return { name, price, image, brand };
  }
  const rxPrice = html.match(/"(?:offerPrice|finalPrice)"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i)
    || html.match(/class=["'][^"']*css-1jczs19[^"']*["'][^>]*>[^0-9]{0,20}([\d,]+)/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  return { name: '', price, image: '', brand: '' };
}

function extractJioMart(html) {
  const rxPrice = html.match(/id=["']final_product_price["'][^>]*>[^0-9]{0,30}([\d,]+(?:\.\d{1,2})?)/i)
    || html.match(/"(?:selling_price|final_price|avg_selling_price)"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i)
    || html.match(/data-price=["']([\d,]+(?:\.\d{1,2})?)["']/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  const rxName = html.match(/id=["']pdp_product_name["'][^>]*>([\s\S]{3,180}?)<\//i);
  return { name: rxName ? decodeBasicEntities(rxName[1].replace(/<[^>]+>/g, '')) : '', price, image: '', brand: '' };
}

function extractSnapdeal(html) {
  const rxPrice = html.match(/class=["'][^"']*payBlkBig[^"']*["'][^>]*>[^0-9]{0,20}([\d,]+(?:\.\d{1,2})?)/i)
    || html.match(/itemprop=["']price["'][^>]*content=["']([\d,]+(?:\.\d{1,2})?)["']/i)
    || html.match(/"(?:displayPrice|finalPrice)"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  const rxName = html.match(/class=["'][^"']*pdp-e-i-head[^"']*["'][^>]*>([\s\S]{3,200}?)<\//i);
  return { name: rxName ? decodeBasicEntities(rxName[1].replace(/<[^>]+>/g, '')) : '', price, image: '', brand: '' };
}

function extractFirstCry(html) {
  const rxPrice = html.match(/id=["']original_mrp["'][^>]*>[^0-9]{0,20}([\d,]+(?:\.\d{1,2})?)/i)
    || html.match(/class=["'][^"']*prod-price[^"']*["'][^>]*>[^0-9]{0,20}([\d,]+(?:\.\d{1,2})?)/i)
    || html.match(/"(?:discprice|discounted_price|clubprice|final_price)"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  const rxName = html.match(/id=["']prod_name["'][^>]*>([\s\S]{3,200}?)<\//i);
  return { name: rxName ? decodeBasicEntities(rxName[1].replace(/<[^>]+>/g, '')) : '', price, image: '', brand: '' };
}

function extractIndiaMart(html) {
  const rxPrice = html.match(/class=["'][^"']*(?:price-unit|prc)[^"']*["'][^>]*>[^0-9]{0,20}([\d,]+(?:\.\d{1,2})?)/i)
    || html.match(/"(?:price|fob_price)"\s*:\s*"?(?:₹|Rs\.?\s*)?([\d,]+(?:\.\d{1,2})?)"?/i);
  const price = rxPrice ? parsePriceNumber(rxPrice[1]) : null;
  if (!price) return null;
  return { name: '', price, image: '', brand: '' };
}

function extractAmazon(html) {
  const patterns = [
    /class=["'][^"']*priceToPay[^"']*["'][\s\S]{0,220}?class=["']a-offscreen["'][^>]*>[^0-9]{0,12}([\d,]+(?:\.\d{1,2})?)/i,
    /id=["']corePriceDisplay_desktop_feature_div["'][\s\S]{0,600}?class=["']a-price-whole["'][^>]*>([\d,]+)/i,
    /class=["']a-price-whole["'][^>]*>([\d,]+)/i,
    /"priceAmount"\s*:\s*"?([\d.]+)"?/i,
    /"buyingPrice"\s*:\s*"?([\d.]+)"?/i,
    /"displayPrice"\s*:\s*"(?:₹|INR|\s)*([\d,]+(?:\.\d{1,2})?)"/i,
    /id=["']priceblock_(?:our|deal|sale)price["'][^>]*>[^<]*?([\d,]+(?:\.\d{1,2})?)/i
  ];
  let price = null;
  for (const pat of patterns) {
    const m = html.match(pat);
    if (m) {
      price = parsePriceNumber(m[1]);
      if (price) break;
    }
  }
  const rxName = html.match(/id=["']productTitle["'][^>]*>([\s\S]{3,240}?)<\//i);
  const rxImg = html.match(/"hiRes"\s*:\s*"(https?:\/\/[^"]+)"/i) || html.match(/"large"\s*:\s*"(https?:\/\/m\.media-amazon\.com\/images\/I\/[^"]+)"/i);
  if (!price) return null;
  return {
    name: rxName ? decodeBasicEntities(rxName[1].replace(/<[^>]+>/g, '')) : '',
    price,
    image: rxImg ? normalizeImageUrl(rxImg[1]) : '',
    brand: ''
  };
}

function extractFlipkartFamily(html) {
  const state = extractBalancedJsonByRegex(html, /window\.__INITIAL_STATE__\s*=\s*\{/);
  if (state) {
    const found = findDeepKey(
      state,
      (o) => Boolean((o.finalPrice?.decimalValue || o.finalPrice?.value || o.pricing?.finalPrice?.decimalValue) && (o.title || o.productTitle))
    );
    if (found) {
      const price = parsePriceNumber(
        found.pricing?.finalPrice?.decimalValue ?? found.finalPrice?.decimalValue ?? found.finalPrice?.value
      );
      const name = decodeBasicEntities(found.title || found.productTitle || '');
      if (price) return { name, price, image: '', brand: '' };
    }
  }
  const patterns = [
    /"finalPrice"\s*:\s*\{\s*"currency"\s*:\s*"INR"\s*,\s*"decimalValue"\s*:\s*"?([\d.]+)/i,
    /"sellingPrice"\s*:\s*\{[^{}]{0,140}?"(?:amount|value|decimalValue)"\s*:\s*"?([\d.]+)/i,
    /"currentPrice"\s*:\s*\{[^{}]{0,140}?"(?:amount|value|decimalValue)"\s*:\s*"?([\d.]+)/i,
    /class=["'][^"']*(?:Nx9bqj|CxhGGd|_30jeq3)[^"']*["'][^>]*>[^0-9]{0,20}([\d,]+)/i
  ];
  let price = null;
  for (const pat of patterns) {
    const m = html.match(pat);
    if (m) {
      price = parsePriceNumber(m[1]);
      if (price) break;
    }
  }
  if (!price) return null;
  return { name: '', price, image: '', brand: '' };
}

/**
 * Extracts verified product metadata & price from raw retailer HTML.
 * Returns `{ ..., _reason }`? No — returns product object on success, or `null` when no price found.
 */
export function extractProductFromHtml(html, urlStr, fallbackName = '') {
  const retailer = matchAllowedRetailer(urlStr);
  if (!retailer || !html) return null;

  let name = '';
  let price = null;
  let mrp = null;
  let image = '';
  let images = [];
  let brand = '';
  let description = '';
  let features = [];
  let specs = [];

  const addGalleryImg = (raw) => {
    const clean = normalizeImageUrl(raw);
    if (clean && !images.includes(clean) && images.length < 6) {
      images.push(clean);
    }
  };

  const applyHit = (hit) => {
    if (!hit) return;
    if (!name && hit.name) name = hit.name;
    if (!price && hit.price) price = hit.price;
    if (!mrp && hit.mrp) mrp = hit.mrp;
    if (!image && hit.image) image = hit.image;
    if (Array.isArray(hit.images)) hit.images.forEach(addGalleryImg);
    if (!brand && hit.brand) brand = hit.brand;
    if (!description && hit.description) description = hit.description;
    if (Array.isArray(hit.features) && features.length === 0) features = hit.features.slice(0, 12);
    if (Array.isArray(hit.specs) && specs.length === 0) specs = hit.specs.slice(0, 20);
  };

  // 1. Platform-specific embedded JSON & SSR parsers (highest accuracy)
  switch (retailer.platformId) {
    case 'myntra': applyHit(extractMyntraFromMyx(html)); break;
    case 'meesho': applyHit(extractMeesho(html)); break;
    case 'ajio': applyHit(extractAjio(html)); break;
    case 'tatacliq': applyHit(extractTataCliq(html)); break;
    case 'nykaa': applyHit(extractNykaa(html)); break;
    case 'jiomart': applyHit(extractJioMart(html)); break;
    case 'snapdeal': applyHit(extractSnapdeal(html)); break;
    case 'firstcry': applyHit(extractFirstCry(html)); break;
    case 'indiamart': applyHit(extractIndiaMart(html)); break;
    case 'amazon': applyHit(extractAmazon(html)); break;
    case 'flipkart':
    case 'shopsy':
      applyHit(extractFlipkartFamily(html));
      break;
    default: break;
  }

  // 2. JSON-LD structured data fallback (covers most stores & extracts description/gallery/specs)
  if (!price || !name || !image || !description || specs.length === 0) {
    const ldRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = ldRegex.exec(html)) !== null) {
      try {
        const parsed = JSON.parse(match[1].trim());
        const nodes = Array.isArray(parsed)
          ? parsed
          : (Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed]);
        for (const node of nodes) {
          if (!node || typeof node !== 'object') continue;
          const typeStr = String(Array.isArray(node['@type']) ? node['@type'].join(' ') : (node['@type'] || ''));
          if (!/Product/i.test(typeStr)) continue;
          if (!name && typeof node.name === 'string') name = decodeBasicEntities(node.name).slice(0, 200);
          if (!description && typeof node.description === 'string') {
            description = decodeBasicEntities(node.description.replace(/<[^>]+>/g, ' ')).slice(0, 800);
          }
          if (!brand && node.brand) {
            brand = decodeBasicEntities(typeof node.brand === 'string' ? node.brand : (node.brand.name || '')).slice(0, 80);
          }
          if (node.image) {
            const imgArr = Array.isArray(node.image) ? node.image : [node.image];
            for (const entry of imgArr) {
              const raw = typeof entry === 'string' ? entry : entry?.url;
              if (raw) {
                addGalleryImg(raw);
                if (!image) image = normalizeImageUrl(raw);
              }
            }
          }
          if (Array.isArray(node.additionalProperty) && specs.length === 0) {
            for (const prop of node.additionalProperty.slice(0, 20)) {
              const lbl = decodeBasicEntities(prop?.name || '').slice(0, 60);
              const val = decodeBasicEntities(prop?.value || '').slice(0, 140);
              if (lbl && val) specs.push({ label: lbl, value: val });
            }
          }
          if (!price && node.offers) {
            const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
            for (const offer of offers) {
              const p = parsePriceNumber(offer?.price ?? offer?.lowPrice);
              if (p) {
                price = p;
                break;
              }
            }
          }
        }
      } catch {}
    }
  }

  // 2b. Amazon feature bullets fallback (real product highlights)
  if (retailer.platformId === 'amazon' && features.length === 0) {
    const fbMatch = html.match(/id=["']feature-bullets["'][\s\S]{0,6000}?<ul[^>]*>([\s\S]*?)<\/ul>/i);
    if (fbMatch) {
      const liRe = /<span[^>]*class=["'][^"']*a-list-item[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi;
      let li;
      while ((li = liRe.exec(fbMatch[1])) !== null && features.length < 8) {
        const text = decodeBasicEntities(li[1].replace(/<[^>]+>/g, ' '));
        if (text.length >= 10 && text.length <= 220 && !/^make sure this fits/i.test(text)) {
          features.push(text);
        }
      }
    }
  }

  // 3. OpenGraph / meta fallback
  const getMeta = (pattern) => {
    const m = html.match(pattern);
    return m ? decodeBasicEntities(m[1]) : '';
  };
  if (!name) {
    name = getMeta(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)
      || getMeta(/<meta[^>]+name=["']twitter:title["'][^>]+content=["']([^"']+)["']/i)
      || fallbackName;
  }
  if (!image) {
    const ogImg = getMeta(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    image = normalizeImageUrl(ogImg);
    if (image) addGalleryImg(image);
  } else {
    addGalleryImg(image);
  }
  if (!description) {
    const ogDesc = getMeta(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    if (ogDesc && ogDesc.length >= 25) description = ogDesc.slice(0, 600);
  }
  if (!price) {
    const metaPrice = getMeta(/<meta[^>]+property=["']product:price:amount["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']product:price:amount["']/i)
      || getMeta(/<meta[^>]+property=["']og:price:amount["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:price:amount["']/i)
      || getMeta(/<meta[^>]+itemprop=["']price["'][^>]+content=["']([^"']+)["']/i)
      || getMeta(/<meta[^>]+name=["']twitter:data1["'][^>]+content=["']([^"']+)["']/i);
    price = parsePriceNumber(metaPrice);
  }

  // 4. Last-resort safe embedded price keys
  if (!price) {
    const genericJsonPrice = html.match(/"(?:discountedPrice|sellingPrice|salePrice|offerPrice|final_price|special_price)"\s*:\s*"?(\d{2,7}(?:\.\d{1,2})?)"?/i);
    if (genericJsonPrice) price = parsePriceNumber(genericJsonPrice[1]);
  }

  if (!name) name = fallbackName;
  if (!name || !price) return null;
  const cleanMrp = mrp && mrp > price ? mrp : null;
  return {
    name: cleanTitle(name, retailer.store),
    title: cleanTitle(name, retailer.store),
    price,
    lowestPrice: price,
    ...(cleanMrp ? { mrp: cleanMrp } : {}),
    store: retailer.store,
    platformId: retailer.platformId,
    buyUrl: retailer.url,
    image: image || images[0] || '',
    ...(images.length > 1 ? { images } : {}),
    ...(description ? { description } : {}),
    ...(features.length > 0 ? { features } : {}),
    ...(specs.length > 0 ? { specs } : {}),
    brand: brand || ''
  };
}

function cleanTitle(raw, storeName) {
  let s = decodeBasicEntities(raw).slice(0, 220);
  if (storeName) {
    const escaped = storeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp(`\\s*[|\\-:]\\s*(?:Buy\\s+)?${escaped}.*$`, 'i'), '').trim();
  }
  return s.slice(0, 200);
}

/**
 * Classifies HTML that yielded no price so users get honest diagnostics.
 */
export function classifyMissingPrice(html) {
  if (!html) return 'empty';
  if (/<div[^>]+id=["'](?:__next|root|app)["'][^>]*>\s*<\/div>/i.test(html) && html.length < 30000) {
    return 'js_only';
  }
  return 'no_price';
}
