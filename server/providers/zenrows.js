/**
 * server/providers/zenrows.js — Optional On-Demand Single-URL Verifier
 *
 * Uses ZenRows (https://api.zenrows.com/v1/) strictly when ZENROWS_API_KEY is
 * configured and an exact approved product/search URL needs verification past
 * JS rendering or bot walls.
 *
 * Cost efficiency:
 * - Default plain check: 1 credit
 * - JS rendering (`render: true`): 5 credits
 * - Optional India residential proxy (`ZENROWS_PREMIUM_PROXY=true` or
 *   `premiumProxy: true`): adds `premium_proxy=true&proxy_country=in` (25 credits
 *   with JS rendering). `proxy_country` is never sent without `premium_proxy=true`
 *   so ZenRows never rejects requests with REQS004.
 *
 * Security & reliability safeguards:
 * - Strictly allowlists approved Indian retail & quick-commerce domains
 * - Rejects non-HTTP(S) schemes, embedded credentials, localhost, link-local
 *   cloud metadata endpoints (169.254.169.254), and private IP ranges
 * - Uses cooldown tracking on 401/402/403/429 so credits are never burned in a loop
 * - Caches responses briefly per URL and mode (default 30 min)
 */

import net from 'node:net';
import { TOP_PLATFORMS } from '../platforms.js';

const ZENROWS_ENDPOINT = 'https://api.zenrows.com/v1/';
const DEFAULT_CACHE_TTL_MS = 30 * 60 * 1000;
const COOLDOWN_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;

const EXTRA_ALLOWED_DOMAINS = [
  'zeptonow.com',
  'zepto.com',
  'blinkit.com',
  'swiggy.com'
];

const ALLOWED_DOMAINS = Array.from(new Set([
  ...TOP_PLATFORMS.map(p => String(p.domain || '').toLowerCase().replace(/^www\./, '')).filter(Boolean),
  ...EXTRA_ALLOWED_DOMAINS
]));

const _cache = new Map();
let cooldownUntil = 0;
let cooldownReason = null;

export function hasZenRowsApiKey() {
  const key = String(process.env.ZENROWS_API_KEY || '').trim();
  return Boolean(key && key !== 'put_your_api_key_here');
}

function isDefaultPremiumProxyEnabled() {
  return String(process.env.ZENROWS_PREMIUM_PROXY || '').trim().toLowerCase() === 'true';
}

export function resetZenRowsCooldownForTests() {
  cooldownUntil = 0;
  cooldownReason = null;
  _cache.clear();
}

export function getZenRowsStatus() {
  const configured = hasZenRowsApiKey();
  const now = Date.now();
  const cooling = now < cooldownUntil;
  return {
    configured,
    premiumProxyDefault: isDefaultPremiumProxyEnabled(),
    cooldownActive: cooling,
    cooldownReason: cooling ? cooldownReason : null,
    cooldownRemainingMinutes: cooling ? Math.ceil((cooldownUntil - now) / 60000) : 0
  };
}

function isPrivateOrBlockedHost(hostname = '') {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (ipVersion === 6) {
    if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return false;
}

/**
 * Validates that a target URL is safe to forward to ZenRows:
 * - https: or http: only
 * - no username/password credentials
 * - not localhost, private IP, or cloud metadata address
 * - hostname strictly matches or is a subdomain of an approved Indian store
 */
export function validateZenRowsTargetUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return { valid: false, reason: 'empty_url' };
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: 'invalid_url' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'invalid_scheme' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'embedded_credentials' };
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (isPrivateOrBlockedHost(host)) {
    return { valid: false, reason: 'blocked_host' };
  }
  const isAllowed = ALLOWED_DOMAINS.some(d => host === d || host.endsWith(`.${d}`));
  if (!isAllowed) {
    return { valid: false, reason: 'domain_not_allowlisted' };
  }
  return { valid: true, url: parsed.toString(), host };
}

