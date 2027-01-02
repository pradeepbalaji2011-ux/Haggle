/**
 * server/routes/grocery.js — Quick-Commerce Grocery Comparison API
 *
 * Strictly limited to the 3 Indian quick-commerce stores requested:
 *   1. Zepto (zeptonow.com)
 *   2. Blinkit (blinkit.com)
 *   3. Swiggy Instamart (swiggy.com/instamart)
 *
 * City-page references are separate from local offers and savings. Sources include:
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
import { getCachedGroceryMeta, enrichGroceryItemMeta, enrichGroceryItemsBatch, fetchLiveQuickCommercePrices, getQuickCommerceStatus } from '../providers/grocery-scraper.js';

import { cityPresets, coverageFor, neighbourhoods, parsePin } from '../grocery-location.js';
import { cityRows, refreshCity, installCityPage } from '../providers/city-grocery.js';

import { startGroceryEngine, runGroceryCycle, groceryStatus, saveMonitor } from '../grocery-monitor.js';
import { verifyIngestToken } from '../ingest-token.js';
import { pinListing, publicListing } from '../grocery-validation.js';
import { timingSafeEqual } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

const router = express.Router();
const photos = JSON.parse(fs.readFileSync(new URL('../grocery-photos.json', import.meta.url)));
const photoMap = new Map(Object.entries(photos).map(([name, key]) => [name.toLowerCase(), '/images/grocery/' + key + '.webp']));
function groceryPhoto(name) {
  return photoMap.get(name?.trim().toLowerCase()) || getCachedGroceryMeta(name)?.image || null;
}
const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const GROCERY_STORE_FILE = path.join(DATA_DIR, 'grocery-catalog.json');

import { GROCERY_STORES } from '../../public/js/grocery-stores.js';
export { GROCERY_STORES };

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

function groceryId(item) {
  return 'dir-' + item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48);
}

// Index stable catalogue items only. A crawler has no shopper pincode,
// so keep local availability and prices out of the public snapshot.
export function groceryDirectory() {
  return GROCERY_CATEGORIES.flatMap(category => category.items.map(item => ({
    id: groceryId(item), grocery: true, itemName: item.name, name: item.name + ' ' + item.unit,
    categoryLabel: category.name, unit: item.unit, image: groceryPhoto(item.name),
    store: 'Zepto, Blinkit and Swiggy Instamart', specs: { 'Pack size': item.unit }
  })));
}

const groceryLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many grocery requests. Please wait a moment.' }
});

let _groceryItems = [];
const serviceReports = new Map();
const serviceFile = path.join(DATA_DIR, 'grocery-coverage.json');
let _loaded = false;
const _serpCache = new Map();
const SERP_CACHE_TTL_MS = 30 * 60 * 1000;

function ensureLoaded() {
  if (_loaded) return;
  _loaded = true;
  try {
    for (const row of JSON.parse(fs.readFileSync(serviceFile, 'utf8'))) {
      serviceReports.set(row.pincode + ':' + row.storeId, row);
    }
  } catch { /* No delivery checks yet. */ }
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
    fs.writeFileSync(tmp, JSON.stringify(_groceryItems.slice(-20000), null, 2), 'utf8');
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
    if (host === 'instamart.in' || host.endsWith('.instamart.in')) return GROCERY_STORE_MAP.get('instamart');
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

