/**
 * server/suggest.js — Pure Predictive Search Suggestion Engine
 *
 * Builds fast, zero-API-cost e-commerce autocomplete results from Haggle's
 * real observed product catalog, known brands, categories, and top Indian stores.
 * Never fabricates products, brands, or prices.
 */

export const PREDICTIVE_CATEGORIES = [
  { name: 'Smartphones', query: 'smartphone 5g', keywords: ['phone', 'mobile', 'smartphone', 'iphone', 'samsung', 'oneplus', 'redmi', 'pixel', 'vivo', 'oppo', 'realme', '5g'] },
  { name: 'Laptops', query: 'laptop', keywords: ['laptop', 'macbook', 'notebook', 'ultrabook', 'thinkpad', 'hp', 'dell', 'lenovo', 'asus', 'acer'] },
  { name: 'Headphones & Earbuds', query: 'wireless headphones earbuds', keywords: ['headphone', 'earbud', 'earphone', 'tws', 'airpods', 'buds', 'audio', 'sony', 'boat', 'jbl', 'bose', 'xm5'] },
  { name: 'Smartwatches', query: 'smartwatch', keywords: ['watch', 'smartwatch', 'apple watch', 'noise', 'fire-boltt', 'fastrack', 'titan', 'casio', 'fitness band'] },
  { name: 'TVs & Entertainment', query: 'smart tv 4k', keywords: ['tv', 'television', 'oled', 'qled', 'led', 'smart tv', 'speaker', 'soundbar', 'projector'] },
  { name: 'Tablets & iPads', query: 'tablet ipad', keywords: ['tablet', 'ipad', 'tab', 'kindle', 'e-reader'] },
  { name: 'Home & Kitchen Appliances', query: 'kitchen appliance mixer', keywords: ['fridge', 'refrigerator', 'washing machine', 'ac', 'air conditioner', 'microwave', 'mixer', 'grinder', 'air fryer', 'kettle', 'iron', 'vacuum', 'geyser', 'fan'] },
  { name: 'Shoes & Footwear', query: 'running shoes sneakers', keywords: ['shoe', 'shoes', 'sneaker', 'sneakers', 'running', 'nike', 'adidas', 'puma', 'skechers', 'woodland', 'bata', 'sandal', 'crocs'] },
  { name: 'Fashion & Apparel', query: 'kurta shirt jeans', keywords: ['shirt', 't-shirt', 'tshirt', 'kurta', 'saree', 'jeans', 'dress', 'jacket', 'hoodie', 'fashion', 'clothing', 'top', 'trouser'] },
  { name: 'Beauty & Skincare', query: 'skincare serum lipstick', keywords: ['serum', 'moisturizer', 'sunscreen', 'lipstick', 'perfume', 'makeup', 'shampoo', 'cream', 'skincare', 'beauty', 'face wash', 'nykaa'] },
  { name: 'Cameras & Accessories', query: 'camera dslr mirrorless', keywords: ['camera', 'dslr', 'mirrorless', 'lens', 'canon', 'nikon', 'gopro', 'tripod', 'drone'] },
  { name: 'Gaming & Consoles', query: 'gaming console ps5', keywords: ['gaming', 'ps5', 'playstation', 'xbox', 'controller', 'keyboard', 'mouse', 'monitor', 'gpu', 'nintendo'] },
  { name: 'Luggage & Bags', query: 'trolley bag backpack', keywords: ['bag', 'backpack', 'trolley', 'suitcase', 'luggage', 'american tourister', 'safari', 'duffel', 'wallet'] },
  { name: 'Baby & Kids Care', query: 'baby stroller diapers', keywords: ['baby', 'diaper', 'stroller', 'kids', 'toy', 'toys', 'firstcry', 'crib', 'bottle'] },
  { name: 'Groceries & Daily Needs', query: 'grocery milk atta oil', route: '#/grocery', keywords: ['grocery', 'groceries', 'milk', 'atta', 'rice', 'oil', 'dal', 'butter', 'paneer', 'tea', 'coffee', 'chips', 'maggi', 'soap', 'detergent', 'bread', 'eggs', 'zepto', 'blinkit', 'instamart'] }
];

