/**
 * server/chatbot/generator.js — Verified Anti-Hallucination Response Generator
 *
 * Uses ONLY real observed data from Haggle's catalog, live search, price history,
 * and shared public/js/product-insights.js extractors.
 * Never fabricates ratings, reviews, warranties, prices, or trending lists.
 */

import {
  extractSpecsFromListing,
  dedupeAndAnnotateStores,
  computeDealBreakdown,
  buildProductFaqs
} from '../../public/js/product-insights.js';
import { buildKnowledgeResponse } from './knowledge.js';
import { TOP_PLATFORMS } from '../platforms.js';

const PLATFORM_NAME_BY_ID = Object.fromEntries(TOP_PLATFORMS.map(p => [p.id, p.name]));

const COMMON_NON_PRICE_NUMBERS = new Set([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 20, 24, 25, 30, 31,
  48, 50, 55, 65, 75, 90, 108, 120, 128, 141, 180, 256, 365, 512, 1000, 2024, 2025, 2026
]);

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
});

const fmt = (n) => (n != null && Number.isFinite(Number(n)) && Number(n) > 0 ? inrFormatter.format(Number(n)) : '—');

/**
 * Extracts all numeric values from retrieved products and analytics to build ground truth set
 */
export function extractGroundTruthNumbers(retrievedData, historyStats = null) {
  const truth = new Set();

  const addNum = (val) => {
    if (val === null || val === undefined) return;
    const num = Number(String(val).replace(/[^\d.]/g, ''));
    if (Number.isFinite(num) && num > 0) {
      truth.add(Math.round(num));
    }
  };

  const products = retrievedData?.products || [];
  for (const p of products) {
    addNum(p.price);
    addNum(p.lowestPrice);
    addNum(p.highestPrice);
    addNum(p.originalPrice);
    addNum(p.discountPercent);
    addNum(p.rating);
    addNum(p.reviews);
    if (Array.isArray(p.stores)) {
      for (const s of p.stores) {
        addNum(s.price);
        addNum(s.rating);
        addNum(s.reviews);
        addNum(s.discountPercent);
        addNum(s.originalPrice);
      }
    }
  }

  if (historyStats && historyStats.hasHistory) {
    addNum(historyStats.activePrice);
    addNum(historyStats.lowestEver);
    addNum(historyStats.highestEver);
    addNum(historyStats.averagePrice);
    addNum(historyStats.daysTracked);
    addNum(Math.abs(historyStats.currentVsAvgPct || 0));
    if (historyStats.change7d) { addNum(Math.abs(historyStats.change7d.diff)); addNum(Math.abs(historyStats.change7d.pct)); }
    if (historyStats.change30d) { addNum(Math.abs(historyStats.change30d.diff)); addNum(Math.abs(historyStats.change30d.pct)); }
    if (historyStats.change90d) { addNum(Math.abs(historyStats.change90d.diff)); addNum(Math.abs(historyStats.change90d.pct)); }
  }

  return truth;
}

/**
 * Gatekeeper: validates whether all prices and percentages in candidate text exist in ground truth
 */
export function verifyCandidateResponse(candidateText, groundTruthNumbers) {
  if (!candidateText || typeof candidateText !== 'string') return false;

  const priceMatches = candidateText.match(/(?:₹|rs\.?)\s*(\d+(?:,\d+)?(?:\.\d+)?)/gi) || [];
  for (const m of priceMatches) {
    const rawVal = m.replace(/(?:₹|rs\.?|\s+|,)/gi, '');
    const num = Math.round(Number(rawVal));
    if (Number.isFinite(num) && num > 10 && !groundTruthNumbers.has(num)) {
      return false;
    }
  }

  const pctMatches = candidateText.match(/(\d+)%/g) || [];
  for (const m of pctMatches) {
    const num = Number(m.replace('%', ''));
    if (Number.isFinite(num) && num > 0 && !groundTruthNumbers.has(num) && !COMMON_NON_PRICE_NUMBERS.has(num)) {
      return false;
    }
  }

  return true;
}

