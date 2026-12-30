/**
 * server/routes/chat.js — Haggle Assistant Chat API (Verified Real Data Pipeline)
 *
 * Implements:
 * 1. Multi-tier intent + entity extraction with active pageContext awareness
 * 2. Comprehensive Haggle knowledge base & live catalog overview / platform browse
 * 3. Verified catalog-first product & spec retrieval (plus 6h cached live fallback)
 * 4. Anti-hallucination verification gatekeeper
 * 5. SSE streaming with rich structured payload (cards, specTable, verdict, miniChart, actionLinks, chips)
 */

import express from 'express';
import { extractIntentAndEntities } from '../chatbot/nlu.js';
import { retrieveProductData, analyzePriceHistory } from '../chatbot/retrieval.js';
import { generateVerifiedResponse } from '../chatbot/generator.js';
import { getCatalogOverview, lookupPlatformCatalog } from '../chatbot/catalog-lookup.js';
import { getCatalogStats } from '../catalog.js';
import { getFeaturedProducts } from '../featured.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDataDir } from '../data-dir.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const router = express.Router();

let config = {
  ollama: { baseUrl: 'http://localhost:11434', model: 'llama3.2:3b', timeoutMs: 12000, contextMessages: 10 },
  rateLimit: { maxMessageLength: 500, requestsPerMinutePerIp: 30 }
};