export const POPULAR_SEARCHES = [
  'iPhone 16',
  'Samsung Galaxy S25',
  'Sony WH-1000XM5',
  'MacBook Air M3',
  'Nike Running Shoes',
  'OnePlus Nord',
  'Smartwatch',
  'Air Fryer'
];

const KNOWN_BRANDS = [
  'Apple', 'Samsung', 'OnePlus', 'Xiaomi', 'Redmi', 'POCO', 'Realme', 'Vivo', 'Oppo',
  'Motorola', 'Google', 'Nothing', 'Sony', 'LG', 'HP', 'Dell', 'Lenovo', 'Acer', 'Asus',
  'Bose', 'JBL', 'boAt', 'Noise', 'Fire-Boltt', 'Philips', 'Canon', 'Nikon', 'Logitech',
  'SanDisk', 'Dyson', 'Whirlpool', 'Bosch', 'Haier', 'IFB', 'Voltas', 'Prestige', 'Milton',
  'Nike', 'Adidas', 'Puma', 'Reebok', 'Skechers', 'Crocs', 'Woodland', 'Bata', 'Titan',
  'Casio', 'Fastrack', 'Levi\'s', 'American Tourister', 'Safari', 'Amul', 'Tata', 'Nivea',
  'Dove', 'Maybelline', 'Lakme', 'Mamaearth', 'Garnier', 'L\'Oreal', 'Colgate'
];

const INVALID_BRAND_RE = /^(other(\s*\/\s*unknown)?|unknown|n\/a|na|none|null|generic|unbranded|no\s*brand|assorted|-)$/i;

function isValidBrand(raw = '') {
  const clean = String(raw || '').trim();
  if (!clean || clean.length < 2) return false;
  return !INVALID_BRAND_RE.test(clean);
}

