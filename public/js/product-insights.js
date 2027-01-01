/**
 * public/js/product-insights.js — Pure Product Details, Specs, Deal Breakup & FAQ Helpers
 *
 * Strictly grounded in real observed listing metadata, titles, store offers,
 * and recorded price history. Zero fabricated scores, fake reviews, or guessed specs.
 */

const KNOWN_COLORS = [
  'Desert Titanium', 'Natural Titanium', 'White Titanium', 'Black Titanium',
  'Phantom Black', 'Cosmic Black', 'Space Black', 'Space Grey', 'Space Gray',
  'Midnight Blue', 'Monsoon Blue', 'Navy Blue', 'Sky Blue', 'Royal Blue',
  'Forest Green', 'Olive Green', 'Mint Green', 'Emerald Green', 'Sage Green',
  'Rose Gold', 'Champagne Gold', 'Cobalt Violet', 'Amber Yellow', 'Onyx Black',
  'Ultramarine', 'Starlight', 'Midnight', 'Obsidian', 'Graphite', 'Titanium',
  'Charcoal', 'Burgundy', 'Maroon', 'Lavender', 'Cream', 'Beige', 'Khaki',
  'Coral', 'Orange', 'Bronze', 'Silver', 'Gold', 'Purple', 'Yellow', 'Green',
  'Brown', 'White', 'Black', 'Blue', 'Pink', 'Grey', 'Gray', 'Red', 'Teal', 'Navy'
];

const MATERIAL_PATTERNS = [
  ['Genuine Leather', /\bgenuine\s+leather\b/i],
  ['Faux Leather / PU', /\b(?:faux\s+leather|pu\s+leather|synthetic\s+leather)\b/i],
  ['100% Cotton', /\b(?:100%\s*cotton|pure\s+cotton)\b/i],
  ['Cotton Blend', /\bcotton\s+blend\b/i],
  ['Cotton', /\bcotton\b/i],
  ['Linen', /\blinen\b/i],
  ['Denim', /\bdenim\b/i],
  ['Polyester', /\bpolyester\b/i],
  ['Nylon', /\bnylon\b/i],
  ['Breathable Mesh', /\b(?:air\s+)?mesh\b/i],
  ['Stainless Steel', /\bstainless\s+steel\b/i],
  ['Aluminum Frame', /\balumin(?:i)?um\b/i],
  ['Titanium Frame', /\btitanium\b/i],
  ['Silicone', /\bsilicone\b/i],
  ['Fleece', /\bfleece\b/i],
  ['Silk', /\bsilk\b/i],
  ['Rayon / Viscose', /\b(?:rayon|viscose)\b/i],
  ['Georgette', /\bgeorgette\b/i],
  ['Canvas', /\bcanvas\b/i],
  ['Suede', /\bsuede\b/i],
  ['Ceramic', /\bceramic\b/i],
  ['Tempered Glass', /\btempered\s+glass\b/i],
  ['Borosilicate Glass', /\bborosilicate\b/i]
];

