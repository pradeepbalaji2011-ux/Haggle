/**
 * server/category.js — Pure Product Category Classification & Diversity Selector
 *
 * Infers real shopping categories strictly from product title, brand, and store,
 * and selects unique, category-diverse batches with non-repeating rotation.
 * Zero fabricated metadata.
 */

export const CATEGORY_LABELS = {
  smartphones: 'Mobiles',
  laptops: 'Laptops & Tablets',
  audio: 'Audio',
  wearables: 'Watches',
  tv_appliances: 'TV & Appliances',
  home_kitchen: 'Home & Kitchen',
  footwear: 'Footwear',
  fashion: 'Fashion',
  beauty: 'Beauty & Care',
  bags_travel: 'Bags & Travel',
  cameras: 'Cameras',
  baby_kids: 'Baby & Kids',
  sports_fitness: 'Sports & Fitness',
  grocery: 'Groceries',
  electronics: 'Electronics',
  general: 'Essentials'
};

const CATEGORY_RULES = [
  ['baby_kids', /\b(baby|babies|babyhug|intellibaby|infant|toddler|newborn|diaper|diapers|pampers|huggies|mamypoko|mamy\s*poko|cerelac|stroller|pram|cradle|crib|feeder|feeding bottle|bib|teether|rattle|bath toy|learning toy|plush|soft toy|dino theme|zoo house|kids\b|carvaan mini kids|mantra chanting baby|peek-a-boo|crawling caterpillar|chu chu|toy|toys|lego|barbie|hot wheels|puzzle|board game|maternity|cloth book)\b/i],
  ['footwear', /\b(shoe|shoes|sneaker|sneakers|running shoe|walking shoe|loafer|loafers|boot|boots|sandal|sandals|slipper|slippers|flip.?flop|slide|slides|clog|clogs|heel|heels|flat|flats|footwear|cleat|espadrille|oxfords|derby|crocs)\b/i],
  ['beauty', /\b(serum|lipstick|lip balm|lip gloss|moisturiz|moisturis|sunscreen|spf\s*\d+|face wash|cleanser|toner|shampoo|conditioner|hair oil|hair mask|perfume|fragrance|eau de|deodorant|cologne|foundation|concealer|mascara|eyeliner|kajal|blush|compact powder|body lotion|body wash|shower gel|skincare|skin care|grooming|trimmer|razor|epilator|beard oil)\b/i],
  ['bags_travel', /\b(backpack|rucksack|duffle|duffel|luggage|suitcase|trolley bag|cabin bag|laptop bag|laptop sleeve|macbook sleeve|laptop case|macbook\b.*\b(sleeve|case|cover|protection)|(sleeve|case|cover|protection)\b.*\bmacbook|messenger bag|tote|handbag|sling bag|shoulder bag|clutch|wallet|card holder|belt|sunglass|sunglasses|cap\b|beanie|umbrella)\b/i],
  ['wearables', /\b(smartwatch|smart watch|fitness band|fitness tracker|analog watch|digital watch|chronograph|wristwatch|wrist watch|quartz watch|watch\b)\b/i],
  ['audio', /\b(earbud|earbuds|bassbuds|ultrapod|airdopes|airpods|duopods|earphone|earphones|headphone|headphones|headset|neckband|soundbar|speaker|speakers|bluetooth speaker|home theatre|home theater|tws\b|buds\b|wh-1000xm|wf-1000xm|boAt|jbl flip|jbl tune|quad mic|playtime|enc\b.*mic|ai-enc)\b/i],
  ['laptops', /\b(laptop|macbook|notebook|chromebook|ultrabook|thinkpad|ideapad|pavilion|inspiron|vivobook|zenbook|ipad|tablet|galaxy tab|surface pro|monitor|keyboard|mouse\b|ssd\b|nvme|hard drive|router|printer)\b/i],
  ['smartphones', /\b(iphone|smartphone|mobile phone|5g\b.*\bgb|gb\s*\+?\s*\d*\s*gb|\bgb\b.*\bram|\bram\b.*\bstorage|gb\s+storage|galaxy [safm]\d+[a-z]?|oneplus\s+\w+|redmi|poco|realme|vivo\b|oppo\b|iqoo|pixel\s+\d+|motorola|moto\s+[ge]\d*|nothing phone|xiaomi\s+\d+|narzo|nord\s+\d+|tecno|infinix|karbonn|hmd\b|lava\b|nokia\b|ai\+\s*(?:nova|pulse))\b/i],
  ['cameras', /\b(dslr|mirrorless|gopro|action camera|camcorder|webcam|tripod|gimbal|camera lens|instax|polaroid|digital camera|security camera|cctv)\b/i],
  ['tv_appliances', /\b(smart tv|led tv|oled|qled|television|refrigerator|fridge|washing machine|dishwasher|air conditioner|split ac|window ac|inverter ac|microwave|otg\b|water purifier|ro purifier|geyser|air cooler|vacuum cleaner|ceiling fan|table fan|room heater|iron box|garment steamer)\b/i],
  ['home_kitchen', /\b(air fryer|mixer grinder|grinder machine|spice grinder|juicer|blender|induction cooktop|kettle|electric kettle|coffee maker|toaster|rice cooker|pressure cooker|cookware|pan\b|kadhai|tawa|flask|water bottle|thermos|tiffin|lunch box|dinner set|knife set|storage container|bedsheet|bed sheet|pillow|cushion|blanket|comforter|curtain|towel|lamp|led light|desk organizer|mug|tumbler|plate|bowl|mop\b)\b/i],
  ['sports_fitness', /\b(yoga mat|dumbbell|kettlebell|resistance band|treadmill|exercise bike|cycling|helmet|badminton|cricket bat|football|basketball|tennis racket|gym bag|protein|whey|shaker|skipping rope|wrist wrap|knee support|camping tent|sleeping bag)\b/i],
  ['grocery', /\b(maggi|noodle|noodles|yippee|top ramen|pasta|macaroni|vermicelli|basmati|rice \d|dal\b|atta\b|flour|sooji|rava|besan|maida|poha|pulses|rajma|chana|cooking oil|mustard oil|sunflower oil|olive oil|ghee|honey|sugar|salt|tata salt|jaggery|tea\b|chai|green tea|coffee|instant coffee|coffee beans|milk|paneer|butter|cheese|curd|dahi|yogurt|bread|eggs|almond|cashew|walnut|pistachio|dry fruit|raisin|oats|muesli|cereal|cornflakes|biscuit|biscuits|cookie|cookies|rusk|oreo|kitkat|cadbury|dairy milk|chocolate|chips|lays|kurkure|namkeen|bhujia|snacks|haldiram|ketchup|sauce|soy sauce|mayonnaise|mayo|vinegar|pickle|achaar|jam|nutella|peanut butter|spice|spices|masala|haldi|turmeric|soup|knorr|mtr\b|aashirvaad|fortune|amul|britannia|nestle|parle|sunfeast|bournvita|horlicks|complan|juice|cola|soda|soft drink|energy drink|detergent|surf excel|ariel|tide|dishwash|vim\b|harpic|toilet cleaner|floor cleaner|surface cleaner|lizol|dettol|lifebuoy|handwash|sanitizer|toothpaste|colgate|pepsodent|sensodyne|toothbrush|oral-b|bath soap|soap bar)\b/i],
  ['fashion', /\b(t-shirt|tshirt|tee\b|shirt|kurta|kurti|saree|lehenga|salwar|dupatta|dress|gown|skirt|top\b|blouse|hoodie|sweatshirt|sweater|pullover|cardigan|jacket|blazer|coat|jeans|trouser|pant|pants|chino|jogger|legging|short|shorts|tracksuit|nightwear|pyjama|boxer|brief|bra\b|socks|ethnic|sherwani|nehru jacket|scarf|stole)\b/i],
  ['electronics', /\b(power bank|wall charger|fast charger|adapter|usb cable|hdmi|extension board|led strip|drill|screwdriver|power tool|solar panel|inverters?|ups\b|torch|calculator)\b/i]
];

