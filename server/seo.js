/**
 * server/seo.js — Pure SEO helpers for robots.txt, dynamic sitemap.xml, and safe origin resolution.
 *
 * Never hardcodes a fake domain: uses SITE_URL or APP_URL when configured, otherwise safely
 * derives origin from the incoming HTTP request headers.
 */

import { TOP_PLATFORMS } from './platforms.js';

function sanitizeOrigin(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password) {
      return `${parsed.protocol}//${parsed.host}`;
    }
    return null;
  } catch {
    return null;
  }
}

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Resolves a safe public origin URL without trusting arbitrary CRLF/malformed headers.
 */
export function resolveSiteOrigin(req, env = process.env) {
  const fromEnv = sanitizeOrigin(env?.SITE_URL) || sanitizeOrigin(env?.APP_URL);
  if (fromEnv) return fromEnv;

  const rawProto = String(req?.headers?.['x-forwarded-proto'] || req?.protocol || 'https')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = rawProto === 'http' ? 'http' : 'https';

  const rawHost = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || req?.get?.('host') || '')
    .split(',')[0]
    .trim();
  if (/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)) {
    return `${proto}://${rawHost}`;
  }
  return 'http://localhost:3000';
}

export function buildRobotsTxt(origin) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /data/',
    'Disallow: /server/',
    'Disallow: /forgot-password.html',
    '',
    `Sitemap: ${safeOrigin}/sitemap.xml`,
    ''
  ].join('\n');
}

export function buildSitemapXml(origin, platforms = TOP_PLATFORMS, nowIso = new Date().toISOString().slice(0, 10)) {
  const safeOrigin = sanitizeOrigin(origin) || 'http://localhost:3000';
  const lastmod = /^\d{4}-\d{2}-\d{2}$/.test(nowIso) ? nowIso : new Date().toISOString().slice(0, 10);

  const staticEntries = [
    { loc: '/', changefreq: 'daily', priority: '1.0' },
    { loc: '/deals', changefreq: 'hourly', priority: '0.9' },
    { loc: '/extension', changefreq: 'weekly', priority: '0.7' },
    { loc: '/contact', changefreq: 'monthly', priority: '0.4' }
  ];

  const platformEntries = (Array.isArray(platforms) ? platforms : [])
    .filter(p => p && typeof p.id === 'string' && /^[a-z0-9-]+$/i.test(p.id))
    .map(p => ({
      loc: `/platform/${encodeURIComponent(p.id)}`,
      changefreq: 'daily',
      priority: '0.8'
    }));

  const urls = [...staticEntries, ...platformEntries]
    .map(entry => [
      '  <url>',
      `    <loc>${escapeXml(`${safeOrigin}${entry.loc}`)}</loc>`,
      `    <lastmod>${escapeXml(lastmod)}</lastmod>`,
      `    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`,
      `    <priority>${escapeXml(entry.priority)}</priority>`,
      '  </url>'
    ].join('\n'))
    .join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urls,
    '</urlset>',
    ''
  ].join('\n');
}
