/**
 * public/js/platform-eligibility.js — Single Source of Truth for Platform Relevance
 *
 * Pure, zero-dependency module shared by BOTH the Express backend (server/*)
 * and browser ES modules (public/js/*).
 *
 * Ensures every product ONLY compares prices and suggests "Check availability
 * on other stores" on Indian platforms that actually sell that product category
 * and brand (e.g. never showing Vivo, Poorvika, Sangeetha, Vijay Sales, Nykaa,
 * or FirstCry for Maggi / groceries; never showing Vivo for non-Vivo products).
 */

export const PLATFORM_PROFILES = [
  {
    id: 'amazon',
    name: 'Amazon India',
    domain: 'amazon.in',
    badgeColor: '#FF9900',
    serves: 'Everything (groceries, electronics, mobiles, fashion, beauty, baby, home)',
    categories: ['*']
  },
  {
    id: 'flipkart',
    name: 'Flipkart',
    domain: 'flipkart.com',
    badgeColor: '#2874F0',
    serves: 'Everything (groceries, electronics, mobiles, fashion, beauty, baby, home)',
    categories: ['*']
  },
  {
    id: 'jiomart',
    name: 'JioMart',
    domain: 'jiomart.com',
    badgeColor: '#0078AD',
    serves: 'Groceries, daily essentials, electronics, appliances, mobiles, home, beauty & baby care',
    categories: [
      'grocery', 'home_kitchen', 'tv_appliances', 'smartphones', 'laptops',
      'audio', 'wearables', 'beauty', 'baby_kids', 'electronics',
      'fashion', 'footwear', 'bags_travel', 'sports_fitness', 'general'
    ]
  },
  {
    id: 'bigbasket',
    name: 'BigBasket',
    domain: 'bigbasket.com',
    badgeColor: '#689F38',
    serves: 'Groceries, packaged food, beverages, household essentials, personal care & baby consumables',
    categories: ['grocery', 'beauty', 'baby_kids', 'home_kitchen', 'general'],
    requireRule: 'bigbasket'
  },
  {
    id: 'shopsy',
    name: 'Shopsy',
    domain: 'shopsy.in',
    badgeColor: '#7C3AED',
    serves: 'Budget fashion, footwear, home, beauty, baby essentials, daily groceries & phone accessories',
    categories: [
      'grocery', 'fashion', 'footwear', 'beauty', 'bags_travel',
      'home_kitchen', 'baby_kids', 'sports_fitness', 'wearables',
      'audio', 'smartphones', 'electronics', 'general'
    ]
  },
  {
    id: 'meesho',
    name: 'Meesho',
    domain: 'meesho.com',
    badgeColor: '#E91E63',
    serves: 'Fashion, footwear, home & kitchenware, beauty, bags, kids & budget accessories',
    categories: [
      'fashion', 'footwear', 'beauty', 'bags_travel', 'home_kitchen',
      'baby_kids', 'sports_fitness', 'wearables', 'audio', 'electronics', 'general'
    ]
  },
  {
    id: 'snapdeal',
    name: 'Snapdeal',
    domain: 'snapdeal.com',
    badgeColor: '#E40046',
    serves: 'Value fashion, footwear, home & kitchen, beauty, bags, sports & everyday accessories',
    categories: [
      'fashion', 'footwear', 'beauty', 'bags_travel', 'home_kitchen',
      'sports_fitness', 'wearables', 'audio', 'baby_kids', 'electronics', 'general'
    ]
  },
  {
    id: 'indiamart',
    name: 'IndiaMART',
    domain: 'indiamart.com',
    badgeColor: '#00A699',
    serves: 'B2B & bulk wholesale (electronics, appliances, kitchen equipment, sports, bulk grocery)',
    categories: ['electronics', 'tv_appliances', 'home_kitchen', 'cameras', 'sports_fitness', 'grocery', 'general']
  },
  {
    id: 'tatacliq',
    name: 'Tata CLiQ',
    domain: 'tatacliq.com',
    badgeColor: '#0F172A',
    serves: 'Fashion, footwear, beauty, watches, electronics, mobiles, laptops & appliances',
    categories: [
      'fashion', 'footwear', 'beauty', 'bags_travel', 'wearables', 'audio',
      'smartphones', 'laptops', 'tv_appliances', 'cameras', 'home_kitchen',
      'electronics', 'general'
    ]
  },
  {
    id: 'myntra',
    name: 'Myntra',
    domain: 'myntra.com',
    badgeColor: '#FF3F6C',
    serves: 'Fashion, apparel, footwear, beauty, bags, watches & home decor',
    categories: ['fashion', 'footwear', 'beauty', 'bags_travel', 'wearables', 'home_kitchen', 'baby_kids'],
    requireRule: 'myntra'
  },
  {
    id: 'ajio',
    name: 'AJIO',
    domain: 'ajio.com',
    badgeColor: '#2C4152',
    serves: 'Fashion, apparel, footwear, beauty, bags, watches, audio & kids clothing',
    categories: ['fashion', 'footwear', 'beauty', 'bags_travel', 'wearables', 'home_kitchen', 'baby_kids', 'audio'],
    requireRule: 'ajio'
  },
  {
    id: 'nykaa',
    name: 'Nykaa',
    domain: 'nykaa.com',
    badgeColor: '#FC2779',
    serves: 'Beauty, cosmetics, skincare, haircare, fragrances, fashion, footwear & lifestyle accessories',
    categories: ['beauty', 'fashion', 'footwear', 'bags_travel', 'wearables'],
    requireRule: 'nykaa'
  },
  {
    id: 'firstcry',
    name: 'FirstCry',
    domain: 'firstcry.com',
    badgeColor: '#FF6F61',
    serves: 'Baby care, diapers, feeding, strollers, toys, kids clothing, kids footwear & maternity',
    categories: ['baby_kids', 'fashion', 'footwear', 'beauty'],
    requireRule: 'firstcry'
  },
  {
    id: 'vijaysales',
    name: 'Vijay Sales',
    domain: 'vijaysales.com',
    badgeColor: '#E11D48',
    serves: 'Electronics, mobiles, laptops, TVs, audio, smartwatches, cameras & home/kitchen appliances',
    categories: ['smartphones', 'laptops', 'audio', 'wearables', 'tv_appliances', 'cameras', 'electronics', 'home_kitchen', 'beauty'],
    requireRule: 'electronics_retailer'
  },
  {
    id: 'paiinternational',
    name: 'Pai International',
    domain: 'paiinternational.in',
    badgeColor: '#DC2626',
    serves: 'Electronics, mobiles, laptops, TVs, audio, smartwatches, cameras & home/kitchen appliances',
    categories: ['smartphones', 'laptops', 'audio', 'wearables', 'tv_appliances', 'cameras', 'electronics', 'home_kitchen', 'beauty'],
    requireRule: 'electronics_retailer'
  },
  {
    id: 'poorvika',
    name: 'Poorvika Mobiles',
    domain: 'poorvika.com',
    badgeColor: '#EA580C',
    serves: 'Mobiles, tablets, laptops, smartwatches, earbuds/speakers, smart TVs, appliances & accessories',
    categories: ['smartphones', 'laptops', 'audio', 'wearables', 'tv_appliances', 'electronics'],
    requireRule: 'poorvika'
  },
  {
    id: 'sangeetha',
    name: 'Sangeetha Mobiles',
    domain: 'sangeethamobiles.com',
    badgeColor: '#0F172A',
    serves: 'Mobiles, tablets, earbuds, smartwatches & mobile accessories',
    categories: ['smartphones', 'laptops', 'audio', 'wearables', 'electronics'],
    requireRule: 'sangeetha'
  },
  {
    id: 'vivo',
    name: 'Vivo',
    domain: 'shop.vivo.com',
    badgeColor: '#415FFF',
    serves: 'Official Vivo brand store — Vivo smartphones, earbuds, wearables & Vivo accessories only',
    categories: ['smartphones', 'audio', 'wearables', 'electronics'],
    brandOnly: /\bvivo\b/i
  },
  {
    id: 'snapmint',
    name: 'Snapmint',
    domain: 'snapmint.com',
    badgeColor: '#16A34A',
    serves: 'Electronics, mobiles, laptops, appliances, gadgets, watches & lifestyle on EMI',
    categories: [
      'smartphones', 'laptops', 'audio', 'wearables', 'tv_appliances',
      'cameras', 'electronics', 'home_kitchen', 'beauty', 'fashion',
      'footwear', 'bags_travel'
    ],
    requireRule: 'snapmint'
  }
];