function cleanStr(val, maxLen = 220) {
  if (val == null) return '';
  return String(val)
    .replace(/[\u0000-\u001F\u007F\uFFFD]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatInrSimple(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n <= 0) return '';
  return `₹${n.toLocaleString('en-IN')}`;
}

function escapeReg(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractColorFromTitle(title) {
  const sorted = [...KNOWN_COLORS].sort((a, b) => b.length - a.length);
  for (const color of sorted) {
    const re = new RegExp(`(?:^|[^a-z])${escapeReg(color)}(?:$|[^a-z])`, 'i');
    if (re.test(title)) return color;
  }
  return '';
}

function extractAudience(title) {
  if (/\b(?:men'?s?|for men)\b/i.test(title) && /\b(?:women'?s?|for women)\b/i.test(title)) return 'Unisex';
  if (/\bunisex\b/i.test(title)) return 'Unisex';
  if (/\b(?:women'?s?|for women|ladies|girls?)\b/i.test(title)) return 'Women';
  if (/\b(?:men'?s?|for men|boys?)\b/i.test(title)) return 'Men';
  if (/\b(?:baby|infant|newborn|toddler)\b/i.test(title)) return 'Baby & Toddler';
  if (/\bkids?\b/i.test(title)) return 'Kids';
  return '';
}

function extractFitOrStyle(title) {
  const styles = [];
  if (/\boversized\b/i.test(title)) styles.push('Oversized Fit');
  else if (/\bslim\s*fit\b/i.test(title)) styles.push('Slim Fit');
  else if (/\bregular\s*fit\b/i.test(title)) styles.push('Regular Fit');
  else if (/\brelaxed\s*fit\b/i.test(title)) styles.push('Relaxed Fit');
  else if (/\btailored\s*fit\b/i.test(title)) styles.push('Tailored Fit');

  if (/\bnon[- ]?marking\b/i.test(title)) styles.push('Non-Marking Sole');
  if (/\brunning\b/i.test(title)) styles.push('Running');
  if (/\bwalking\b/i.test(title)) styles.push('Walking');
  if (/\bwaterproof|water[- ]?resistant\b/i.test(title)) styles.push('Water Resistant');
  if (/\bwireless\b/i.test(title)) styles.push('Wireless');
  if (/\bfoldable\b/i.test(title)) styles.push('Foldable');
  if (/\bportable\b/i.test(title)) styles.push('Portable');
  return [...new Set(styles)].join(', ');
}

function extractConnectivity(title) {
  const tags = [];
  if (/\b5g\b/i.test(title)) tags.push('5G');
  else if (/\b4g\b/i.test(title)) tags.push('4G LTE');
  const btMatch = title.match(/\b(?:bluetooth|bt)\s*(?:v?(\d\.\d))?/i);
  if (btMatch) tags.push(btMatch[1] ? `Bluetooth ${btMatch[1]}` : 'Bluetooth');
  if (/\bwi-?fi\s*(?:6e|6|7|5)?\b/i.test(title)) {
    const wf = title.match(/\bwi-?fi\s*(6e|6|7|5)?\b/i);
    tags.push(wf?.[1] ? `Wi-Fi ${wf[1].toUpperCase()}` : 'Wi-Fi');
  }
  if (/\bnfc\b/i.test(title)) tags.push('NFC');
  if (/\busb[- ]?(?:type[- ]?)?c\b/i.test(title)) tags.push('USB-C');
  if (/\bgps\b/i.test(title)) tags.push('GPS');
  return [...new Set(tags)].join(', ');
}

function extractAudioFeatures(title) {
  const items = [];
  if (/\b(?:anc|active noise cancell?(?:ing|ation))\b/i.test(title)) items.push('Active Noise Cancellation (ANC)');
  if (/\b(?:enc|environmental noise cancell?(?:ing|ation))\b/i.test(title)) items.push('Environmental Noise Cancellation (ENC)');
  if (/\bdolby\s+atmos\b/i.test(title)) items.push('Dolby Atmos');
  else if (/\bdolby\b/i.test(title)) items.push('Dolby Audio');
  if (/\bstereo\s+speakers?\b/i.test(title)) items.push('Stereo Speakers');
  if (/\blatency|beast\s*mode|gaming\s*mode\b/i.test(title)) items.push('Low-Latency Mode');
  if (/\bquad\s*mic|dual\s*mic\b/i.test(title)) {
    const mic = title.match(/\b(quad|dual)\s*mic/i);
    items.push(`${mic[1][0].toUpperCase()}${mic[1].slice(1).toLowerCase()} Mic`);
  }
  return items.join(', ');
}

function extractMemoryAndStorage(title) {
  let ram = '';
  let storage = '';

  const pairMatch = title.match(/\b(\d{1,2})\s*GB\s*(?:RAM\s*)?(?:\+|\/|,)\s*(\d{2,4})\s*(GB|TB)\b/i);
  if (pairMatch) {
    ram = `${pairMatch[1]} GB`;
    storage = `${pairMatch[2]} ${pairMatch[3].toUpperCase()}`;
  } else {
    const ramMatch = title.match(/\b(\d{1,2})\s*GB\s*(?:LPDDR\dX?\s*)?RAM\b/i);
    if (ramMatch) ram = `${ramMatch[1]} GB`;
    const storageMatch = title.match(/\b(64|128|256|512|1024)\s*GB\b|\b([124])\s*TB\b/i);
    if (storageMatch) {
      storage = storageMatch[1] ? `${storageMatch[1]} GB` : `${storageMatch[2]} TB`;
    }
  }
  return { ram, storage };
}

function extractDisplay(title) {
  const parts = [];
  const sizeMatch = title.match(/\b(\d{1,2}(?:\.\d{1,2})?)\s*(?:"|''|inch(?:es)?|-inch|\bcm\b)/i);
  if (sizeMatch) {
    const unit = /cm/i.test(sizeMatch[0]) ? 'cm' : 'inch';
    parts.push(`${sizeMatch[1]} ${unit}`);
  }
  const techMatch = title.match(/\b(LTPO\s+AMOLED|AMOLED|Super\s+Retina|OLED|QLED|Mini[- ]?LED|4K\s+UHD|UHD|Full\s+HD|FHD\+?|IPS\s+LCD|LED)\b/i);
  if (techMatch) parts.push(techMatch[1].replace(/\s+/g, ' '));
  const hzMatch = title.match(/\b(90|120|144|165|240)\s*Hz\b/i);
  if (hzMatch) parts.push(`${hzMatch[1]} Hz`);
  return parts.join(' · ');
}

function extractBatteryAndCharging(title) {
  const parts = [];
  const mahMatch = title.match(/\b(\d{4,5})\s*mAh\b/i);
  if (mahMatch) parts.push(`${Number(mahMatch[1]).toLocaleString('en-IN')} mAh`);
  const wattMatch = title.match(/\b(\d{2,3})\s*W\s*(?:fast|flash|turbo|super|warp|vooc|dash|wired|wireless)?\s*charg/i);
  if (wattMatch) parts.push(`${wattMatch[1]}W Fast Charging`);
  const playMatch = title.match(/\b(\d{1,3})\s*(?:h|hr|hrs|hours?)\s*(?:of\s+)?(?:playtime|playback|battery)/i);
  if (playMatch) parts.push(`${playMatch[1]} hrs Playback`);
  return parts.join(' · ');
}

function extractCapacityOrPack(title) {
  const packMatch = title.match(/\bpack\s+of\s+(\d{1,3})\b|\bset\s+of\s+(\d{1,3})\b/i);
  if (packMatch) return `Pack of ${packMatch[1] || packMatch[2]}`;
  const volMatch = title.match(/\b(\d{1,4}(?:\.\d+)?)\s*(ml|l|litre|litres|liter|liters|g|gm|gms|kg|mg|oz)\b/i);
  if (volMatch) {
    const u = volMatch[2].toLowerCase().startsWith('litre') || volMatch[2].toLowerCase().startsWith('liter')
      ? 'L'
      : volMatch[2].toLowerCase().startsWith('gm')
        ? 'g'
        : volMatch[2];
    return `${volMatch[1]} ${u}`;
  }
  return '';
}

function extractProcessor(title) {
  const m = title.match(/\b(Apple\s+M[1-4](?:\s+(?:Pro|Max))?|A\d{2}\s+(?:Pro|Bionic)|Snapdragon\s+[0-9][A-Za-z0-9\s+]{1,14}|Dimensity\s+[0-9]{4}[A-Za-z+]*|Exynos\s+[0-9]{4}|Intel\s+Core\s+(?:i[3579]|Ultra\s+[579])[-\sA-Z0-9]*|Ryzen\s+[3579][-\sA-Z0-9]*)\b/i);
  return m ? cleanStr(m[1], 48) : '';
}

function extractCamera(title) {
  const m = title.match(/\b(\d{2,3})\s*MP\b/i);
  return m ? `${m[1]} MP` : '';
}

function extractSpf(title) {
  const m = title.match(/\bSPF\s*(\d{2,3})\+?\b/i);
  return m ? `SPF ${m[1]}` : '';
}

function extractMaterial(title) {
  for (const [label, re] of MATERIAL_PATTERNS) {
    if (re.test(title)) return label;
  }
  return '';
}

function inferGroupForLabel(label = '') {
  const l = label.toLowerCase();
  if (/display|screen|refresh|resolution|brightness|panel/.test(l)) return 'Display & Visuals';
  if (/processor|chip|cpu|ram|memory|storage|rom|os|operating|camera|battery|charg|playback|watt|power/.test(l)) return 'Performance & Battery';
  if (/connect|bluetooth|wi-?fi|5g|4g|nfc|usb|gps|audio|speaker|mic|noise|anc|enc|dolby/.test(l)) return 'Connectivity & Audio';
  if (/material|fabric|color|colour|fit|style|size|weight|dimension|sole|heel|sleeve|neck|pattern|gender|audience|capacity|pack|volume|spf/.test(l)) return 'Design & Build';
  return 'General Details';
}

/**
 * Extracts real, verified product specifications and highlights from
 * scraped retailer metadata combined with attributes explicitly stated in the title.
 */
export function extractSpecsFromListing({
  title = '',
  brand = '',
  categoryLabel = '',
  store = '',
  delivery = '',
  mrp = null,
  price = null,
  rating = null,
  reviews = null,
  specs = [],
  features = [],
  description = ''
} = {}) {
  const cleanTitle = cleanStr(title, 260);
  const cleanBrand = cleanStr(brand, 80);
  const seenLabels = new Set();
  const mergedSpecs = [];

  const addSpec = (label, value, explicitGroup = '') => {
    const lbl = cleanStr(label, 60);
    const val = cleanStr(value, 180);
    if (!lbl || !val) return;
    // Skip noisy duplicate or placeholder rows
    if (/^(product name|warranty|n\/a|none|null|undefined)$/i.test(lbl)) return;
    if (/manufacturer warranty applicable at checkout/i.test(val)) return;
    const key = lbl.toLowerCase().replace(/^colour$/, 'color');
    if (seenLabels.has(key)) return;
    seenLabels.add(key);
    mergedSpecs.push({
      group: explicitGroup || inferGroupForLabel(lbl),
      label: key === 'color' ? 'Color' : lbl,
      value: val
    });
  };

  // 1. Prefer real scraped specs first (highest fidelity)
  if (Array.isArray(specs)) {
    for (const s of specs) {
      if (s && typeof s === 'object') {
        addSpec(s.label || s.title || s.name, s.value, s.group || '');
      }
    }
  } else if (specs && typeof specs === 'object') {
    for (const [k, v] of Object.entries(specs)) {
      if (typeof v === 'string' || typeof v === 'number') {
        addSpec(k, String(v));
      }
    }
  }

  // 2. Include real scraped key-value features
  const highlights = [];
  const seenHighlights = new Set();
  const addHighlight = (text) => {
    const clean = cleanStr(text, 220);
    if (!clean || clean.length < 4) return;
    const key = clean.toLowerCase();
    if (seenHighlights.has(key)) return;
    seenHighlights.add(key);
    highlights.push(clean);
  };

  if (Array.isArray(features)) {
    for (const f of features) {
      if (typeof f === 'string') {
        addHighlight(f);
      } else if (f && typeof f === 'object') {
        const ft = cleanStr(f.title || f.label || f.name, 60);
        const fv = cleanStr(f.value, 180);
        if (ft && fv) {
          addSpec(ft, fv);
        } else if (fv) {
          addHighlight(fv);
        }
      }
    }
  }

  // 3. Extract explicit attributes stated in the verified product title
  if (cleanBrand && !/^other\s*\/\s*unknown$/i.test(cleanBrand)) {
    addSpec('Brand', cleanBrand, 'General Details');
  }
  if (categoryLabel) {
    addSpec('Category', categoryLabel, 'General Details');
  }

  const processor = extractProcessor(cleanTitle);
  if (processor) addSpec('Processor', processor, 'Performance & Battery');

  const { ram, storage } = extractMemoryAndStorage(cleanTitle);
  if (ram) addSpec('RAM', ram, 'Performance & Battery');
  if (storage) addSpec('Storage', storage, 'Performance & Battery');

  const display = extractDisplay(cleanTitle);
  if (display) addSpec('Display', display, 'Display & Visuals');

  const camera = extractCamera(cleanTitle);
  if (camera) addSpec('Camera', camera, 'Performance & Battery');

  const battery = extractBatteryAndCharging(cleanTitle);
  if (battery) addSpec('Battery & Charging', battery, 'Performance & Battery');

  const connectivity = extractConnectivity(cleanTitle);
  if (connectivity) addSpec('Connectivity', connectivity, 'Connectivity & Audio');

  const audio = extractAudioFeatures(cleanTitle);
  if (audio) addSpec('Audio', audio, 'Connectivity & Audio');

  const material = extractMaterial(cleanTitle);
  if (material) addSpec('Material', material, 'Design & Build');

  const color = extractColorFromTitle(cleanTitle);
  if (color) addSpec('Color', color, 'Design & Build');

  const audience = extractAudience(cleanTitle);
  if (audience) addSpec('Designed For', audience, 'Design & Build');

  const fit = extractFitOrStyle(cleanTitle);
  if (fit) addSpec('Fit & Style', fit, 'Design & Build');

  const packOrCap = extractCapacityOrPack(cleanTitle);
  if (packOrCap) addSpec('Quantity / Size', packOrCap, 'Design & Build');

  const spf = extractSpf(cleanTitle);
  if (spf) addSpec('Sun Protection', spf, 'Design & Build');

  const numMrp = Number(mrp);
  if (Number.isFinite(numMrp) && numMrp > 0) {
    addSpec('Listed MRP', formatInrSimple(numMrp), 'General Details');
  }

  const numRating = Number(rating);
  const numReviews = Number(reviews);
  if (Number.isFinite(numRating) && numRating > 0 && numRating <= 5) {
    const revPart = Number.isFinite(numReviews) && numReviews > 0
      ? ` (${Math.floor(numReviews).toLocaleString('en-IN')} reviews)`
      : '';
    addSpec('Customer Rating', `${numRating.toFixed(1)} / 5${revPart}`, 'General Details');
  }

  if (store) addSpec('Primary Store', store, 'General Details');
  if (delivery && delivery !== 'Check on platform' && delivery !== 'As per platform') {
    addSpec('Delivery Note', delivery, 'General Details');
  }

  // Build concise highlights from extracted specs when scraped bullets are missing
  if (highlights.length === 0) {
    const highlightKeys = new Set([
      'Processor', 'RAM', 'Storage', 'Display', 'Camera', 'Battery & Charging',
      'Connectivity', 'Audio', 'Material', 'Fit & Style', 'Quantity / Size', 'Sun Protection'
    ]);
    for (const s of mergedSpecs) {
      if (highlightKeys.has(s.label) && highlights.length < 6) {
        highlights.push(`${s.label}: ${s.value}`);
      }
    }
  }

  // Clean description (skip boilerplate generated placeholder strings)
  let summary = cleanStr(description, 600);
  if (/with live multi-platform price comparison across verified Indian retailers/i.test(summary)) {
    summary = '';
  }

  // Group specs preserving logical reading order
  const GROUP_ORDER = [
    'General Details',
    'Display & Visuals',
    'Performance & Battery',
    'Connectivity & Audio',
    'Design & Build'
  ];
  const groupMap = new Map();
  for (const s of mergedSpecs) {
    if (!groupMap.has(s.group)) groupMap.set(s.group, []);
    groupMap.get(s.group).push(s);
  }
  const groupedSpecs = [];
  for (const g of GROUP_ORDER) {
    if (groupMap.has(g)) {
      groupedSpecs.push({ group: g, items: groupMap.get(g) });
      groupMap.delete(g);
    }
  }
  for (const [g, items] of groupMap.entries()) {
    groupedSpecs.push({ group: g, items });
  }

  return {
    summary,
    highlights: highlights.slice(0, 8),
    specs: mergedSpecs,
    groupedSpecs
  };
}

/**
 * Deduplicates store offers so each retailer appears exactly ONCE (lowest valid price wins),
 * then annotates every row with real "% cheaper" savings vs the highest listed store offer.
 */
export function dedupeAndAnnotateStores(stores = []) {
  if (!Array.isArray(stores) || stores.length === 0) return [];

  const byKey = new Map();
  for (const offer of stores) {
    const raw = offer?.outOfStock ? { ...offer, inStock: false } : offer;
    if (!raw || typeof raw !== 'object') continue;
    const pid = String(raw.platformId || '').toLowerCase().trim();
    const sName = cleanStr(raw.store || '', 80);
    if (!pid && !sName) continue;
    const key = pid ? `plat:${pid}` : `name:${sName.toLowerCase()}`;

    const rawPrice = Number(raw.price);
    const hasValidPrice = Number.isFinite(rawPrice) && rawPrice > 0;
    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, {
        ...raw,
        store: sName || pid,
        price: hasValidPrice ? rawPrice : null
      });
      continue;
    }

    const existingHasPrice = existing.price != null && existing.price > 0;
    const shouldReplace =
      (raw.inStock !== false && existing.inStock === false) ||
      (raw.inStock !== false && hasValidPrice && (!existingHasPrice || rawPrice < existing.price));

    if (shouldReplace) {
      byKey.set(key, {
        ...raw,
        store: sName || existing.store,
        price: hasValidPrice ? rawPrice : null,
        buyUrl: raw.buyUrl || null,
        rating: raw.rating ?? existing.rating ?? null,
        reviews: raw.reviews ?? existing.reviews ?? null
      });
    } else if (!existing.buyUrl && raw.buyUrl && raw.inStock !== false && existing.price === rawPrice) {
      byKey.set(key, { ...existing, buyUrl: raw.buyUrl });
    }
  }

  const deduped = Array.from(byKey.values());
  deduped.sort((a, b) => {
    if ((a.inStock === false) !== (b.inStock === false)) return a.inStock === false ? 1 : -1;
    const aHas = a.price != null && a.price > 0;
    const bHas = b.price != null && b.price > 0;
    if (aHas && !bHas) return -1;
    if (!aHas && bHas) return 1;
    if (aHas && bHas && a.price !== b.price) return a.price - b.price;
    return String(a.store || '').localeCompare(String(b.store || ''));
  });

  const validPrices = deduped.filter(s => s.inStock !== false).map(s => s.price).filter(p => Number.isFinite(p) && p > 0);
  const lowest = validPrices.length > 0 ? Math.min(...validPrices) : null;
  const highest = validPrices.length > 0 ? Math.max(...validPrices) : null;
  const maxRating = deduped.reduce((m, s) => {
    const r = Number(s.rating);
    return Number.isFinite(r) && r > m ? r : m;
  }, -1);
  const topRatedStore = maxRating >= 4.0
    ? (deduped.find(s => Number(s.rating) === maxRating)?.store || null)
    : null;

  return deduped.map(s => {
    const hasPrice = s.inStock !== false && s.price != null && s.price > 0;
    const savingsVsHighest = (hasPrice && highest != null && highest > s.price)
      ? Math.round(highest - s.price)
      : 0;
    const pctCheaperVsHighest = (savingsVsHighest > 0 && highest > 0)
      ? Math.round((savingsVsHighest / highest) * 100)
      : 0;
    return {
      ...s,
      isBestPrice: hasPrice && lowest != null && s.price === lowest,
      isTopRated: Boolean(topRatedStore && s.store === topRatedStore && maxRating >= 4.0),
      savingsVsHighest,
      pctCheaperVsHighest
    };
  });
}

/**
 * Computes a 100% transparent Deal Score (0–100) strictly from real observed
 * prices, cross-store spread, MRP (when provided), and price history depth.
 * Returns `hasScore: false` honestly when insufficient data exists.
 */
export function computeDealBreakdown({
  lowestPrice = null,
  highestPrice = null,
  avgPrice = null,
  mrp = null,
  stores = [],
  priceHistory = null
} = {}) {
  const low = Number(lowestPrice);
  const hasLow = Number.isFinite(low) && low > 0;
  const histPts = Array.isArray(priceHistory)
    ? priceHistory
    : (Array.isArray(priceHistory?.allPoints) ? priceHistory.allPoints : []);
  const histPrices = histPts.map(p => Number(p?.price)).filter(n => Number.isFinite(n) && n > 0);
  const histCount = histPrices.length;

  const pricedStores = (Array.isArray(stores) ? stores : [])
    .filter(s => s && Number.isFinite(Number(s.price)) && Number(s.price) > 0);
  const storeCount = pricedStores.length;

  const numMrp = Number(mrp);
  const hasRealMrp = Number.isFinite(numMrp) && numMrp > low && hasLow;
  const maxStorePrice = pricedStores.length > 0
    ? Math.max(...pricedStores.map(s => Number(s.price)))
    : (Number.isFinite(Number(highestPrice)) && Number(highestPrice) > 0 ? Number(highestPrice) : 0);
  const maxHistPrice = histCount > 0 ? Math.max(...histPrices) : 0;
  const refHigh = Math.max(maxStorePrice, maxHistPrice, hasRealMrp ? numMrp : 0) || null;

  const avgHist = histCount >= 2
    ? Math.round(histPrices.reduce((a, b) => a + b, 0) / histCount)
    : null;
  const avgInput = Number(avgPrice);
  const effectiveAvg = avgHist || (Number.isFinite(avgInput) && avgInput > 0 ? Math.round(avgInput) : null);

  const hasEnoughEvidence = hasLow && (histCount >= 2 || storeCount >= 2 || hasRealMrp);
  if (!hasEnoughEvidence) {
    return {
      hasScore: false,
      score: null,
      tier: 'tracking',
      label: 'Tracking started',
      summary: histCount <= 1
        ? 'We just started tracking this listing. Once we observe more price checks or multiple stores, a verified deal breakdown appears here.'
        : 'Add more store observations to unlock a full comparison score.',
      rows: [
        {
          factor: 'Price history checks',
          points: null,
          maxPoints: null,
          note: `${histCount} check${histCount === 1 ? '' : 's'} recorded so far`
        },
        {
          factor: 'Verified store offers',
          points: null,
          maxPoints: null,
          note: `${storeCount} priced store${storeCount === 1 ? '' : 's'} matched`
        }
      ]
    };
  }

  // Factor 1: vs Observed Average (max 35 pts)
  let avgPts = 18;
  let avgNote = 'No historical average spread yet';
  if (effectiveAvg && effectiveAvg > 0) {
    const pctDiff = ((effectiveAvg - low) / effectiveAvg) * 100;
    if (pctDiff >= 15) {
      avgPts = 35;
      avgNote = `${Math.round(pctDiff)}% below average (${formatInrSimple(effectiveAvg)})`;
    } else if (pctDiff >= 8) {
      avgPts = 30;
      avgNote = `${Math.round(pctDiff)}% below average (${formatInrSimple(effectiveAvg)})`;
    } else if (pctDiff >= 2) {
      avgPts = 24;
      avgNote = `${Math.round(pctDiff)}% below average (${formatInrSimple(effectiveAvg)})`;
    } else if (pctDiff >= -2) {
      avgPts = 18;
      avgNote = `Near observed average (${formatInrSimple(effectiveAvg)})`;
    } else if (pctDiff >= -8) {
      avgPts = 10;
      avgNote = `${Math.round(Math.abs(pctDiff))}% above average (${formatInrSimple(effectiveAvg)})`;
    } else {
      avgPts = 4;
      avgNote = `${Math.round(Math.abs(pctDiff))}% above average (${formatInrSimple(effectiveAvg)})`;
    }
  }

  // Factor 2: vs Highest Observed / MRP (max 25 pts)
  let highPts = 5;
  let highNote = 'Matches highest observed price';
  if (refHigh && refHigh > low) {
    const pctOff = ((refHigh - low) / refHigh) * 100;
    const refLabel = hasRealMrp && numMrp === refHigh ? 'MRP' : 'observed high';
    highPts = Math.min(25, Math.max(5, Math.round(pctOff * 1.1)));
    highNote = `${Math.round(pctOff)}% below ${refLabel} (${formatInrSimple(refHigh)})`;
  }

  // Factor 3: Multi-Store Savings Spread (max 25 pts)
  let spreadPts = 5;
  let spreadNote = 'Single priced store observed';
  if (storeCount >= 2 && maxStorePrice > low) {
    const diff = Math.round(maxStorePrice - low);
    const pctSpread = Math.round((diff / maxStorePrice) * 100);
    spreadPts = Math.min(25, Math.max(8, pctSpread + 8));
    spreadNote = `Save ${formatInrSimple(diff)} (${pctSpread}%) across ${storeCount} stores`;
  } else if (storeCount >= 2) {
    spreadPts = 10;
    spreadNote = `Same price across ${storeCount} stores`;
  }

  // Factor 4: All-Time Low Check (max 15 pts)
  let atlPts = 0;
  let atlNote = `Only ${histCount} check${histCount === 1 ? '' : 's'} recorded`;
  if (histCount >= 2) {
    const minHist = Math.min(...histPrices, low);
    const maxHist = Math.max(...histPrices);
    if (low <= minHist && maxHist > minHist) {
      atlPts = 15;
      atlNote = `All-time low across ${histCount} checks`;
    } else if (low <= minHist) {
      atlPts = 8;
      atlNote = `Held steady across ${histCount} checks`;
    } else {
      const gapPct = ((low - minHist) / minHist) * 100;
      atlPts = gapPct <= 5 ? 9 : (gapPct <= 12 ? 5 : 2);
      atlNote = `${formatInrSimple(low - minHist)} above lowest check (${formatInrSimple(minHist)})`;
    }
  }

  const score = Math.max(0, Math.min(100, avgPts + highPts + spreadPts + atlPts));
  let tier = 'fair';
  let label = 'Fair price';
  if (score >= 80) {
    tier = 'great';
    label = 'Strong buy';
  } else if (score >= 60) {
    tier = 'good';
    label = 'Good deal';
  } else if (score >= 40) {
    tier = 'fair';
    label = 'Fair price';
  } else {
    tier = 'high';
    label = 'Consider waiting';
  }

  return {
    hasScore: true,
    score,
    tier,
    label,
    summary: `Scored transparently from real observed prices, store spread, and ${histCount || storeCount} data points — never black-box AI guesses.`,
    rows: [
      { factor: 'vs Observed Average', points: avgPts, maxPoints: 35, note: avgNote },
      { factor: 'vs Highest / MRP', points: highPts, maxPoints: 25, note: highNote },
      { factor: 'Cross-Store Savings', points: spreadPts, maxPoints: 25, note: spreadNote },
      { factor: 'All-Time Low Position', points: atlPts, maxPoints: 15, note: atlNote }
    ]
  };
}

/**
 * Generates concise, helpful Buying FAQs grounded strictly in real observed listing data.
 */
export function buildProductFaqs({
  title = '',
  brand = '',
  stores = [],
  lowestPrice = null,
  highestPrice = null,
  avgPrice = null,
  mrp = null,
  verdict = null,
  specs = [],
  priceHistory = null
} = {}) {
  const cleanTitle = cleanStr(title, 120) || 'this product';
  const dedupedStores = dedupeAndAnnotateStores(stores);
  const pricedStores = dedupedStores.filter(s => s.price != null && s.price > 0);
  const faqs = [];

  if (pricedStores.length > 0) {
    const best = pricedStores[0];
    const extra = pricedStores.length > 1 && highestPrice && highestPrice > best.price
      ? ` That saves ${formatInrSimple(highestPrice - best.price)} (${Math.round(((highestPrice - best.price) / highestPrice) * 100)}%) compared to the highest listed offer (${formatInrSimple(highestPrice)}).`
      : '';
    faqs.push({
      q: `Where can I buy ${cleanTitle} at the lowest price right now?`,
      a: `Among ${pricedStores.length} verified store${pricedStores.length === 1 ? '' : 's'} checked, ${best.store} currently lists the lowest price at ${formatInrSimple(best.price)}.${extra}`
    });
  }

  const histCount = Number(verdict?.historyCount || 0) || (Array.isArray(priceHistory?.allPoints) ? priceHistory.allPoints.length : 0);
  if (lowestPrice && verdict?.sentence) {
    const avgNote = verdict.effectiveAvg ? ` The observed average is ${formatInrSimple(verdict.effectiveAvg)}.` : '';
    faqs.push({
      q: 'Is now a good time to buy this product?',
      a: `${verdict.label}: ${verdict.sentence}${avgNote}${histCount >= 2 ? ` Based on ${histCount} recorded checks.` : ' More history will accumulate automatically as prices are checked.'}`
    });
  }

  const specHighlights = (Array.isArray(specs) ? specs : [])
    .filter(s => !/^(Brand|Category|Primary Store|Delivery Note|Listed MRP|Customer Rating)$/i.test(s.label))
    .slice(0, 5);
  if (specHighlights.length > 0) {
    const listText = specHighlights.map(s => `${s.label} (${s.value})`).join(', ');
    faqs.push({
      q: `What are the key specifications listed for ${cleanTitle}?`,
      a: `Based on verified listing metadata, key details include: ${listText}. Always verify exact warranty and variant options on the retailer page before checkout.`
    });
  }

  const numMrp = Number(mrp);
  if (Number.isFinite(numMrp) && numMrp > Number(lowestPrice || 0) && Number(lowestPrice) > 0) {
    const discPct = Math.round(((numMrp - Number(lowestPrice)) / numMrp) * 100);
    faqs.push({
      q: 'How big is the discount vs the listed MRP?',
      a: `At ${formatInrSimple(lowestPrice)}, the lowest offer is ${discPct}% below the listed MRP of ${formatInrSimple(numMrp)} (a difference of ${formatInrSimple(numMrp - Number(lowestPrice))}).`
    });
  }

  faqs.push({
    q: 'How do price drop alerts work on Haggle?',
    a: `Use the alert card on this page to pick a percentage drop (5%–20%) or enter a custom target price in ₹. When a lower verified price is observed, Haggle notifies you automatically.`
  });

  return faqs.slice(0, 5);
}
