import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const EXT_DIR = path.resolve('extension');
const REQUIRED_DOMAINS = [
  'amazon.in', 'flipkart.com', 'myntra.com', 'ajio.com',
  'tatacliq.com', 'jiomart.com', 'nykaa.com', 'meesho.com',
  'shopsy.in', 'snapdeal.com', 'firstcry.com', 'indiamart.com'
];
const QUICK_COMMERCE_DOMAINS = [
  'zeptonow.com', 'zepto.com', 'blinkit.com', 'swiggy.com'
];

test('Extension: manifest.json is valid Manifest V3 covering all 12 Indian retailers + quick-commerce stores', () => {
  const manifestPath = path.join(EXT_DIR, 'manifest.json');
  assert.ok(existsSync(manifestPath), 'extension/manifest.json must exist');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.background?.service_worker, 'background.js');
  assert.equal(manifest.action?.default_popup, 'popup.html');

  for (const size of ['16', '48', '128']) {
    const iconRel = manifest.icons?.[size];
    assert.ok(iconRel, `Missing icon size ${size}`);
    assert.ok(existsSync(path.join(EXT_DIR, iconRel)), `Icon file missing: ${iconRel}`);
  }

  const hosts = manifest.host_permissions || [];
  const matches = manifest.content_scripts?.[0]?.matches || [];
  for (const domain of [...REQUIRED_DOMAINS, ...QUICK_COMMERCE_DOMAINS]) {
    assert.ok(hosts.some(h => h.includes(domain)), `host_permissions missing ${domain}`);
    assert.ok(matches.some(m => m.includes(domain)), `content_scripts.matches missing ${domain}`);
  }
});

test('Extension: popup and scripts avoid unsafe innerHTML injection and hardcoded secrets', () => {
  for (const file of ['extractor.js', 'background.js', 'popup.js']) {
    const content = readFileSync(path.join(EXT_DIR, file), 'utf8');
    assert.ok(!content.includes('innerHTML'), `${file} should avoid innerHTML`);
    assert.ok(!content.includes('SERPAPI_KEY'), `${file} must not reference SERPAPI_KEY`);
    assert.ok(!/Bearer\s+[A-Za-z0-9_-]{16,}/.test(content), `${file} must not hardcode Bearer tokens`);
  }
});