function safeCardUrl(val) {
  if (typeof val !== 'string') return '';
  try {
    const u = new URL(val.trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') ? u.toString() : '';
  } catch {
    return '';
  }
}

function buildProductInsights(product, historyStats = null) {
  if (!product) return { insights: { summary: '', highlights: [], specs: [], groupedSpecs: [] }, stores: [], verdict: null, faqs: [] };
  const rawStores = Array.isArray(product.stores) && product.stores.length > 0
    ? product.stores
    : [{ store: product.store, price: product.price, buyUrl: product.buyUrl, originalPrice: product.originalPrice, rating: product.rating, reviews: product.reviews, delivery: product.delivery }];
  const dedupedStores = dedupeAndAnnotateStores(rawStores);
  const insights = extractSpecsFromListing({
    title: product.name || product.title || '',
    brand: product.brand || '',
    category: product.category || '',
    description: product.description || '',
    specs: Array.isArray(product.specs) ? product.specs : [],
    store: product.store || ''
  });
  const bestPrice = dedupedStores[0]?.price || product.lowestPrice || product.price || 0;
  const highestPrice = dedupedStores[dedupedStores.length - 1]?.price || bestPrice;
  const mrp = Number(product.originalPrice) > bestPrice ? Number(product.originalPrice) : 0;
  const deal = computeDealBreakdown({
    currentPrice: bestPrice,
    originalPrice: mrp,
    highestStorePrice: highestPrice,
    storeCount: dedupedStores.length,
    lowestEver: historyStats?.hasHistory ? historyStats.lowestEver : 0,
    highestEver: historyStats?.hasHistory ? historyStats.highestEver : 0,
    averagePrice: historyStats?.hasHistory ? historyStats.averagePrice : 0,
    pointsCount: historyStats?.recentPoints?.length || 0,
    rating: product.rating,
    reviews: product.reviews
  });
  const faqs = buildProductFaqs({
    title: product.name || product.title || '',
    brand: product.brand || '',
    category: product.category || '',
    bestStore: dedupedStores[0] || { store: product.store, price: bestPrice },
    stores: dedupedStores,
    mrp,
    lowestEver: historyStats?.hasHistory ? historyStats.lowestEver : 0,
    averagePrice: historyStats?.hasHistory ? historyStats.averagePrice : 0,
    pointsCount: historyStats?.recentPoints?.length || 0,
    specs: insights.specs
  });
  return { insights, stores: dedupedStores, deal, faqs };
}

function buildProductCards(products) {
  return (products || []).slice(0, 4).map(p => {
    const safeBuyUrl = safeCardUrl(p.buyUrl || (p.stores?.[0]?.buyUrl) || '');
    const safeImage = safeCardUrl(p.image || '');
    const price = p.lowestPrice ?? p.price;
    const orig = Number(p.originalPrice) > Number(price) ? Number(p.originalPrice) : null;
    const discountPct = Number(p.discountPercent) > 0
      ? Math.round(Number(p.discountPercent))
      : (orig ? Math.round(((orig - price) / orig) * 100) : null);
    const pid = p.productId || p.id || p.name;
    return {
      id: pid,
      name: p.name,
      brand: p.brand || '',
      category: p.category || '',
      image: safeImage,
      price,
      originalPrice: orig,
      discountPercent: discountPct,
      formattedPrice: fmt(price),
      store: p.store || (p.stores?.[0]?.store) || 'Store',
      rating: Number(p.rating) > 0 ? Number(p.rating) : null,
      reviews: Number(p.reviews) > 0 ? Number(p.reviews) : null,
      storeCount: p.stores?.length || p.storeCount || 1,
      buyUrl: safeBuyUrl,
      haggleUrl: `#/product/${encodeURIComponent(pid)}`
    };
  });
}

function formatAttrAnswer(attr, product, insights) {
  const specs = Array.isArray(insights?.specs) ? insights.specs : [];
  const title = product.name || 'this product';
  const matchers = {
    battery: /battery|power|charg|mah|playback/i,
    ram: /\bram\b|memory/i,
    storage: /storage|\brom\b|ssd|hdd/i,
    processor: /processor|cpu|chipset|chip/i,
    display: /display|screen|resolution|refresh/i,
    camera: /camera|lens/i,
    connectivity: /connectivity|network|wireless|bluetooth|wi-fi|usb|5g|4g/i,
    os: /operating system|\bos\b/i,
    color: /colou?r|finish/i,
    material: /material|fabric|build/i,
    audience: /audience|ideal for|gender/i,
    size: /size|capacity|weight|dimension|fit/i,
    brand: /brand/i
  };

  if (attr === 'discount') {
    const price = Number(product.lowestPrice ?? product.price);
    const mrp = Number(product.originalPrice);
    if (mrp > price) {
      const save = mrp - price;
      const pct = Math.round((save / mrp) * 100);
      return `**${title}** is listed at **${fmt(price)}** against an observed MRP of **${fmt(mrp)}** on ${product.store} — a saving of **${fmt(save)} (${pct}% off)**.`;
    }
    return `The retailer listing on **${product.store}** currently shows **${fmt(price)}** without a published MRP/discount figure.`;
  }

  if (attr === 'brand') {
    if (product.brand) {
      return `**${title}** is listed under the brand **${product.brand}** (currently **${fmt(product.price)}** on ${product.store}).`;
    }
    const brandSpec = specs.find(s => /brand/i.test(s.label || ''));
    if (brandSpec) return `**${title}** is listed under **${brandSpec.value}**.`;
    return `No verified brand name was published on the **${product.store}** listing for **${title}**.`;
  }

  const re = matchers[attr];
  if (re) {
    const matches = specs.filter(s => re.test(s.label || '') || (attr === 'connectivity' && /\b(5g|4g|wifi|wi-fi|bluetooth|nfc)\b/i.test(s.value || '')));
    if (matches.length > 0) {
      const lines = matches.map(m => `• **${m.label}:** ${m.value}`).join('\n');
      return `Here is what the verified listing shows for **${title}**:\n\n${lines}`;
    }
    // Check title directly for common explicit specs like "6300mAh", "4GB+64GB", "5G"
    const titleStr = String(product.name || '');
    if (attr === 'battery') {
      const m = titleStr.match(/\b(\d{3,5}\s*mAh)\b/i);
      if (m) return `**${title}** lists a **${m[1]}** battery in the retailer title (currently ${fmt(product.price)} on ${product.store}).`;
    }
    if (attr === 'connectivity' && /\b5g\b/i.test(titleStr)) {
      return `Yes — the listing title for **${title}** explicitly indicates **5G** support.`;
    }
    if (attr === 'connectivity' && /\b4g\b/i.test(titleStr)) {
      return `The listing title for **${title}** explicitly indicates **4G** (not 5G).`;
    }
  }

  const available = specs.slice(0, 5).map(s => `• **${s.label}:** ${s.value}`).join('\n');
  const attrLabel = attr ? attr.replace(/_/g, ' ') : 'that detail';
  return `The **${product.store}** listing for **${title}** doesn't publish a verified **${attrLabel}** value right now.` +
    (available ? `\n\n**What *is* verified in the listing:**\n${available}` : `\n\nOpen the retailer page via **View** below to check full manufacturer details.`);
}

/**
 * Deterministic verified response generator for all intents (zero hallucinations)
 */
export function generateDeterministicResponse(intent, entity = {}, retrievedData = {}, historyStats = null, extras = {}) {
  const products = retrievedData?.products || [];
  const p1 = products[0];
  const query = entity.productName || retrievedData?.query || 'the product';
  const catalogStats = extras?.catalogStats || null;
  const catalogOverview = extras?.catalogOverview || null;
  const platformInfo = extras?.platformInfo || null;

  let text = '';
  let spokenSummary = '';
  let cards = [];
  let miniChart = null;
  let specTable = [];
  let actionLinks = [];
  let verdict = null;
  let chips = [];

  const defaultChips = [
    { label: 'Best deals', msg: 'What are the best deals right now?' },
    { label: 'Catalog overview', msg: 'How many products are in Haggle?' },
    { label: 'How Haggle works', msg: 'How do I use Haggle?' }
  ];

  // 1. Conversational & Haggle Knowledge Base Intents
  if (['haggle_faq', 'greeting', 'thanks', 'goodbye'].includes(intent)) {
    const topic = extras?.faqTopic || (['greeting', 'thanks', 'goodbye'].includes(intent) ? intent : 'about_haggle');
    const kb = buildKnowledgeResponse(topic, catalogStats, extras?.userMessage || '');
    if (kb) {
      return {
        text: kb.text,
        spokenSummary: kb.spokenSummary,
        cards: [],
        miniChart: null,
        specTable: [],
        actionLinks: kb.actionLinks || [],
        verdict: null,
        chips: kb.chips || defaultChips
      };
    }
  }

  // 2. Catalog Overview Intent
  if (intent === 'catalog_overview' && catalogOverview?.stats) {
    const stats = catalogOverview.stats;
    const activePlatforms = Object.entries(stats.byPlatform || {})
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1]);
    const catLines = (catalogOverview.topCategories || [])
      .map(c => `• **${c.name}**: ${c.count} listings`)
      .join('\n');
    const platLines = activePlatforms
      .map(([pid, count]) => `**${PLATFORM_NAME_BY_ID[pid] || (pid.charAt(0).toUpperCase() + pid.slice(1))}**: ${count}`)
      .join(' · ');

    text = `Haggle's verified catalog currently holds **${stats.totalProducts.toLocaleString('en-IN')} priced products** across **top connected Indian stores**.\n\n`;
    if (catLines) text += `**Top categories:**\n${catLines}\n\n`;
    if (platLines) text += `**By store:**\n${platLines}\n\n`;
    text += `Ask me about any product, price, spec, or store — or tap a quick action below.`;

    const featured = catalogOverview.topDeals?.length > 0 ? catalogOverview.topDeals.slice(0, 3) : (catalogOverview.topRated || []).slice(0, 3);
    return {
      text,
      spokenSummary: `Haggle currently has ${stats.totalProducts} verified products across top connected Indian platforms.`,
      cards: buildProductCards(featured),
      miniChart: null,
      specTable: [],
      actionLinks: [
        { label: 'View All Deals', href: '#/deals' },
        { label: 'Chrome Extension', href: '#/extension' }
      ],
      verdict: null,
      chips: [
        { label: 'Supported stores', msg: 'Which stores does Haggle support?' },
        { label: 'Flipkart products', msg: 'Show products on Flipkart' },
        { label: 'Best deals', msg: 'What are the best deals right now?' }
      ]
    };
  }

  // 3. Platform Catalog Browse Intent
  if (intent === 'platform_catalog' && platformInfo?.platform) {
    const plat = platformInfo.platform;
    const platProducts = platformInfo.products || [];
    if (platProducts.length > 0) {
      const budgetNote = entity.budgetMax ? ` under ${fmt(entity.budgetMax)}` : '';
      text = `Showing verified listings from **${plat.name}**${budgetNote} (**${platformInfo.totalInPlatform}** total in catalog):\n\n`;
      platProducts.slice(0, 4).forEach((p, i) => {
        const ratingPart = p.rating ? ` · ${p.rating}★` : '';
        text += `${i + 1}. **${p.name}** — **${fmt(p.price)}**${ratingPart}\n`;
      });
      text += `\nTap any card below to inspect specs and price history, or open the full **${plat.name}** page.`;
      return {
        text,
        spokenSummary: `Found ${platformInfo.totalInPlatform} verified products on ${plat.name}, starting with ${platProducts[0].name} at ${fmt(platProducts[0].price)}.`,
        cards: buildProductCards(platProducts),
        miniChart: null,
        specTable: [],
        actionLinks: [
          { label: `Open ${plat.name} Catalog`, href: `#/platform/${plat.id}` }
        ],
        verdict: null,
        chips: [
          { label: `Cheapest on ${plat.name}`, msg: `Cheapest product on ${plat.name}` },
          { label: 'All supported stores', msg: 'Which stores does Haggle support?' },
          { label: 'Catalog overview', msg: 'How many products are in Haggle?' }
        ]
      };
    }
    return {
      text: `Haggle supports **${plat.name}** via live search, though the local catalog doesn't have pre-cached listings for ${plat.name} right now.\n\nTry searching a specific product name in the search bar above to fetch live **${plat.name}** offers!`,
      spokenSummary: `${plat.name} is supported via live search. Try searching a specific product above.`,
      cards: [],
      miniChart: null,
      specTable: [],
      actionLinks: [{ label: `Browse ${plat.name}`, href: `#/platform/${plat.id}` }],
      verdict: null,
      chips: defaultChips
    };
  }

  // 4. General help fallback
  if (intent === 'general_help') {
    const kb = buildKnowledgeResponse('about_haggle', catalogStats);
    return { ...kb, cards: [], miniChart: null, specTable: [], verdict: null };
  }

  // 5. Real trending deals (NO hardcoded fake product list!)
  if (intent === 'trending') {
    if (products.length > 0) {
      text = `Here are today's **top live & tracked products** on Haggle:\n\n`;
      products.slice(0, 4).forEach((p, i) => {
        const discountNote = p.discountPercent ? ` (${Math.round(p.discountPercent)}% off)` : '';
        text += `${i + 1}. **${p.name}** — **${fmt(p.price)}** on ${p.store}${discountNote}\n`;
      });
      text += `\nTap any card below to view full specifications, compare stores, or set a price alert.`;
      return {
        text,
        spokenSummary: `Top products right now include ${products[0].name} at ${fmt(products[0].price)} on ${products[0].store}.`,
        cards: buildProductCards(products),
        miniChart: null,
        specTable: [],
        actionLinks: [{ label: 'View All Deals', href: '#/deals' }],
        verdict: null,
        chips: [
          { label: 'Best deals', msg: 'What are the best deals right now?' },
          { label: 'Catalog overview', msg: 'How many products are in Haggle?' },
          { label: 'Supported stores', msg: 'Which stores does Haggle support?' }
        ]
      };
    }
    return {
      text: `Haggle tracks live prices and deals across **top verified Indian stores**. Open the **Deals** page or ask me for a category like *"smartphones under ₹20,000"*, *"laptops"*, or *"running shoes"*!`,
      spokenSummary: 'Open the Deals page or ask me for any category or product.',
      cards: [],
      miniChart: null,
      specTable: [],
      actionLinks: [{ label: 'Browse Live Deals', href: '#/deals' }],
      verdict: null,
      chips: defaultChips
    };
  }

  // 6. No matching products found
  if (!p1) {
    text = `I checked Haggle's verified catalog and live connected stores for **"${query}"**, but didn't find a matching listing right now.\n\n**Tips:**\n• Try a shorter brand or model name (e.g., *"realme"*, *"Acer laptop"*, *"earbuds"*, *"stroller"*)\n• Or browse one of our **top supported retailers** directly.`;
    spokenSummary = `I couldn't find verified listings for ${query} right now. Try a shorter name or browse Deals.`;
    return {
      text,
      spokenSummary,
      cards: [],
      miniChart: null,
      specTable: [],
      actionLinks: [
        { label: 'Browse Deals', href: '#/deals' },
        { label: 'Search on Haggle', href: `#/search/${encodeURIComponent(query)}` }
      ],
      verdict: null,
      chips: [
        { label: 'Catalog overview', msg: 'How many products are in Haggle?' },
        { label: 'Trending products', msg: "What's trending today?" },
        { label: 'How Haggle works', msg: 'How do I use Haggle?' }
      ]
    };
  }

  // Build real insights & cards (single focused card on single-product detail/spec intents)
  const isSingleProductIntent = [
    'product_summary', 'specifications', 'spec_attribute', 'reviews_ratings',
    'warranty_delivery', 'availability', 'price_history', 'price_drop_trend', 'should_i_buy'
  ].includes(intent);
  cards = buildProductCards(isSingleProductIntent ? products.slice(0, 1) : products);
  const { insights, stores: dedupedStores, deal, faqs } = buildProductInsights(p1, historyStats);
  if (Array.isArray(insights?.groupedSpecs) && insights.groupedSpecs.length > 0) {
    specTable = insights.groupedSpecs.slice(0, 4).map(g => ({
      group: g.title || g.group || 'Specifications',
      rows: (g.rows || []).slice(0, 6).map(r => ({ label: r.label, value: r.value }))
    }));
  }

  const lowestStore = dedupedStores[0] || { store: p1.store, price: p1.price, buyUrl: p1.buyUrl };
  const highestStore = dedupedStores[dedupedStores.length - 1] || lowestStore;
  const pidUrl = `#/product/${encodeURIComponent(p1.productId || p1.id || p1.name)}`;
  actionLinks = [{ label: 'Open Product Page', href: pidUrl }];

  switch (intent) {
    case 'current_price':
    case 'compare_platforms': {
      text = `The lowest observed price for **${p1.name}** is **${fmt(lowestStore.price)}** on **${lowestStore.store}**`;
      if (p1.originalPrice && p1.originalPrice > lowestStore.price) {
        const pct = Math.round(((p1.originalPrice - lowestStore.price) / p1.originalPrice) * 100);
        text += ` (MRP ${fmt(p1.originalPrice)} · **${pct}% off**).`;
      } else {
        text += `.`;
      }
      text += `\n\n`;

      if (dedupedStores.length > 1) {
        text += `**Store comparison (${dedupedStores.length} offers):**\n`;
        dedupedStores.forEach(s => {
          text += `• **${s.store}**: ${fmt(s.price)}${s.savingsNote ? ` · ${s.savingsNote}` : ''}\n`;
        });
        if (highestStore.price > lowestStore.price) {
          text += `\nYou save **${fmt(highestStore.price - lowestStore.price)}** choosing ${lowestStore.store} over ${highestStore.store}.`;
        }
      } else {
        text += `Currently observed on **${lowestStore.store}**${lowestStore.delivery ? ` · ${lowestStore.delivery}` : ''}. Open the product page to check live availability across other stores.`;
      }

      spokenSummary = `The lowest observed price for ${p1.name} is ${fmt(lowestStore.price)} on ${lowestStore.store}.`;
      chips = [
        { label: 'Full specs & details', msg: `All details and specs of ${p1.name}` },
        { label: 'Price history', msg: `Show price history of ${p1.name}` },
        { label: 'Should I buy now?', msg: `Should I buy ${p1.name} now?` }
      ];
      break;
    }

    case 'price_history': {
      if (historyStats && historyStats.hasHistory) {
        const trackingNote = historyStats.daysTracked < 7
          ? `Tracked since ${historyStats.firstTrackedDate} — additional points record automatically.\n\n`
          : '';
        text = `**Observed Price History — ${p1.name}**\n${trackingNote}` +
          `• **Lowest Recorded:** ${fmt(historyStats.lowestEver)}\n` +
          `• **Highest Recorded:** ${fmt(historyStats.highestEver)}\n` +
          `• **Average Price:** ${fmt(historyStats.averagePrice)}\n` +
          `• **Current Price:** ${fmt(historyStats.activePrice)}\n\n` +
          `**Assessment:** ${historyStats.buyReason}`;
        spokenSummary = `Lowest recorded for ${p1.name} is ${fmt(historyStats.lowestEver)}, highest is ${fmt(historyStats.highestEver)}, and current is ${fmt(historyStats.activePrice)}.`;
        miniChart = historyStats.recentPoints || null;
        verdict = {
          level: historyStats.buySignal === 'GREAT_TIME' ? 'good' : (historyStats.buySignal === 'WAIT' ? 'wait' : 'fair'),
          label: historyStats.buySignal === 'GREAT_TIME' ? 'Near lowest recorded' : (historyStats.buySignal === 'WAIT' ? 'Near recorded peak' : 'Fair observed price')
        };
      } else {
        text = `**Price History — ${p1.name}**\nHaggle has just started recording this listing at **${fmt(lowestStore.price)}** on ${lowestStore.store}. Set a target price alert on the product page to be emailed automatically when it drops.`;
        spokenSummary = `I've started recording ${p1.name} at ${fmt(lowestStore.price)} on ${lowestStore.store}.`;
      }
      chips = [
        { label: 'Should I buy now?', msg: `Should I buy ${p1.name} now?` },
        { label: 'Compare stores', msg: `Price of ${p1.name} on all sites` },
        { label: 'Set price alert', msg: 'How do I set a price alert?' }
      ];
      break;
    }

    case 'price_drop_trend':
    case 'should_i_buy': {
      if (historyStats && historyStats.hasHistory) {
        const isLow = historyStats.buySignal === 'GREAT_TIME';
        const isHigh = historyStats.buySignal === 'WAIT';
        verdict = {
          level: isLow ? 'good' : (isHigh ? 'wait' : 'fair'),
          label: isLow ? 'Good time to buy' : (isHigh ? 'Consider waiting' : 'Fair market price')
        };
        if (isLow) {
          text = `**Recommendation: Good time to buy**\n\n**${p1.name}** is **${fmt(historyStats.activePrice)}** on ${lowestStore.store} — within 3% of its lowest recorded price (**${fmt(historyStats.lowestEver)}**).\n\n• **Average recorded:** ${fmt(historyStats.averagePrice)}\n• **Highest recorded:** ${fmt(historyStats.highestEver)}`;
          spokenSummary = `Good time to buy ${p1.name} at ${fmt(historyStats.activePrice)}, close to its recorded low.`;
        } else if (isHigh) {
          text = `**Recommendation: Consider waiting**\n\n**${p1.name}** is currently **${fmt(historyStats.activePrice)}**, near its highest recorded point (**${fmt(historyStats.highestEver)}**).\n\n• **Average recorded:** ${fmt(historyStats.averagePrice)}\n• **Lowest recorded:** ${fmt(historyStats.lowestEver)}\n\nSetting a target price drop alert lets you catch a dip without checking manually.`;
          spokenSummary = `You may want to wait on ${p1.name}. At ${fmt(historyStats.activePrice)}, it is near its recorded peak.`;
        } else {
          text = `**Recommendation: Fair observed price**\n\n**${p1.name}** is **${fmt(historyStats.activePrice)}**, near its average of **${fmt(historyStats.averagePrice)}** (low: ${fmt(historyStats.lowestEver)} · high: ${fmt(historyStats.highestEver)}). Reasonable to buy now if you need it, or set an alert to wait for a drop.`;
          spokenSummary = `${p1.name} is at a fair observed price of ${fmt(historyStats.activePrice)}.`;
        }
        miniChart = historyStats.recentPoints || null;
      } else {
        verdict = deal?.score != null ? {
          level: deal.label?.toLowerCase().includes('great') ? 'good' : (deal.label?.toLowerCase().includes('high') ? 'wait' : 'fair'),
          label: deal.label || 'Observed offer'
        } : null;
        text = `**${p1.name}** is currently **${fmt(lowestStore.price)}** on **${lowestStore.store}**`;
        if (p1.originalPrice && p1.originalPrice > lowestStore.price) {
          const pct = Math.round(((p1.originalPrice - lowestStore.price) / p1.originalPrice) * 100);
          text += ` (**${pct}% below MRP** of ${fmt(p1.originalPrice)}).`;
        } else {
          text += `.`;
        }
        text += `\n\nWe don't have multi-day price history for this listing yet. Buy now if you need it, or set a target drop alert on the product page so Haggle emails you when it dips.`;
        spokenSummary = `${p1.name} is ${fmt(lowestStore.price)} on ${lowestStore.store}. Set an alert if you want to wait for a drop.`;
      }
      chips = [
        { label: 'Full specs & details', msg: `All details and specs of ${p1.name}` },
        { label: 'Price history', msg: `Show price history of ${p1.name}` },
        { label: 'Similar options', msg: `Similar cheaper alternatives to ${p1.name}` }
      ];
      break;
    }

    case 'compare_products': {
      const p2 = products[1];
      if (p2) {
        const diff = Math.abs(p1.price - p2.price);
        const cheaper = p1.price <= p2.price ? p1 : p2;
        const r1 = p1.rating ? `${p1.rating}★` : 'No rating published';
        const r2 = p2.rating ? `${p2.rating}★` : 'No rating published';
        text = `**Comparison — Side-by-side:**\n\n` +
          `• **${p1.name}** — **${fmt(p1.price)}** on ${p1.store} (${r1})\n` +
          `• **${p2.name}** — **${fmt(p2.price)}** on ${p2.store} (${r2})\n\n` +
          (diff > 0
            ? `**Price difference:** **${cheaper.name}** is **${fmt(diff)}** cheaper right now.`
            : `Both are currently listed at the exact same price (${fmt(p1.price)}).`);
        spokenSummary = `${p1.name} is ${fmt(p1.price)} on ${p1.store}, and ${p2.name} is ${fmt(p2.price)} on ${p2.store}.`;
      } else {
        text = `I found **${p1.name}** at **${fmt(p1.price)}** on ${p1.store}. Specify a second product name that exists in Haggle to compare side-by-side!`;
        spokenSummary = `Found ${p1.name} at ${fmt(p1.price)}. Mention a second product to compare.`;
      }
      chips = defaultChips;
      break;
    }

    case 'best_deal':
    case 'offers_discounts': {
      const ranked = [...products].sort((a, b) => a.price - b.price);
      const cheapest = ranked[0];
      text = `**Lowest price match:** **${cheapest.name}** at **${fmt(cheapest.price)}** on **${cheapest.store}**.\n\n**Options ranked by price:**\n`;
      ranked.slice(0, 4).forEach((p, i) => {
        const dNote = p.discountPercent ? ` · ${Math.round(p.discountPercent)}% off` : '';
        const rNote = p.rating ? ` · ${p.rating}★` : '';
        text += `${i + 1}. **${p.name}** — **${fmt(p.price)}** (${p.store}${dNote}${rNote})\n`;
      });
      spokenSummary = `Lowest option is ${cheapest.name} at ${fmt(cheapest.price)} on ${cheapest.store}.`;
      chips = [
        { label: 'Should I buy now?', msg: `Should I buy ${cheapest.name} now?` },
        { label: 'View specs', msg: `Specs of ${cheapest.name}` }
      ];
      break;
    }

    case 'category_browsing': {
      const budgetNote = entity.budgetMax ? ` under ${fmt(entity.budgetMax)}` : (entity.budgetMin ? ` above ${fmt(entity.budgetMin)}` : '');
      text = `**Verified matches${budgetNote}:**\n\n`;
      products.slice(0, 4).forEach((p, i) => {
        const rNote = p.rating ? ` · ${p.rating}★` : '';
        text += `${i + 1}. **${p.name}** — **${fmt(p.price)}** on ${p.store}${rNote}\n`;
      });
      text += `\nTap any card below to inspect specs, compare stores, or set an alert.`;
      spokenSummary = `Found ${products.length} verified matches${budgetNote}, starting with ${products[0].name} at ${fmt(products[0].price)}.`;
      chips = [
        { label: 'Cheapest option', msg: `Cheapest ${query} right now` },
        { label: 'Best deals', msg: 'What are the best deals right now?' }
      ];
      break;
    }

    case 'spec_attribute': {
      text = formatAttrAnswer(entity.specAttribute, p1, insights);
      spokenSummary = text.replace(/\*\*/g, '').replace(/[•]/g, '').split('\n')[0].slice(0, 180);
      chips = [
        { label: 'All specs & details', msg: `All details and specs of ${p1.name}` },
        { label: 'Compare prices', msg: `Price of ${p1.name} on all sites` },
        { label: 'Should I buy now?', msg: `Should I buy ${p1.name} now?` }
      ];
      break;
    }

    case 'product_summary':
    case 'specifications': {
      text = `**${p1.name}**\n`;
      const meta = [
        p1.brand || null,
        p1.category || null,
        `${fmt(lowestStore.price)} on ${lowestStore.store}`,
        p1.rating ? `${p1.rating}★` : null
      ].filter(Boolean);
      text += `${meta.join(' · ')}\n\n`;

      if (insights?.summary) {
        text += `${insights.summary}\n\n`;
      }
      if (Array.isArray(insights?.highlights) && insights.highlights.length > 0) {
        text += `**Key highlights:**\n`;
        insights.highlights.slice(0, 5).forEach(h => { text += `• ${h}\n`; });
        text += `\n`;
      } else if (Array.isArray(insights?.specs) && insights.specs.length > 0) {
        text += `**Verified Specifications:**\n`;
        insights.specs.slice(0, 6).forEach(s => { text += `• **${s.label}:** ${s.value}\n`; });
        text += `\n`;
      }
      if (intent === 'product_summary' && faqs.length > 0) {
        text += `**Quick answer:** ${faqs[0].a}`;
      } else {
        text += `Expand the Specifications table below or open the product page for full details.`;
      }
      spokenSummary = `${p1.name} is ${fmt(lowestStore.price)} on ${lowestStore.store}.`;
      chips = [
        { label: 'Compare stores', msg: `Price of ${p1.name} on all sites` },
        { label: 'Price history', msg: `Show price history of ${p1.name}` },
        { label: 'Similar options', msg: `Similar cheaper alternatives to ${p1.name}` }
      ];
      break;
    }

    case 'reviews_ratings': {
      if (p1.rating || p1.reviews) {
        text = `**Ratings & Reviews — ${p1.name}**\n\n` +
          `• **Observed rating:** ${p1.rating ? `${p1.rating} / 5` : 'Not published by retailer'}\n` +
          `• **Review count:** ${p1.reviews ? Number(p1.reviews).toLocaleString('en-IN') : 'Not published by retailer'}\n` +
          `• **Best observed price:** ${fmt(lowestStore.price)} on ${lowestStore.store}`;
        spokenSummary = p1.rating
          ? `${p1.name} has a rating of ${p1.rating} out of 5 on ${p1.store}.`
          : `${p1.name} does not have a published rating on ${p1.store}.`;
      } else {
        text = `No customer rating or review count was published on the **${lowestStore.store}** listing for **${p1.name}** (currently **${fmt(lowestStore.price)}**). Haggle never invents ratings or reviews.`;
        spokenSummary = `No rating was published for ${p1.name} on ${lowestStore.store}.`;
      }
      chips = [
        { label: 'Compare stores', msg: `Price of ${p1.name} on all sites` },
        { label: 'Full specs', msg: `Specs of ${p1.name}` }
      ];
      break;
    }

    case 'alternatives': {
      const alts = products.slice(1, 4);
      if (alts.length > 0) {
        text = `**Similar verified alternatives to ${p1.name}:**\n\n`;
        alts.forEach((a, i) => {
          const rNote = a.rating ? ` · ${a.rating}★` : '';
          text += `${i + 1}. **${a.name}** — **${fmt(a.price)}** on ${a.store}${rNote}\n`;
        });
        spokenSummary = `Similar verified options include ${alts[0].name} at ${fmt(alts[0].price)} on ${alts[0].store}.`;
      } else {
        text = `I found **${p1.name}** at **${fmt(lowestStore.price)}** on ${lowestStore.store}, and no other close matches in the catalog right now. Tell me a budget or category to broaden the search!`;
        spokenSummary = `Found ${p1.name} at ${fmt(lowestStore.price)}. Try a category or budget for more options.`;
      }
      chips = defaultChips;
      break;
    }

    case 'warranty_delivery':
    case 'availability': {
      text = `**Availability & Retailer Info — ${p1.name}**\n\n` +
        `• **Listed store:** ${lowestStore.store} (${fmt(lowestStore.price)})\n` +
        `• **Stock status:** ${p1.inStock === false ? 'Currently marked out of stock' : 'Listed on retailer page — confirm pincode delivery on checkout'}\n` +
        `• **Delivery:** ${lowestStore.delivery || 'Check exact delivery date on retailer page'}\n` +
        `• **Warranty / Returns:** Fulfilled directly by **${lowestStore.store}** / the manufacturer (Haggle does not sell products directly).`;
      spokenSummary = `${p1.name} is listed on ${lowestStore.store} for ${fmt(lowestStore.price)}. Check exact delivery, returns, and warranty on the retailer page.`;
      chips = [
        { label: 'Compare stores', msg: `Price of ${p1.name} on all sites` },
        { label: 'All specs', msg: `Specs of ${p1.name}` }
      ];
      break;
    }

    default: {
      text = `**${p1.name}** is listed at **${fmt(lowestStore.price)}** on **${lowestStore.store}**.\n\nAsk me about its **specs**, **price history**, **store comparison**, or **whether to buy now**.`;
      spokenSummary = `${p1.name} is available for ${fmt(lowestStore.price)} on ${lowestStore.store}.`;
      chips = [
        { label: 'Specs & details', msg: `Specs of ${p1.name}` },
        { label: 'Price history', msg: `Show price history of ${p1.name}` },
        { label: 'Should I buy now?', msg: `Should I buy ${p1.name} now?` }
      ];
      break;
    }
  }

  return {
    text,
    spokenSummary,
    cards,
    miniChart,
    specTable,
    actionLinks,
    verdict,
    chips
  };
}

