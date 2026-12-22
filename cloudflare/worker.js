/**
 * cloudflare/worker.js — Haggle Edge Proxy Worker (Option 1)
 *
 * Sits in front of the Render Node.js/Express origin (https://haggle-2mki.onrender.com) to provide:
 * 1. Global edge caching for read-only public API endpoints (/api/featured, /api/products/search, /api/products/detail).
 * 2. Direct uncached streaming passthrough for auth, wishlist, alerts, mutations, and SSE chatbot (/api/chat).
 * 3. Security headers & structured JSON request/error logging for Cloudflare Workers Observability.
 */

const DEFAULT_ORIGIN = 'https://haggle-2mki.onrender.com';

import { kvGetJson, kvPutJson } from './storage.js';

const CACHE_TTL_BY_PATH = [
  { prefix: '/api/featured', ttl: 300 },
  { prefix: '/api/products/featured', ttl: 300 },
  { prefix: '/api/products/search', ttl: 120 },
  { prefix: '/api/products/detail', ttl: 180 },
  { prefix: '/api/img', ttl: 3600 }
];

function getCacheTtl(request, url) {
  if (request.method !== 'GET') return 0;
  // Never cache authenticated requests
  if (request.headers.get('authorization')) return 0;
  for (const rule of CACHE_TTL_BY_PATH) {
    if (url.pathname.startsWith(rule.prefix)) return rule.ttl;
  }
  return 0;
}

function applySecurityHeaders(headers, cacheStatus, colo) {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('X-Haggle-Edge', 'cloudflare-worker');
  if (cacheStatus) headers.set('X-Haggle-Cache', cacheStatus);
  if (colo) headers.set('X-Haggle-Colo', colo);
}

export default {
  async fetch(request, env, ctx) {
    const start = Date.now();
    const url = new URL(request.url);
    const originBase = String(env?.ORIGIN_URL || DEFAULT_ORIGIN).replace(/\/+$/, '');
    const targetUrl = `${originBase}${url.pathname}${url.search}`;
    const colo = request.cf?.colo || '';

    // Edge health / binding status endpoint (no secrets exposed)
    if (url.pathname === '/api/edge/status') {
      const statusHeaders = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
      applySecurityHeaders(statusHeaders, 'BYPASS', colo);
      return new Response(
        JSON.stringify({
          edge: 'cloudflare-worker',
          origin: originBase,
          colo: colo || null,
          kvBound: Boolean(env?.CACHE),
          d1Bound: Boolean(env?.DB)
        }),
        { status: 200, headers: statusHeaders }
      );
    }

    const cacheTtl = getCacheTtl(request, url);
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const cacheKey = cacheTtl > 0 ? new Request(targetUrl, { method: 'GET' }) : null;
    const kvKey = cacheTtl > 0 ? `edge:${url.pathname}${url.search}` : null;

    if (cache && cacheKey) {
      const cached = await cache.match(cacheKey);
      if (cached) {
        const hitHeaders = new Headers(cached.headers);
        applySecurityHeaders(hitHeaders, 'HIT', colo);
        console.log(JSON.stringify({
          event: 'edge_request',
          method: request.method,
          path: url.pathname,
          status: cached.status,
          cache: 'HIT',
          colo,
          ms: Date.now() - start
        }));
        return new Response(cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers: hitHeaders
        });
      }
    }

    // Secondary global KV cache check (when env.CACHE is bound)
    if (kvKey && env?.CACHE && !url.pathname.startsWith('/api/img')) {
      const kvHit = await kvGetJson(env, kvKey);
      if (kvHit && kvHit.body != null) {
        const kvHeaders = new Headers({
          'Content-Type': kvHit.contentType || 'application/json; charset=utf-8'
        });
        applySecurityHeaders(kvHeaders, 'KV-HIT', colo);
        return new Response(kvHit.body, { status: 200, headers: kvHeaders });
      }
    }

    const upstreamHeaders = new Headers(request.headers);
    upstreamHeaders.set('X-Forwarded-Host', url.host);
    upstreamHeaders.set('X-Forwarded-Proto', url.protocol.replace(':', ''));
    upstreamHeaders.delete('host');

    const init = {
      method: request.method,
      headers: upstreamHeaders,
      redirect: 'manual'
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = request.body;
    }

    try {
      const upstreamRes = await fetch(targetUrl, init);
      const outHeaders = new Headers(upstreamRes.headers);
      const isStream = (outHeaders.get('content-type') || '').includes('text/event-stream');

      applySecurityHeaders(outHeaders, cacheTtl > 0 ? 'MISS' : 'BYPASS', colo);

      if (cache && cacheKey && upstreamRes.status === 200 && !isStream) {
        outHeaders.set('Cache-Control', `public, max-age=${cacheTtl}`);
        const responseToCache = new Response(upstreamRes.clone().body, {
          status: upstreamRes.status,
          statusText: upstreamRes.statusText,
          headers: outHeaders
        });
        ctx.waitUntil(cache.put(cacheKey, responseToCache));

        // Populate global KV cache for JSON API responses (when env.CACHE is bound)
        const contentType = outHeaders.get('content-type') || '';
        if (kvKey && env?.CACHE && contentType.includes('application/json')) {
          ctx.waitUntil(
            upstreamRes.clone().text().then(text => kvPutJson(env, kvKey, { contentType, body: text }, cacheTtl))
          );
        }
      }

      console.log(JSON.stringify({
        event: 'edge_request',
        method: request.method,
        path: url.pathname,
        status: upstreamRes.status,
        cache: cacheTtl > 0 ? 'MISS' : 'BYPASS',
        colo,
        ms: Date.now() - start
      }));

      return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: outHeaders
      });
    } catch (err) {
      console.error(JSON.stringify({
        event: 'edge_origin_error',
        method: request.method,
        path: url.pathname,
        colo,
        error: err?.message || String(err),
        ms: Date.now() - start
      }));

      const errHeaders = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
      applySecurityHeaders(errHeaders, 'ERROR', colo);
      return new Response(
        JSON.stringify({
          error: 'Origin server is waking up or temporarily unreachable. Please retry in a few seconds.',
          edge: 'cloudflare-worker'
        }),
        { status: 502, headers: errHeaders }
      );
    }
  }
};