const PLATFORM_DEFAULT_CATEGORY = {
  firstcry: 'baby_kids',
  nykaa: 'beauty',
  myntra: 'fashion',
  ajio: 'fashion',
  meesho: 'fashion'
};

/**
 * Classifies a product into a normalized category key strictly from real metadata.
 */
export function classifyProductCategory(product) {
  if (!product || typeof product !== 'object') return 'general';
  if (typeof product.category === 'string' && CATEGORY_LABELS[product.category]) {
    return product.category;
  }
  const text = `${product.brand || ''} ${product.name || product.title || ''}`.trim();
  for (const [cat, regex] of CATEGORY_RULES) {
    if (regex.test(text)) return cat;
  }
  const pid = String(product.platformId || '').toLowerCase();
  if (pid && PLATFORM_DEFAULT_CATEGORY[pid]) {
    return PLATFORM_DEFAULT_CATEGORY[pid];
  }
  return 'general';
}

export function getCategoryLabel(categoryKey) {
  return CATEGORY_LABELS[categoryKey] || CATEGORY_LABELS.general;
}

/**
 * Builds a canonical deduplication key so identical/near-identical products never repeat.
 */
export function getProductUniqueKey(product) {
  if (!product || typeof product !== 'object') return '';
  const name = String(product.name || product.title || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join(' ');
  if (name.length >= 4) return name;
  if (product.buyUrl) {
    try {
      const u = new URL(product.buyUrl);
      return `${u.hostname.replace(/^www\./, '')}${u.pathname}`.toLowerCase().slice(0, 80);
    } catch {}
  }
  return String(product.id || '').toLowerCase().slice(0, 64);
}

/**
 * Fisher-Yates shuffle returning a new array.
 */
export function shuffleArray(items, rng = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const BLOCKED_IMAGE_HOST_RE = /^https?:\/\/(?:[^/]+\.)?img\.tatacliq\.com\//i;

function isLikelyReachableImage(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  return !BLOCKED_IMAGE_HOST_RE.test(trimmed);
}

function qualityScore(p) {
  const hasReachableImg = isLikelyReachableImage(p.image);
  const hasAnyImg = Boolean(p.image);
  return (hasReachableImg ? 40 : (hasAnyImg ? -10 : -25))
    + (p.hasMultipleOffers ? 25 : 0)
    + (p.savings > 0 ? 15 : 0)
    + Math.min(p.top12Count || 0, 5) * 4
    + (p.rating != null ? 2 : 0)
    + (p.buyUrl ? 2 : 0);
}

function attachCategory(p, category) {
  return {
    ...p,
    category,
    categoryLabel: getCategoryLabel(category)
  };
}

/**
 * Interleaves items across categories round-robin.
 * Optionally shuffles category order and bucket contents when `rng` is provided.
 */
export function interleaveByCategory(products, { rng = null } = {}) {
  const buckets = new Map();
  for (const p of (Array.isArray(products) ? products : [])) {
    if (!p) continue;
    const cat = classifyProductCategory(p);
    if (!buckets.has(cat)) buckets.set(cat, []);
    buckets.get(cat).push(attachCategory(p, cat));
  }

  let catOrder = Array.from(buckets.keys());
  const reachableBuckets = new Map();
  const fallbackBuckets = new Map();

  for (const [cat, list] of buckets.entries()) {
    const reachable = list
      .filter(item => isLikelyReachableImage(item.image))
      .sort((a, b) => qualityScore(b) - qualityScore(a));
    const fallback = list
      .filter(item => !isLikelyReachableImage(item.image))
      .sort((a, b) => qualityScore(b) - qualityScore(a));
    if (rng) {
      const topReachable = reachable.slice(0, Math.min(reachable.length, 8));
      const restReachable = reachable.slice(Math.min(reachable.length, 8));
      if (topReachable.length > 0 || restReachable.length > 0) {
        reachableBuckets.set(cat, [...shuffleArray(topReachable, rng), ...shuffleArray(restReachable, rng)]);
      }
      if (fallback.length > 0) {
        fallbackBuckets.set(cat, fallback);
      }
    } else {
      if (reachable.length > 0) reachableBuckets.set(cat, reachable);
      if (fallback.length > 0) fallbackBuckets.set(cat, fallback);
    }
  }

  if (rng) {
    catOrder = shuffleArray(catOrder, rng);
  }

  const result = [];
  let prevStore = null;

  const drainRoundRobin = (map) => {
    while (true) {
      let pickedAny = false;
      for (const cat of catOrder) {
        const list = map.get(cat);
        if (!list || list.length === 0) continue;
        // Prefer a different store from the previous pick when available
        let pickIdx = 0;
        if (prevStore && list.length > 1) {
          const diffStoreIdx = list.findIndex(item => String(item.platformId || item.store || '').toLowerCase() !== prevStore);
          if (diffStoreIdx !== -1) pickIdx = diffStoreIdx;
        }
        const [picked] = list.splice(pickIdx, 1);
        prevStore = String(picked.platformId || picked.store || '').toLowerCase() || prevStore;
        result.push(picked);
        pickedAny = true;
      }
      if (!pickedAny) break;
    }
  };

  // Pass 1: strictly reachable real product photos across categories
  drainRoundRobin(reachableBuckets);
  // Pass 2: fallback items only after all reachable photos are placed
  drainRoundRobin(fallbackBuckets);

  return result;
}

/**
 * Selects up to `count` unique real products spread across different categories.
 * Avoids any product whose unique key appears in `excludeKeys` until the fresh pool
 * is exhausted, ensuring users get genuinely new items from different categories every time.
 */
export function selectUniqueDiverseProducts(
  products,
  { count = 16, excludeKeys = [], rng = Math.random } = {}
) {
  const valid = (Array.isArray(products) ? products : [])
    .filter(p => p && (p.name || p.title) && Number(p.lowestPrice ?? p.price) > 0);

  if (valid.length === 0) {
    return { products: [], poolExhausted: false, categoriesRepresented: [] };
  }

  // Strictly deduplicate to one best entry per unique product key
  const bestByKey = new Map();
  for (const p of valid) {
    const key = getProductUniqueKey(p);
    if (!key) continue;
    const prev = bestByKey.get(key);
    if (!prev || qualityScore(p) > qualityScore(prev)) {
      bestByKey.set(key, p);
    }
  }

  const excludeSet = new Set(
    (Array.isArray(excludeKeys) ? excludeKeys : [])
      .map(k => String(k || '').toLowerCase().trim())
      .filter(Boolean)
  );

  const freshPool = [];
  const seenPool = [];
  for (const [key, item] of bestByKey.entries()) {
    const enriched = { ...item, _uniqueKey: key };
    if (excludeSet.has(key)) seenPool.push(enriched);
    else freshPool.push(enriched);
  }

  const orderedFresh = interleaveByCategory(freshPool, { rng });
  let selected = orderedFresh.slice(0, count);
  let poolExhausted = false;

  if (selected.length < count && seenPool.length > 0) {
    poolExhausted = true;
    const orderedSeen = interleaveByCategory(seenPool, { rng });
    const alreadyKeys = new Set(selected.map(p => p._uniqueKey));
    for (const item of orderedSeen) {
      if (selected.length >= count) break;
      if (alreadyKeys.has(item._uniqueKey)) continue;
      alreadyKeys.add(item._uniqueKey);
      selected.push(item);
    }
  }

  const cleaned = selected.map(({ _uniqueKey, ...rest }) => rest);
  const categoriesRepresented = [...new Set(cleaned.map(p => p.category).filter(Boolean))];

  return {
    products: cleaned,
    poolExhausted,
    categoriesRepresented
  };
}