/**
 * Main verified generator: tries Ollama only when explicitly configured via OLLAMA_URL,
 * validates via Numerical Verification Gatekeeper, falls back to 100% verified deterministic response.
 */
export async function generateVerifiedResponse({
  userMessage,
  intent,
  entity,
  retrievedData,
  historyStats,
  history = [],
  extras = {},
  ollamaConfig = { baseUrl: 'http://localhost:11434', model: 'llama3.2:3b', timeoutMs: 12000 }
}) {
  const deterministic = generateDeterministicResponse(intent, entity, retrievedData, historyStats, {
    ...extras,
    userMessage
  });
  const products = retrievedData?.products || [];
  const groundTruthNumbers = extractGroundTruthNumbers(retrievedData, historyStats);

  // Fast deterministic path for FAQ, overview, platform browse, spec lookups, or when no products found
  if (
    products.length === 0 ||
    ['haggle_faq', 'catalog_overview', 'platform_catalog', 'greeting', 'thanks', 'goodbye', 'general_help', 'spec_attribute', 'product_summary'].includes(intent)
  ) {
    return { ...deterministic, source: 'verified_catalog' };
  }

  // Only call Ollama if explicitly configured via OLLAMA_URL env var (avoids slow failed fetches on cloud)
  if (!process.env.OLLAMA_URL) {
    return { ...deterministic, source: 'verified_template' };
  }

  let dataContext = `GROUND TRUTH DATA (You must NOT state any price or percentage not in this data):\n`;
  products.slice(0, 4).forEach((p, idx) => {
    dataContext += `[Product ${idx + 1}]: "${p.name}" | Brand: ${p.brand || 'N/A'} | Price: ₹${p.price} | Store: ${p.store} | Rating: ${p.rating || 'N/A'} | Reviews: ${p.reviews || 'N/A'}\n`;
    if (Array.isArray(p.stores) && p.stores.length > 0) {
      dataContext += `  Store Offers: ${p.stores.map(s => `${s.store}: ₹${s.price}`).join(', ')}\n`;
    }
  });
  if (historyStats && historyStats.hasHistory) {
    dataContext += `[Price History for ${historyStats.productName}]: Lowest Ever: ₹${historyStats.lowestEver} | Highest Ever: ₹${historyStats.highestEver} | Average: ₹${historyStats.averagePrice} | Current: ₹${historyStats.activePrice} | Tracked Days: ${historyStats.daysTracked} | Signal: ${historyStats.buySignal} (${historyStats.buyReason})\n`;
  }

  const prompt = `You are Haggle Assistant, an accurate Indian e-commerce shopping guide.
USER QUESTION: "${userMessage}"
INTENT: ${intent}

${dataContext}

CRITICAL RULES:
1. Answer concisely in 2-4 sentences using markdown formatting.
2. ALL prices must be in ₹ and MUST match the GROUND TRUTH DATA above.
3. NEVER make up, estimate, or hallucinate any price, store name, rating, or percentage.
4. Provide a helpful, direct shopping answer.`;

  let timeout;
  try {
    const controller = new AbortController();
    timeout = setTimeout(() => controller.abort(), ollamaConfig.timeoutMs || 12000);

    const res = await fetch(`${ollamaConfig.baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaConfig.model || 'llama3.2:3b',
        prompt,
        stream: false,
        options: { temperature: 0.2, num_predict: 250 }
      }),
      signal: controller.signal
    });

    if (res.ok) {
      const data = await res.json();
      const candidate = (data.response || '').trim();
      if (verifyCandidateResponse(candidate, groundTruthNumbers) && candidate.length > 20) {
        const spoken = candidate.replace(/[*_#`[\]()]/g, '').replace(/https?:\/\/\S+/g, '').split('\n')[0].slice(0, 180);
        return {
          ...deterministic,
          text: candidate,
          spokenSummary: spoken || deterministic.spokenSummary,
          source: 'ollama_verified'
        };
      }
      console.warn('[generator] Candidate rejected by verification gatekeeper');
    }
  } catch {
    // Offline or timeout — return verified deterministic response
  } finally {
    if (timeout) clearTimeout(timeout);
  }

  return { ...deterministic, source: 'verified_template' };
}