/**
 * Fetches HTML for a single allowlisted URL through ZenRows.
 * Returns null gracefully if unconfigured, cooling down, rejected, or failed.
 */
export async function fetchVerifiedHtml(
  targetUrl,
  { render = false, premiumProxy = isDefaultPremiumProxyEnabled(), timeoutMs = 15000 } = {}
) {
  if (!hasZenRowsApiKey() || Date.now() < cooldownUntil) return null;

  const check = validateZenRowsTargetUrl(targetUrl);
  if (!check.valid) return null;

  const usePremium = Boolean(premiumProxy);
  const cacheKey = `${render ? 'r' : 's'}:${usePremium ? 'p' : 'd'}::${check.url}`;
  const cached = _cache.get(cacheKey);
  if (cached && (Date.now() - cached.time) < DEFAULT_CACHE_TTL_MS) {
    return cached.html;
  }

  try {
    const apiUrl = new URL(ZENROWS_ENDPOINT);
    apiUrl.searchParams.set('apikey', String(process.env.ZENROWS_API_KEY).trim());
    apiUrl.searchParams.set('url', check.url);
    if (render) apiUrl.searchParams.set('js_render', 'true');
    if (usePremium) {
      apiUrl.searchParams.set('premium_proxy', 'true');
      apiUrl.searchParams.set('proxy_country', 'in');
    }

    const res = await fetch(apiUrl, { signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
      cooldownUntil = Date.now() + COOLDOWN_MS;
      cooldownReason = `http_${res.status}`;
      console.info(`[zenrows] HTTP ${res.status} — pausing ZenRows for 30m.`);
      return null;
    }
    if (!res.ok) return null;

    const html = await res.text();
    if (_cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = _cache.keys().next().value;
      if (oldest !== undefined) _cache.delete(oldest);
    }
    _cache.set(cacheKey, { html, time: Date.now() });
    return html;
  } catch {
    return null;
  }
}

/**
 * Extracts real JSON-LD Product price offers from ZenRows HTML for a single
 * quick-commerce store URL. Never invents or cross-attributes prices.
 */
export async function fetchQuickCommerceViaZenRows(store, query, parsePriceFn) {
  if (!hasZenRowsApiKey() || Date.now() < cooldownUntil || !store) return [];
  const targetUrl = store.searchUrl(query);
  const html = await fetchVerifiedHtml(targetUrl, { render: true, timeoutMs: 18000 });
  if (!html) return [];

  const out = [];
  const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    try {
      const json = JSON.parse(match[1]);
      const nodes = [];
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach(walk); return; }
        if (node['@type'] === 'Product' || node.offers) nodes.push(node);
        if (Array.isArray(node['@graph'])) node['@graph'].forEach(walk);
        if (Array.isArray(node.itemListElement)) node.itemListElement.forEach(el => walk(el?.item || el));
      };
      walk(json);
      for (const p of nodes) {
        const name = String(p.name || '').trim();
        const offerObj = Array.isArray(p.offers) ? p.offers[0] : p.offers;
        const price = typeof parsePriceFn === 'function'
          ? parsePriceFn(offerObj?.price ?? offerObj?.lowPrice)
          : Number(offerObj?.price ?? offerObj?.lowPrice);
        if (!name || !Number.isFinite(price) || price <= 0) continue;
        const rawUrl = offerObj?.url || p.url || targetUrl;
        const buyUrl = /^https?:\/\//i.test(String(rawUrl)) ? String(rawUrl) : targetUrl;
        const rawImg = Array.isArray(p.image) ? p.image[0] : p.image;
        out.push({
          storeId: store.id,
          name,
          price,
          mrp: null,
          unit: '',
          image: (typeof rawImg === 'string' && /^https:\/\//i.test(rawImg)) ? rawImg : null,
          buyUrl,
          updatedAt: new Date().toISOString()
        });
      }
    } catch {}
  }
  return out.slice(0, 12);
}
