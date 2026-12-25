/**
 * server/routes/chat.js — Haggle Assistant Chat API (Verified Real Data Pipeline)
 *
 * Implements:
 * 1. Multi-tier intent + entity extraction (NLU with conversation history context)
 * 2. 6-hour freshness verified data retrieval across all sectors (no guessing)
 * 3. Price history analytics (lowest, highest, average, trends, buy signals)
 * 4. Anti-hallucination Numerical Verification Gatekeeper with deterministic fallback
 * 5. SSE streaming of verified tokens + rich payload (cards, mini SVG chart, chips, spoken text)
 */

import express from 'express';
import { extractIntentAndEntities } from '../chatbot/nlu.js';
import { retrieveProductData, analyzePriceHistory } from '../chatbot/retrieval.js';
import { generateVerifiedResponse } from '../chatbot/generator.js';
import { getTrendingContext } from '../chatbot/trending-updater.js';
import { getFeaturedProducts } from '../featured.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveDataDir } from '../data-dir.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
const router = express.Router();

// Load config with safe defaults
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

// In-memory rate limiter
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

  const { messages = [], stream = true } = req.body || {};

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

  // 1. NLU: Extract Intent and Entities with conversation history
  const parsed = await extractIntentAndEntities(
    userQuery,
    safeHistory,
    ollamaBase,
    ollamaModel
  );

  const intent = parsed.intent;
  const entity = parsed.entity || {};
  const productName = entity.productName;

  // 2. Data Retrieval: Fetch real product data
  let retrievedData = { query: userQuery, products: [], source: 'none' };
  let historyStats = null;

  if (intent === 'trending') {
    // Trending query: inject trending drops, or fall back to live featured products
    try {
      const trendingRaw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'trending.json'), 'utf8'));
      const drops = (trendingRaw.biggestDrops || []).slice(0, 3);
      if (drops.length > 0) {
        retrievedData = {
          query: 'trending',
          products: drops.map(d => ({
            name: d.name,
            price: d.price,
            store: d.store,
            originalPrice: d.oldPrice,
            discountPercent: d.dropPercent
          })),
          source: 'trending_db'
        };
      } else {
        const feat = await getFeaturedProducts();
        if (Array.isArray(feat?.products) && feat.products.length > 0) {
          retrievedData = {
            query: 'trending',
            products: feat.products.slice(0, 4),
            source: 'featured_live'
          };
        }
      }
    } catch {}
  } else if (productName) {
    // Product query: fetch primary product via hybrid provider (6h cached)
    retrievedData = await retrieveProductData(productName, false, true);

    // If second product present in comparison query, fetch and combine
    if (entity.secondProduct && intent === 'compare_products') {
      const p2Data = await retrieveProductData(entity.secondProduct, false, true);
      if (p2Data.products && p2Data.products.length > 0) {
        retrievedData.products = [
          ...(retrievedData.products.slice(0, 1)),
          ...(p2Data.products.slice(0, 1))
        ];
      }
    }

    // If intent requires historical data or price trend
    if (['price_history', 'price_drop_trend', 'should_i_buy', 'best_deal'].includes(intent)) {
      const activePrice = retrievedData.products[0]?.price || null;
      historyStats = await analyzePriceHistory(productName, activePrice);
    }
  } else if (['category_browsing', 'best_deal', 'alternatives'].includes(intent)) {
    // Browsing or recommendation query without exact product (e.g. "running shoes", "phones under 20000")
    retrievedData = await retrieveProductData(userQuery, false, true);
  }

  // Filter by budget if specified
  if (entity.budgetMax && retrievedData.products.length > 0) {
    const underBudget = retrievedData.products.filter(p => p.price <= entity.budgetMax);
    if (underBudget.length > 0) {
      retrievedData.products = underBudget;
    }
  }

  // 3. Generate Verified Anti-Hallucination Response
  const generated = await generateVerifiedResponse({
    userMessage: userQuery,
    intent,
    entity,
    retrievedData,
    historyStats,
    history: safeHistory,
    ollamaConfig: {
      baseUrl: ollamaBase,
      model: ollamaModel,
      timeoutMs: config.ollama?.timeoutMs || 12000
    }
  });

  const chatMode = generated.source === 'ollama_verified' ? 'ollama' : 'intent-fallback';

  // Non-streaming response support
  if (!stream) {
    return res.json({
      role: 'assistant',
      content: generated.text,
      spokenSummary: generated.spokenSummary,
      cards: generated.cards,
      miniChart: generated.miniChart,
      chips: generated.chips,
      source: generated.source,
      mode: chatMode,
      intent
    });
  }

  // 4. SSE Streaming Delivery
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) clientClosed = true;
  });

  // Stream text word-by-word for natural reading pace
  const words = (generated.text || '').split(' ');
  for (let i = 0; i < words.length; i++) {
    if (clientClosed || res.writableEnded) return;
    const token = (i === 0 ? '' : ' ') + words[i];
    res.write(`data: ${JSON.stringify({ token })}\n\n`);
    // Micro delay to emulate live token typing
    if (words.length < 150) {
      await new Promise(r => setTimeout(r, 12));
    }
  }

  if (clientClosed || res.writableEnded) return;

  // Stream final event with rich payload
  res.write(`data: ${JSON.stringify({
    done: true,
    source: generated.source,
    mode: chatMode,
    cards: generated.cards || [],
    miniChart: generated.miniChart || null,
    chips: generated.chips || [],
    spokenSummary: generated.spokenSummary || ''
  })}\n\n`);

  res.end();
});

// Ollama & Assistant Health Check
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
      engine: 'verified_anti_hallucination_v2'
    });
  } catch {
    res.json({
      online: true,
      ollamaOnline: false,
      models: [],
      configuredModel: config.ollama.model,
      fallback: 'deterministic_verified_catalog',
      engine: 'verified_anti_hallucination_v2'
    });
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
});

export default router;
