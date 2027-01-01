/**
 * server/routes/grocery.js — Quick-Commerce Grocery Comparison API
 *
 * Strictly limited to the 3 Indian quick-commerce stores requested:
 *   1. Zepto (zeptonow.com)
 *   2. Blinkit (blinkit.com)
 *   3. Swiggy Instamart (swiggy.com/instamart)
 *
 * Never fabricates live prices. Real prices come strictly from:
 *   - SerpApi Google organic/shopping lookups (when configured & quota available)
 *   - Synced observations via POST /api/grocery/ingest (token-gated)
 * When live server prices are blocked by store WAF/quota, returns real category
 * items with direct verified search links on Zepto, Blinkit, and Swiggy Instamart.
 */

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { rateLimit } from 'express-rate-limit';
import { resolveDataDir } from '../data-dir.js';
import { hasSerpApiKey, hasSerperApiKey, getHybridProviderStatus } from '../providers/hybrid.js';
import { searchQuickCommerceOffers as searchSerperQuickCommerceOffers, getSerperStatus } from '../providers/serper.js';
import { hasZenRowsApiKey, getZenRowsStatus, fetchQuickCommerceViaZenRows } from '../providers/zenrows.js';
import { enrichGroceryItemMeta, enrichGroceryItemsBatch, fetchLiveQuickCommercePrices, getQuickCommerceStatus } from '../providers/grocery-scraper.js';

const router = express.Router();
const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const GROCERY_STORE_FILE = path.join(DATA_DIR, 'grocery-catalog.json');

export const GROCERY_STORES = [
  {
    id: 'zepto',
    name: 'Zepto',
    short: 'Z',
    logo: '/images/stores/zepto.png',
    color: '#5B21B6',
    bg: '#F3E8FF',
    domain: 'zeptonow.com',
    domains: ['zeptonow.com', 'www.zeptonow.com', 'zepto.com', 'www.zepto.com'],
    searchUrl: (q) => `https://www.zeptonow.com/search?query=${encodeURIComponent(q)}`
  },
  {
    id: 'blinkit',
    name: 'Blinkit',
    short: 'B',
    logo: '/images/stores/blinkit.png',
    color: '#854D0E',
    bg: '#FEF08A',
    domain: 'blinkit.com',
    domains: ['blinkit.com', 'www.blinkit.com'],
    searchUrl: (q) => `https://blinkit.com/s/?q=${encodeURIComponent(q)}`
  },
  {
    id: 'instamart',
    name: 'Swiggy Instamart',
    short: 'IM',
    logo: '/images/stores/instamart.png',
    color: '#C2410C',
    bg: '#FFEDD5',
    domain: 'swiggy.com',
    domains: ['swiggy.com', 'www.swiggy.com'],
    searchUrl: (q) => `https://www.swiggy.com/instamart/search?custom_back=true&query=${encodeURIComponent(q)}`
  }
];

const GROCERY_STORE_MAP = new Map(GROCERY_STORES.map(s => [s.id, s]));