function escapeRegExp(s = '') {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeQuery(q = '') {
  return String(q || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function scoreTextMatch(text, q, tokens) {
  const lower = String(text || '').toLowerCase();
  if (!lower || !q) return 0;
  let score = 0;
  if (lower === q) score += 120;
  else if (lower.startsWith(q)) score += 80;
  else if (lower.includes(q)) score += 50;

  let tokenHits = 0;
  for (const t of tokens) {
    if (!t) continue;
    const re = new RegExp(`\\b${escapeRegExp(t)}`, 'i');
    if (re.test(lower)) {
      tokenHits++;
      score += 20;
    } else if (lower.includes(t)) {
      tokenHits++;
      score += 10;
    }
  }
  if (tokens.length > 0 && tokenHits === 0 && score === 0) return 0;
  if (tokens.length > 1 && tokenHits < tokens.length) {
    score -= (tokens.length - tokenHits) * 8;
  }
  return Math.max(0, score);
}

function cleanSuggestionPhrase(name = '') {
  return String(name || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s*[-|:–—]\s*(Amazon|Flipkart|Myntra|AJIO|Tata CLiQ|Nykaa|Meesho|JioMart|Snapdeal).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 6)
    .join(' ');
}

/**
 * Builds structured predictive search results across text suggestions,
 * matching stores, brands, categories, and actual catalog products.
 */
export function buildPredictiveSuggestions(rawQuery = '', catalogEntries = [], options = {}) {
  const query = String(rawQuery || '').trim().slice(0, 100);
  const norm = normalizeQuery(query);
  const tokens = norm ? norm.split(' ').filter(t => t.length >= 1) : [];
  const entries = Array.isArray(catalogEntries) ? catalogEntries : [];
  const platforms = Array.isArray(options.platforms) ? options.platforms : [];
  const maxProducts = Math.max(1, Math.min(8, Number(options.maxProducts) || 5));
  const maxQueries = Math.max(1, Math.min(8, Number(options.maxQueries) || 4));

  // Empty query → helpful discovery suggestions
  if (!norm) {
    const featuredProducts = entries
      .filter(p => p && p.name && Number(p.price) > 0 && p.image)
      .slice(0, Math.min(4, maxProducts))
      .map(toProductSuggestion);

    return {
      query: '',
      suggestions: POPULAR_SEARCHES.slice(0, maxQueries),
      brands: [],
      categories: PREDICTIVE_CATEGORIES.slice(0, 5).map(({ name, query: cq, route }) => ({
        name,
        query: cq,
        ...(route ? { route } : {})
      })),
      stores: [],
      products: featuredProducts
    };
  }

  // 1. Score matching products from real catalog
  const seenProductKeys = new Set();
  const scoredProducts = [];
  const brandCounts = new Map();

  for (const item of entries) {
    if (!item || !item.name) continue;
    const rawBrand = String(item.brand || '').trim();
    const brandStr = isValidBrand(rawBrand) ? rawBrand : '';
    if (brandStr) {
      const bKey = brandStr.toLowerCase();
      brandCounts.set(bKey, {
        name: brandStr,
        count: (brandCounts.get(bKey)?.count || 0) + 1
      });
    }

    const hay = `${item.name} ${brandStr} ${item.store || ''}`;
    const baseScore = scoreTextMatch(hay, norm, tokens);
    if (baseScore <= 0) continue;

    // Require strong token overlap for multi-word queries
    const lowerHay = hay.toLowerCase();
    const matchedAllTokens = tokens.every(t => lowerHay.includes(t));
    if (tokens.length >= 2 && !matchedAllTokens && baseScore < 45) continue;

    const dedupeKey = `${String(item.name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 48)}`;
    const boost = (Number(item.price) > 0 ? 12 : 0) + (item.image ? 8 : 0) + (matchedAllTokens ? 22 : 0);
    const totalScore = baseScore + boost;

    if (seenProductKeys.has(dedupeKey)) continue;
    seenProductKeys.add(dedupeKey);
    scoredProducts.push({ item, score: totalScore });
  }

  scoredProducts.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aPrice = Number(a.item.price) || 99999999;
    const bPrice = Number(b.item.price) || 99999999;
    return aPrice - bPrice;
  });

  const products = scoredProducts.slice(0, maxProducts).map(x => toProductSuggestion(x.item));

  // 2. Text query suggestions (popular + clean product phrases)
  const seenSug = new Set();
  const suggestions = [];
  const pushSuggestion = (text) => {
    const clean = String(text || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenSug.has(key)) return;
    seenSug.add(key);
    suggestions.push(clean);
  };

  for (const pop of POPULAR_SEARCHES) {
    if (scoreTextMatch(pop, norm, tokens) > 0) {
      pushSuggestion(pop);
    }
  }
  for (const { item } of scoredProducts) {
    if (suggestions.length >= maxQueries) break;
    const phrase = cleanSuggestionPhrase(item.name);
    if (phrase && phrase.toLowerCase().includes(norm.split(' ')[0])) {
      pushSuggestion(phrase);
    }
  }
  if (suggestions.length < maxQueries) {
    for (const cat of PREDICTIVE_CATEGORIES) {
      if (suggestions.length >= maxQueries) break;
      const cname = cat.name.toLowerCase();
      const kwMatch = cat.keywords.some(k => (norm.length < 4 ? k.startsWith(norm) : k.includes(norm)) || (k.length >= 3 && norm.includes(k)));
      if ((norm.length < 4 ? cname.startsWith(norm) : cname.includes(norm)) || kwMatch) {
        pushSuggestion(cat.query);
      }
    }
  }

  // 3. Matching Brands (merge valid catalog brands + known brands + brands of matched products)
  const allBrandsMap = new Map(brandCounts);
  for (const kb of KNOWN_BRANDS) {
    const k = kb.toLowerCase();
    if (!allBrandsMap.has(k)) {
      allBrandsMap.set(k, { name: kb, count: 0 });
    }
  }
  const matchedProductBrands = new Map();
  for (const { item } of scoredProducts) {
    const b = String(item.brand || '').trim();
    if (!isValidBrand(b)) continue;
    const bk = b.toLowerCase();
    matchedProductBrands.set(bk, (matchedProductBrands.get(bk) || 0) + 1);
  }

  const brands = Array.from(allBrandsMap.values())
    .map(b => {
      const bKey = b.name.toLowerCase();
      const textScore = scoreTextMatch(b.name, norm, tokens);
      const fromMatchedProducts = matchedProductBrands.get(bKey) || 0;
      const directMatch = textScore > 0 && (
        norm.length < 3 ? bKey.startsWith(norm) : (bKey.includes(norm) || norm.includes(bKey))
      );
      return {
        ...b,
        score: (directMatch ? textScore + 40 : 0) + (fromMatchedProducts * 25),
        included: directMatch || fromMatchedProducts > 0
      };
    })
    .filter(b => b.included)
    .sort((a, b) => (b.score - a.score) || (b.count - a.count) || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map(({ name, count }) => ({ name, count }));

  // 4. Matching Categories (word-start matching for short queries avoids "am" -> "Gaming")
  const normRe = norm ? new RegExp(`\\b${escapeRegExp(norm)}`, 'i') : null;
  const categories = PREDICTIVE_CATEGORIES
    .map(c => {
      const cname = c.name.toLowerCase();
      let score = 0;
      if (cname.startsWith(norm)) score += 90;
      else if (normRe && normRe.test(cname) && norm.length >= 3) score += 60;
      for (const kw of c.keywords) {
        if (kw === norm) score += 85;
        else if (kw.startsWith(norm) && norm.length >= 2) score += 50;
        else if (norm.length >= 4 && kw.includes(norm)) score += 30;
        else if (norm.includes(kw) && kw.length >= 3) score += 25;
      }
      return { name: c.name, query: c.query, ...(c.route ? { route: c.route } : {}), score };
    })
    .filter(c => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ name, query: cq, route }) => ({ name, query: cq, ...(route ? { route } : {}) }));

  // 5. Matching Indian Stores
  const stores = platforms
    .filter(p => p && p.id && p.name)
    .map(p => ({
      id: p.id,
      name: p.name,
      domain: p.domain || '',
      score: Math.max(
        scoreTextMatch(p.name, norm, tokens),
        scoreTextMatch(p.id, norm, tokens)
      )
    }))
    .filter(s => {
      if (s.score <= 0 || norm.length < 2) return false;
      const sn = s.name.toLowerCase();
      const si = s.id.toLowerCase();
      return norm.length < 3 ? (sn.startsWith(norm) || si.startsWith(norm)) : (sn.includes(norm) || si.includes(norm));
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ id, name, domain }) => ({ id, name, domain }));

  return {
    query,
    suggestions: suggestions.slice(0, maxQueries),
    brands,
    categories,
    stores,
    products
  };
}

function toProductSuggestion(item) {
  const priceNum = Number(item.price);
  return {
    id: String(item.productId || item.id || ''),
    productId: item.productId ? String(item.productId) : null,
    name: String(item.name || '').trim(),
    brand: isValidBrand(item.brand) ? String(item.brand).trim() : null,
    store: item.store ? String(item.store).trim() : 'Store',
    platformId: item.platformId ? String(item.platformId) : null,
    price: Number.isFinite(priceNum) && priceNum > 0 ? Math.round(priceNum) : null,
    image: (typeof item.image === 'string' && /^https?:\/\//i.test(item.image)) ? item.image : null,
    buyUrl: (typeof item.buyUrl === 'string' && /^https?:\/\//i.test(item.buyUrl)) ? item.buyUrl : null
  };
}