try {
  const cfgPath = path.join(__dirname, '../../chatbot-config.json');
  if (fs.existsSync(cfgPath)) {
    config = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
} catch { /* use defaults */ }

const rateLimitMap = new Map();
const MAX_RATE_ENTRIES = 2000;

function sanitizeOllamaUrl(raw) {
  const fallback = 'http://localhost:11434';
  if (typeof raw !== 'string') return fallback;
  try {
    const parsed = new URL(raw.trim());
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function sanitizePageContext(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const clean = (v, max = 180) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max) : '');
  const ctx = {
    route: clean(raw.route, 80),
    productId: clean(raw.productId, 140),
    productTitle: clean(raw.productTitle, 220),
    platformId: clean(raw.platformId, 40),
    brand: clean(raw.brand, 80),
    store: clean(raw.store, 60),
    price: Number.isFinite(Number(raw.price)) && Number(raw.price) > 0 ? Number(raw.price) : null
  };
  return (ctx.productId || ctx.productTitle || ctx.platformId || ctx.route) ? ctx : null;
}

function checkRateLimit(ip) {
  const now = Date.now();
  const window = 60 * 1000;
  const key = typeof ip === 'string' && ip ? ip : 'unknown';
  if (!rateLimitMap.has(key)) {
    if (rateLimitMap.size >= MAX_RATE_ENTRIES) {
      const oldest = rateLimitMap.keys().next().value;
      if (oldest !== undefined) rateLimitMap.delete(oldest);
    }
    rateLimitMap.set(key, []);
  }
  const requests = rateLimitMap.get(key).filter(t => now - t < window);
  requests.push(now);
  rateLimitMap.set(key, requests);
  return requests.length <= (config.rateLimit?.requestsPerMinutePerIp || 30);
}

const rateLimitCleanup = setInterval(() => {
  const now = Date.now();
  for (const [ip, times] of rateLimitMap.entries()) {
    const recent = times.filter(t => now - t < 60000);
    if (recent.length === 0) rateLimitMap.delete(ip);
    else rateLimitMap.set(ip, recent);
  }
}, 5 * 60 * 1000);
if (rateLimitCleanup.unref) rateLimitCleanup.unref();

router.post('/', async (req, res) => {
  const ip = req.ip || req.connection?.remoteAddress || 'unknown';
  if (!checkRateLimit(ip)) {
    return res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
  }

  const { messages = [], stream = true, pageContext: rawPageCtx = null } = req.body || {};
  if (!Array.isArray(messages)) {
    return res.status(400).json({ error: 'messages must be an array' });
  }

  const lastMsg = messages[messages.length - 1];
  if (!lastMsg || typeof lastMsg.content !== 'string' || !lastMsg.content.trim()) {
    return res.status(400).json({ error: 'No message content' });
  }

  const maxMsgLen = config.rateLimit?.maxMessageLength || 500;
  const userQuery = lastMsg.content.trim();
  if (userQuery.length > maxMsgLen) {
    return res.status(400).json({ error: 'Message too long (max 500 characters)' });
  }

  const pageContext = sanitizePageContext(rawPageCtx);
  const safeHistory = messages
    .slice(0, -1)
    .slice(-20)
    .filter(m => m && typeof m === 'object' && typeof m.content === 'string')
    .map(m => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content.slice(0, maxMsgLen)
    }));

  const ollamaBase = sanitizeOllamaUrl(process.env.OLLAMA_URL || config.ollama?.baseUrl || 'http://localhost:11434');
  const ollamaModel = process.env.OLLAMA_MODEL || config.ollama?.model || 'llama3.2:3b';

  // 1. NLU with pageContext + history
  const parsed = await extractIntentAndEntities(userQuery, safeHistory, ollamaBase, ollamaModel, pageContext);
  const intent = parsed.intent;
  const entity = parsed.entity || {};
  const productName = entity.productName;

  // 2. Gather real verified data
  const catalogStats = getCatalogStats();
  let retrievedData = { query: userQuery, products: [], source: 'none' };
  let historyStats = null;
  let extras = {
    faqTopic: parsed.faqTopic || null,
    catalogStats,
    catalogOverview: null,
    platformInfo: null
  };

  if (intent === 'catalog_overview') {
    extras.catalogOverview = getCatalogOverview();
  } else if (intent === 'platform_catalog' && (entity.targetStore || pageContext?.platformId)) {
    const sortMode = /cheapest|lowest/i.test(userQuery)
      ? 'price_asc'
      : (/discount|deal/i.test(userQuery) ? 'discount_desc' : (/rating|top/i.test(userQuery) ? 'rating_desc' : 'featured'));
    extras.platformInfo = lookupPlatformCatalog(entity.targetStore || pageContext.platformId, {
      budgetMin: entity.budgetMin,
      budgetMax: entity.budgetMax,
      sort: sortMode,
      limit: 5
    });
  } else if (intent === 'trending') {
    try {
      const trendingRaw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'trending.json'), 'utf8'));
      const drops = (trendingRaw.biggestDrops || []).slice(0, 4);
      if (drops.length > 0) {
        retrievedData = {
          query: 'trending',
          products: drops.map(d => ({
            id: d.productId || d.id || d.name,
            productId: d.productId || d.id || d.name,
            name: d.name,
            price: d.price,
            store: d.store,
            image: d.image || '',
            originalPrice: d.oldPrice,
            discountPercent: d.dropPercent,
            buyUrl: d.buyUrl || ''
          })),
          source: 'trending_db'
        };
      }
    } catch { /* fall through */ }

    if (retrievedData.products.length === 0) {
      const overview = getCatalogOverview();
      if (overview.topDeals.length > 0) {
        retrievedData = { query: 'trending', products: overview.topDeals.slice(0, 4), source: 'verified_catalog' };
      } else {
        try {
          const feat = await getFeaturedProducts();
          if (Array.isArray(feat?.products) && feat.products.length > 0) {
            retrievedData = { query: 'trending', products: feat.products.slice(0, 4), source: 'featured_live' };
          }
        } catch { /* leave empty */ }
      }
    }
  } else if (['haggle_faq', 'greeting', 'thanks', 'goodbye', 'general_help'].includes(intent)) {
    // Pure knowledge response — no product retrieval needed
  } else if (intent === 'best_deal' && !productName) {
    const overview = getCatalogOverview();
    let candidates = overview.topDeals.length > 0 ? overview.topDeals : overview.lowestPriced;
    if (entity.budgetMax) {
      const filtered = candidates.filter(p => p.price <= entity.budgetMax);
      if (filtered.length > 0) candidates = filtered;
    }
    retrievedData = { query: userQuery, products: candidates.slice(0, 5), source: 'verified_catalog' };
  } else if (productName || pageContext?.productId) {
    const matchesPageProduct = Boolean(
      pageContext?.productId &&
      (!productName || (pageContext.productTitle && productName.toLowerCase() === pageContext.productTitle.toLowerCase()))
    );
    retrievedData = await retrieveProductData(productName || pageContext?.productTitle || userQuery, false, true, {
      productId: matchesPageProduct ? pageContext.productId : '',
      targetStore: entity.targetStore || '',
      budgetMin: entity.budgetMin,
      budgetMax: entity.budgetMax,
      preferDiscount: intent === 'offers_discounts' || intent === 'best_deal',
      preferCheapest: /cheapest|lowest/i.test(userQuery)
    });

    if (entity.secondProduct && intent === 'compare_products') {
      const p2Data = await retrieveProductData(entity.secondProduct, false, true);
      if (p2Data.products && p2Data.products.length > 0) {
        retrievedData.products = [
          ...(retrievedData.products.slice(0, 1)),
          ...(p2Data.products.slice(0, 1))
        ];
      }
    }

    if (['price_history', 'price_drop_trend', 'should_i_buy', 'best_deal', 'product_summary'].includes(intent)) {
      const activePrice = retrievedData.products[0]?.price || null;
      const historyName = retrievedData.products[0]?.name || productName;
      historyStats = await analyzePriceHistory(historyName, activePrice);
    }
  } else if (['category_browsing', 'alternatives'].includes(intent)) {
    retrievedData = await retrieveProductData(userQuery, false, true, {
      targetStore: entity.targetStore || '',
      budgetMin: entity.budgetMin,
      budgetMax: entity.budgetMax,
      preferCheapest: /cheapest|lowest/i.test(userQuery)
    });
  }

  // Apply budget filter strictly when matched
  if (entity.budgetMax && retrievedData.products.length > 0) {
    const underBudget = retrievedData.products.filter(p => p.price <= entity.budgetMax);
    if (underBudget.length > 0) retrievedData.products = underBudget;
  }

  // 3. Generate verified response
  const generated = await generateVerifiedResponse({
    userMessage: userQuery,
    intent,
    entity,
    retrievedData,
    historyStats,
    history: safeHistory,
    extras,
    ollamaConfig: {
      baseUrl: ollamaBase,
      model: ollamaModel,
      timeoutMs: config.ollama?.timeoutMs || 12000
    }
  });

  const chatMode = generated.source === 'ollama_verified' ? 'ollama' : 'intent-fallback';

  if (!stream) {
    return res.json({
      role: 'assistant',
      content: generated.text,
      spokenSummary: generated.spokenSummary,
      cards: generated.cards || [],
      specTable: generated.specTable || [],
      actionLinks: generated.actionLinks || [],
      verdict: generated.verdict || null,
      miniChart: generated.miniChart || null,
      chips: generated.chips || [],
      source: generated.source,
      mode: chatMode,
      intent
    });
  }

  // 4. SSE streaming delivery
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) clientClosed = true;
  });

  const words = (generated.text || '').split(' ');
  for (let i = 0; i < words.length; i++) {
    if (clientClosed || res.writableEnded) return;
    const token = (i === 0 ? '' : ' ') + words[i];
    res.write(`data: ${JSON.stringify({ token })}\n\n`);
    if (words.length < 180) {
      await new Promise(r => setTimeout(r, 8));
    }
  }

  if (clientClosed || res.writableEnded) return;

  res.write(`data: ${JSON.stringify({
    done: true,
    source: generated.source,
    mode: chatMode,
    intent,
    cards: generated.cards || [],
    specTable: generated.specTable || [],
    actionLinks: generated.actionLinks || [],
    verdict: generated.verdict || null,
    miniChart: generated.miniChart || null,
    chips: generated.chips || [],
    spokenSummary: generated.spokenSummary || ''
  })}\n\n`);

  res.end();
});

router.get('/status', async (req, res) => {
  let timeoutId;
  try {
    const ollamaBase = sanitizeOllamaUrl(process.env.OLLAMA_URL || config.ollama.baseUrl || 'http://localhost:11434');
    const controller = new AbortController();
    timeoutId = setTimeout(() => controller.abort(), 3000);
    const response = await fetch(`${ollamaBase}/api/tags`, { signal: controller.signal });
    const data = await response.json();
    const models = (data.models || []).map(m => m.name);
    res.json({
      online: true,
      ollamaOnline: true,
      models,
      configuredModel: config.ollama.model,
      engine: 'verified_catalog_knowledge_v3'
    });
  } catch {
    res.json({
      online: true,
      ollamaOnline: false,
      models: [],
      configuredModel: config.ollama.model,
      fallback: 'verified_catalog_knowledge_v3',
      engine: 'verified_catalog_knowledge_v3'
    });
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
});

export default router;
