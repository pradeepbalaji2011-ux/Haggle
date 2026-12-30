/**
 * server/chatbot/nlu.js — Natural Language Understanding & Entity Extraction
 *
 * Supports:
 * 1. Full shopping intents + Haggle platform FAQ intents + catalog overview + platform browsing.
 * 2. Specific product-attribute question detection (battery, RAM, storage, processor, display,
 *    camera, color, material, size, OS, connectivity/5G, audience, warranty, discount, MRP, etc.).
 * 3. Context resolution from both active pageContext (product / platform page) and history.
 * 4. Hinglish, typos, short forms, and budget extraction.
 * 5. Optional Ollama JSON-mode parser with instant deterministic rule-based fallback.
 */

import { detectKnowledgeTopic } from './knowledge.js';

// Common typo & short-form normalizations
const TYPO_MAP = {
  'iph': 'iphone',
  'iphn': 'iphone',
  'sam': 'samsung',
  'gal': 'galaxy',
  's24': 'galaxy s24',
  's23': 'galaxy s23',
  's25': 'galaxy s25',
  'mac': 'macbook',
  'mbp': 'macbook pro',
  'mba': 'macbook air',
  '1+': 'oneplus',
  'op': 'oneplus',
  'boat': 'boat',
  'airdopes': 'airdopes',
  'airpods': 'airpods',
  'tv': 'smart tv',
  'tvs': 'smart tv',
  'mob': 'smartphone',
  'mobs': 'smartphone',
  'lap': 'laptop',
  'earbud': 'earbuds',
  'headset': 'headphones',
  'frdg': 'refrigerator'
};

// Target stores (12 supported Indian platforms)
const STORE_PATTERNS = [
  'amazon india', 'amazon', 'flipkart', 'meesho', 'myntra', 'nykaa', 'ajio', 'jiomart', 'shopsy',
  'tata cliq', 'tatacliq', 'firstcry', 'snapdeal', 'indiamart', 'india mart'
];

const SPEC_ATTRIBUTE_PATTERNS = [
  ['battery', /\b(battery|mah|charging|watt|fast\s*charg|backup|playback|playtime)\b/i],
  ['ram', /\b(ram|memory)\b/i],
  ['storage', /\b(storage|rom|ssd|hdd|internal\s+storage|gb\s+storage|tb)\b/i],
  ['processor', /\b(processor|cpu|chipset|chip|ryzen|intel|snapdragon|dimensity|helio|apple\s*m\d|exynos|bionic|core\s*i\d)\b/i],
  ['display', /\b(display|screen|inch|hz|refresh\s+rate|amoled|oled|lcd|ips|resolution|4k|fhd)\b/i],
  ['camera', /\b(camera|megapixel|mp\s+camera|lens|selfie|video\s+recording)\b/i],
  ['connectivity', /\b(5g|4g|wifi|wi-fi|bluetooth|nfc|dual\s+sim|usb|type[- ]?c|connectivity)\b/i],
  ['os', /\b(operating\s+system|\bos\b|windows|android|ios|macos|linux)\b/i],
  ['color', /\b(colou?r|finish|shade|variant)\b/i],
  ['material', /\b(material|fabric|cotton|leather|steel|linen|mesh|build|body|cloth)\b/i],
  ['audience', /\b(men|women|kids|baby|unisex|boys|girls|gender|who\s+is\s+(this|it)\s+for|ideal\s+for)\b/i],
  ['size', /\b(size|dimension|capacity|litre|liter|length|weight|slim|thickness|fit)\b/i],
  ['brand', /\b(brand|manufacturer|made\s+by|company)\b/i],
  ['discount', /\b(mrp|discount|savings?|how\s+much\s+off|percent\s+off|%\s+off|offer\s+price)\b/i]
];

