/**
 * tests/google-auth.test.js — Google OAuth (GIS ID Token) verification & persistence tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import bcrypt from 'bcryptjs';
import authRouter, {
  handleMeEndpoint,
  setGoogleClientIdForTests,
  setGoogleTokenVerifierForTests
} from '../server/auth.js';
import {
  setUsersFileForTests,
  setUsersRemoteConfigForTests,
  createNewUser,
  addWishlistItem,
  setPriceAlert,
  getWishlist,
  getPriceAlerts,
  getUserByEmail
} from '../server/users.js';

function createTempUsersEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-google-auth-'));
  const file = path.join(dir, 'users.json');
  fs.writeFileSync(file, '[]', 'utf8');
  setUsersFileForTests(file);
  setUsersRemoteConfigForTests(null);
  return {
    dir,
    file,
    cleanup() {
      setUsersFileForTests(null);
      setUsersRemoteConfigForTests(null);
      setGoogleClientIdForTests(undefined);
      setGoogleTokenVerifierForTests(null);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.get('/api/me', handleMeEndpoint);
  return app;
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('GET /api/auth/google-config reports disabled honestly when GOOGLE_CLIENT_ID is unset', async () => {
  const env = createTempUsersEnv();
  try {
    setGoogleClientIdForTests('');
    await withServer(createTestApp(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/google-config`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const data = await res.json();
      assert.equal(data.enabled, false);
      assert.equal(data.clientId, null);

      const postRes = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: 'fake.jwt.token' })
      });
      assert.equal(postRes.status, 503);
      const postData = await postRes.json();
      assert.equal(postData.configured, false);
    });
  } finally {
    env.cleanup();
  }
});

test('POST /api/auth/google creates a Google-only account, persists to remote Redis, and blocks password login', async () => {
  const env = createTempUsersEnv();
  const savedPayloads = [];
  try {
    setGoogleClientIdForTests('123456-test.apps.googleusercontent.com');
    setUsersRemoteConfigForTests({
      url: 'https://fake-redis.example.com',
      token: 'secret-token',
      key: 'haggle:users:test',
      fetchFn: async (_url, init) => {
        const cmd = JSON.parse(init.body);
        if (cmd[0] === 'GET') {
          return { ok: true, json: async () => ({ result: null }) };
        }
        if (cmd[0] === 'SET') {
          savedPayloads.push(JSON.parse(cmd[2]));
          return { ok: true, json: async () => ({ result: 'OK' }) };
        }
        throw new Error('Unexpected Redis command');
      }
    });
    setGoogleTokenVerifierForTests(async (cred, clientId) => {
      assert.equal(cred, 'valid-google-token');
      return {
        aud: clientId,
        iss: 'https://accounts.google.com',
        sub: 'google-sub-101',
        email: '  NewShopper@Gmail.com  ',
        email_verified: true,
        name: 'New Shopper',
        picture: 'https://lh3.googleusercontent.com/a/photo-101'
      };
    });

    await withServer(createTestApp(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: 'valid-google-token' })
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.success, true);
      assert.equal(data.isNew, true);
      assert.ok(data.token);
      assert.equal(data.user.email, 'newshopper@gmail.com');
      assert.equal(data.user.authProvider, 'google');
      assert.equal(data.user.avatarUrl, 'https://lh3.googleusercontent.com/a/photo-101');

      // Remote Redis should have received the persisted Google user
      assert.ok(savedPayloads.length >= 1);
      assert.equal(savedPayloads.at(-1)[0].googleSub, 'google-sub-101');

      // /api/me reflects authProvider and avatarUrl
      const meRes = await fetch(`${baseUrl}/api/me`, {
        headers: { Authorization: `Bearer ${data.token}` }
      });
      assert.equal(meRes.status, 200);
      const meData = await meRes.json();
      assert.equal(meData.user.authProvider, 'google');
      assert.equal(meData.user.avatarUrl, 'https://lh3.googleusercontent.com/a/photo-101');

      // Password login must not succeed on a Google-only account
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'newshopper@gmail.com', password: 'Password123' })
      });
      assert.equal(loginRes.status, 401);

      // Password change on a Google-only account returns a helpful 400
      const chgRes = await fetch(`${baseUrl}/api/auth/profile`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${data.token}`
        },
        body: JSON.stringify({ currentPassword: 'old', newPassword: 'Password123', confirmPassword: 'Password123' })
      });
      assert.equal(chgRes.status, 400);
      const chgData = await chgRes.json();
      assert.match(chgData.error, /Google Sign-In/i);
    });
  } finally {
    env.cleanup();
  }
});

test('POST /api/auth/google merges existing email account and preserves wishlist & price alerts', async () => {
  const env = createTempUsersEnv();
  try {
    const hash = await bcrypt.hash('Password123', 10);
    const existing = await createNewUser({
      name: 'Existing Shopper',
      email: 'shopper@example.com',
      passwordHash: hash
    });
    await addWishlistItem(existing.id, {
      id: 'prod-1',
      name: 'Sony Headphones',
      price: 19990,
      store: 'Amazon India',
      buyUrl: 'https://www.amazon.in/dp/B001'
    });
    await setPriceAlert(existing.id, {
      productId: 'prod-1',
      name: 'Sony Headphones',
      currentPrice: 19990,
      targetPrice: 15999,
      store: 'Amazon India',
      buyUrl: 'https://www.amazon.in/dp/B001'
    });

    setGoogleClientIdForTests('123456-test.apps.googleusercontent.com');
    setGoogleTokenVerifierForTests(async (_cred, clientId) => ({
      aud: clientId,
      iss: 'accounts.google.com',
      sub: 'google-sub-202',
      email: 'SHOPPER@example.com',
      email_verified: true,
      name: 'Existing Shopper Google',
      picture: 'http://insecure.example.com/pic.jpg'
    }));

    await withServer(createTestApp(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: 'existing-email-token' })
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.isNew, false);
      assert.equal(data.user.id, existing.id);
      assert.equal(data.user.authProvider, 'google');
      // Non-HTTPS avatar URL must be stripped
      assert.equal(data.user.avatarUrl, '');
      assert.equal(data.wishlist.length, 1);
      assert.equal(data.wishlist[0].id, 'prod-1');

      const storedAlerts = await getPriceAlerts(existing.id);
      assert.equal(storedAlerts.length, 1);
      assert.equal(storedAlerts[0].targetPrice, 15999);

      const storedWishlist = await getWishlist(existing.id);
      assert.equal(storedWishlist.length, 1);

      const saved = await getUserByEmail('shopper@example.com');
      assert.equal(saved.googleSub, 'google-sub-202');
    });
  } finally {
    env.cleanup();
  }
});

test('POST /api/auth/google rejects unverified email, wrong audience, bad issuer, and mismatched googleSub', async () => {
  const env = createTempUsersEnv();
  try {
    setGoogleClientIdForTests('expected-client-id');
    const scenarios = [
      {
        name: 'unverified email',
        payload: {
          aud: 'expected-client-id',
          iss: 'https://accounts.google.com',
          sub: 'sub-1',
          email: 'a@example.com',
          email_verified: false
        }
      },
      {
        name: 'wrong audience',
        payload: {
          aud: 'other-client-id',
          iss: 'https://accounts.google.com',
          sub: 'sub-2',
          email: 'b@example.com',
          email_verified: true
        }
      },
      {
        name: 'bad issuer',
        payload: {
          aud: 'expected-client-id',
          iss: 'https://evil.example.com',
          sub: 'sub-3',
          email: 'c@example.com',
          email_verified: true
        }
      }
    ];

    await withServer(createTestApp(), async (baseUrl) => {
      for (const s of scenarios) {
        setGoogleTokenVerifierForTests(async () => s.payload);
        const res = await fetch(`${baseUrl}/api/auth/google`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: 'bad-token' })
        });
        assert.equal(res.status, 401, `expected 401 for ${s.name}`);
      }

      // First valid sign-in binds sub-ok to owner@example.com
      setGoogleTokenVerifierForTests(async () => ({
        aud: 'expected-client-id',
        iss: 'https://accounts.google.com',
        sub: 'sub-ok',
        email: 'owner@example.com',
        email_verified: true,
        name: 'Owner'
      }));
      const okRes = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: 'good-token' })
      });
      assert.equal(okRes.status, 200);

      // Different Google sub claiming the same email must be rejected with 409
      setGoogleTokenVerifierForTests(async () => ({
        aud: 'expected-client-id',
        iss: 'https://accounts.google.com',
        sub: 'sub-attacker',
        email: 'owner@example.com',
        email_verified: true,
        name: 'Attacker'
      }));
      const conflictRes = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: 'conflict-token' })
      });
      assert.equal(conflictRes.status, 409);
    });
  } finally {
    env.cleanup();
  }
});
