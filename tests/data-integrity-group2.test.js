/**
 * tests/data-integrity-group2.test.js
 * Verifies Group 2 data integrity requirements:
 * - normalizeProductKey distinguishes models correctly
 * - getFormattedPriceHistory returns correct shape
 * - fallback-catalog.js is deleted
 * - platform count is 12
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

describe('Group 2 - Data Integrity Tests', () => {
  it('normalizeProductKey: "iPhone 16" does NOT match "iPhone 16 Pro"', async () => {
    const { normalizeProductKey } = await import('../server/db.js');
    const key16 = normalizeProductKey('Apple iPhone 16 128GB Black');
    const key16pro = normalizeProductKey('Apple iPhone 16 Pro 256GB Titanium');
    // "pro" should appear in key16pro but not key16
    assert.ok(key16pro.includes('pro'), `Expected "pro" in "${key16pro}"`);
    assert.ok(!key16.includes('pro'), `Did not expect "pro" in "${key16}"`);
  });

  it('normalizeProductKey: strips store names', async () => {
    const { normalizeProductKey } = await import('../server/db.js');
    const key = normalizeProductKey('Amazon iPhone 16 Flipkart deal');
    assert.ok(!key.includes('amazon'), `Should strip "amazon" from key: "${key}"`);
    assert.ok(!key.includes('flipkart'), `Should strip "flipkart" from key: "${key}"`);
    assert.ok(key.includes('iphone'), `Should keep "iphone" in key: "${key}"`);
  });

  it('getFormattedPriceHistory returns correct shape', async () => {
    const { getFormattedPriceHistory } = await import('../server/db.js');
    const result = await getFormattedPriceHistory('test product query');
    assert.ok(typeof result.hasData === 'boolean', 'hasData must be boolean');
    assert.ok(Array.isArray(result.allPoints), 'allPoints must be an array');
    // trackingSince is string or null
    assert.ok(result.trackingSince === null || typeof result.trackingSince === 'string',
      'trackingSince must be string or null');
  });

  it('fallback-catalog.js is deleted', () => {
    const fcPath = path.join(ROOT, 'server', 'fallback-catalog.js');
    assert.ok(!existsSync(fcPath), 'server/fallback-catalog.js should be deleted');
  });

  it('Platform count is exactly 19', async () => {
    const { TOP_PLATFORMS, TOTAL_PLATFORMS } = await import('../server/platforms.js');
    assert.strictEqual(TOP_PLATFORMS.length, 19, `Expected 19 platforms, got ${TOP_PLATFORMS.length}`);
    assert.strictEqual(TOTAL_PLATFORMS, 19);
  });

  it('products.js does not import fallback-catalog.js', async () => {
    const { readFileSync } = await import('node:fs');
    const productsJs = readFileSync(path.join(ROOT, 'server', 'routes', 'products.js'), 'utf8');
    assert.ok(!productsJs.includes('fallback-catalog'), 'products.js must not reference fallback-catalog');
  });

  it('catalog-lookup.js does not import fallback-catalog.js', async () => {
    const { readFileSync } = await import('node:fs');
    const lookupJs = readFileSync(path.join(ROOT, 'server', 'chatbot', 'catalog-lookup.js'), 'utf8');
    assert.ok(!lookupJs.includes('fallback-catalog'), 'catalog-lookup.js must not reference fallback-catalog');
  });

  it('getFormattedPriceHistory isolates "Apple iPhone 16" from "Apple iPhone 16 Pro Max"', async () => {
    const { recordPrices, getFormattedPriceHistory } = await import('../server/db.js');
    const tag = `AuditTest${Date.now()}`;
    await recordPrices([
      { productId: `p1_${tag}`, name: `${tag} iPhone 16`, store: 'Amazon India', price: 79900 },
      { productId: `p2_${tag}`, name: `${tag} iPhone 16 Pro Max`, store: 'Flipkart', price: 144900 }
    ]);
    const hist16 = await getFormattedPriceHistory(`${tag} iPhone 16`);
    assert.ok(hist16.allPoints.some(pt => pt.price === 79900), 'Should include base iPhone 16 price');
    assert.ok(!hist16.allPoints.some(pt => pt.price === 144900), 'Must NOT include iPhone 16 Pro Max price');
  });

  it('nlu.js STORE_PATTERNS does not include removed lenskart store', async () => {
    const { readFileSync } = await import('node:fs');
    const nluSrc = readFileSync(path.join(ROOT, 'server', 'chatbot', 'nlu.js'), 'utf8');
    assert.ok(!nluSrc.includes("'lenskart'"), 'nlu.js must not reference removed lenskart');
  });

  it('checkAndSendPriceAlerts triggers email when live price <= targetPrice', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const { createNewUser, setPriceAlert, setUsersFileForTests } = await import('../server/users.js');
    const { checkAndSendPriceAlerts } = await import('../server/chatbot/scheduler.js');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-g2-alert-'));
    setUsersFileForTests(path.join(tmpDir, 'users.json'));
    try {
      const uniqueName = `AuditAlertPhone_${Date.now()}`;
      const user = await createNewUser({
        name: 'Alert Tester',
        email: `alert_${Date.now()}@example.com`,
        passwordHash: 'hash'
      });
      await setPriceAlert(user.id, { productId: `a_${Date.now()}`, name: uniqueName, targetPrice: 50000 });

      const sentEmails = [];
      const mockFetch = async (q) => q === uniqueName
        ? { products: [{ name: uniqueName, price: 48000, store: 'Flipkart', buyUrl: 'https://www.flipkart.com/p/1' }] }
        : { products: [] };
      const mockSend = async (to, subject, html) => {
        sentEmails.push({ to, subject, html });
        return true;
      };

      const count1 = await checkAndSendPriceAlerts(mockFetch, mockSend, Infinity);
      assert.ok(count1 >= 1, 'Should send at least 1 price drop alert');
      assert.ok(sentEmails.some(m => m.to === user.email && m.subject.includes(uniqueName)));

      // Second run immediately after should respect 24h cooldown and not resend
      const count2 = await checkAndSendPriceAlerts(mockFetch, mockSend, Infinity);
      assert.strictEqual(count2, 0, 'Cooldown should prevent duplicate alert email');
    } finally {
      setUsersFileForTests(null);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