function canonicalizeStore(rawMatch = '') {
  const s = rawMatch.toLowerCase().trim();
  if (s === 'tatacliq' || s === 'tata cliq') return 'Tata CLiQ';
  if (s === 'indiamart' || s === 'india mart') return 'IndiaMART';
  if (s === 'amazon' || s === 'amazon india') return 'Amazon India';
  if (s === 'jiomart') return 'JioMart';
  if (s === 'ajio') return 'AJIO';
  if (s === 'firstcry') return 'FirstCry';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * Normalizes input text and expands short forms
 */
export function normalizeText(text = '') {
  let clean = String(text || '').toLowerCase().trim();
  clean = clean
    .replace(/\b(kya|kitne|kitna|ka|ki|ke|hai|h|batao|bataiye|dikhao|chahiye|wala|wali|pe|par|mein)\b/g, ' ')
    .replace(/\b(saste|sasta|mehenga|accha|badhiya|best|top)\b/g, 'best')
    .replace(/\s+/g, ' ')
    .trim();

  const words = clean.split(/\s+/);
  const expanded = words.map(w => TYPO_MAP[w] || w);
  return expanded.join(' ');
}

function detectSpecAttribute(raw = '') {
  for (const [attr, regex] of SPEC_ATTRIBUTE_PATTERNS) {
    if (regex.test(raw)) return attr;
  }
  return null;
}

/**
 * Rule-based entity and intent extractor supporting pageContext + conversation history
 */
export function parseQueryRuleBased(message, history = [], pageContext = null) {
  const raw = String(message || '').trim();
  const rawLower = raw.toLowerCase();
  const norm = normalizeText(raw);

  let intent = 'current_price';
  let faqTopic = null;
  let specAttribute = null;
  let budgetMin = null;
  let budgetMax = null;
  let targetStore = null;

  // 1. Detect target store
  for (const s of STORE_PATTERNS) {
    const escaped = s.replace(/\s+/g, '\\s+');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(rawLower)) {
      targetStore = canonicalizeStore(s);
      break;
    }
  }

  // 2. Budget extraction: "under 20000", "below 3k", "between 10000 and 15000", "< 25k"
  const underMatch = norm.match(/(?:under|below|less than|within|upto|up to|sub|max|budget)\s*(?:rs\.?|inr|₹)?\s*(\d+(?:,\d+)?)(?:\s*(k|thousand|lakh))?/i)
    || norm.match(/<=?\s*(?:rs\.?|inr|₹)?\s*(\d+(?:,\d+)?)(?:\s*(k|thousand|lakh))?/i);
  if (underMatch) {
    let num = Number(underMatch[1].replace(/,/g, ''));
    if (underMatch[2]?.toLowerCase() === 'k' || underMatch[2]?.toLowerCase() === 'thousand') num *= 1000;
    if (underMatch[2]?.toLowerCase() === 'lakh') num *= 100000;
    budgetMax = num;
  }

  const aboveMatch = norm.match(/(?:above|over|more than|min|starting from)\s*(?:rs\.?|inr|₹)?\s*(\d+(?:,\d+)?)(?:\s*(k|thousand|lakh))?/i);
  if (aboveMatch) {
    let num = Number(aboveMatch[1].replace(/,/g, ''));
    if (aboveMatch[2]?.toLowerCase() === 'k' || aboveMatch[2]?.toLowerCase() === 'thousand') num *= 1000;
    if (aboveMatch[2]?.toLowerCase() === 'lakh') num *= 100000;
    budgetMin = num;
  }

  const betweenMatch = norm.match(/(?:between|from)\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d+)?k?)\s*(?:to|and|-)\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d+)?k?)/i);
  if (betweenMatch) {
    const parseK = s => s.toLowerCase().endsWith('k') ? Number(s.slice(0, -1)) * 1000 : Number(s);
    budgetMin = parseK(betweenMatch[1]);
    budgetMax = parseK(betweenMatch[2]);
  }

  // 3. Check Haggle platform / FAQ / conversational knowledge intents first (only when NOT asking a specific product price/spec)
  const knowledgeTopic = detectKnowledgeTopic(raw);
  const looksLikeSpecificProductQuery = /\b(price\s+of|specs?\s+of|specifications?\s+of|details?\s+of|history\s+of|compare\s+.+\s+(and|vs|with)|reviews?\s+of|rating\s+of|discount\s+on|mrp\s+of|battery\s+of|ram\s+of|camera\s+of)\b/i.test(rawLower);
  if (knowledgeTopic && (!looksLikeSpecificProductQuery || ['greeting', 'thanks', 'goodbye'].includes(knowledgeTopic))) {
    return {
      intent: ['greeting', 'thanks', 'goodbye'].includes(knowledgeTopic) ? knowledgeTopic : 'haggle_faq',
      faqTopic: knowledgeTopic,
      entity: {
        productName: null,
        secondProduct: null,
        budgetMin,
        budgetMax,
        targetStore,
        specAttribute: null
      },
      rawQuery: raw,
      resolvedQuery: knowledgeTopic
    };
  }

  // 4. Catalog overview query ("how many products are in haggle", "what categories", "catalog stats")
  if (/\b(how\s+many\s+(products?|items?|listings?)|catalog\s*(stats?|overview|size|count)|total\s+(products?|items?)|what\s+(all\s+)?categories|list\s+categories|browse\s+catalog|what\s+products?\s+do\s+you\s+have)\b/i.test(rawLower)) {
    return {
      intent: 'catalog_overview',
      faqTopic: null,
      entity: { productName: null, secondProduct: null, budgetMin, budgetMax, targetStore, specAttribute: null },
      rawQuery: raw,
      resolvedQuery: 'catalog overview'
    };
  }

  // 5. Platform catalog browse ("show products on Flipkart", "what's on IndiaMART?", "cheapest item on AJIO", "products from Myntra")
  const isPlatformBrowse = targetStore && /\b(show|list|browse|what'?s?|what\s+(all|products?|items?|deals?)|available|catalog|cheapest|top|best)\b/i.test(rawLower) &&
    !/\b(iphone|samsung|galaxy|macbook|redmi|realme|oneplus|boat|nike|adidas|sony|acer|hp|dell|lenovo|bonfino|fridge|refrigerator|tv|television|smartwatch|airdopes)\b/i.test(rawLower);

  // Check if user is asking for product-specific intent
  const detectedAttr = detectSpecAttribute(rawLower);

  if (/trend|popular|top search|what.*people.*buy|hot\s+(deals?|products?)/i.test(norm)) {
    intent = 'trending';
  } else if (/history|graph|chart|past price|timeline|historical|previous price/i.test(norm)) {
    intent = 'price_history';
  } else if (/drop|fall|decrease|will.*price.*drop|going to drop|down/i.test(norm)) {
    intent = 'price_drop_trend';
  } else if (/compare.*and|vs\b|versus|difference between/i.test(norm) || (norm.includes('compare') && norm.includes('with'))) {
    intent = 'compare_products';
  } else if (/should i buy|good time to buy|worth buying|right time|wait or buy/i.test(norm)) {
    intent = 'should_i_buy';
  } else if (/alternative|similar|competitor|like this|other option/i.test(norm)) {
    intent = 'alternatives';
  } else if (isPlatformBrowse) {
    intent = 'platform_catalog';
  } else if (/best deal|cheapest|lowest price|maximum discount|best discount|biggest drop|top deal/i.test(norm)) {
    intent = 'best_deal';
  } else if (/all site|all store|which site|which store|where is.*cheap|compare (price|platform|store)|other stores?/i.test(norm)) {
    intent = 'compare_platforms';
  } else if (/review|rating|feedback|good or bad|customer say|star/i.test(norm)) {
    intent = 'reviews_ratings';
  } else if (/warranty|guarantee|delivery|return policy|cod|shipping/i.test(norm)) {
    intent = 'warranty_delivery';
  } else if (/in stock|available|availability|out of stock/i.test(norm)) {
    intent = 'availability';
  } else if (/discount|coupon|promo|bank offer|cashback|mrp|how much off/i.test(norm)) {
    intent = 'offers_discounts';
  } else if (/spec|specification|feature|all details|full details|detail of|details of|everything about|tell me about/i.test(norm)) {
    if (/everything about|all details|full details|tell me about/i.test(rawLower)) {
      intent = 'product_summary';
    } else {
      intent = 'specifications';
      specAttribute = detectedAttr;
    }
  } else if (detectedAttr && /\b(what|does|is|how|which|has|have|any|tell|show|check)\b/i.test(rawLower)) {
    intent = 'spec_attribute';
    specAttribute = detectedAttr;
  } else if (/(best|top|good|cheap|show|list|find).*(phone|mobile|smartphone|laptop|notebook|shoe|sneaker|tv|fridge|refrigerator|watch|earbud|earphone|headphone|ac|tablet|cycle|bag|saree|tshirt|shirt|kurta|stroller|pram)/i.test(norm) && (budgetMax || budgetMin || /\b(show|list|find|best|top)\b/i.test(rawLower))) {
    intent = 'category_browsing';
  } else if (/how to|help|what can you do|who are you/i.test(norm)) {
    intent = 'general_help';
  }

  // 6. Extract product name
  let productName = intent === 'platform_catalog' ? null : extractProductName(norm);

  // Clean trailing spec attribute words only if we already captured them cleanly
  if (productName && /\b(here|this\s+store|this\s+platform)\b/i.test(productName)) {
    productName = null;
  }

  // 7. Resolve follow-ups from active pageContext and/or conversation history
  const refersToCurrentProduct = /\b(this|it|its|that|this product|this item|this phone|this laptop|this shoe|this one|current product|this listing)\b/i.test(rawLower);
  const isFollowUp = !productName || refersToCurrentProduct || /^(and|what about|how about|in|on|is it|does it|its|also)\b/i.test(raw);

  if (isFollowUp && !['trending', 'best_deal', 'catalog_overview', 'platform_catalog', 'general_help', 'compare_products'].includes(intent)) {
    if (refersToCurrentProduct && pageContext?.productTitle) {
      productName = pageContext.productTitle;
    } else if (!productName && pageContext?.productTitle && ['specifications', 'spec_attribute', 'product_summary', 'price_history', 'price_drop_trend', 'should_i_buy', 'compare_platforms', 'reviews_ratings', 'warranty_delivery', 'availability', 'offers_discounts', 'alternatives'].includes(intent)) {
      productName = pageContext.productTitle;
    } else if (Array.isArray(history) && history.length > 0) {
      const prevProduct = findLastProductInHistory(history);
      if (prevProduct) {
        if (!productName) {
          productName = prevProduct;
        } else if (norm.includes('gb') || norm.includes('pro') || norm.includes('plus') || norm.includes('max')) {
          const baseName = prevProduct.replace(/\b\d+\s*(gb|tb)\b/gi, '').trim();
          productName = `${baseName} ${productName}`.trim();
        }
      }
    }
  }

  // Resolve target store from active platform page if user says "here" / "this platform"
  if (!targetStore && pageContext?.platformId && /\b(here|this\s+(store|platform|site))\b/i.test(rawLower)) {
    targetStore = canonicalizeStore(pageContext.platformId);
    if (!productName) intent = 'platform_catalog';
  }

  // 8. Detect comparison entities ("Compare iPhone 15 and Galaxy S24")
  let secondProduct = null;
  if (intent === 'compare_products') {
    const compMatch = norm.match(/(?:compare|difference between|between)?\s*(.+?)\s+(?:and|vs\.?|versus|with)\s+(.+?)(?:\?|$)/i);
    if (compMatch) {
      productName = cleanProductName(compMatch[1].replace(/^compare\s+/i, ''));
      secondProduct = cleanProductName(compMatch[2]);
    }
  }

  return {
    intent,
    faqTopic,
    entity: {
      productName: productName ? cleanProductName(productName) : null,
      secondProduct: secondProduct ? cleanProductName(secondProduct) : null,
      budgetMin,
      budgetMax,
      targetStore,
      specAttribute
    },
    rawQuery: raw,
    resolvedQuery: productName || targetStore || norm
  };
}

