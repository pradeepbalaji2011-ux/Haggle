/**
 * functions/api/[[path]].js — Cloudflare Pages Function API Proxy (Option 2)
 *
 * Proxies /api/* requests from the Cloudflare Pages frontend (*.pages.dev)
 * directly to the Render Express backend (ORIGIN_URL), keeping requests same-origin
 * with zero CORS issues and full SSE streaming support for /api/chat.
 */

const DEFAULT_ORIGIN = 'https://haggle-2mki.onrender.com';

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const originBase = String(env?.ORIGIN_URL || DEFAULT_ORIGIN).replace(/\/+$/, '');
  const targetUrl = `${originBase}${url.pathname}${url.search}`;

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
    outHeaders.set('X-Haggle-Edge', 'cloudflare-pages');
    outHeaders.set('X-Content-Type-Options', 'nosniff');
    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: outHeaders
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: 'Backend service is waking up or temporarily unavailable. Please retry shortly.',
        edge: 'cloudflare-pages'
      }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Haggle-Edge': 'cloudflare-pages'
        }
      }
    );
  }
}
