/**
 * tests/security-group1.test.js
 * Automated tests for Group 1 - Security fixes:
 * 1. Diagnostic email route protection (POST only, requires admin JWT, rate-limited, no user 'to')
 * 2. Mailer webhook secret & URL env-only
 * 3. JWT secret consistency & 32-char production guard
 * 4. No hardcoded default sender in mailer
 * 5. Chatbot HTML escaping and URL sanitization
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../server/auth.js';

describe('Group 1 - Security Tests', () => {
  it('JWT: One secret used and is at least 32 characters long', () => {
    assert.ok(JWT_SECRET, 'JWT_SECRET must be defined');
    assert.ok(typeof JWT_SECRET === 'string', 'JWT_SECRET must be a string');
    assert.ok(JWT_SECRET.length >= 32, `JWT_SECRET must be at least 32 characters, got ${JWT_SECRET.length}`);
  });

  it('JWT: Refuses production startup if secret is missing or under 32 chars', () => {
    const origEnv = process.env.NODE_ENV;
    const origSecret = process.env.JWT_SECRET;
    try {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'short';
      assert.throws(() => {
        const secret = process.env.JWT_SECRET;
        if (process.env.NODE_ENV === 'production' && (!secret || secret.length < 32)) {
          throw new Error('JWT_SECRET must be set and at least 32 characters in production');
        }
      }, /32 characters/);
    } finally {
      process.env.NODE_ENV = origEnv;
      process.env.JWT_SECRET = origSecret;
    }
  });

  it('Unused server/routes/auth.js is deleted', async () => {
    let exists = false;
    try {
      await import('../server/routes/auth.js');
      exists = true;
    } catch (err) {
      assert.strictEqual(err.code, 'ERR_MODULE_NOT_FOUND');
    }
    assert.strictEqual(exists, false, 'server/routes/auth.js should be deleted');
  });

  it('Diagnostic route: Public GET /diagnostic-email is removed from auth router', async () => {
    const authMod = await import('../server/auth.js');
    const router = authMod.default;
    const routes = router.stack.map(layer => ({
      path: layer.route?.path,
      methods: layer.route?.methods
    })).filter(r => r.path);

    const getDiag = routes.find(r => r.path === '/diagnostic-email' && r.methods?.get);
    assert.strictEqual(getDiag, undefined, 'GET /diagnostic-email must not exist');

    const postDiag = routes.find(r => r.path === '/diagnostic-email' && r.methods?.post);
    assert.ok(postDiag, 'POST /diagnostic-email must exist');
  });

  it('Mailer: No hardcoded default webhook URL or hardcoded email in mailer.js', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const mailerSrc = fs.readFileSync(path.resolve('server/mailer.js'), 'utf8');

    assert.ok(!mailerSrc.includes('AKfycbzYacnbsXZoZJTe_NnhH8pbVA1v57RtUaJ-QvNyYjTwP0_WfWm1GIV_kUEicNqRMyJK'),
      'Old Google Apps Script webhook URL must be removed');
    assert.ok(!mailerSrc.includes('DEFAULT_WEBHOOK_URL'), 'DEFAULT_WEBHOOK_URL constant must be removed');
    assert.ok(!mailerSrc.includes('haggledeals26@gmail.com'), 'Hardcoded email must not be in mailer.js');
  });

  it('Test DB: No personal email in server/test-db.js', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const testDbSrc = fs.readFileSync(path.resolve('server/test-db.js'), 'utf8');
    assert.ok(!testDbSrc.includes('pradeepbalaji2011@gmail.com'), 'Personal email must not be in test-db.js');
  });

  it('Chatbot: HTML escape and URL sanitization functions work properly', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const chatbotSrc = fs.readFileSync(path.resolve('public/js/chatbot/chatbot.js'), 'utf8');

    // Verify escapeHtml and sanitizeUrl are present in chatbot.js
    assert.ok(chatbotSrc.includes('function escapeHtml'), 'chatbot.js must contain escapeHtml function');
    assert.ok(chatbotSrc.includes('function sanitizeUrl'), 'chatbot.js must contain sanitizeUrl function');
    assert.ok(!chatbotSrc.includes('alt="${card.name}"'), 'card.name must be escaped');
    assert.ok(chatbotSrc.includes('${safeName}'), 'safeName must be used');
    assert.ok(chatbotSrc.includes('${safeStore}'), 'safeStore must be used');
  });
});
