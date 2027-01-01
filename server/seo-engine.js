/**
 * server/seo-engine.js — Automated SEO Metadata Engine for Existing & Incoming Products
 *
 * Pure, deterministic, zero-fabrication SEO tag generator that runs on:
 * 1. Every incoming product inside `normalizeCatalogEntry()` / `upsertCatalogProductsDetailed()`
 * 2. Every existing product already stored in the catalog via `backfillCatalogSeo()` on server boot
 * 3. On-demand API lookups (`GET /api/seo/status`, `GET /api/seo/product/:id`)
 *
 * Never invents prices, ratings, reviews, discounts, or specifications.
 */

import { productAttributes } from '../public/js/product-attributes.js';
import { fashionSection } from '../public/js/fashion.js';
export const SEO_VERSION = 2;
import { TOP_PLATFORMS } from './platforms.js';
import { slugifySeoText, buildProductKeywords, buildProductSeoBundle } from './seo.js';

const INVALID_BRAND_RE = /^(other(\s*\/\s*unknown)?|unknown|n\/a|na|none|null|generic|unbranded|no\s*brand|assorted|-)$/i;

const CATEGORY_RULES = [
  { label: 'Smartphones & Mobiles', re: /\b(iphone|smartphone|mobile phone|5g phone|4g phone|galaxy\s+[smazf]\d+|oneplus|redmi|poco|realme|iqoo|motorola|vivo|oppo|pixel\s+\d+|nothing phone|narzo|itel)\b/i },
  { label: 'Laptops & Computers', re: /\b(laptop|macbook|notebook|ultrabook|chromebook|thinkpad|ideapad|vivobook|zenbook|pavilion|inspiron|gaming laptop)\b/i },
  { label: 'Headphones & Audio', re: /\b(headphone|headphones|earbud|earbuds|earphone|earphones|airpods|tws|neckband|soundbar|bluetooth speaker|speaker|xm5|xm4|airdopes)\b/i },
  { label: 'Smartwatches & Wearables', re: /\b(smartwatch|smart watch|apple watch|watch\s+ultra|fitness band|tracker|amoled display.*calling)\b/i },
  { label: 'Televisions & Home Entertainment', re: /\b(smart tv|led tv|oled tv|qled tv|4k tv|television|projector|fire tv)\b/i },
  { label: 'Tablets & e-Readers', re: /\b(tablet|ipad|galaxy tab|kindle|e-reader)\b/i },
  { label: 'Home & Kitchen Appliances', re: /\b(refrigerator|fridge|washing machine|air conditioner|\bac\b|microwave|mixer grinder|air fryer|induction|kettle|water purifier|vacuum cleaner|geyser|chimney|blender|toaster|iron)\b/i },
  { label: 'Shoes & Footwear', re: /\b(shoes?|sneakers?|running shoes?|loafers?|sandals?|slippers?|crocs|heels?|boots?|flip[- ]?flops?)\b/i },
  { label: 'Fashion & Apparel', re: /\b(t-?shirt|shirt|kurta|kurti|saree|jeans|trouser|hoodie|jacket|dress|lehenga|blazer|shorts|polo|sweater|leggings|track\s*pant)\b/i },
  { label: 'Beauty & Personal Care', re: /\b(serum|moisturizer|sunscreen|lipstick|perfume|fragrance|shampoo|conditioner|face\s*wash|cream|cleanser|makeup|kajal|foundation|lotion|body wash|trimmer)\b/i },
  { label: 'Cameras & Photography', re: /\b(camera|dslr|mirrorless|gopro|action cam|camcorder|tripod|camera lens)\b/i },
  { label: 'Gaming & Accessories', re: /\b(ps5|playstation|xbox|nintendo|gaming console|controller|mechanical keyboard|gaming mouse|monitor|graphics card|gpu)\b/i },
  { label: 'Bags, Luggage & Travel', re: /\b(backpack|trolley|suitcase|luggage|duffel|laptop bag|handbag|wallet|sling bag)\b/i },
  { label: 'Baby & Kids', re: /\b(baby|diapers?|stroller|crib|kids?|toddler|toy|toys|feeding bottle|pram)\b/i },
  { label: 'Grocery & Daily Essentials', re: /\b(milk|atta|rice|cooking oil|ghee|butter|paneer|dal|sugar|tea|coffee|detergent|toothpaste|soap|biscuit|noodles|maggi|oats|almonds|dry fruits|grocery)\b/i }
];