function extractProductName(text) {
  let p = String(text || '')
    // Specific attribute questions: "what is the battery of X", "does X have 5g", "ram of X"
    .replace(/^(?:please\s+)?(?:what\s+(?:is|are)|tell\s+me|show\s+me|check|give\s+me)\s+(?:the\s+)?(?:battery|ram|storage|rom|processor|cpu|chipset|display|screen|camera|colou?r|material|fabric|size|weight|os|operating\s+system|connectivity|brand|discount|mrp|rating|reviews?|warranty|delivery|price|cost|rate)\s+(?:of|for|in|on)\s+/i, '')
    .replace(/^(?:please\s+)?(?:does|is)\s+(.+?)\s+(?:have|has|support|come\s+with|in\s+stock|available|5g|4g|cotton|waterproof|worth\s+buying|good)\b.*$/i, '$1')
    .replace(/^(?:is the|whats the|what is the|show the|check the|tell me the)\s+price of\s+/i, '')
    // Price-history lead-ins
    .replace(/^(?:please\s+)?(?:show|display|plot|draw|give|get|tell|check|track|see|view)\s+(?:me\s+|us\s+)?(?:the\s+)?price\s+history\s+(?:of|for)\s+/i, '')
    .replace(/^(?:please\s+)?price\s+history\s+(?:of|for)\s+/i, '')
    .replace(/^(?:please\s+)?(?:show|display|plot|draw|give|get|tell|check|track|see|view)\s+(?:me\s+|us\s+)?(?:the\s+)?history\s+(?:of|for)\s+/i, '')
    .replace(/^(?:please\s+)?history\s+(?:of|for)\s+/i, '')
    // Alternatives lead-ins
    .replace(/^(?:please\s+)?(?:(?:show|find|give|suggest|recommend|list|get)\s+(?:me\s+|us\s+)?(?:some\s+|the\s+)?)?(?:similar\s+|cheaper\s+){0,2}alternatives?\s+(?:to|for|of)\s+/i, '')
    .replace(/^(?:please\s+)?(?:similar|cheaper)\s+(?:products?|options?|items?)\s+(?:to|for)\s+/i, '')
    // Specs / summary lead-ins
    .replace(/^(?:please\s+)?(?:(?:tell me|show me|give me|whats|what are|list|explain)\s+)?(?:about\s+|all\s+|full\s+|the\s+)?(?:specs|specifications|features|details|info|information|everything)\s+(?:of|for|about)\s+/i, '')
    .replace(/^(?:tell me about|explain|describe|show me|find me|search for|look up)\s+/i, '')
    .replace(/^(?:what is|whats|what's|tell me|show me|find|check|search|give me|how much is|how much does|price of|rate of|cost of)\s+/i, '')
    .replace(/\s+(?:going to drop|dropping|falling|dropping soon)\b.*$/i, '')
    .replace(/\s+(?:on|at|across|in)\s+all\s+(?:sites?|stores?|platforms?)\s*$/i, '')
    .replace(/\s+(?:price|rate|cost|specs|specifications|details|review|reviews|rating|deal|history|battery|ram|storage|camera|display|colou?r|material|all sites?|right now|today|now|in india|worth it|good time)\s*$/i, '')
    .replace(/[?!.,]+$/g, '')
    .trim();

  // Strip budget phrases and trailing store filter from product name
  p = p.replace(/(?:under|below|less than|above|over|sub|between)\s*(?:rs\.?|inr|₹)?\s*\d+.*$/i, '').trim();
  p = p.replace(/\s+(?:on|at|from|in)\s+(amazon india|amazon|flipkart|meesho|myntra|ajio|nykaa|jiomart|shopsy|tata cliq|tatacliq|firstcry|snapdeal|indiamart).*$/i, '').trim();

  // Strip demonstrative pronouns so history / pageContext resolver kicks in
  if (/^(?:this|that|the|its)\s*(?:laptop|phone|smartphone|mobile|tv|smart tv|fridge|refrigerator|watch|earbud|earbuds|earphone|headphone|shoe|shoes|item|product|device|one|model|listing)?$/i.test(p)) {
    return null;
  }

  // Avoid pure generic commands
  if (['trending', 'best deals', 'deals', 'help', 'hi', 'hello', 'hey', 'haggle', 'store', 'stores', 'platform', 'platforms', 'catalog', 'everything'].includes(p)) {
    return null;
  }
  return p.length >= 2 ? p : null;
}

function cleanProductName(name) {
  return String(name || '')
    .replace(/^(the|a|an|my|its)\s+/i, '')
    .replace(/\s+(price|rate|cost|specs|specifications|details|review|reviews|rating)$/i, '')
    .replace(/[?!.,]+$/g, '')
    .trim();
}

function findLastProductInHistory(history) {
  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i];
    if ((msg?.role === 'user' || msg?.role === 'assistant') && typeof msg.content === 'string') {
      const parsed = parseQueryRuleBased(msg.content);
      if (parsed.entity?.productName && parsed.entity.productName.length > 2) {
        return parsed.entity.productName;
      }
    }
  }
  return null;
}