export const PLATFORM_PROFILE_BY_ID = new Map(PLATFORM_PROFILES.map(p => [p.id, p]));

const CATEGORY_LABELS = {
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

// Synchronized with server/category.js (with expanded Indian FMCG & grocery terms)
const ELIGIBILITY_CATEGORY_RULES = [
  ['baby_kids', /\b(baby|babies|babyhug|intellibaby|infant|toddler|newborn|diaper|diapers|pampers|huggies|mamypoko|mamy\s*poko|cerelac|stroller|pram|cradle|crib|feeder|feeding bottle|bib|teether|rattle|bath toy|learning toy|plush|soft toy|dino theme|zoo house|kids\b|carvaan mini kids|mantra chanting baby|peek-a-boo|crawling caterpillar|chu chu|toy|toys|lego|barbie|hot wheels|puzzle|board game|maternity|cloth book)\b/i],
  ['tv_appliances', /\b(smart tv|led tv|oled|qled|television|refrigerator|fridge|washing machine|dishwasher|air conditioner|split ac|window ac|inverter ac|microwave|otg\b|water purifier|ro purifier|geyser|air cooler|vacuum cleaner|ceiling fan|table fan|room heater|iron box|garment steamer)\b/i],
  ['home_kitchen', /\b(air fryer|mixer grinder|grinder machine|spice grinder|juicer|blender|induction cooktop|kettle|electric kettle|coffee maker|toaster|rice cooker|pressure cooker|cookware|pan\b|kadhai|tawa|flask|water bottle|thermos|tiffin|lunch box|dinner set|knife set|storage container|bedsheet|bed sheet|pillow|cushion|blanket|comforter|curtain|towel|lamp|led light|desk organizer|mug|tumbler|plate|bowl|mop\b)\b/i],
  ['grocery', /\b(maggi|noodle|noodles|yippee|top ramen|pasta|macaroni|vermicelli|basmati|rice \d|dal\b|atta\b|flour|sooji|rava|besan|maida|poha|pulses|rajma|chana|cooking oil|mustard oil|sunflower oil|olive oil|ghee|honey|sugar|salt|tata salt|jaggery|tea\b|chai|green tea|coffee|instant coffee|coffee beans|milk|paneer|butter|cheese|curd|dahi|yogurt|bread|eggs|almond|cashew|walnut|pistachio|dry fruit|raisin|oats|muesli|cereal|cornflakes|biscuit|biscuits|cookie|cookies|rusk|oreo|kitkat|cadbury|dairy milk|chocolate|chips|lays|kurkure|namkeen|bhujia|snacks|haldiram|ketchup|sauce|soy sauce|mayonnaise|mayo|vinegar|pickle|achaar|jam|nutella|peanut butter|spice|spices|masala|haldi|turmeric|soup|knorr|mtr\b|aashirvaad|fortune|amul|britannia|nestle|parle|sunfeast|bournvita|horlicks|complan|juice|cola|soda|soft drink|energy drink|detergent|surf excel|ariel|tide|dishwash|vim\b|harpic|toilet cleaner|floor cleaner|surface cleaner|lizol|dettol|lifebuoy|handwash|sanitizer|toothpaste|colgate|pepsodent|sensodyne|toothbrush|oral-b|bath soap|soap bar)\b/i],
  ['footwear', /\b(shoe|shoes|sneaker|sneakers|running shoe|walking shoe|loafer|loafers|boot|boots|sandal|sandals|slipper|slippers|flip.?flop|slide|slides|clog|clogs|heel|heels|flat|flats|footwear|cleat|espadrille|oxfords|derby|crocs)\b/i],
  ['beauty', /\b(serum|lipstick|lip balm|lip gloss|moisturiz|moisturis|sunscreen|spf\s*\d+|face wash|cleanser|toner|shampoo|conditioner|hair oil|hair mask|hair dryer|hair straightener|curler|perfume|fragrance|eau de|deodorant|cologne|foundation|concealer|mascara|eyeliner|kajal|blush|compact powder|body lotion|body wash|shower gel|skincare|skin care|cosmetic|cosmetics|makeup|make up|grooming|trimmer|shaver|razor|epilator|beard oil)\b/i],
  ['bags_travel', /\b(backpack|rucksack|duffle|duffel|luggage|suitcase|trolley bag|cabin bag|laptop bag|laptop sleeve|macbook sleeve|laptop case|macbook\b.*\b(sleeve|case|cover|protection)|(sleeve|case|cover|protection)\b.*\bmacbook|messenger bag|tote|handbag|sling bag|shoulder bag|clutch|wallet|card holder|belt|sunglass|sunglasses|cap\b|beanie|umbrella)\b/i],
  ['wearables', /\b(smartwatch|smart watch|fitness band|fitness tracker|analog watch|digital watch|chronograph|wristwatch|wrist watch|quartz watch|watch\b)\b/i],
  ['audio', /\b(earbud|earbuds|bassbuds|ultrapod|airdopes|airpods|duopods|earphone|earphones|headphone|headphones|headset|neckband|soundbar|speaker|speakers|bluetooth speaker|home theatre|home theater|tws\b|buds\d*\b|wh-1000xm\d*|wf-1000xm\d*|boAt|jbl flip|jbl tune|quad mic|playtime|enc\b.*mic|ai-enc)\b/i],
  ['laptops', /\b(laptop|macbook|notebook|chromebook|ultrabook|thinkpad|ideapad|pavilion|inspiron|vivobook|zenbook|ipad|tablet|galaxy tab|surface pro|monitor|keyboard|mouse\b|ssd\b|nvme|hard drive|router|printer)\b/i],
  ['smartphones', /\b(iphone|smartphone|mobile phone|5g\b.*\bgb|gb\s*\+?\s*\d*\s*gb|\bgb\b.*\bram|\bram\b.*\bstorage|gb\s+storage|galaxy [safm]\d+[a-z]?|oneplus\s+\w+|redmi|poco|realme|vivo\b|oppo\b|iqoo|pixel\s+\d+|motorola|moto\s+[ge]\d*|nothing phone|xiaomi\s+\d+|narzo|nord\s+\d+|tecno|infinix|karbonn|hmd\b|lava\b|nokia\b|ai\+\s*(?:nova|pulse))\b/i],
  ['cameras', /\b(dslr|mirrorless|gopro|action camera|camcorder|webcam|tripod|gimbal|camera lens|instax|polaroid|digital camera|security camera|cctv)\b/i],
  ['sports_fitness', /\b(yoga mat|dumbbell|kettlebell|resistance band|treadmill|exercise bike|cycling|helmet|badminton|cricket bat|football|basketball|tennis racket|gym bag|protein|whey|shaker|skipping rope|wrist wrap|knee support|camping tent|sleeping bag)\b/i],
  ['fashion', /\b(t-shirt|tshirt|tee\b|shirt|kurta|kurti|saree|lehenga|salwar|dupatta|dress|gown|skirt|top\b|blouse|hoodie|sweatshirt|sweater|pullover|cardigan|jacket|blazer|coat|jeans|trouser|pant|pants|chino|jogger|legging|short|shorts|tracksuit|nightwear|pyjama|boxer|brief|bra\b|socks|ethnic|sherwani|nehru jacket|scarf|stole)\b/i],
  ['electronics', /\b(power bank|wall charger|fast charger|adapter|usb cable|hdmi|extension board|led strip|drill|screwdriver|power tool|solar panel|inverters?|ups\b|torch|calculator)\b/i]
];

const BABY_SIGNAL_RE = /\b(baby|infant|toddler|newborn|diaper|diapers|pampers|huggies|mamypoko|mamy\s*poko|cerelac|stroller|pram|cradle|crib|feeder|feeding bottle|kids\b|kid\b|children|boys?\b|girls?\b|maternity|teether|rattle|soft toy|plush|lego|barbie|hot wheels|toy\b|toys\b|nursing)\b/i;
const BABY_CONSUMABLE_RE = /\b(diaper|diapers|pampers|huggies|mamypoko|mamy\s*poko|cerelac|baby food|infant formula|formula milk|baby wipes|wipes|baby soap|baby oil|baby lotion|baby shampoo|baby cream|baby powder|baby wash|rash cream)\b/i;
const KITCHEN_APPLIANCE_RE = /\b(air fryer|mixer grinder|mixer|grinder|juicer|blender|induction|cooktop|electric kettle|kettle|coffee maker|toaster|sandwich maker|rice cooker|otg\b|microwave|oven|chopper|food processor|hand blender|egg boiler|roti maker|waffle maker|vacuum|steam iron|dry iron|garment steamer|heater|cooler|purifier|geyser|chimney|hob\b|dishwash|exhaust fan|table fan|ceiling fan|pedestal fan|cooler)\b/i;
const HOME_DECOR_TEXTILE_RE = /\b(bedsheet|bed sheet|pillow|cushion|blanket|comforter|curtain|towel|bath mat|rug\b|carpet|quilt|duvet|bed cover|sofa cover|table cover|lamp|wall art|vase|candle|showpiece|organizer|mirror)\b/i;
const SMARTWATCH_RE = /\b(smart\s*watch|fitness\s*band|fitness\s*tracker|apple\s*watch|galaxy\s*watch|pixel\s*watch|watch\s*ultra|watch\s*series|amoled.*watch|bluetooth\s*calling)\b/i;
const PERSONAL_CARE_APPLIANCE_RE = /\b(trimmer|shaver|epilator|hair\s*dryer|hair\s*straightener|straightener|hair\s*curler|curler|grooming\s*kit|electric\s*toothbrush|massager|ipl\s*hair)\b/i;
const PHONE_TABLET_ACCESSORY_RE = /\b(charger|power bank|cable|earbud|earphone|headphone|tws\b|neckband|airpods|airdopes|speaker|tablet|ipad|galaxy tab|laptop|macbook|watch|band)\b/i;

/**
 * Extracts normalized title/brand/category info from either a query string or product object.
 */
export function classifyProductForEligibility(productOrQuery) {
  let name = '';
  let brand = '';
  let explicitCategory = '';

  if (typeof productOrQuery === 'string') {
    name = productOrQuery.trim();
  } else if (productOrQuery && typeof productOrQuery === 'object') {
    name = String(productOrQuery.name || productOrQuery.title || '').trim();
    brand = String(productOrQuery.brand || '').trim();
    if (/^other\s*\/\s*unknown$/i.test(brand)) brand = '';
    explicitCategory = String(productOrQuery.category || '').trim().toLowerCase();
  }

  const text = `${brand} ${name}`.trim();

  let category = '';
  // Check explicit strong regexes first so stale/generic explicit categories (e.g. "general") never mask Maggi or baby items
  for (const [cat, regex] of ELIGIBILITY_CATEGORY_RULES) {
    if (regex.test(text)) {
      category = cat;
      break;
    }
  }
  if (!category && explicitCategory && CATEGORY_LABELS[explicitCategory]) {
    category = explicitCategory;
  }
  if (!category) category = 'general';

  return {
    name,
    brand,
    text,
    category,
    categoryLabel: CATEGORY_LABELS[category] || CATEGORY_LABELS.general,
    isBaby: BABY_SIGNAL_RE.test(text),
    isBabyConsumable: BABY_CONSUMABLE_RE.test(text),
    isKitchenAppliance: KITCHEN_APPLIANCE_RE.test(text),
    isHomeDecor: HOME_DECOR_TEXTILE_RE.test(text),
    isSmartwatch: SMARTWATCH_RE.test(text),
    isPersonalCareAppliance: PERSONAL_CARE_APPLIANCE_RE.test(text),
    isTechAccessory: PHONE_TABLET_ACCESSORY_RE.test(text)
  };
}

/**
 * Returns true if the given platform genuinely sells the product/query category & brand.
 */
export function isPlatformEligibleForProduct(platformId, productOrQuery) {
  const pid = String(platformId || '').toLowerCase().trim();
  const profile = PLATFORM_PROFILE_BY_ID.get(pid);
  if (!profile) return false;

  // Marketplaces that carry every category (Amazon, Flipkart)
  if (profile.categories.includes('*')) return true;

  const info = classifyProductForEligibility(productOrQuery);

  // Strict brand-locked official stores (e.g. Vivo Official Store)
  if (profile.brandOnly && !profile.brandOnly.test(info.text)) {
    return false;
  }

  // Category membership check
  if (!profile.categories.includes(info.category)) {
    return false;
  }

  // Fine-grained sub-category rules
  switch (profile.requireRule) {
    case 'bigbasket':
      if (info.category === 'baby_kids') return info.isBabyConsumable;
      if (info.category === 'home_kitchen') {
        return !info.isKitchenAppliance && !info.isHomeDecor;
      }
      if (info.category === 'beauty') {
        return !info.isPersonalCareAppliance && !/\b(lipstick|eyeliner|kajal|mascara|foundation|concealer|blush|compact powder|nail polish)\b/i.test(info.text);
      }
      return true;

    case 'firstcry':
      if (info.category === 'baby_kids') return true;
      return info.isBaby;

    case 'myntra':
    case 'ajio':
      if (info.category === 'baby_kids') {
        return !info.isBabyConsumable && /\b(shirt|t-shirt|tshirt|dress|frock|kurta|jeans|pant|short|jacket|shoe|shoes|sandal|sneaker|romper|onesie|apparel|clothing|wear|hoodie|sweatshirt|legging|skirt|pyjama)\b/i.test(info.text);
      }
      if (info.category === 'home_kitchen') {
        return info.isHomeDecor;
      }
      if (info.category === 'wearables') {
        return true; // Fashion watches + smartwatches both appear on Myntra/AJIO
      }
      return true;

    case 'nykaa':
      if (info.category === 'wearables') {
        return !info.isSmartwatch;
      }
      return true;

    case 'electronics_retailer':
      // Vijay Sales & Pai International
      if (info.category === 'home_kitchen') return info.isKitchenAppliance;
      if (info.category === 'beauty') return info.isPersonalCareAppliance;
      if (info.category === 'wearables') return info.isSmartwatch;
      return true;

    case 'poorvika':
      if (info.category === 'wearables') return info.isSmartwatch;
      return true;

    case 'sangeetha':
      if (info.category === 'wearables') return info.isSmartwatch;
      if (info.category === 'laptops') {
        return /\b(tablet|ipad|galaxy tab|laptop|macbook|chromebook)\b/i.test(info.text);
      }
      return true;

    case 'snapmint':
      if (info.category === 'home_kitchen') return info.isKitchenAppliance;
      if (info.category === 'beauty') {
        return info.isPersonalCareAppliance || /\b(perfume|fragrance|eau de|cologne|skincare|serum)\b/i.test(info.text);
      }
      return true;

    default:
      return true;
  }
}

/**
 * Returns the ordered array of eligible platform profiles for a product or query.
 */
export function getEligiblePlatformsForProduct(productOrQuery, platformList = PLATFORM_PROFILES) {
  const list = Array.isArray(platformList) ? platformList : PLATFORM_PROFILES;
  return list.filter(p => p && isPlatformEligibleForProduct(p.id, productOrQuery));
}

/**
 * Returns the ordered array of eligible platform IDs for a product or query.
 */
export function getEligiblePlatformIds(productOrQuery, platformList = PLATFORM_PROFILES) {
  return getEligiblePlatformsForProduct(productOrQuery, platformList).map(p => p.id);
}

/**
 * Filters a list of store offers/products to drop blatantly incompatible specialty stores.
 * Unknown/unlisted retailers are left untouched.
 * If filtering would wipe out every single verified offer, returns the original list
 * safely so a product page never becomes blank.
 */
export function filterOffersByPlatformEligibility(offers, productOrQuery, { allowEmptyFallback = true } = {}) {
  const list = Array.isArray(offers) ? offers : [];
  if (list.length === 0) return list;

  const filtered = list.filter(offer => {
    if (!offer || typeof offer !== 'object') return false;
    const pid = String(offer.platformId || '').toLowerCase().trim();
    if (!pid || !PLATFORM_PROFILE_BY_ID.has(pid)) return true;
    const itemContext = typeof productOrQuery === 'string' && productOrQuery.trim()
      ? productOrQuery
      : (productOrQuery || offer);
    return isPlatformEligibleForProduct(pid, itemContext);
  });

  if (filtered.length === 0 && allowEmptyFallback) {
    return list;
  }
  return filtered;
}

/**
 * Builds accurate coverage stats scoped ONLY to relevant platforms for this product/query.
 */
export function getPlatformCoverageSummary(storesOrProducts, productOrQuery, platformList = PLATFORM_PROFILES) {
  const eligible = getEligiblePlatformsForProduct(productOrQuery, platformList);
  const eligibleIds = eligible.map(p => p.id);
  const eligibleSet = new Set(eligibleIds);
  const matchedSet = new Set();

  for (const item of (Array.isArray(storesOrProducts) ? storesOrProducts : [])) {
    if (!item || typeof item !== 'object') continue;
    const pid = String(item.platformId || '').toLowerCase().trim();
    if (pid && eligibleSet.has(pid)) matchedSet.add(pid);
    if (Array.isArray(item.stores)) {
      for (const s of item.stores) {
        const spid = String(s?.platformId || '').toLowerCase().trim();
        if (spid && eligibleSet.has(spid)) matchedSet.add(spid);
      }
    }
  }

  const matchedIds = eligibleIds.filter(id => matchedSet.has(id));
  const missingPlatforms = eligible.filter(p => !matchedSet.has(p.id));
  const missingIds = missingPlatforms.map(p => p.id);
  const info = classifyProductForEligibility(productOrQuery);

  return {
    category: info.category,
    categoryLabel: info.categoryLabel,
    eligiblePlatforms: eligible,
    eligibleIds,
    matchedIds,
    missingPlatforms,
    missingIds,
    matchedCount: matchedIds.length,
    total: eligibleIds.length
  };
}