function cleanStr(val = '', maxLen = 240) {
  return String(val || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function truncateClean(str = '', maxLen = 160) {
  const clean = cleanStr(str, maxLen + 60);
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, Math.max(0, maxLen - 1));
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.5 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

function isRealBrand(raw = '') {
  const clean = cleanStr(raw, 80);
  if (!clean || clean.length < 2) return false;
  return !INVALID_BRAND_RE.test(clean);
}

function formatInrSimple(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '';
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

/**
 * Infers a factual top-level product category strictly from title/brand keywords.
 */
export function inferProductCategory(product = {}) {
  const explicit = cleanStr(product.categoryLabel || product.category || '', 80);
  if (explicit && !/^(general|other|unknown|misc)$/i.test(explicit)) {
    return explicit;
  }
  const text = `${product.name || product.title || ''} ${product.brand || ''}`;
  for (const rule of CATEGORY_RULES) {
    if (rule.re.test(text)) return rule.label;
  }
  return fashionSection(text) || 'Online Shopping India';
}

/**
 * Builds deterministic, strictly factual SEO tags for any single product.
 * Safe to store directly on each catalog entry as `product.seo`.
 */
export function buildProductSeoTags(product = {}, { platforms = TOP_PLATFORMS, nowIso = new Date().toISOString() } = {}) {
  if (!product || typeof product !== 'object') return null;
  const title = cleanStr(product.name || product.title || '', 220);
  const pid = cleanStr(product.id || product.productId || '', 180);
  if (!title || !pid) return null;

  const brand = isRealBrand(product.brand) ? cleanStr(product.brand, 60) : '';
  const platformId = cleanStr(product.platformId || '', 40).toLowerCase();
  const platformObj = (Array.isArray(platforms) ? platforms : TOP_PLATFORMS).find(
    p => p && String(p.id).toLowerCase() === platformId
  );
  const storeName = cleanStr(product.store || platformObj?.name || 'Indian Store', 80);
  const category = inferProductCategory({ ...product, name: title, brand });

  const rawPrice = Number(product.price ?? product.lowestPrice);
  const lowestPrice = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
  const priceText = formatInrSimple(lowestPrice);
  const inStock = product.inStock !== false && product.outOfStock !== true;

  const slug = slugifySeoText(title, 72) || slugifySeoText(pid, 48) || 'product';
  const canonicalPath = product.grocery ? `/grocery/item/${encodeURIComponent(pid)}` : `/product/${encodeURIComponent(pid)}`;

  const shortTitle = truncateClean(title, priceText ? 48 : 54);
  const metaTitle = priceText
    ? `${shortTitle} — ${priceText} | Haggle`
    : `${shortTitle} — Compare Prices | Haggle`;

  const metaDescription = priceText
    ? truncateClean(
        `Compare ${title}${brand ? ` by ${brand}` : ''} live prices starting at ${priceText} on ${storeName}. View observed price history & drop alerts on Haggle.`,
        160
      )
    : truncateClean(
        `Compare live prices, verified offers, and observed price history for ${title}${brand ? ` by ${brand}` : ''} on ${storeName} and more Indian stores.`,
        160
      );

  const keywordsStr = buildProductKeywords(
    { ...product, name: title, brand, store: storeName, categoryLabel: category },
    Array.isArray(product.stores) ? product.stores : []
  );

  // Clean keyword array for product card data attributes & structured tags
  const tags = keywordsStr
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .slice(0, 20);

  const imageAlt = truncateClean(
    `${title}${brand ? ` by ${brand}` : ''}${priceText ? ` — ${priceText} on ${storeName}` : ` on ${storeName}`}`,
    125
  );

  return {
    v: SEO_VERSION,
    attributes: productAttributes(product),
    slug,
    canonicalPath,
    category,
    metaTitle,
    metaDescription,
    keywords: keywordsStr,
    tags,
    imageAlt,
    ogType: 'product',
    ogTitle: metaTitle,
    ogDescription: metaDescription,
    twitterCard: 'summary_large_image',
    priceCurrency: 'INR',
    priceAmount: lowestPrice,
    ...(product.priceValidUntil ? { priceValidUntil: product.priceValidUntil } : {}),
    availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    availabilityLabel: inStock ? 'in stock' : 'out of stock',
    condition: 'https://schema.org/NewCondition',
    brand: brand || null,
    store: storeName,
    updatedAt: cleanStr(nowIso, 40)
  };
}

/**
 * Computes live SEO enrichment coverage across an array of catalog entries.
 */
export function computeSeoCoverage(entries = [], origin = 'http://localhost:3000') {
  const list = Array.isArray(entries) ? entries : [];
  let enrichedCount = 0;
  let withPrice = 0;
  let withImage = 0;
  let withBrand = 0;
  let withCategory = 0;
  let withKeywords = 0;
  const categoryBreakdown = Object.create(null);

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const seo = item.seo;
    const hasSeo = Boolean(seo && typeof seo === 'object' && seo.metaTitle && seo.metaDescription && seo.keywords && seo.canonicalPath);
    if (hasSeo) {
      enrichedCount++;
      if (seo.category) {
        categoryBreakdown[seo.category] = (categoryBreakdown[seo.category] || 0) + 1;
      }
      if (seo.keywords) withKeywords++;
    }
    if (Number(item.lowestPrice ?? item.price) > 0) withPrice++;
    if (typeof item.image === 'string' && /^https?:\/\//i.test(item.image)) withImage++;
    if (isRealBrand(item.brand)) withBrand++;
    if (seo?.category || item.category) withCategory++;
  }

  const totalProducts = list.length;
  const coveragePct = totalProducts > 0 ? Math.round((enrichedCount / totalProducts) * 100) : 100;
  const cleanOrigin = String(origin || 'http://localhost:3000').replace(/\/+$/, '');

  return {
    totalProducts,
    schemaVersion: SEO_VERSION,
    enrichedCount,
    coveragePct,
    withPrice,
    withImage,
    withBrand,
    withCategory,
    withKeywords,
    categories: categoryBreakdown,
    sitemaps: {
      robotsTxt: `${cleanOrigin}/robots.txt`,
      sitemapXml: `${cleanOrigin}/sitemap.xml`,
      sitemapIndex: `${cleanOrigin}/sitemap_index.xml`,
      pages: `${cleanOrigin}/sitemap-pages.xml`,
      platforms: `${cleanOrigin}/sitemap-platforms.xml`,
      grocery: `${cleanOrigin}/sitemap-grocery.xml`,
      products: `${cleanOrigin}/sitemap-products.xml`
    }
  };
}

/**
 * Convenience re-export so callers can get full SSR/API SEO bundles from one engine module.
 */
export function buildFullProductSeo(product, origin = 'http://localhost:3000', platforms = TOP_PLATFORMS) {
  const tags = buildProductSeoTags(product, { platforms });
  const enriched = tags ? { ...product, category: tags.category, categoryLabel: tags.category, seo: tags } : product;
  const bundle = buildProductSeoBundle(enriched, origin, platforms);
  return { tags, bundle };
}
