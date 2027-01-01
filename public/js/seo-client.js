/**
 * public/js/seo-client.js — Client-side Product Card SEO Microdata & ItemList JSON-LD Helpers
 *
 * Ensures EVERY rendered product card carries complete Schema.org Product
 * microdata, descriptive SEO alt/title/aria-label attributes, and factual
 * keywords — and keeps a live ItemList JSON-LD script in <head> for listings.
 * Never fabricates prices, ratings, reviews, or brands.
 */

const INVALID_BRAND_RE = /^(other(\s*\/\s*unknown)?|unknown|n\/a|na|none|null|generic|unbranded|no\s*brand|assorted|-)$/i;
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'pack', 'pcs', 'set',
  'new', 'best', 'only', 'all', 'one', 'two', 'size', 'free', 'inch', 'cms', 'off'
]);

function escAttr(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cleanStr(val = '', maxLen = 200) {
  return String(val || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function isValidSeoBrand(raw = '') {
  const clean = cleanStr(raw, 80);
  if (!clean || clean.length < 2) return false;
  return !INVALID_BRAND_RE.test(clean);
}

export function inferClientCategory(product = {}) {
  const existing = cleanStr(product?.seo?.category || product?.categoryLabel || product?.category || '', 80);
  if (existing && !/^(general|other|unknown|misc)$/i.test(existing)) return existing;
  const text = `${product?.name || product?.title || ''} ${product?.brand || ''}`;
  if (/\b(iphone|smartphone|mobile|5g phone|4g phone|galaxy\s+[smazf]\d+|oneplus|redmi|poco|realme|iqoo|motorola|vivo|oppo|pixel|narzo)\b/i.test(text)) return 'Smartphones & Mobiles';
  if (/\b(laptop|macbook|notebook|ultrabook|chromebook|thinkpad|ideapad|vivobook|zenbook)\b/i.test(text)) return 'Laptops & Computers';
  if (/\b(headphone|earbud|earphone|airpods|tws|neckband|soundbar|speaker|xm5|xm4|airdopes)\b/i.test(text)) return 'Headphones & Audio';
  if (/\b(smartwatch|smart watch|apple watch|fitness band|amoled.*calling)\b/i.test(text)) return 'Smartwatches & Wearables';
  if (/\b(smart tv|led tv|oled tv|qled tv|4k tv|television|projector)\b/i.test(text)) return 'Televisions & Home Entertainment';
  if (/\b(tablet|ipad|galaxy tab|kindle)\b/i.test(text)) return 'Tablets & e-Readers';
  if (/\b(refrigerator|fridge|washing machine|air conditioner|microwave|mixer|air fryer|kettle|vacuum|geyser)\b/i.test(text)) return 'Home & Kitchen Appliances';
  if (/\b(shoes?|sneakers?|running shoes?|loafers?|sandals?|slippers?|crocs|boots?)\b/i.test(text)) return 'Shoes & Footwear';
  if (/\b(t-?shirt|shirt|kurta|kurti|saree|jeans|trouser|hoodie|jacket|dress|blazer|shorts|polo)\b/i.test(text)) return 'Fashion & Apparel';
  if (/\b(serum|moisturizer|sunscreen|lipstick|perfume|shampoo|face\s*wash|cream|makeup|trimmer)\b/i.test(text)) return 'Beauty & Personal Care';
  if (/\b(camera|dslr|mirrorless|gopro|tripod|lens)\b/i.test(text)) return 'Cameras & Photography';
  if (/\b(ps5|playstation|xbox|nintendo|gaming|controller|keyboard|mouse|monitor)\b/i.test(text)) return 'Gaming & Accessories';
  if (/\b(backpack|trolley|suitcase|luggage|duffel|laptop bag|handbag|wallet)\b/i.test(text)) return 'Bags, Luggage & Travel';
  if (/\b(baby|diapers?|stroller|kids?|toy|toys)\b/i.test(text)) return 'Baby & Kids';
  if (/\b(milk|atta|rice|oil|ghee|butter|paneer|dal|tea|coffee|detergent|soap|maggi|oats|grocery)\b/i.test(text)) return 'Grocery & Daily Essentials';
  return 'Online Shopping India';
}

import { productAttributes, attributeKeywords } from './product-attributes.js';
export function buildCardKeywords(product = {}, cleanName = '', cleanBrand = '', primaryStore = '', category = '') {
  if (product?.seo?.keywords) return String(product.seo.keywords);
  const kw = [];
  const push = (val) => {
    const c = cleanStr(val, 80);
    if (!c) return;
    if (!kw.some(e => e.toLowerCase() === c.toLowerCase())) kw.push(c);
  };
  const shortTitle = cleanName.slice(0, 60).trim();
  if (shortTitle) {
    push(shortTitle);
    push(`${shortTitle} price in India`);
    push(`${shortTitle} lowest price`);
    push(`${shortTitle} price history`);
  }
  if (cleanBrand) {
    push(cleanBrand);
    push(`${cleanBrand} India`);
  }
  if (category) push(category);
  for (const term of attributeKeywords(product)) push(term);
  if (primaryStore) push(`${primaryStore} price`);
  const tokens = cleanName
    .replace(/[^\w\s+-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 3 && !STOP_WORDS.has(t.toLowerCase()))
    .slice(0, 6);
  for (const t of tokens) push(t);
  push('price comparison India');
  push('Haggle');
  return kw.slice(0, 18).join(', ');
}



/**
 * Generates hidden Schema.org Product microdata tags to embed cleanly inside
 * any product card without altering its visual layout.
 */
export function buildCardSeoMicrodata({
  product = {},
  prodId = '',
  name = '',
  brand = '',
  store = '',
  price = null,
  image = '',
  inStock = true,
  rating = null,
  reviews = null,
  category = ''
} = {}) {
  const safeName = cleanStr(name, 180);
  const safeId = cleanStr(product.seo?.canonicalPath ? product.id : (prodId || product.id), 200);
  const safeBrand = isValidSeoBrand(brand) ? cleanStr(brand, 60) : '';
  const safeStore = cleanStr(store, 80);
  const safeCat = cleanStr(category || inferClientCategory({ ...product, name: safeName, brand: safeBrand }), 80);
  const numPrice = Number(price);
  const hasPrice = Number.isFinite(numPrice) && numPrice > 0;
  const priceText = hasPrice ? `₹${Math.round(numPrice).toLocaleString('en-IN')}` : '';
  const safeCanonicalPath = product.groceryPath || (safeId ? `/product/${encodeURIComponent(safeId)}` : '/');
  const keywords = buildCardKeywords(product, safeName, safeBrand, safeStore, safeCat);
  const description = cleanStr(
    product?.seo?.metaDescription ||
      (hasPrice
        ? `Compare ${safeName}${safeBrand ? ` by ${safeBrand}` : ''} starting at ${priceText} on ${safeStore}. Track price history on Haggle.`
        : `Compare live prices and price history for ${safeName} on ${safeStore} and top Indian stores on Haggle.`),
    160
  );
  const altText = cleanStr(
    product?.seo?.imageAlt || `${safeName}${safeBrand ? ` by ${safeBrand}` : ''}${priceText ? ` — ${priceText} on ${safeStore}` : ` on ${safeStore}`}`,
    125
  );
  const validUntil = cleanStr(product.priceValidUntil || '', 10);
  const numRating = Number(rating);
  const numReviews = Number(reviews);
  const hasAggRating = Number.isFinite(numRating) && numRating >= 1 && numRating <= 5 && Number.isFinite(numReviews) && numReviews > 0;
  const availUrl = inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock';

  const parts = [
    ...Object.entries(productAttributes(product)).map(([key, value]) =>
      `<meta itemprop="${key}" content="${escAttr(value)}">`),
    safeId ? `<meta itemprop="sku" content="${escAttr(safeId)}">` : '',
    safeName ? `<meta itemprop="name" content="${escAttr(safeName)}">` : '',
    description ? `<meta itemprop="description" content="${escAttr(description)}">` : '',
    keywords ? `<meta itemprop="keywords" content="${escAttr(keywords)}">` : '',
    safeCat ? `<meta itemprop="category" content="${escAttr(safeCat)}">` : '',
    `<meta itemprop="url" content="${escAttr(safeCanonicalPath)}">`,
    image && /^https?:\/\//i.test(image) ? `<meta itemprop="image" content="${escAttr(image)}">` : '',
    safeBrand
      ? `<span itemprop="brand" itemscope itemtype="https://schema.org/Brand" hidden><meta itemprop="name" content="${escAttr(safeBrand)}"></span>`
      : '',
    hasPrice
      ? `<span itemprop="offers" itemscope itemtype="https://schema.org/Offer" hidden>` +
          `<meta itemprop="priceCurrency" content="INR">` +
          `<meta itemprop="price" content="${numPrice}">` +
          (validUntil ? `<meta itemprop="priceValidUntil" content="${escAttr(validUntil)}">` : '') +
          `<link itemprop="availability" href="${availUrl}">` +
          `<link itemprop="itemCondition" href="https://schema.org/NewCondition">` +
          `<meta itemprop="url" content="${escAttr(safeCanonicalPath)}">` +
          `<span itemprop="seller" itemscope itemtype="https://schema.org/Organization"><meta itemprop="name" content="${escAttr(safeStore)}"></span>` +
        `</span>`
      : '',
    hasAggRating
      ? `<span itemprop="aggregateRating" itemscope itemtype="https://schema.org/AggregateRating" hidden>` +
          `<meta itemprop="ratingValue" content="${numRating.toFixed(1)}">` +
          `<meta itemprop="reviewCount" content="${Math.floor(numReviews)}">` +
          `<meta itemprop="bestRating" content="5">` +
          `<meta itemprop="worstRating" content="1">` +
        `</span>`
      : ''
  ];

  return {
    microdataHtml: parts.filter(Boolean).join(''),
    altText,
    keywords,
    category: safeCat,
    brand: safeBrand,
    canonicalPath: safeCanonicalPath,
    description,
    dataAttrs: `data-seo-category="${escAttr(safeCat)}" data-seo-brand="${escAttr(safeBrand)}" data-seo-store="${escAttr(safeStore)}" data-seo-keywords="${escAttr(keywords)}"${hasPrice ? ` data-seo-price="${numPrice}"` : ''}`
  };
}

/**
 * Injects or refreshes a Schema.org ItemList JSON-LD script for any rendered product grid
 * (home deals, search results, platform listings, deals page).
 */
export function updateListJsonLd(products = [], { listName = 'Featured Products', pagePath = '/' } = {}) {
  try {
    const existing = document.getElementById('haggleListJsonLd');
    if (existing) existing.remove();
    const list = Array.isArray(products) ? products : [];
    if (list.length === 0) return;

    const origin = window.location.origin;
    const itemListElement = list.map((p, idx) => {
      const pid = cleanStr(p?.id || p?.productId || '', 160);
      const name = cleanStr(p?.name || p?.title || 'Product', 160);
      const price = Number(p?.price ?? p?.lowestPrice);
      const brand = isValidSeoBrand(p?.brand) ? cleanStr(p.brand, 60) : '';
      const store = cleanStr(p?.store || 'Indian Store', 80);
      const url = pid ? `${origin}/product/${encodeURIComponent(pid)}` : `${origin}${pagePath}`;
      const productNode = {
        '@type': 'Product',
        name,
        url,
        ...(pid ? { sku: pid } : {}),
        ...(typeof p?.image === 'string' && /^https?:\/\//i.test(p.image) ? { image: p.image } : {}),
        ...(brand ? { brand: { '@type': 'Brand', name: brand } } : {}),
        ...productAttributes(p),
        keywords: buildCardKeywords(p, name, brand, store, inferClientCategory(p)),
        category: inferClientCategory(p),
        ...(Number.isFinite(price) && price > 0
          ? {
              offers: {
                '@type': 'Offer',
                priceCurrency: 'INR',
                price,
                availability: p?.inStock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
                itemCondition: 'https://schema.org/NewCondition',
                seller: { '@type': 'Organization', name: store },
                url
              }
            }
          : {})
      };
      return {
        '@type': 'ListItem',
        position: idx + 1,
        url,
        name,
        item: productNode
      };
    });

    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'haggleListJsonLd';
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: listName,
      numberOfItems: itemListElement.length,
      itemListElement
    });
    document.head.appendChild(script);
  } catch {
    // Non-blocking progressive SEO enhancement
  }
}

export function clearListJsonLd() {
  try {
    document.getElementById('haggleListJsonLd')?.remove();
  } catch {}
}
