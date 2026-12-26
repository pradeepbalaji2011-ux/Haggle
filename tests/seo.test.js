import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveSiteOrigin, buildRobotsTxt, buildSitemapXml } from '../server/seo.js';

test('resolveSiteOrigin prefers SITE_URL / APP_URL and blocks malformed hosts', () => {
  assert.equal(
    resolveSiteOrigin({ headers: { host: 'evil.example\r\nX-Injected: 1' } }, { SITE_URL: 'https://haggle.in/' }),
    'https://haggle.in'
  );
  assert.equal(
    resolveSiteOrigin({ headers: { 'x-forwarded-proto': 'https', host: 'haggle-2mki.onrender.com' } }, {}),
    'https://haggle-2mki.onrender.com'
  );
  assert.equal(
    resolveSiteOrigin({ headers: { host: 'bad host/path' } }, {}),
    'http://localhost:3000'
  );
});

test('buildRobotsTxt disallows private routes and links sitemap', () => {
  const txt = buildRobotsTxt('https://haggle.in');
  assert.match(txt, /User-agent:\s*\*/);
  assert.match(txt, /Disallow:\s*\/api\//);
  assert.match(txt, /Disallow:\s*\/data\//);
  assert.match(txt, /Disallow:\s*\/forgot-password\.html/);
  assert.match(txt, /Sitemap:\s*https:\/\/haggle\.in\/sitemap\.xml/);
});

test('buildSitemapXml emits valid XML containing core public routes and platforms only', () => {
  const xml = buildSitemapXml('https://haggle.in', [
    { id: 'amazon' },
    { id: 'flipkart' },
    { id: 'bad/path' }
  ], '2026-12-26');
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/deals<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/extension<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/platform\/amazon<\/loc>/);
  assert.match(xml, /<loc>https:\/\/haggle\.in\/platform\/flipkart<\/loc>/);
  assert.ok(!xml.includes('bad/path'));
  assert.ok(!xml.includes('/api/'));
  assert.ok(!xml.includes('forgot-password'));
});