/**
 * LLM-powered NLU with strict JSON mode + instant rule-based fallback
 */
export async function extractIntentAndEntities(message, history = [], ollamaUrl = 'http://localhost:11434', modelName = 'llama3.2:3b', pageContext = null) {
  const fallback = parseQueryRuleBased(message, history, pageContext);

  // Fast-path deterministic intents to keep latency instant
  if ([
    'trending', 'general_help', 'haggle_faq', 'catalog_overview',
    'platform_catalog', 'greeting', 'thanks', 'goodbye', 'spec_attribute'
  ].includes(fallback.intent)) {
    return { ...fallback, parsedBy: 'rule_based' };
  }

  // Check Ollama reachability quickly only if configured away from default or local Ollama is running
  const recentHistory = (history || []).slice(-6).map(m => `${m.role}: ${m.content}`).join('\n');
  const prompt = `You are a query parser for an Indian e-commerce price comparison engine.
Given the conversation context and latest user message, extract the intent and entities.
Respond in valid JSON ONLY with no explanations, using this schema:
{
  "intent": "current_price" | "price_history" | "price_drop_trend" | "compare_platforms" | "compare_products" | "best_deal" | "specifications" | "spec_attribute" | "product_summary" | "reviews_ratings" | "alternatives" | "should_i_buy" | "availability" | "offers_discounts" | "warranty_delivery" | "category_browsing" | "platform_catalog" | "catalog_overview" | "trending" | "general_help",
  "productName": "canonical product name or null",
  "secondProduct": "second product name if comparing or null",
  "budgetMax": number or null,
  "budgetMin": number or null,
  "targetStore": "Amazon India" | "Flipkart" | null
}

Context:
${recentHistory || 'No previous context'}
User: "${message}"`;

  let safeOllamaUrl;
  try {
    const parsedUrl = new URL(String(ollamaUrl || 'http://localhost:11434'));
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('Invalid scheme');
    safeOllamaUrl = parsedUrl.origin + parsedUrl.pathname.replace(/\/+$/, '');
  } catch {
    return { ...fallback, parsedBy: 'rule_based' };
  }

  // Skip slow remote timeout on hosted servers where Ollama is not configured
  if (!process.env.OLLAMA_URL && safeOllamaUrl === 'http://localhost:11434') {
    return { ...fallback, parsedBy: 'rule_based' };
  }

  let timeout;
  try {
    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(`${safeOllamaUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelName,
        prompt,
        format: 'json',
        stream: false,
        options: { temperature: 0.1, num_predict: 120 }
      }),
      signal: controller.signal
    });

    if (res.ok) {
      const data = await res.json();
      const parsed = JSON.parse(data.response);
      if (parsed && typeof parsed === 'object') {
        const pName = typeof parsed.productName === 'string' && parsed.productName.trim()
          ? cleanProductName(parsed.productName)
          : fallback.entity.productName;
        const sName = typeof parsed.secondProduct === 'string' && parsed.secondProduct.trim()
          ? cleanProductName(parsed.secondProduct)
          : fallback.entity.secondProduct;
        const tStore = typeof parsed.targetStore === 'string' && parsed.targetStore.trim()
          ? parsed.targetStore.trim()
          : fallback.entity.targetStore;
        return {
          intent: typeof parsed.intent === 'string' ? parsed.intent : fallback.intent,
          faqTopic: fallback.faqTopic,
          entity: {
            productName: pName,
            secondProduct: sName,
            budgetMin: Number.isFinite(Number(parsed.budgetMin)) ? Number(parsed.budgetMin) : fallback.entity.budgetMin,
            budgetMax: Number.isFinite(Number(parsed.budgetMax)) ? Number(parsed.budgetMax) : fallback.entity.budgetMax,
            targetStore: tStore,
            specAttribute: fallback.entity.specAttribute
          },
          rawQuery: message,
          resolvedQuery: pName || message,
          parsedBy: 'ollama_json'
        };
      }
    }
  } catch {
    // Graceful fallback to rule-based parser on timeout or error
  } finally {
    if (timeout) clearTimeout(timeout);
  }

  return { ...fallback, parsedBy: 'rule_based' };
}