export const GROCERY_CATEGORIES = [
  { slug: 'fresh-vegetables', name: 'Fresh Vegetables', query: 'fresh vegetables onion tomato potato', tint: '#ECFDF5', color: '#047857', icon: 'carrot', items: [
    { name: 'Fresh Onion (Pyaz)', unit: '1 kg', query: 'onion 1 kg' },
    { name: 'Hybrid Tomato', unit: '500 g', query: 'tomato 500g' },
    { name: 'Potato (Aloo)', unit: '1 kg', query: 'potato 1 kg' },
    { name: 'Coriander Leaves (Dhania)', unit: '100 g', query: 'coriander leaves 100g' },
    { name: 'Green Chilli', unit: '100 g', query: 'green chilli 100g' },
    { name: 'Ginger (Adrak)', unit: '200 g', query: 'ginger 200g' }
  ]},
  { slug: 'fresh-fruits', name: 'Fresh Fruits', query: 'fresh fruits banana apple', tint: '#FEF3C7', color: '#B45309', icon: 'apple', items: [
    { name: 'Robusta Banana', unit: '500 g', query: 'banana robusta 500g' },
    { name: 'Royal Gala Apple', unit: '4 pcs', query: 'royal gala apple' },
    { name: 'Tender Coconut', unit: '1 pc', query: 'tender coconut' },
    { name: 'Pomegranate (Anar)', unit: '500 g', query: 'pomegranate 500g' },
    { name: 'Nagpur Orange', unit: '500 g', query: 'orange 500g' },
    { name: 'Blueberry Imported', unit: '125 g', query: 'blueberry 125g' }
  ]},
  { slug: 'dairy-bread-eggs', name: 'Dairy, Bread & Eggs', query: 'amul milk bread eggs', tint: '#EFF6FF', color: '#1D4ED8', icon: 'milk', items: [
    { name: 'Amul Taaza Toned Milk', unit: '500 ml', query: 'amul taaza milk 500ml' },
    { name: 'Amul Gold Full Cream Milk', unit: '500 ml', query: 'amul gold milk 500ml' },
    { name: 'Amul Butter Pasteurised', unit: '100 g', query: 'amul butter 100g' },
    { name: 'Amul Malai Paneer', unit: '200 g', query: 'amul paneer 200g' },
    { name: 'Brown Bread', unit: '400 g', query: 'brown bread 400g' },
    { name: 'Farm Fresh White Eggs', unit: '6 pcs', query: 'eggs 6 pcs' }
  ]},
  { slug: 'rice-atta-dal', name: 'Rice, Atta & Dal', query: 'aashirvaad atta basmati rice dal', tint: '#FFF7ED', color: '#C2410C', icon: 'wheat', items: [
    { name: 'Aashirvaad Shudh Chakki Atta', unit: '5 kg', query: 'aashirvaad atta 5kg' },
    { name: 'India Gate Basmati Rice Classic', unit: '1 kg', query: 'india gate basmati rice 1kg' },
    { name: 'Tata Sampann Toor Dal', unit: '1 kg', query: 'tata sampann toor dal 1kg' },
    { name: 'Fortune Chakki Fresh Atta', unit: '5 kg', query: 'fortune atta 5kg' },
    { name: 'Tata Sampann Moong Dal', unit: '500 g', query: 'tata sampann moong dal 500g' },
    { name: 'Rajma Chitra', unit: '500 g', query: 'rajma chitra 500g' }
  ]},
  { slug: 'oil-ghee-masala', name: 'Oil, Ghee & Masala', query: 'fortune oil ghee masala', tint: '#FEFCE8', color: '#A16207', icon: 'oil', items: [
    { name: 'Fortune Sunlite Sunflower Oil', unit: '1 L', query: 'fortune sunflower oil 1L' },
    { name: 'Amul Pure Cow Ghee', unit: '500 ml', query: 'amul cow ghee 500ml' },
    { name: 'Tata Salt Vacuum Evaporated', unit: '1 kg', query: 'tata salt 1kg' },
    { name: 'Everest Garam Masala', unit: '100 g', query: 'everest garam masala 100g' },
    { name: 'MDH Deggi Mirch', unit: '100 g', query: 'mdh deggi mirch 100g' },
    { name: 'Saffola Gold Cooking Oil', unit: '1 L', query: 'saffola gold oil 1L' }
  ]},
  { slug: 'snacks-munchies', name: 'Chips & Munchies', query: 'lays kurkure snacks', tint: '#FFF1F2', color: '#BE123C', icon: 'snack', items: [
    { name: "Lay's Classic Salted Chips", unit: '90 g', query: 'lays classic salted' },
    { name: 'Kurkure Masala Munch', unit: '90 g', query: 'kurkure masala munch' },
    { name: 'Haldiram Bhujia Sev', unit: '200 g', query: 'haldiram bhujia 200g' },
    { name: 'Doritos Nacho Cheese', unit: '82 g', query: 'doritos nacho cheese' },
    { name: 'Act II Golden Sizzle Popcorn', unit: '90 g', query: 'act ii popcorn' },
    { name: 'Bingo Mad Angles Achaari', unit: '72 g', query: 'bingo mad angles' }
  ]},
  { slug: 'drinks-juices', name: 'Drinks & Juices', query: 'coca cola pepsi juice', tint: '#F0F9FF', color: '#0369A1', icon: 'drink', items: [
    { name: 'Coca-Cola Zero Sugar', unit: '300 ml', query: 'coca cola zero sugar 300ml' },
    { name: 'Thums Up Soft Drink', unit: '750 ml', query: 'thums up 750ml' },
    { name: 'Real Fruit Power Mango Juice', unit: '1 L', query: 'real mango juice 1L' },
    { name: 'Paper Boat Aamras', unit: '250 ml', query: 'paper boat aamras' },
    { name: 'Bisleri Mineral Water', unit: '1 L', query: 'bisleri water 1L' },
    { name: 'Red Bull Energy Drink', unit: '250 ml', query: 'red bull 250ml' }
  ]},
  { slug: 'tea-coffee', name: 'Tea & Coffee', query: 'tata tea nescafe coffee', tint: '#F5F3FF', color: '#6D28D9', icon: 'cup', items: [
    { name: 'Tata Tea Gold', unit: '500 g', query: 'tata tea gold 500g' },
    { name: 'Nescafe Classic Instant Coffee', unit: '90 g', query: 'nescafe classic coffee 90g' },
    { name: 'Brooke Bond Red Label Tea', unit: '500 g', query: 'red label tea 500g' },
    { name: 'Bru Instant Coffee', unit: '100 g', query: 'bru instant coffee 100g' },
    { name: 'Lipton Green Tea Lemon Honey', unit: '25 bags', query: 'lipton green tea' },
    { name: 'Bournvita Health Drink', unit: '500 g', query: 'bournvita 500g' }
  ]},
  { slug: 'breakfast-spreads', name: 'Breakfast Foods', query: 'kelloggs oats peanut butter', tint: '#FEF2F2', color: '#991B1B', icon: 'bowl', items: [
    { name: 'Kellogg’s Corn Flakes', unit: '475 g', query: 'kelloggs corn flakes' },
    { name: 'Quaker Oats', unit: '1 kg', query: 'quaker oats 1kg' },
    { name: 'Kissan Fresh Tomato Ketchup', unit: '950 g', query: 'kissan tomato ketchup' },
    { name: 'Pintola All Natural Peanut Butter', unit: '350 g', query: 'pintola peanut butter' },
    { name: 'Nutella Hazelnut Spread', unit: '350 g', query: 'nutella 350g' },
    { name: 'Saffola Masala Oats', unit: '500 g', query: 'saffola masala oats' }
  ]},
  { slug: 'biscuits-cookies', name: 'Biscuits & Cookies', query: 'parle g oreo britannia biscuits', tint: '#FAF5FF', color: '#7E22CE', icon: 'cookie', items: [
    { name: 'Britannia Good Day Butter', unit: '200 g', query: 'good day butter biscuits' },
    { name: 'Cadbury Oreo Vanilla', unit: '120 g', query: 'oreo vanilla biscuit' },
    { name: 'Parle-G Gold Glucose Biscuits', unit: '250 g', query: 'parle g gold' },
    { name: 'Sunfeast Dark Fantasy Choco Fills', unit: '75 g', query: 'dark fantasy choco fills' },
    { name: 'Britannia NutriChoice Digestive', unit: '200 g', query: 'nutrichoice digestive' },
    { name: 'Unibic Choco Chip Cookies', unit: '150 g', query: 'unibic choco chip' }
  ]},
  { slug: 'chocolates-ice-cream', name: 'Chocolates & Ice Cream', query: 'cadbury dairy milk ice cream', tint: '#FDF2F8', color: '#BE185D', icon: 'sweet', items: [
    { name: 'Cadbury Dairy Milk Silk', unit: '150 g', query: 'dairy milk silk 150g' },
    { name: 'KitKat 4 Finger Chocolate', unit: '38.5 g', query: 'kitkat 4 finger' },
    { name: 'Ferrero Rocher Chocolates', unit: '16 pcs', query: 'ferrero rocher 16' },
    { name: 'Amul Vanilla Magic Tub', unit: '1 L', query: 'amul vanilla ice cream 1L' },
    { name: 'Kwality Wall’s Cornetto Double Choco', unit: '1 pc', query: 'cornetto double chocolate' },
    { name: 'Amul Dark Chocolate', unit: '150 g', query: 'amul dark chocolate 150g' }
  ]},
  { slug: 'ready-to-eat', name: 'Ready to Eat & Noodles', query: 'maggi noodles pasta', tint: '#ECFDF5', color: '#065F46', icon: 'noodle', items: [
    { name: 'Maggi 2-Minute Masala Noodles', unit: '4-pack (280 g)', query: 'maggi masala noodles' },
    { name: 'Yippee! Magic Masala Noodles', unit: '4-pack', query: 'yippee magic masala' },
    { name: 'MTR Ready to Eat Dal Makhani', unit: '300 g', query: 'mtr dal makhani' },
    { name: 'Saffola Classic Masala Oats', unit: '500 g', query: 'saffola classic masala oats' },
    { name: 'Ching’s Schezwan Chutney', unit: '250 g', query: 'chings schezwan chutney' },
    { name: 'Knorr Classic Tomato Soup', unit: '53 g', query: 'knorr tomato soup' }
  ]},
  { slug: 'cleaning-household', name: 'Cleaning & Household', query: 'surf excel vim lizol', tint: '#F0FDFA', color: '#0F766E', icon: 'sparkle', items: [
    { name: 'Surf Excel Easy Wash Detergent', unit: '1 kg', query: 'surf excel easy wash 1kg' },
    { name: 'Vim Dishwash Liquid Gel Lemon', unit: '500 ml', query: 'vim liquid gel 500ml' },
    { name: 'Harpic Power Plus Toilet Cleaner', unit: '500 ml', query: 'harpic power plus 500ml' },
    { name: 'Lizol Disinfectant Surface Cleaner', unit: '500 ml', query: 'lizol cleaner 500ml' },
    { name: 'Ariel Matic Front Load Powder', unit: '1 kg', query: 'ariel matic front load' },
    { name: 'Origami Kitchen Tissue Roll', unit: '2 rolls', query: 'origami kitchen towel' }
  ]},
  { slug: 'personal-care', name: 'Personal Care & Hygiene', query: 'dove soap colgate shampoo', tint: '#F8FAFC', color: '#334155', icon: 'drop', items: [
    { name: 'Dove Cream Beauty Bathing Bar', unit: '3 x 100 g', query: 'dove bathing bar' },
    { name: 'Colgate Strong Teeth Toothpaste', unit: '200 g', query: 'colgate strong teeth 200g' },
    { name: 'Dettol Original Liquid Handwash', unit: '200 ml', query: 'dettol handwash' },
    { name: 'Head & Shoulders Cool Menthol Shampoo', unit: '340 ml', query: 'head and shoulders shampoo' },
    { name: 'Nivea Soft Light Moisturiser', unit: '200 ml', query: 'nivea soft 200ml' },
    { name: 'Cetaphil Gentle Skin Cleanser', unit: '125 ml', query: 'cetaphil gentle cleanser' }
  ]}
];

const groceryLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many grocery requests. Please wait a moment.' }
});

let _groceryItems = [];
let _loaded = false;
const _serpCache = new Map();
const SERP_CACHE_TTL_MS = 30 * 60 * 1000;

function ensureLoaded() {
  if (_loaded) return;
  _loaded = true;
  try {
    if (fs.existsSync(GROCERY_STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(GROCERY_STORE_FILE, 'utf8'));
      if (Array.isArray(parsed)) {
        _groceryItems = parsed.filter(isValidGroceryOffer);
      }
    }
  } catch {
    _groceryItems = [];
  }
}

function saveGroceryCatalog() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${GROCERY_STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(_groceryItems.slice(-2000), null, 2), 'utf8');
    fs.renameSync(tmp, GROCERY_STORE_FILE);
  } catch {
    // Non-fatal persistence write failure
  }
}

export function matchGroceryStore(url = '', storeName = '') {
  try {
    const host = new URL(String(url || '').trim()).hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'zeptonow.com' || host.endsWith('.zeptonow.com') || host === 'zepto.com' || host.endsWith('.zepto.com')) {
      return GROCERY_STORE_MAP.get('zepto');
    }
    if (host === 'blinkit.com' || host.endsWith('.blinkit.com')) {
      return GROCERY_STORE_MAP.get('blinkit');
    }
    if ((host === 'swiggy.com' || host.endsWith('.swiggy.com')) && /instamart/i.test(String(url))) {
      return GROCERY_STORE_MAP.get('instamart');
    }
  } catch {
    // fall through to explicit store name
  }
  const n = String(storeName || '').toLowerCase();
  if (n.includes('zepto')) return GROCERY_STORE_MAP.get('zepto');
  if (n.includes('blinkit')) return GROCERY_STORE_MAP.get('blinkit');
  if (n.includes('instamart') || n.includes('swiggy')) return GROCERY_STORE_MAP.get('instamart');
  return null;
}

