import test from 'node:test';
import assert from 'node:assert/strict';
import { getAllUsers, saveAllUsers } from '../server/users.js';
import {
  recordPrices,
  getPriceHistory,
  hydratePriceHistoryFromRemote,
  setPriceHistoryRemoteForTests
} from '../server/db.js';
import {
  checkObservedPricesAgainstAlerts,
  computeBiggestDrops
} from '../server/chatbot/scheduler.js';

function withTempAlertUser(alerts, fn) {
  const originalUsers = JSON.parse(JSON.stringify(getAllUsers() || []));
  const testUserId = `ext-alert-test-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const testUser = {
    id: testUserId,
    name: 'Alert Tester',
    email: 'alert-tester@example.com',
    passwordHash: 'unused',
    wishlist: [],
    priceAlerts: alerts
  };
  saveAllUsers([...originalUsers, testUser]);

  return Promise.resolve()
    .then(() => fn(testUserId))
    .finally(() => {
      saveAllUsers(originalUsers);
    });
}

test('Observed extension prices trigger alert emails, block wrong variants, and re-alert on strictly lower drop', async () => {
  await withTempAlertUser([
    {
      id: 'ext-iphone-16',
      productId: 'ext-iphone-16',
      name: 'Apple iPhone 16 128GB Black',
      targetPrice: 70000,
      store: 'Tata CLiQ',
      buyUrl: 'https://www.tatacliq.com/apple-iphone-16-128gb/p-mp99999'
    }
  ], async () => {
    const sent = [];
    const mockSend = async (to, subject, html) => {
      sent.push({ to, subject, html });
      return true;
    };

    // Wrong variant (Pro Max) MUST NOT trigger alert even though price is below target
    const r0 = await checkObservedPricesAgainstAlerts([
      {
        name: 'Apple iPhone 16 Pro Max 128GB Black',
        price: 65000,
        store: 'Myntra',
        buyUrl: 'https://www.myntra.com/wrong-variant/123'
      }
    ], mockSend);
    assert.equal(r0.sentCount, 0);
    assert.equal(r0.matchedAlerts, 0);

    // Matching Tata CLiQ listing <= targetPrice triggers immediately
    const r1 = await checkObservedPricesAgainstAlerts([
      {
        name: 'Apple iPhone 16 (128GB, Black)',
        price: 68999,
        store: 'Tata CLiQ',
        buyUrl: 'https://www.tatacliq.com/apple-iphone-16-128gb/p-mp99999?utm_source=ext'
      }
    ], mockSend);
    assert.equal(r1.sentCount, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'alert-tester@example.com');
    assert.match(sent[0].subject, /68,999/);

    // Same price within 24h cooldown MUST NOT spam again
    const r2 = await checkObservedPricesAgainstAlerts([
      {
        name: 'Apple iPhone 16 128GB Black',
        price: 68999,
        store: 'Tata CLiQ',
        buyUrl: 'https://www.tatacliq.com/apple-iphone-16-128gb/p-mp99999'
      }
    ], mockSend);
    assert.equal(r2.sentCount, 0);
    assert.equal(sent.length, 1);

    // Strictly lower drop bypasses cooldown immediately
    const r3 = await checkObservedPricesAgainstAlerts([
      {
        name: 'Apple iPhone 16 128GB Black',
        price: 66499,
        store: 'Myntra',
        buyUrl: 'https://www.myntra.com/apple-iphone-16-128gb/p-123'
      }
    ], mockSend);
    assert.equal(r3.sentCount, 1);
    assert.equal(sent.length, 2);
    assert.match(sent[1].subject, /66,499/);
  });
});

test('computeBiggestDrops groups normalized keys across title variations and drops >75% bogus spikes', () => {
  const drops = computeBiggestDrops([
    {
      name: 'Sony WH-1000XM5 Wireless Headphones',
      product_key: 'sony wh 1000xm5 wireless headphones',
      store: 'Amazon India',
      price: 30000,
      recorded_at: '2026-12-20T00:00:00.000Z'
    },
    {
      name: 'Sony WH-1000XM5 Wireless Headphones (Sale)',
      product_key: 'sony wh 1000xm5 wireless headphones',
      store: 'Amazon India',
      price: 24000,
      recorded_at: '2026-12-24T00:00:00.000Z'
    },
    {
      name: 'Bogus Accessory Mismatch',
      product_key: 'bogus mismatch item',
      store: 'Flipkart',
      price: 50000,
      recorded_at: '2026-12-20T00:00:00.000Z'
    },
    {
      name: 'Bogus Accessory Mismatch',
      product_key: 'bogus mismatch item',
      store: 'Flipkart',
      price: 500,
      recorded_at: '2026-12-24T00:00:00.000Z'
    }
  ]);

  assert.equal(drops.length, 1);
  assert.equal(drops[0].oldPrice, 30000);
  assert.equal(drops[0].price, 24000);
  assert.equal(drops[0].dropPercent, 20);
});

test('recordPrices preserves product_id, platform_id, and safe buy_url while stripping javascript: links', async () => {
  const tag = `EXTTEST${Date.now()}`;
  const added = await recordPrices([
    {
      id: `${tag}-id`,
      platformId: 'tatacliq',
      name: `${tag} Running Shoe`,
      store: 'Tata CLiQ',
      price: 3499,
      buyUrl: 'https://www.tatacliq.com/running-shoe/p-mp12345'
    },
    {
      id: `${tag}-bad`,
      platformId: 'myntra',
      name: `${tag} Bad Url Shoe`,
      store: 'Myntra',
      price: 1999,
      buyUrl: 'javascript:alert(1)'
    }
  ]);
  assert.equal(added, 2);

  const histGood = await getPriceHistory(`${tag}-id`, 5);
  assert.equal(histGood.length, 1);
  assert.equal(histGood[0].platform_id, 'tatacliq');
  assert.equal(histGood[0].buy_url, 'https://www.tatacliq.com/running-shoe/p-mp12345');

  const histBad = await getPriceHistory(`${tag}-bad`, 5);
  assert.equal(histBad.length, 1);
  assert.equal(histBad[0].buy_url, null);
});

test('hydratePriceHistoryFromRemote merges valid remote points and rejects insecure HTTP URLs', async () => {
  try {
    setPriceHistoryRemoteForTests({
      url: 'http://insecure.example.com',
      token: 'mock-token-123456',
      fetchFn: async () => { throw new Error('must not be called'); }
    });
    const resInsecure = await hydratePriceHistoryFromRemote();
    assert.equal(resInsecure.configured, false);

    const uniqueName = `RemoteHistoryItem-${Date.now()}`;
    setPriceHistoryRemoteForTests({
      url: 'https://mock-upstash.example.com',
      token: 'mock-token-123456',
      key: 'haggle:test:price_history',
      fetchFn: async () => ({
        ok: true,
        json: async () => ({
          result: JSON.stringify([
            {
              product_id: uniqueName,
              platform_id: 'myntra',
              name: uniqueName,
              store: 'Myntra',
              price: 2199,
              buy_url: 'https://www.myntra.com/test/p/1',
              recorded_at: '2026-12-23T10:00:00.000Z'
            }
          ])
        })
      })
    });
    const resOk = await hydratePriceHistoryFromRemote();
    assert.equal(resOk.ok, true);
    assert.equal(resOk.added, 1);
  } finally {
    setPriceHistoryRemoteForTests(null);
  }
});

test('A cheaper retailer is not a historical price drop', () => {
  const item = { name: 'Samsung Galaxy S25 Navy', product_key: 'galaxy s25' };
  const first = { ...item, store: 'Amazon', price: 60000, recorded_at: '2026-10-01' };
  const last = { ...item, store: 'Flipkart', price: 50000, recorded_at: '2026-10-03' };
  assert.deepEqual(computeBiggestDrops([first, last]), []);
  assert.deepEqual(computeBiggestDrops([first, { ...last, store: 'Amazon', name: 'Samsung Galaxy S25 Mint' }]), []);
});
