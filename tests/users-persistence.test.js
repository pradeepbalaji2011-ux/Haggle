import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  setUsersFileForTests,
  setUsersRemoteConfigForTests,
  getAllUsers,
  saveAllUsers,
  createNewUser,
  addWishlistItem,
  removeWishlistItem,
  setPriceAlert,
  removePriceAlert,
  hydrateUsersFromRemote,
  flushUsersRemotePush,
  getUsersPersistenceStatus
} from '../server/users.js';

function createTempUsersPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-users-test-'));
  return { dir, file: path.join(dir, 'users.json') };
}

function createFakeRedis() {
  const store = new Map();
  const fetchFn = async (_url, opts) => {
    const cmd = JSON.parse(opts.body);
    if (cmd[0] === 'GET') {
      const val = store.has(cmd[1]) ? store.get(cmd[1]) : null;
      return { ok: true, status: 200, json: async () => ({ result: val }) };
    }
    if (cmd[0] === 'SET') {
      store.set(cmd[1], cmd[2]);
      return { ok: true, status: 200, json: async () => ({ result: 'OK' }) };
    }
    return { ok: false, status: 400, json: async () => ({ error: 'bad cmd' }) };
  };
  return { store, fetchFn };
}

test('Users persistence: hydrates accounts, wishlists, alerts, and cooldowns across cold restart', async () => {
  const tmp1 = createTempUsersPath();
  const tmp2 = createTempUsersPath();
  const redis = createFakeRedis();

  try {
    // Instance 1: user signs up, saves wishlist, sets alert
    setUsersFileForTests(tmp1.file);
    setUsersRemoteConfigForTests({
      url: 'https://example-upstash.test',
      token: 'test-token-123456',
      key: 'haggle:users:test',
      fetchFn: redis.fetchFn
    });

    const user = await createNewUser({
      name: 'Priya',
      email: 'priya@example.com',
      passwordHash: 'scrypt:fakehash1'
    });
    await addWishlistItem(user.id, {
      id: 'prod-1',
      name: 'Samsung Galaxy F07 64GB',
      price: 11999,
      store: 'Flipkart',
      buyUrl: 'https://www.flipkart.com/samsung-galaxy-f07/p/1'
    });
    await setPriceAlert(user.id, {
      productId: 'prod-1',
      name: 'Samsung Galaxy F07 64GB',
      currentPrice: 11999,
      targetPrice: 10999,
      store: 'Flipkart',
      buyUrl: 'https://www.flipkart.com/samsung-galaxy-f07/p/1'
    });

    // Stamp alert cooldown
    const usersNow = getAllUsers();
    usersNow[0].priceAlerts[0].lastNotifiedAt = '2026-12-25T05:00:00.000Z';
    usersNow[0].priceAlerts[0].lastNotifiedPrice = 10999;
    usersNow[0].updatedAt = '2026-12-25T05:00:00.000Z';
    saveAllUsers(usersNow);
    await flushUsersRemotePush();

    assert.ok(redis.store.has('haggle:users:test'));
    const status = getUsersPersistenceStatus();
    assert.equal(status.mode, 'remote-redis');
    assert.equal(status.remoteConfigured, true);
    assert.equal(status.encryptedAtRest, false);
    assert.ok(status.remoteLastSyncedAt);

    // Instance 2: fresh empty disk simulating Render restart
    setUsersFileForTests(tmp2.file);
    setUsersRemoteConfigForTests({
      url: 'https://example-upstash.test',
      token: 'test-token-123456',
      key: 'haggle:users:test',
      fetchFn: redis.fetchFn
    });

    const hydrated = await hydrateUsersFromRemote();
    assert.equal(hydrated.ok, true);
    assert.equal(hydrated.added, 1);

    const restored = getAllUsers();
    assert.equal(restored.length, 1);
    assert.equal(restored[0].email, 'priya@example.com');
    assert.equal(restored[0].wishlist.length, 1);
    assert.equal(restored[0].wishlist[0].name, 'Samsung Galaxy F07 64GB');
    assert.equal(restored[0].priceAlerts.length, 1);
    assert.equal(restored[0].priceAlerts[0].targetPrice, 10999);
    assert.equal(restored[0].priceAlerts[0].lastNotifiedAt, '2026-12-25T05:00:00.000Z');
  } finally {
    setUsersRemoteConfigForTests(null);
    setUsersFileForTests(null);
    fs.rmSync(tmp1.dir, { recursive: true, force: true });
    fs.rmSync(tmp2.dir, { recursive: true, force: true });
  }
});