function isValidGroceryOffer(item) {
  if (!item || typeof item !== 'object') return false;
  if (!GROCERY_STORE_MAP.has(item.storeId)) return false;
  if (typeof item.name !== 'string' || !item.name.trim()) return false;
  const price = Number(item.price);
  if (!Number.isFinite(price) || price <= 0) return false;
  if (typeof item.buyUrl === 'string' && item.buyUrl.trim()) {
    try {
      const p = new URL(item.buyUrl.trim());
      if (!['https:', 'http:'].includes(p.protocol)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function sanitizePincode(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return /^\d{6}$/.test(digits) ? digits : '560102';
}

function parsePriceFromText(text = '') {
  const m = String(text || '').match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/i);
  if (!m) return null;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) && val > 0 ? val : null;
}

function normalizeTitleKey(name = '') {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(buy|online|price|zepto|blinkit|swiggy|instamart|india|best|at|on|delivery|pouch|fresh|tetra|pack|packet|carton|bottle|jar|box)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join(' ');
}

function getCoreTokens(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(buy|online|price|zepto|blinkit|swiggy|instamart|india|best|at|on|delivery|pouch|fresh|tetra|pack|packet|carton|bottle|jar|box|standard)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(t => t.length >= 2);
}

function offerMatchesItem(offerName, itemName, itemQuery = '') {
  const offerTokens = new Set(getCoreTokens(offerName));
  const targetTokens = getCoreTokens(itemQuery || itemName);
  if (offerTokens.size === 0 || targetTokens.length === 0) return false;
  const targetKey = normalizeTitleKey(itemName);
  const offerKey = normalizeTitleKey(offerName);
  if (targetKey && offerKey && targetKey === offerKey) return true;
  const nonUnit = targetTokens.filter(t => !/^\d+(g|kg|ml|l|pcs|pc)?$/.test(t));
  const required = nonUnit.length > 0 ? nonUnit : targetTokens;
  const hits = required.filter(t => offerTokens.has(t)).length;
  return hits >= required.length || (required.length >= 3 && hits >= required.length - 1 && hits / required.length >= 0.7);
}

function buildDirectCompareItem(item, categorySlug = null, matchingOffers = [], storeFilter = 'all') {
  const prices = {};
  const allowedStores = GROCERY_STORES.filter(s => storeFilter === 'all' || !GROCERY_STORE_MAP.has(storeFilter) || s.id === storeFilter);
  let matchedImage = null;

  for (const store of allowedStores) {
    const storeMatches = matchingOffers
      .filter(o => o.storeId === store.id && Number.isFinite(Number(o.price)) && Number(o.price) > 0)
      .sort((a, b) => Number(a.price) - Number(b.price));
    const best = storeMatches[0] || null;
    if (best && !matchedImage && best.image) matchedImage = best.image;
    prices[store.id] = best
      ? {
          storeId: store.id,
          price: Number(best.price),
          mrp: best.mrp ? Number(best.mrp) : null,
          buyUrl: best.buyUrl || store.searchUrl(item.query || item.name),
          updatedAt: best.updatedAt || new Date().toISOString(),
          directSearchOnly: false
        }
      : {
          storeId: store.id,
          price: null,
          mrp: null,
          buyUrl: store.searchUrl(item.query || item.name),
          directSearchOnly: true
        };
  }

  const pricedVals = Object.values(prices).map(p => p.price).filter(n => Number.isFinite(n) && n > 0);
  const lowestPrice = pricedVals.length > 0 ? Math.min(...pricedVals) : null;
  const highestPrice = pricedVals.length > 0 ? Math.max(...pricedVals) : null;
  const cheapestStoreId = lowestPrice != null
    ? Object.entries(prices).find(([, v]) => v.price === lowestPrice)?.[0] || null
    : null;

  return {
    id: `dir-${encodeURIComponent(item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 48)}`,
    name: item.name,
    unit: item.unit || 'Standard pack',
    image: matchedImage,
    category: categorySlug,
    hasLivePrice: pricedVals.length > 0,
    prices,
    lowestPrice,
    highestPrice,
    savings: (lowestPrice != null && highestPrice != null && highestPrice > lowestPrice) ? (highestPrice - lowestPrice) : 0,
    cheapestStoreId,
    storeCount: allowedStores.length
  };
}

function groupOffersIntoProducts(offers = []) {
  const groups = new Map();
  for (const offer of offers) {
    if (!GROCERY_STORE_MAP.has(offer.storeId)) continue;
    const key = normalizeTitleKey(offer.name);
    if (!key) continue;
    let group = groups.get(key);
    if (!group) {
      group = {
        id: `groc-${encodeURIComponent(key).slice(0, 48)}`,
        name: offer.name,
        unit: offer.unit || 'Standard pack',
        image: offer.image || null,
        category: offer.category || null,
        hasLivePrice: true,
        prices: {}
      };
      groups.set(key, group);
    }
    if (!group.image && offer.image) group.image = offer.image;
    const prev = group.prices[offer.storeId];
    if (!prev || offer.price < prev.price) {
      group.prices[offer.storeId] = {
        storeId: offer.storeId,
        price: Number(offer.price),
        mrp: offer.mrp ? Number(offer.mrp) : null,
        buyUrl: offer.buyUrl || GROCERY_STORE_MAP.get(offer.storeId).searchUrl(offer.name),
        updatedAt: offer.updatedAt || new Date().toISOString()
      };
    }
  }

  return Array.from(groups.values()).map(g => {
    const vals = Object.values(g.prices).map(p => p.price).filter(n => Number.isFinite(n) && n > 0);
    const lowestPrice = vals.length > 0 ? Math.min(...vals) : null;
    const highestPrice = vals.length > 0 ? Math.max(...vals) : null;
    const cheapestStoreId = lowestPrice != null
      ? Object.entries(g.prices).find(([, v]) => v.price === lowestPrice)?.[0] || null
      : null;
    return {
      ...g,
      lowestPrice,
      highestPrice,
      savings: (lowestPrice != null && highestPrice != null && highestPrice > lowestPrice) ? (highestPrice - lowestPrice) : 0,
      cheapestStoreId,
      storeCount: Object.keys(g.prices).length
    };
  }).sort((a, b) => (b.storeCount - a.storeCount) || ((a.lowestPrice || 999999) - (b.lowestPrice || 999999)));
}

async function fetchSerpApiGroceryOffers(query) {
  if (!hasSerpApiKey() || getHybridProviderStatus().serpApiCooldownActive) {
    return [];
  }
  const cacheKey = query.toLowerCase().trim();
  const cached = _serpCache.get(cacheKey);
  if (cached && Date.now() - cached.time < SERP_CACHE_TTL_MS) {
    return cached.items;
  }

  try {
    const url = new URL('https://serpapi.com/search.json');
    url.searchParams.set('engine', 'google');
    url.searchParams.set('google_domain', 'google.co.in');
    url.searchParams.set('gl', 'in');
    url.searchParams.set('hl', 'en');
    url.searchParams.set('num', '20');
    url.searchParams.set('q', `${query} (site:zeptonow.com OR site:zepto.com OR site:blinkit.com OR site:swiggy.com/instamart)`);
    url.searchParams.set('api_key', process.env.SERPAPI_KEY);

    const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
    const data = await res.json();
    if (!res.ok || data.error) {
      if (data?.error) {
        console.warn(`[grocery] SerpApi unavailable: ${data.error}`);
      }
      return [];
    }

    const organic = Array.isArray(data.organic_results) ? data.organic_results : [];
    const shopping = [
      ...(Array.isArray(data.shopping_results) ? data.shopping_results : []),
      ...(Array.isArray(data.inline_shopping_results) ? data.inline_shopping_results : [])
    ];
    const items = [];

    for (const s of shopping) {
      const store = matchGroceryStore(s.link || s.product_link || '', s.source || '');
      if (!store) continue;
      const price = Number(s.extracted_price) > 0 ? Number(s.extracted_price) : parsePriceFromText(s.price || '');
      if (!price) continue;
      const cleanName = String(s.title || query).trim();
      if (!cleanName) continue;
      items.push({
        storeId: store.id,
        name: cleanName,
        price,
        mrp: null,
        unit: '',
        image: typeof s.thumbnail === 'string' && /^https:\/\//i.test(s.thumbnail) ? s.thumbnail : null,
        buyUrl: s.link || store.searchUrl(cleanName),
        updatedAt: new Date().toISOString()
      });
    }

    for (const r of organic) {
      const store = matchGroceryStore(r.link, r.source || '');
      if (!store) continue;
      const extPrice = Number(r?.rich_snippet?.top?.detected_extensions?.price ?? r?.rich_snippet?.bottom?.detected_extensions?.price);
      const price = Number.isFinite(extPrice) && extPrice > 0
        ? extPrice
        : parsePriceFromText([
            ...(Array.isArray(r?.rich_snippet?.top?.extensions) ? r.rich_snippet.top.extensions : []),
            ...(Array.isArray(r?.rich_snippet?.bottom?.extensions) ? r.rich_snippet.bottom.extensions : []),
            r.snippet || ''
          ].join(' '));
      if (!price) continue;

      const cleanName = String(r.title || query)
        .replace(/\s*[-|:–—]\s*(Zepto|Blinkit|Swiggy Instamart|Swiggy|Buy Online).*$/i, '')
        .trim();
      if (!cleanName) continue;

      items.push({
        storeId: store.id,
        name: cleanName,
        price,
        mrp: null,
        unit: '',
        image: typeof r.thumbnail === 'string' && /^https:\/\//i.test(r.thumbnail) ? r.thumbnail : null,
        buyUrl: r.link,
        updatedAt: new Date().toISOString()
      });
    }

    _serpCache.set(cacheKey, { items, time: Date.now() });
    if (items.length > 0) {
      ensureLoaded();
      _groceryItems = [..._groceryItems, ...items].slice(-2000);
      saveGroceryCatalog();
    }
    return items;
  } catch {
    return [];
  }
}

const _serperGroceryCache = new Map();
async function fetchSerperGroceryOffers(query) {
  const sStatus = getSerperStatus();
  if (!sStatus.configured || sStatus.cooldownActive) {
    return [];
  }
  const cacheKey = query.toLowerCase().trim();
  const cached = _serperGroceryCache.get(cacheKey);
  if (cached && Date.now() - cached.time < SERP_CACHE_TTL_MS) {
    return cached.items;
  }
  try {
    const items = await searchSerperQuickCommerceOffers(query, matchGroceryStore);
    _serperGroceryCache.set(cacheKey, { items, time: Date.now() });
    if (items.length > 0) {
      ensureLoaded();
      _groceryItems = [..._groceryItems, ...items].slice(-2000);
      saveGroceryCatalog();
    }
    return items;
  } catch {
    return [];
  }
}

function getGroceryProviderFlags() {
  const hybrid = getHybridProviderStatus();
  const zenRows = getZenRowsStatus();
  const serperReady = hasSerperApiKey() && !hybrid.serperCooldownActive;
  const serpApiReady = hasSerpApiKey() && !hybrid.serpApiCooldownActive;
  return {
    serperConfigured: hasSerperApiKey(),
    serperReady,
    zenRowsConfigured: hasZenRowsApiKey(),
    zenRowsCooldownActive: zenRows.cooldownActive,
    serpQuotaPaused: !serperReady && !serpApiReady,
    activeSearchProvider: serperReady ? 'serper' : (serpApiReady ? 'serpapi' : 'direct-only')
  };
}

// GET /api/grocery/meta
router.get('/meta', (_req, res) => {
  res.json({
    ok: true,
    stores: GROCERY_STORES.map(({ id, name, short, logo, color, bg, domain }) => ({ id, name, short, logo, color, bg, domain })),
    categories: GROCERY_CATEGORIES.map(({ slug, name, tint, color, icon, items }) => ({
      slug,
      name,
      tint,
      color,
      icon,
      image: `/images/grocery-cats/${slug}.jpg`,
      itemCount: items.length
    }))
  });
});

// GET /api/grocery/status — live quick-commerce sync & WAF status
router.get('/status', (_req, res) => {
  ensureLoaded();
  const storeCounts = { zepto: 0, blinkit: 0, instamart: 0 };
  for (const item of _groceryItems) {
    if (storeCounts[item.storeId] !== undefined) storeCounts[item.storeId]++;
  }
  const flags = getGroceryProviderFlags();
  res.json({
    ok: true,
    liveOfferCount: _groceryItems.length,
    storeCounts,
    quickCommerceStatus: getQuickCommerceStatus(),
    ...flags
  });
});

// GET /api/grocery/search
router.get('/search', groceryLimiter, async (req, res) => {
  ensureLoaded();
  const q = String(req.query.q || '').trim().slice(0, 120);
  const categorySlug = String(req.query.category || '').trim().toLowerCase();
  const storeFilter = String(req.query.store || 'all').trim().toLowerCase();
  const pincode = sanitizePincode(req.query.pincode);

  const selectedCategory = GROCERY_CATEGORIES.find(c => c.slug === categorySlug) || null;
  const effectiveQuery = q || selectedCategory?.query || '';

  // 1. Live quick-commerce prices (Serper.dev → SerpApi fallback + direct store probes) in parallel
  let serperOffers = [];
  let serpOffers = [];
  let liveQuickOffers = [];
  if (effectiveQuery) {
    [serperOffers, liveQuickOffers] = await Promise.all([
      fetchSerperGroceryOffers(effectiveQuery),
      fetchLiveQuickCommercePrices(effectiveQuery, pincode)
    ]);
    // Only call SerpApi when Serper.dev is not configured or returned nothing
    if (serperOffers.length === 0 && hasSerpApiKey() && !getHybridProviderStatus().serpApiCooldownActive) {
      serpOffers = await fetchSerpApiGroceryOffers(effectiveQuery);
    }
    if (liveQuickOffers.length > 0) {
      _groceryItems = [..._groceryItems, ...liveQuickOffers].slice(-2000);
      saveGroceryCatalog();
    }
  }

  // 2. Match synced/cached real offers strictly from Zepto, Blinkit, Swiggy Instamart
  const qTokens = effectiveQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2);

  const storeAllowed = (o) => storeFilter === 'all' || !GROCERY_STORE_MAP.has(storeFilter) || o.storeId === storeFilter;
  const allStoreScopedOffers = [...liveQuickOffers, ...serperOffers, ...serpOffers, ..._groceryItems].filter(storeAllowed);

  const localMatches = _groceryItems.filter(item => {
    if (!storeAllowed(item)) return false;
    if (selectedCategory && item.category === selectedCategory.slug && !q) return true;
    if (qTokens.length === 0) return true;
    const hay = `${item.name} ${item.category || ''}`.toLowerCase();
    return qTokens.some(t => hay.includes(t));
  });
  const allLiveOffers = [...liveQuickOffers, ...serperOffers, ...serpOffers, ...localMatches].filter(storeAllowed);

  // 3. Merge live/synced prices directly onto curated category items so all 3 stores share one row
  const matchedOfferSet = new Set();
  const curatedCandidates = [];
  if (selectedCategory && !q) {
    for (const it of selectedCategory.items) {
      const matched = allStoreScopedOffers.filter(o => offerMatchesItem(o.name, it.name, it.query));
      for (const o of matched) matchedOfferSet.add(o);
      curatedCandidates.push(buildDirectCompareItem(it, selectedCategory.slug, matched, storeFilter));
    }
  } else if (q) {
    const catHits = [];
    for (const cat of GROCERY_CATEGORIES) {
      for (const it of cat.items) {
        const hay = `${it.name} ${it.query} ${cat.name}`.toLowerCase();
        if (qTokens.some(t => hay.includes(t))) {
          const matched = allStoreScopedOffers.filter(o => offerMatchesItem(o.name, it.name, it.query));
          for (const o of matched) matchedOfferSet.add(o);
          catHits.push(buildDirectCompareItem(it, cat.slug, matched, storeFilter));
        }
      }
    }
    curatedCandidates.push(...catHits.slice(0, 12));
  }

  // Group any remaining live offers that didn't map onto a curated item
  const unmatchedLiveOffers = allLiveOffers.filter(o => !matchedOfferSet.has(o));
  const extraLiveProducts = groupOffersIntoProducts(unmatchedLiveOffers).slice(0, 20);

  const pricedCurated = curatedCandidates.filter(it => it.hasLivePrice);
  const unpricedCurated = curatedCandidates.filter(it => !it.hasLivePrice);
  const liveProducts = [...pricedCurated, ...extraLiveProducts];

  let combinedItems;
  if (pricedCurated.length > 0 || extraLiveProducts.length > 0 || unpricedCurated.length > 0) {
    combinedItems = [...pricedCurated, ...extraLiveProducts, ...unpricedCurated].slice(0, 30);
  } else if (q) {
    combinedItems = [buildDirectCompareItem({ name: q, unit: 'Compare live pack prices', query: q }, null, [], storeFilter)];
  } else {
    combinedItems = [];
  }

  const liveAvailable = liveProducts.length > 0;
  const storesOut = GROCERY_STORES
    .filter(s => storeFilter === 'all' || !GROCERY_STORE_MAP.has(storeFilter) || s.id === storeFilter)
    .map(s => ({
      id: s.id,
      name: s.name,
      short: s.short,
      logo: s.logo,
      color: s.color,
      bg: s.bg,
      domain: s.domain,
      searchUrl: effectiveQuery ? s.searchUrl(effectiveQuery) : s.searchUrl('groceries')
    }));

  // Enrich with real product images & metadata (zero SerpApi quota; never fabricates prices)
  await enrichGroceryItemsBatch(combinedItems, { concurrency: 2, timeBudgetMs: 6500 });

  res.json({
    ok: true,
    query: q,
    category: selectedCategory ? { slug: selectedCategory.slug, name: selectedCategory.name } : null,
    pincode,
    storeFilter: GROCERY_STORE_MAP.has(storeFilter) ? storeFilter : 'all',
    stores: storesOut,
    liveAvailable,
    liveCount: liveProducts.length,
    quickCommerceStatus: getQuickCommerceStatus(),
    ...getGroceryProviderFlags(),
    items: combinedItems
  });
});

// GET /api/grocery/item/:id — Full Grocery Product Details & 3-Store Comparison
router.get('/item/:id', groceryLimiter, async (req, res) => {
  ensureLoaded();
  const itemId = String(req.params.id || '').trim();
  const nameParam = String(req.query.name || '').trim().slice(0, 180);
  const unitParam = String(req.query.unit || '').trim().slice(0, 60);
  const queryParam = String(req.query.query || nameParam).trim().slice(0, 140);
  const categorySlug = String(req.query.category || '').trim().toLowerCase();
  const pincode = sanitizePincode(req.query.pincode);

  // Locate item in curated categories if matching
  let matchedCat = GROCERY_CATEGORIES.find(c => c.slug === categorySlug) || null;
  let matchedEntry = null;
  for (const cat of GROCERY_CATEGORIES) {
    for (const it of cat.items) {
      const slugId = `dir-${encodeURIComponent(it.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 48)}`;
      if (slugId === itemId || (nameParam && it.name.toLowerCase() === nameParam.toLowerCase())) {
        matchedCat = cat;
        matchedEntry = it;
        break;
      }
    }
    if (matchedEntry) break;
  }

  const name = matchedEntry?.name || nameParam || 'Grocery Essential';
  const unit = matchedEntry?.unit || unitParam || 'Standard pack';
  const searchQuery = matchedEntry?.query || queryParam || name;

  // Check real observed offers strictly across Zepto, Blinkit, Swiggy Instamart
  let [serperOffers, liveQuickOffers] = await Promise.all([
    fetchSerperGroceryOffers(searchQuery),
    fetchLiveQuickCommercePrices(searchQuery, pincode)
  ]);
  let serpOffers = [];
  if (serperOffers.length === 0 && hasSerpApiKey() && !getHybridProviderStatus().serpApiCooldownActive) {
    serpOffers = await fetchSerpApiGroceryOffers(searchQuery);
  }
  if (liveQuickOffers.length > 0) {
    _groceryItems = [..._groceryItems, ...liveQuickOffers].slice(-2000);
    saveGroceryCatalog();
  }

  let observedOffers = [...liveQuickOffers, ...serperOffers, ...serpOffers, ..._groceryItems].filter(o => {
    if (!GROCERY_STORE_MAP.has(o.storeId)) return false;
    return offerMatchesItem(o.name, name, searchQuery);
  });

  // Optional on-demand ZenRows verification ONLY for stores still missing a price on an opened item page
  if (hasZenRowsApiKey() && !getZenRowsStatus().cooldownActive) {
    const missingStores = GROCERY_STORES.filter(st => !observedOffers.some(o => o.storeId === st.id));
    if (missingStores.length > 0) {
      const verified = await Promise.allSettled(
        missingStores.map(st => fetchQuickCommerceViaZenRows(st, searchQuery, parsePriceFromText))
      );
      const zenRowsOffers = verified.filter(r => r.status === 'fulfilled').flatMap(r => r.value || []);
      if (zenRowsOffers.length > 0) {
        _groceryItems = [..._groceryItems, ...zenRowsOffers].slice(-2000);
        saveGroceryCatalog();
        observedOffers = [...zenRowsOffers, ...observedOffers].filter(o => {
          if (!GROCERY_STORE_MAP.has(o.storeId)) return false;
          return offerMatchesItem(o.name, name, searchQuery);
        });
      }
    }
  }

  // Build strict 3-store comparison rows (Zepto, Blinkit, Swiggy Instamart ONLY)
  const storeOffers = GROCERY_STORES.map(store => {
    const matching = observedOffers.filter(o => o.storeId === store.id).sort((a, b) => a.price - b.price);
    const best = matching[0] || null;
    return {
      storeId: store.id,
      store: store.name,
      short: store.short,
      logo: store.logo,
      color: store.color,
      bg: store.bg,
      domain: store.domain,
      price: best ? Number(best.price) : null,
      mrp: best?.mrp ? Number(best.mrp) : null,
      delivery: store.id === 'zepto' ? '10–15 min delivery' : (store.id === 'blinkit' ? '10–15 min delivery' : '10–20 min delivery'),
      inStock: true,
      buyUrl: best?.buyUrl || store.searchUrl(searchQuery),
      updatedAt: best?.updatedAt || null,
      directSearchOnly: !best
    };
  });

  const priced = storeOffers.filter(s => s.price != null && Number.isFinite(s.price) && s.price > 0);
  const lowestPrice = priced.length > 0 ? Math.min(...priced.map(s => s.price)) : null;
  const highestPrice = priced.length > 0 ? Math.max(...priced.map(s => s.price)) : null;
  const savings = (lowestPrice != null && highestPrice != null && highestPrice > lowestPrice)
    ? (highestPrice - lowestPrice)
    : 0;
  for (const s of storeOffers) {
    s.isBestPrice = lowestPrice != null && s.price === lowestPrice;
    s.pctCheaperVsHighest = (s.price != null && highestPrice != null && highestPrice > s.price)
      ? Math.round(((highestPrice - s.price) / highestPrice) * 100)
      : 0;
  }

  // Real observed price history snapshots ONLY (never fabricated!)
  const priceHistory = observedOffers
    .filter(o => o.updatedAt && Number.isFinite(Number(o.price)) && Number(o.price) > 0)
    .map(o => ({ date: o.updatedAt, price: Number(o.price), store: GROCERY_STORE_MAP.get(o.storeId)?.name || o.storeId }))
    .sort((a, b) => new Date(a.date) - new Date(b.date));

  // Enrich product details & real image via zero-quota scraper
  const meta = await enrichGroceryItemMeta({ name, query: searchQuery });

  // Similar items in same category (also enriched from cache if present)
  const relatedRaw = (matchedCat?.items || GROCERY_CATEGORIES[2].items)
    .filter(it => it.name.toLowerCase() !== name.toLowerCase())
    .slice(0, 4)
    .map(it => buildDirectCompareItem(it, matchedCat?.slug || GROCERY_CATEGORIES[2].slug));
  await enrichGroceryItemsBatch(relatedRaw, { concurrency: 2, timeBudgetMs: 3000 });

  res.json({
    ok: true,
    id: itemId || `dir-${encodeURIComponent(name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 48)}`,
    name,
    unit,
    query: searchQuery,
    pincode,
    category: matchedCat ? { slug: matchedCat.slug, name: matchedCat.name } : null,
    image: meta?.image || observedOffers.find(o => o.image)?.image || null,
    brand: meta?.brand || null,
    description: meta?.description || null,
    highlights: Array.isArray(meta?.highlights) ? meta.highlights : [],
    ingredients: meta?.ingredients || null,
    nutriscore: meta?.nutriscore || null,
    imageSource: meta?.source || null,
    liveAvailable: priced.length > 0,
    quickCommerceStatus: getQuickCommerceStatus(),
    ...getGroceryProviderFlags(),
    lowestPrice,
    highestPrice,
    savings,
    stores: storeOffers,
    priceHistory,
    related: relatedRaw
  });
});

// POST /api/grocery/ingest (token-gated for real observed Zepto/Blinkit/Instamart sync)
router.post('/ingest', groceryLimiter, (req, res) => {
  const token = String(process.env.CATALOG_INGEST_TOKEN || '').trim();
  const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || auth !== token) {
    return res.status(401).json({ ok: false, error: 'Unauthorized ingest token.' });
  }
  const incoming = Array.isArray(req.body?.items) ? req.body.items : [];
  if (incoming.length === 0) {
    return res.status(400).json({ ok: false, error: 'Provide an items array.' });
  }
  ensureLoaded();
  let accepted = 0;
  for (const raw of incoming.slice(0, 200)) {
    const store = matchGroceryStore(raw.buyUrl || '', raw.store || raw.storeId || raw.platformId || '');
    if (!store) continue;
    const price = Number(raw.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    const name = String(raw.name || '').trim().slice(0, 180);
    if (!name) continue;
    const candidate = {
      storeId: store.id,
      name,
      unit: String(raw.unit || '').trim().slice(0, 40),
      category: String(raw.category || '').trim().toLowerCase().slice(0, 40) || null,
      price,
      mrp: Number.isFinite(Number(raw.mrp)) && Number(raw.mrp) > price ? Number(raw.mrp) : null,
      image: typeof raw.image === 'string' && /^https:\/\//i.test(raw.image.trim()) ? raw.image.trim() : null,
      buyUrl: typeof raw.buyUrl === 'string' && /^https?:\/\//i.test(raw.buyUrl.trim()) ? raw.buyUrl.trim() : store.searchUrl(name),
      pincode: sanitizePincode(raw.pincode),
      updatedAt: new Date().toISOString()
    };
    if (isValidGroceryOffer(candidate)) {
      _groceryItems.push(candidate);
      accepted++;
    }
  }
  if (accepted > 0) {
    _groceryItems = _groceryItems.slice(-2000);
    saveGroceryCatalog();
  }
  res.json({ ok: true, accepted });
});

export default router;