export function isValidGroceryOffer(item) {
  if (!item || typeof item !== 'object') return false;
  if (!GROCERY_STORE_MAP.has(item.storeId)) return false;
  if (typeof item.name !== 'string' || !item.name.trim()) return false;
  const price = Number(item.price);
  if (!Number.isFinite(price) || price <= 0) return false;
  if (typeof item.buyUrl === 'string' && item.buyUrl.trim()) {
    try {
      const p = new URL(item.buyUrl.trim());
      if (!['https:', 'http:'].includes(p.protocol) || matchGroceryStore(p.href)?.id !== item.storeId) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function coverage(pin) {
  return coverageFor(pin, serviceReports, _groceryItems);
}

function blocked(area, storeId) {
  return area.stores.some(s => s.id === storeId && s.status === 'unavailable');
}

router.get('/location', groceryLimiter, (req, res) => {
  ensureLoaded();
  const pin = parsePin(req.query.pincode);
  if (!pin) return res.status(400).json({ error: 'Enter a valid six-digit pincode.' });
  res.set('Cache-Control', 'no-store').json({ ...coverage(pin), cityPresets, neighbourhoods });
});

function referencesFor(area, category, query, store = 'all') {
  const size = packSize(query);
  return cityRows(area.city, category, query).filter(row =>
    (store === 'all' || row.storeId === store) && !blocked(area, row.storeId)
    && (!size || (packSize(row.unit) === size && packCount(query) === packCount(row.unit))));
}

function matchReference(rows, id, name, query, unit) {
  const matches = rows.filter(row => row.storeId === id && offerMatchesItem(row, name, query, unit));
  return matches.length === 1 ? matches[0] : null;
}

function parsePriceFromText(text = '') {
  if (/^\d+(?:\.\d+)?$/.test(String(text).trim())) return Number(text) || null;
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

function packCount(text) {
  const value = String(text);
  return Number(value.match(/\b(\d+)\s*[x×]\s*\d+/i)?.[1] || value.match(/\bpack of (\d+)/i)?.[1] || 1);
}

function packSize(text) {
  const m = String(text).toLowerCase().replace(/(\d)\s*[x×]\s*/g, '$1 x ').match(/\b(\d+(?:\.\d+)?)\s*(kgs?|grams?|gm|g|ml|litres?|liters?|ltr|l|pcs?|pieces?|eggs?)\b/);
  if (!m) return '';
  const unit = m[2];
  const factor = /^(kg|l)/.test(unit) ? 1000 : 1;
  const kind = /^(kg|g)/.test(unit) ? 'g' : /^(ml|l)/.test(unit) ? 'ml' : 'pc';
  return Number(m[1]) * factor + kind;
}

function offerMatchesItem(offer, itemName, itemQuery, unit) {
  const expected = packSize(unit) || packSize(itemQuery) || packSize(itemName);
  const actual = packSize(offer.unit) || packSize(offer.name);
  if (packSize(offer.name) && packSize(offer.name) !== actual) return false;
  if (/\b(combo|assorted|free gift)\b/i.test(offer.name) && !/\b(combo|assorted|free gift)\b/i.test(itemName)) return false;
  for (const variant of ['garlic', 'unsalted', 'organic', 'lactose free', 'low fat', 'double toned', 'flavoured', 'homogenised']) {
    if (offer.name.toLowerCase().includes(variant) !== itemName.toLowerCase().includes(variant)) return false;
  }
  if (expected && actual !== expected) return false;
  if (packCount(offer.name + ' ' + (offer.unit || '')) !== packCount(itemName + ' ' + unit)) return false;
  const tokens = text => getCoreTokens(String(text).replace(/['’]/g, '').replace(/(\d)\s+(kg|ml|gm|g|l|pcs?)\b/gi, '$1$2'));
  const offered = new Set(tokens(offer.name));
  const required = tokens(itemQuery || itemName).filter(t => !/^\d+(g|kg|ml|l|pcs|pc)?$/.test(t));
  return required.length > 0 && required.every(t => offered.has(t));
}

function preferredOffer(a, b) {
  return Number(Boolean(b.pincode)) - Number(Boolean(a.pincode)) || Number(Boolean(a.approximate)) - Number(Boolean(b.approximate)) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
}

function buildDirectCompareItem(item, categorySlug = null, matchingOffers = [], storeFilter = 'all') {
  const prices = {};
  const allowedStores = GROCERY_STORES.filter(s => storeFilter === 'all' || !GROCERY_STORE_MAP.has(storeFilter) || s.id === storeFilter);
  let matchedImage = null;

  for (const store of allowedStores) {
    const storeMatches = matchingOffers
      .filter(o => o.storeId === store.id && Number.isFinite(Number(o.price)) && Number(o.price) > 0)
      .sort(preferredOffer);
    const best = storeMatches[0] || null;
    if (best && !matchedImage && best.image) matchedImage = best.image;
    prices[store.id] = best
      ? {
          storeId: store.id,
          price: Number(best.price),
          pincode: best.pincode || null,
          approximate: Boolean(best.approximate),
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
    id: groceryId(item),
    directory: GROCERY_CATEGORIES.some(c => c.items.includes(item)),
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

function groupOffersIntoProducts(offers = [], storeFilter) {
  const groups = new Map();
  for (const offer of offers) {
    if (!GROCERY_STORE_MAP.has(offer.storeId)) continue;
    const key = normalizeTitleKey(offer.name) + ' ' + (packSize(offer.name) || packSize(offer.unit)) + 'x' + packCount(offer.unit);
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
    if (!prev || preferredOffer(offer, prev) < 0) {
      group.prices[offer.storeId] = {
        storeId: offer.storeId,
        pincode: offer.pincode || null,
        approximate: Boolean(offer.approximate),
        price: Number(offer.price),
        mrp: offer.mrp ? Number(offer.mrp) : null,
        buyUrl: offer.buyUrl || GROCERY_STORE_MAP.get(offer.storeId).searchUrl(offer.name),
        updatedAt: offer.updatedAt || new Date().toISOString()
      };
    }
  }

  return Array.from(groups.values()).map(g => {
    const links = buildDirectCompareItem(g, g.category, [], storeFilter);
    const storeCount = Object.keys(g.prices).length;
    g.prices = { ...links.prices, ...g.prices };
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
      storeCount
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
      const cleanName = String(s.title || '').trim();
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

      const cleanName = String(r.title || '')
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
export function startGroceryMonitor() {
  ensureLoaded();
  return startGroceryEngine({
    snapshot:()=>_groceryItems.filter(r=>r.source==='grocery-bot' && Date.now()-Date.parse(r.updatedAt)<MAX_AGE),
    restore:rows=>{if(Array.isArray(rows)) mergeBotPrices(rows.filter(r=>r.source==='grocery-bot' && isValidGroceryOffer(r)
      && Date.now()-Date.parse(r.updatedAt)<MAX_AGE));}
  });
}
function mergeBotPrices(rows) {
  if(!rows.length)return;
  ensureLoaded();
  const unique=new Map();
  for(const row of [..._groceryItems.filter(r=>r.source==='grocery-bot'),...rows]){
    const key=JSON.stringify([row.pincode,row.storeId,row.buyUrl,row.unit]);
    if(!unique.has(key)||Date.parse(row.updatedAt)>Date.parse(unique.get(key).updatedAt))unique.set(key,row);
  }
  _groceryItems=[..._groceryItems.filter(r=>r.source!=='grocery-bot'),...unique.values()]
    .sort((a,b)=>Date.parse(a.updatedAt)-Date.parse(b.updatedAt)).slice(-20000);
  saveGroceryCatalog();
}
const owner=(req,res,next)=>{
  const auth=verifyIngestToken(req);
  if(!auth.ok)return res.status(auth.status).json({error:auth.error});
  next();
};
router.get('/monitor/catalog',(_req,res)=>res.json(groceryDirectory().map(item=>item.itemName)));
router.get('/monitor',(_req,res)=>res.set('Cache-Control','no-store').json(groceryStatus()));
router.post('/monitor/run',groceryLimiter,owner,async(_req,res)=>{
  await runGroceryCycle();
  res.json(groceryStatus());
});
router.post('/monitor/pages',groceryLimiter,owner,express.raw({type:'application/octet-stream',limit:'1mb'}),async(req,res)=>{
  let accepted=0;
  try{
    const input=JSON.parse(gunzipSync(req.body,{maxOutputLength:8000000}));
    for(const page of input){
      const rows=page.rows.map(row=>{
        const offer=publicListing(page.storeId,row);
        if(!offer)return;
        if(GROCERY_CATEGORIES.some(c=>c.slug===row.category))offer.category=row.category;
        return offer;
      }).filter(Boolean);
      if(installCityPage({...page,rows}))accepted+=rows.length;
    }
  }catch{return res.status(400).json({error:'Invalid public page batch'});}
  if(accepted)await saveMonitor(true);
  res.json({accepted});
});
router.post('/monitor/prices',groceryLimiter,async(req,res)=>{
  const expected=Buffer.from(process.env.GROCERY_BOT_TOKEN || '');
  const supplied=Buffer.from(req.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1]||'');
  if(!(expected.length>=32 && supplied.length===expected.length && timingSafeEqual(expected,supplied))
    && !verifyIngestToken(req).ok)return res.status(401).json({error:'Collector authorization required'});
  const rows=(Array.isArray(req.body?.items)?req.body.items:[]).slice(0,200)
    .map(r=>pinListing(r)).filter(Boolean);
  if(!rows.length)return res.status(400).json({error:'No fresh, verified PIN prices'});
  mergeBotPrices(rows);
  await saveMonitor(true);
  res.json({accepted:rows.length});
});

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
      image: `/images/small/${slug}.webp`,
      itemCount: items.length
    }))
  });
});

// GET /api/grocery/status — live quick-commerce sync & WAF status
router.get('/status', (req, res) => {
  ensureLoaded();
  if (req.query.pincode != null) {
    const pin = parsePin(req.query.pincode);
    if (!pin) return res.status(400).json({ error: 'Enter a valid six-digit pincode.' });
    const area = coverage(pin);
    const offers = recentOffers(pin, true).filter(row => !blocked(area, row.storeId));
    const references = referencesFor(area);
    const newest=(rows,id)=>rows.filter(r=>r.storeId===id).map(r=>r.updatedAt).sort().at(-1)||null;
    const stores = area.stores.map(store => ({
      latestLocal:newest(offers.filter(o=>!o.approximate),store.id),
      latestReference:newest(references,store.id),
      ...store,
      pinObservations: offers.filter(o => o.storeId === store.id && !o.approximate).length,
      nearbyObservations: offers.filter(o => o.storeId === store.id && o.approximate).length,
      cityReferences: references.filter(o => o.storeId === store.id).length
    }));
    return res.set('Cache-Control', 'no-store').json({ ok: true, ...area, stores });
  }
  const storeCounts = { zepto: 0, blinkit: 0, instamart: 0 };
  for (const item of _groceryItems) {
    const age = Date.now() - Date.parse(item.updatedAt);
    if (!(age >= 0 && age < MAX_AGE) || item.inStock === false) continue;
    if (storeCounts[item.storeId] !== undefined) storeCounts[item.storeId]++;
  }
  const flags = getGroceryProviderFlags();
  res.json({
    ok: true,
    liveOfferCount: Object.values(storeCounts).reduce((sum, n) => sum + n, 0),
    storeCounts,
    quickCommerceStatus: getQuickCommerceStatus(),
    ...flags
  });
});

// Share in-flight work across requests. A slow provider may populate a later
// response, but it cannot hold the initial page or discard faster results.
const refreshes = new Map();
const MAX_AGE = 24 * 60 * 60 * 1000;

function recentOffers(pincode, localOnly = false) {
  const now = Date.now();
  return _groceryItems.filter(o => ((!localOnly && !o.pincode) || o.pincode === pincode)
    && o.inStock !== false && Date.parse(o.updatedAt) <= now && now - Date.parse(o.updatedAt) < MAX_AGE
    && !(o.pincode && Date.parse(o.updatedAt) <= Date.parse(serviceReports.get(o.pincode + ':' + o.storeId)?.unavailableAt)));
}

function remember(offers, pincode = null) {
  // Zepto search is national. Other scrapers use approximate city coordinates.
  const valid = offers.filter(isValidGroceryOffer).map(o => ({
    ...o, pincode: o.pincode || (o.storeId === 'zepto' ? null : pincode),
    approximate: Boolean(pincode && !o.pincode)
  }));
  if (!valid.length) return;
  const unique = new Map();
  for (const o of [..._groceryItems, ...valid]) {
    unique.set(JSON.stringify([o.storeId, o.name, o.unit, o.price, o.updatedAt, o.pincode]), o);
  }
  _groceryItems = [...unique.values()].slice(-20000);
  saveGroceryCatalog();
}

function productQuery(item) {
  return packSize(item.query) ? item.query : (item.query + ' ' + item.unit).trim();
}

// Query each curated item rather than asking a search engine to match an
// entire aisle in one phrase. Reuse the same 30-minute cache as details.
async function refreshCategory(category, pincode) {
  let index = 0;
  async function worker() {
    while (index < category.items.length) {
      const item = category.items[index++];
      const query = productQuery(item);
      const known = recentOffers(pincode).filter(o => Date.now() - Date.parse(o.updatedAt) < SERP_CACHE_TTL_MS
        && offerMatchesItem(o, item.name, item.query, item.unit));
      if (new Set(known.map(o => o.storeId)).size === GROCERY_STORES.length) continue;
      const rows = await fetchSerperGroceryOffers(query);
      remember(rows);
      if (!rows.length && (!hasSerperApiKey() || getSerperStatus().cooldownActive)) remember(await fetchSerpApiGroceryOffers(query));
    }
  }
  await Promise.allSettled([worker(), worker()]);
}

async function refreshPrices(query, pincode, item, poll, category, localOnly, section) {
  if (!query) return false;
  const key = JSON.stringify([query.toLowerCase(), pincode, item?.name, item?.unit, category?.slug, localOnly, section]);
  let job = refreshes.get(key);
  if (!job && !poll && refreshes.size < 64) {
    const missing = () => {
      const available = recentOffers(pincode, localOnly).filter(o => offerMatchesItem(o, item.name, item.query, item.unit));
      return GROCERY_STORES.filter(st => !available.some(o => o.storeId === st.id && Date.now() - Date.parse(o.updatedAt) < SERP_CACHE_TTL_MS));
    };
    if (item && !missing().length) return false;
    const area = coverage(pincode);
    const stores = area.stores.filter(s => s.status !== 'unavailable').map(s => s.id);
    job = (async () => {
      await Promise.allSettled([
        refreshCity(area.city, section, category ? '' : query, stores),
        fetchLiveQuickCommercePrices(query, pincode, stores.filter(id => !localOnly || id !== 'zepto')).then(rows => remember(rows, pincode)),
        !localOnly && (
        category ? refreshCategory(category, pincode) : fetchSerperGroceryOffers(query).then(async rows => {
          remember(rows);
          if ((!rows.length || (item && missing().length)) && hasSerpApiKey() && !getHybridProviderStatus().serpApiCooldownActive) {
            remember(await fetchSerpApiGroceryOffers(query));
          }
        }))
      ]);
      if (!localOnly && item && hasZenRowsApiKey() && !getZenRowsStatus().cooldownActive) {
        await Promise.allSettled(missing().map(async store => {
          remember(await fetchQuickCommerceViaZenRows(store, query, parsePriceFromText));
        }));
      }
    })().finally(() => refreshes.delete(key));
    refreshes.set(key, job);
  }
  if (!job) return false;
  let timer;
  try {
    await Promise.race([job, new Promise(resolve => { timer = setTimeout(resolve, poll ? 5000 : 65); })]);
  } finally {
    clearTimeout(timer);
  }
  return refreshes.has(key);
}

function applyCachedImages(items) {
  for (const item of items) {
    item.image = photoMap.get(item.name?.trim().toLowerCase()) || item.image || groceryPhoto(item.name);
  }
  void enrichGroceryItemsBatch(items.filter(item => !item.image), { concurrency: 2, timeBudgetMs: 3000 }).catch(() => {});
}

// GET /api/grocery/search
router.get('/search', groceryLimiter, async (req, res) => {
  ensureLoaded();
  const q = String(req.query.q || '').trim().slice(0, 120);
  const categorySlug = String(req.query.category || '').trim().toLowerCase();
  const storeFilter = String(req.query.store || 'all').trim().toLowerCase();
  const pincode = parsePin(req.query.pincode);
  if (!pincode) return res.status(400).json({ error: 'Enter a valid six-digit pincode.' });
  let area = coverage(pincode);
  const localOnly = req.query.pincode != null;
  const available = area.stores.some(s => ['available', 'observed', 'city'].includes(s.status));

  const selectedCategory = GROCERY_CATEGORIES.find(c => c.slug === categorySlug) || null;
  const effectiveQuery = q || selectedCategory?.query || '';

  const section = selectedCategory || GROCERY_CATEGORIES.find(cat =>
    cat.items.some(i => q && i.query.toLowerCase().includes(q.toLowerCase()))) ||
    GROCERY_CATEGORIES.find(cat => cat.items.some(i => q && offerMatchesItem({ name: q, unit: i.unit }, i.name, i.query, i.unit)));
  const refreshing = available && !blocked(area, storeFilter) && await refreshPrices(effectiveQuery, pincode,
    null, req.query.poll === '1', q ? null : selectedCategory, localOnly, section?.slug);
  area = coverage(pincode);
  const scopedOffers = !available ? [] : recentOffers(pincode, localOnly).filter(o => !blocked(area, o.storeId));
  const references = referencesFor(area, selectedCategory?.slug, q, storeFilter);
  const qTokens = effectiveQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2);

  const storeAllowed = (o) => storeFilter === 'all' || !GROCERY_STORE_MAP.has(storeFilter) || o.storeId === storeFilter;
  const allStoreScopedOffers = scopedOffers.filter(storeAllowed);

  const localMatches = scopedOffers.filter(item => {
    if (!storeAllowed(item)) return false;
    if (selectedCategory && item.category === selectedCategory.slug && !q) return true;
    if (qTokens.length === 0) return true;
    const hay = `${item.name} ${item.category || ''}`.toLowerCase();
    return qTokens.some(t => hay.includes(t));
  });
  const allLiveOffers = localMatches.filter(o => !q || !packSize(q) ||
    (packSize(q) === (packSize(o.unit) || packSize(o.name)) && packCount(q) === packCount(o.unit + ' ' + o.name)));

  // 3. Merge live/synced prices directly onto curated category items so all 3 stores share one row
  const matchedOfferSet = new Set();
  const curatedCandidates = [];
  if (selectedCategory && !q) {
    for (const it of selectedCategory.items) {
      const matched = allStoreScopedOffers.filter(o => offerMatchesItem(o, it.name, it.query, it.unit));
      for (const o of matched) matchedOfferSet.add(o);
      curatedCandidates.push(buildDirectCompareItem(it, selectedCategory.slug, matched, storeFilter));
    }
  } else if (q) {
    const catHits = [];
    const size = packSize(q);
    for (const cat of GROCERY_CATEGORIES) {
      for (const it of cat.items) {
        if (size && (packSize(it.unit) !== size || packCount(q) !== packCount(it.unit))) continue;
        const hay = `${it.name} ${it.query} ${cat.name} ${it.unit}`.toLowerCase();
        if (qTokens.every(t => (size && /^\d|^(ml|kg|gm|pcs|ltr)$/.test(t)) || hay.includes(t))) {
          const matched = allStoreScopedOffers.filter(o => offerMatchesItem(o, it.name, it.query, it.unit));
          for (const o of matched) matchedOfferSet.add(o);
          catHits.push(buildDirectCompareItem(it, cat.slug, matched, storeFilter));
        }
      }
    }
    curatedCandidates.push(...catHits.slice(0, 12));
  }

  // Group any remaining live offers that didn't map onto a curated item
  const unmatchedLiveOffers = allLiveOffers.filter(o => !matchedOfferSet.has(o));
  const extraLiveProducts = groupOffersIntoProducts(unmatchedLiveOffers, storeFilter).slice(0, 20);

  const pricedCurated = curatedCandidates.filter(it => it.hasLivePrice);
  const unpricedCurated = curatedCandidates.filter(it => !it.hasLivePrice);


  let combinedItems;
  if (pricedCurated.length > 0 || extraLiveProducts.length > 0 || unpricedCurated.length > 0) {
    combinedItems = [...pricedCurated, ...extraLiveProducts, ...unpricedCurated].slice(0, 30);
  } else if (q) {
    combinedItems = [buildDirectCompareItem({ name: q, unit: 'Compare live pack prices', query: q }, null, [], storeFilter)];
  } else {
    combinedItems = [];
  }

  const matchedRefs = new Set();
  for (const item of combinedItems) {
    for (const { id, status } of area.stores) {
      if (status === 'unavailable') {
        delete item.prices[id];
        continue;
      }
      if (!item.prices[id]) continue;
      const ref = matchReference(references, id, item.name, item.query || item.name, item.unit);
      if (!ref) continue;
      matchedRefs.add(ref);
      if (!item.prices[id].price) item.prices[id].reference = ref;
    }
  }
  if (area.unavailable || blocked(area, storeFilter) || !available) combinedItems = [];
  const liveAvailable = combinedItems.some(item => item.hasLivePrice);
  const storesOut = GROCERY_STORES
    .filter(s => available && !blocked(area, s.id) && (storeFilter === 'all' || !GROCERY_STORE_MAP.has(storeFilter) || s.id === storeFilter))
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
  applyCachedImages(combinedItems);

  res.set('Cache-Control', 'no-store').json({
    refreshing,
    area: coverage(pincode),
    ok: true,
    query: q,
    category: selectedCategory ? { slug: selectedCategory.slug, name: selectedCategory.name } : null,
    pincode,
    storeFilter: GROCERY_STORE_MAP.has(storeFilter) ? storeFilter : 'all',
    stores: storesOut,
    liveAvailable,
    liveCount: combinedItems.filter(item => item.hasLivePrice).length,
    quickCommerceStatus: getQuickCommerceStatus(),
    ...getGroceryProviderFlags(),
    references: references.filter(row => !matchedRefs.has(row)),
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
  const pincode = parsePin(req.query.pincode);
  if (!pincode) return res.status(400).json({ error: 'Enter a valid six-digit pincode.' });
  let area = coverage(pincode);
  const localOnly = req.query.pincode != null;
  const available = area.stores.some(s => ['available', 'observed', 'city'].includes(s.status));

  // Locate item in curated categories if matching
  let matchedCat = GROCERY_CATEGORIES.find(c => c.slug === categorySlug) || null;
  let matchedEntry = null;
  for (const cat of GROCERY_CATEGORIES) {
    for (const it of cat.items) {
      const slugId = groceryId(it);
      if (slugId === itemId || (nameParam && it.name.toLowerCase() === nameParam.toLowerCase() && (!unitParam || it.unit === unitParam))) {
        matchedCat = cat;
        matchedEntry = it;
        break;
      }
    }
    if (matchedEntry) break;
  }

  const name = matchedEntry?.name || nameParam || queryParam || 'Grocery Essential';
  const unit = matchedEntry?.unit || unitParam || 'Standard pack';
  const searchQuery = matchedEntry?.query || nameParam || queryParam || name;

  if (available) void enrichGroceryItemMeta({ name, query: searchQuery }).catch(() => {});
  const lookup = matchedEntry ? productQuery(matchedEntry) : searchQuery;
  const refreshing = available && await refreshPrices(lookup, pincode, { name, unit, query: searchQuery },
    req.query.poll === '1', null, localOnly, matchedCat?.slug || categorySlug);
  area = coverage(pincode);
  const references = referencesFor(area, matchedCat?.slug || categorySlug);
  const observedOffers = !available ? [] : recentOffers(pincode, localOnly).filter(o => !blocked(area, o.storeId) && offerMatchesItem(o, name, searchQuery, unit));

  // Build strict 3-store comparison rows (Zepto, Blinkit, Swiggy Instamart ONLY)
  const storeOffers = GROCERY_STORES.filter(store => available && !blocked(area, store.id)).map(store => {
    const matching = observedOffers.filter(o => o.storeId === store.id).sort(preferredOffer);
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
      reference: best ? null : matchReference(references, store.id, name, searchQuery, unit),
      mrp: best?.mrp ? Number(best.mrp) : null,
      delivery: 'Check at store',
      inStock: best?.inStock ?? null,
      pincode: best?.pincode || null,
      approximate: best?.approximate ?? true,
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
  const meta = getCachedGroceryMeta(name);

  // Similar items in same category (also enriched from cache if present)
  const relatedRaw = (matchedCat?.items || GROCERY_CATEGORIES[2].items)
    .filter(it => it.name.toLowerCase() !== name.toLowerCase())
    .slice(0, 4)
    .map(it => buildDirectCompareItem(it, matchedCat?.slug || GROCERY_CATEGORIES[2].slug));
  if (available) applyCachedImages(relatedRaw);

  res.set('Cache-Control', 'no-store').json({
    refreshing,
    area: coverage(pincode),
    ok: true,
    id: itemId || `dir-${encodeURIComponent(name.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 48)}`,
    name,
    unit,
    query: searchQuery,
    pincode,
    category: matchedCat ? { slug: matchedCat.slug, name: matchedCat.name } : null,
    image: photoMap.get(name.trim().toLowerCase()) || observedOffers.find(o => o.image)?.image || groceryPhoto(name),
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
    related: available ? relatedRaw : []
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
  const checks = Array.isArray(req.body?.coverage) ? req.body.coverage : [];
  if (!incoming.length && !checks.length) {
    return res.status(400).json({ ok: false, error: 'Provide an items array.' });
  }
  ensureLoaded();
  let coverageAccepted = 0;
  for (const row of checks.slice(0, 300)) {
    if (!row?.pincode || !parsePin(row.pincode) || !GROCERY_STORE_MAP.has(row.storeId) || typeof row.available !== 'boolean') continue;
    const pincode = parsePin(row.pincode);
    const stamp = row.updatedAt == null ? Date.now() : Date.parse(row.updatedAt);
    const key = pincode + ':' + row.storeId;
    if (!Number.isFinite(stamp) || stamp > Date.now() || Date.now() - stamp >= 6 * 3600000 ||
        stamp < Date.parse(serviceReports.get(key)?.updatedAt)) continue;
    const updatedAt = new Date(stamp).toISOString();
    const unavailableAt = row.available ? serviceReports.get(key)?.unavailableAt : updatedAt;
    serviceReports.set(key, { pincode, storeId: row.storeId, available: row.available, updatedAt, unavailableAt });
    coverageAccepted++;
  }
  if (coverageAccepted) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(serviceFile + '.tmp', JSON.stringify([...serviceReports.values()]));
    fs.renameSync(serviceFile + '.tmp', serviceFile);
  }
  let accepted = 0;
  for (const raw of incoming.slice(0, 500)) {
    if (!raw || typeof raw !== 'object' || raw.inStock === false || raw.outOfStock) continue;
    if (raw.pincode != null && !parsePin(raw.pincode)) continue;
    const observed = raw.updatedAt == null ? Date.now() : Date.parse(raw.updatedAt);
    if (!Number.isFinite(observed) || observed > Date.now() || Date.now() - observed > MAX_AGE) continue;
    const declared = matchGroceryStore('', raw.storeId || raw.platformId || raw.store || '');
    const store = raw.buyUrl ? matchGroceryStore(raw.buyUrl) : declared;
    if (declared && declared.id !== store?.id) continue;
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
      pincode: raw.pincode ? parsePin(raw.pincode) : null,
      updatedAt: new Date(observed).toISOString(),
      approximate: false
    };
    if (isValidGroceryOffer(candidate)) {
      _groceryItems.push(candidate);
      accepted++;
    }
  }
  if (accepted > 0) {
    _groceryItems = _groceryItems.slice(-20000);
    saveGroceryCatalog();
  }
  res.json({ ok: true, accepted, coverageAccepted });
});

// The assistant reads the same scoped observations as the comparison page.
// Keep city listings and nearby searches out of local price rankings.
export function groceryFacts(pin, query, ids = []) {
  ensureLoaded();
  const area = coverage(pin);
  const words = query.toLowerCase().replace(/(?:\d+\s*[x×]\s*)?\d+(?:\.\d+)?\s*(ml|ltr|litres?|kg|g|l|pc[s]?)\b/g, ' ')
    .split(/[^a-z0-9]+/).filter(t => t.length > 1);
  const size = packSize(query);
  const matches = row => {
    if (blocked(area, row.storeId) || (ids.length && !ids.includes(row.storeId))) return false;
    const tokens = new Set(row.name.toLowerCase().split(/[^a-z0-9]+/));
    return words.length && words.every(t => tokens.has(t)) && (!size ||
      (size === (packSize(row.unit) || packSize(row.name)) && packCount(query) === packCount(row.unit + ' ' + row.name)));
  };
  const offers = recentOffers(pin, true).filter(matches).sort(preferredOffer);
  const references = referencesFor(area, '', '').filter(matches);
  const products = [];
  const seen = new Set();
  for (const row of [...offers, ...references]) {
    const key = JSON.stringify([row.storeId, row.name.toLowerCase(), row.unit]);
    if (seen.has(key)) continue;
    seen.add(key);
    products.push({ name:row.name, unit:row.unit, price:row.price, storeId:row.storeId, updatedAt:row.updatedAt,
      scope:row.city ? 'city reference' : row.approximate ? 'nearby' : 'pincode' });
  }
  return { area, products };
}

export default router;