test('Users persistence: wishlist/alert removals win over stale remote snapshots (no resurrection)', async () => {
  const tmp = createTempUsersPath();
  const redis = createFakeRedis();

  try {
    setUsersFileForTests(tmp.file);
    setUsersRemoteConfigForTests({
      url: 'https://example-upstash.test',
      token: 'test-token-123456',
      key: 'haggle:users:deltest',
      fetchFn: redis.fetchFn
    });

    const staleRemoteUser = [{
      id: 'u_stale',
      name: 'Arjun',
      email: 'arjun@example.com',
      passwordHash: 'scrypt:oldhash',
      tokenVersion: 1,
      wishlist: [{ id: 'old-item', productId: 'old-item', name: 'Old Shoe', price: 2999, store: 'Myntra', buyUrl: 'javascript:alert(1)' }],
      priceAlerts: [{ id: 'old-alert', productId: 'old-alert', name: 'Old Shoe', targetPrice: 1999, store: 'Myntra', buyUrl: 'https://www.myntra.com/shoe' }],
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z'
    }];
    redis.store.set('haggle:users:deltest', JSON.stringify(staleRemoteUser));

    await hydrateUsersFromRemote();
    // Unsafe javascript: URL must be stripped on hydrate
    assert.equal(getAllUsers()[0].wishlist[0].buyUrl, '');

    // Now delete wishlist item and alert locally (bumps updatedAt)
    await removeWishlistItem('u_stale', 'old-item');
    await removePriceAlert('u_stale', 'old-alert');
    // Put stale snapshot back into redis to simulate race, then re-hydrate
    redis.store.set('haggle:users:deltest', JSON.stringify(staleRemoteUser));

    await hydrateUsersFromRemote();
    assert.equal(getAllUsers()[0].wishlist.length, 0);
    assert.equal(getAllUsers()[0].priceAlerts.length, 0);
    // And remote got overwritten with the newer deletion snapshot
    const remoteNow = JSON.parse(redis.store.get('haggle:users:deltest'));
    assert.equal(remoteNow[0].wishlist.length, 0);
    assert.equal(remoteNow[0].priceAlerts.length, 0);
  } finally {
    setUsersRemoteConfigForTests(null);
    setUsersFileForTests(null);
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
});

test('Users persistence: supports optional AES-256-GCM encryption at rest and rejects insecure HTTP URLs', async () => {
  const tmp1 = createTempUsersPath();
  const tmp2 = createTempUsersPath();
  const redis = createFakeRedis();

  try {
    // Rejects insecure http:// Redis endpoint
    setUsersFileForTests(tmp1.file);
    setUsersRemoteConfigForTests({
      url: 'http://insecure.test',
      token: 'test-token-123456',
      key: 'haggle:users:enc',
      fetchFn: redis.fetchFn
    });
    assert.equal(getUsersPersistenceStatus().remoteConfigured, false);

    // Encrypted remote sync
    setUsersRemoteConfigForTests({
      url: 'https://example-upstash.test',
      token: 'test-token-123456',
      key: 'haggle:users:enc',
      encryptionKey: 'super-strong-encryption-passphrase-32',
      fetchFn: redis.fetchFn
    });

    await createNewUser({ name: 'Kavya', email: 'kavya@example.com', passwordHash: 'scrypt:secretHash' });
    await flushUsersRemotePush();

    const rawStored = redis.store.get('haggle:users:enc');
    assert.ok(rawStored);
    assert.equal(rawStored.includes('kavya@example.com'), false, 'Email must not appear in plaintext when encrypted');
    assert.equal(JSON.parse(rawStored).alg, 'aes-256-gcm');

    // Hydrate fails safely without encryption key
    setUsersFileForTests(tmp2.file);
    setUsersRemoteConfigForTests({
      url: 'https://example-upstash.test',
      token: 'test-token-123456',
      key: 'haggle:users:enc',
      encryptionKey: '',
      fetchFn: redis.fetchFn
    });
    const noKeyRes = await hydrateUsersFromRemote();
    assert.equal(noKeyRes.ok, false);
    assert.equal(getAllUsers().length, 0);

    // Hydrate succeeds with matching encryption key
    setUsersRemoteConfigForTests({
      url: 'https://example-upstash.test',
      token: 'test-token-123456',
      key: 'haggle:users:enc',
      encryptionKey: 'super-strong-encryption-passphrase-32',
      fetchFn: redis.fetchFn
    });
    const okRes = await hydrateUsersFromRemote();
    assert.equal(okRes.ok, true);
    assert.equal(getAllUsers()[0].email, 'kavya@example.com');
  } finally {
    setUsersRemoteConfigForTests(null);
    setUsersFileForTests(null);
    fs.rmSync(tmp1.dir, { recursive: true, force: true });
    fs.rmSync(tmp2.dir, { recursive: true, force: true });
  }
});

test('Users persistence: strips quotes around Upstash env vars and never overwrites un-hydrated Redis on transient failure', async () => {
  const tmp = createTempUsersPath();
  const redis = createFakeRedis();
  let simulateOutage = true;

  const existingUser = {
    id: 'u_existing_1',
    name: 'Pradeep',
    email: 'existing@example.com',
    passwordHash: '$2a$10$7EqJtq98hPqEX7fNZaFWoOhiMbxC2/gIer3i2.f4Lh5gQ.Pquf6uG',
    tokenVersion: 0,
    wishlist: [],
    priceAlerts: [],
    createdAt: '2026-12-27T10:00:00.000Z',
    updatedAt: '2026-12-27T10:00:00.000Z'
  };
  redis.store.set('haggle:users:guard', JSON.stringify([existingUser]));

  const flakyFetch = async (url, opts) => {
    assert.equal(url, 'https://example-upstash.test');
    assert.equal(opts.headers.Authorization, 'Bearer quoted-token-999');
    if (simulateOutage) {
      return { ok: false, status: 503, json: async () => ({ error: 'temporary outage' }) };
    }
    return redis.fetchFn(url, opts);
  };

  try {
    setUsersFileForTests(tmp.file);
    setUsersRemoteConfigForTests({
      url: '  "https://example-upstash.test/"  ',
      token: '  "quoted-token-999"  ',
      key: 'haggle:users:guard',
      fetchFn: flakyFetch
    });

    // Startup hydration fails during transient outage
    const hydFail = await hydrateUsersFromRemote();
    assert.equal(hydFail.ok, false);
    assert.equal(getAllUsers().length, 0);

    // Local signup during outage MUST NOT overwrite existing remote user in Redis
    await createNewUser({ name: 'NewUser', email: 'new@example.com', passwordHash: 'hash2' });
    await flushUsersRemotePush();
    const stillInRedis = JSON.parse(redis.store.get('haggle:users:guard'));
    assert.equal(stillInRedis.length, 1);
    assert.equal(stillInRedis[0].email, 'existing@example.com');

    // Once Redis recovers, next push hydrates & merges BOTH users safely
    simulateOutage = false;
    await flushUsersRemotePush(); // flush queue check
    const hydOk = await hydrateUsersFromRemote();
    assert.equal(hydOk.ok, true);
    const mergedInRedis = JSON.parse(redis.store.get('haggle:users:guard'));
    assert.equal(mergedInRedis.length, 2);
    assert.ok(mergedInRedis.some(u => u.email === 'existing@example.com'));
    assert.ok(mergedInRedis.some(u => u.email === 'new@example.com'));
  } finally {
    setUsersRemoteConfigForTests(null);
    setUsersFileForTests(null);
    fs.rmSync(tmp.dir, { recursive: true, force: true });
  }
});

