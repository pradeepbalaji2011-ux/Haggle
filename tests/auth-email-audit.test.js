import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import http from 'node:http';
import authRouter from '../server/auth.js';
import { setUsersFileForTests, getAllUsers } from '../server/users.js';
import { sendMail } from '../server/mailer.js';
import { checkAndSendPriceAlerts } from '../server/chatbot/scheduler.js';

function startTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  const server = http.createServer(app);
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Auth audit: register enforces 8+ char letter+number policy and valid email TLD', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-auth-audit-'));
  setUsersFileForTests(path.join(tmpDir, 'users.json'));
  const { server, baseUrl } = await startTestApp();

  try {
    // Reject weak 6-char password
    const rWeak = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', email: 'a@example.com', password: '123456' })
    });
    assert.equal(rWeak.status, 400);

    // Reject 8-char letters-only password
    const rNoNum = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', email: 'a@example.com', password: 'abcdefgh' })
    });
    assert.equal(rNoNum.status, 400);

    // Reject invalid single-char TLD email
    const rBadEmail = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test', email: 'bad@domain.x', password: 'Password1' })
    });
    assert.equal(rBadEmail.status, 400);

    // Accept strong registration
    const rOk = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Neha', email: 'neha@example.com', password: 'Password1' })
    });
    assert.equal(rOk.status, 200);
    const regData = await rOk.json();
    assert.ok(regData.token);

    // Password change returns refreshed JWT and revokes old token
    const rPwd = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${regData.token}`
      },
      body: JSON.stringify({
        currentPassword: 'Password1',
        newPassword: 'Password2',
        confirmPassword: 'Password2'
      })
    });
    assert.equal(rPwd.status, 200);
    const pwdData = await rPwd.json();
    assert.ok(pwdData.token, 'Must return refreshed token after password change');
    assert.notEqual(pwdData.token, regData.token);

    // Old token must be rejected
    const rOld = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'Authorization': `Bearer ${regData.token}` }
    });
    assert.equal(rOld.status, 401);

    // New token must remain authenticated
    const rNew = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'Authorization': `Bearer ${pwdData.token}` }
    });
    assert.equal(rNew.status, 200);
  } finally {
    server.close();
    setUsersFileForTests(null);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Email audit: rejects invalid recipients, private webhook URLs, and bogus accessory/variant alerts', async () => {
  const prevUrl = process.env.GMAIL_WEBHOOK_URL;
  const prevUser = process.env.EMAIL_USER;
  const prevPass = process.env.EMAIL_PASS;

  try {
    // Reject invalid recipient
    assert.equal(await sendMail('invalid@x.y', 'Test', '<p>hi</p>'), false);

    // Refuse private/loopback webhook URL
    process.env.GMAIL_WEBHOOK_URL = 'https://127.0.0.1/hook';
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASS;
    assert.equal(await sendMail('user@example.com', 'Test', '<p>hi</p>'), false);

    // Scheduled alert check blocks accessories and wrong variants
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-alert-guard-'));
    try {
      const usersFile = path.join(tmpDir, 'users.json');
      fs.writeFileSync(usersFile, JSON.stringify([{
        id: 'u_guard',
        name: 'Dev',
        email: 'dev@example.com',
        passwordHash: 'hash',
        priceAlerts: [{
          id: 'p_ip16',
          productId: 'p_ip16',
          name: 'Apple iPhone 16 128GB Black',
          currentPrice: 74900,
          targetPrice: 70000,
          store: 'Amazon India'
        }]
      }]), 'utf8');
      setUsersFileForTests(usersFile);

      let sent = 0;
      const count = await checkAndSendPriceAlerts(
        async () => ({
          products: [
            { name: 'Apple iPhone 16 Silicone Case Cover', price: 499, store: 'Flipkart' },
            { name: 'Apple iPhone 16 Pro 128GB Black', price: 65000, store: 'Tata CLiQ' }
          ]
        }),
        async () => { sent++; return true; },
        2
      );
      assert.equal(count, 0);
      assert.equal(sent, 0);
      assert.equal(getAllUsers()[0].priceAlerts[0].lastNotifiedAt, undefined);
    } finally {
      setUsersFileForTests(null);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    if (prevUrl !== undefined) process.env.GMAIL_WEBHOOK_URL = prevUrl; else delete process.env.GMAIL_WEBHOOK_URL;
    if (prevUser !== undefined) process.env.EMAIL_USER = prevUser; else delete process.env.EMAIL_USER;
    if (prevPass !== undefined) process.env.EMAIL_PASS = prevPass; else delete process.env.EMAIL_PASS;
  }
});

test('Email diagnostics: detects Apps Script HTML redirect and accepts { success: true } webhook JSON', async () => {
  const { getMailerStatus } = await import('../server/mailer.js');
  const prevUrl = process.env.GMAIL_WEBHOOK_URL;
  const prevSecret = process.env.MAIL_WEBHOOK_SECRET;
  const prevUser = process.env.EMAIL_USER;
  const prevPass = process.env.EMAIL_PASS;
  const prevFetch = globalThis.fetch;

  try {
    process.env.GMAIL_WEBHOOK_URL = 'https://script.google.com/macros/s/TESTID/exec';
    process.env.MAIL_WEBHOOK_SECRET = 'test-secret-123';
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASS;

    // 1. HTML response (deployment access misconfigured)
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      json: async () => ({})
    });
    assert.equal(await sendMail('user@example.com', 'OTP', '<p>123456</p>'), false);
    assert.equal(getMailerStatus().lastErrorReason, 'webhook_returned_html_check_deploy_access');

    // 2. JSON { success: true } response accepted
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ success: true })
    });
    assert.equal(await sendMail('user@example.com', 'OTP', '<p>123456</p>'), true);
    const st = getMailerStatus();
    assert.equal(st.lastSuccess, true);
    assert.equal(st.lastChannel, 'webhook');
    assert.equal(st.lastErrorReason, null);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl !== undefined) process.env.GMAIL_WEBHOOK_URL = prevUrl; else delete process.env.GMAIL_WEBHOOK_URL;
    if (prevSecret !== undefined) process.env.MAIL_WEBHOOK_SECRET = prevSecret; else delete process.env.MAIL_WEBHOOK_SECRET;
    if (prevUser !== undefined) process.env.EMAIL_USER = prevUser; else delete process.env.EMAIL_USER;
    if (prevPass !== undefined) process.env.EMAIL_PASS = prevPass; else delete process.env.EMAIL_PASS;
  }
});

test('Email & persistence status: supports Resend HTTPS channel and exposes safe non-secret status', async () => {
  const { getMailerStatus, isMailerConfigured } = await import('../server/mailer.js');
  const prevUrl = process.env.GMAIL_WEBHOOK_URL;
  const prevResend = process.env.RESEND_API_KEY;
  const prevUser = process.env.EMAIL_USER;
  const prevPass = process.env.EMAIL_PASS;
  const prevFetch = globalThis.fetch;

  const { server, baseUrl } = await startTestApp();
  try {
    delete process.env.GMAIL_WEBHOOK_URL;
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASS;
    delete process.env.RESEND_API_KEY;

    // Unconfigured state
    assert.equal(isMailerConfigured(), false);
    const rUnconf = await fetch(`${baseUrl}/api/auth/email-status`);
    assert.equal(rUnconf.status, 200);
    assert.equal(rUnconf.headers.get('cache-control'), 'no-store');
    const stUnconf = await rUnconf.json();
    assert.equal(stUnconf.emailConfigured, false);
    assert.deepEqual(stUnconf.channels, { webhook: false, resend: false, smtp: false });
    assert.ok(typeof stUnconf.remotePersistenceConfigured === 'boolean');
    assert.equal(stUnconf.apiKey, undefined);

    // Resend HTTPS API configured
    process.env.RESEND_API_KEY = 're_test_placeholder_key';
    assert.equal(isMailerConfigured(), true);
    assert.equal(getMailerStatus().channels.resend, true);

    globalThis.fetch = async (url, init) => {
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(init.headers.Authorization, 'Bearer re_test_placeholder_key');
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'msg_123' })
      };
    };
    assert.equal(await sendMail('shopper@example.com', 'OTP', '<p>654321</p>'), true);
    const stSent = getMailerStatus();
    assert.equal(stSent.lastSuccess, true);
    assert.equal(stSent.lastChannel, 'resend');
    assert.equal(stSent.lastErrorReason, null);
  } finally {
    server.close();
    globalThis.fetch = prevFetch;
    if (prevUrl !== undefined) process.env.GMAIL_WEBHOOK_URL = prevUrl; else delete process.env.GMAIL_WEBHOOK_URL;
    if (prevResend !== undefined) process.env.RESEND_API_KEY = prevResend; else delete process.env.RESEND_API_KEY;
    if (prevUser !== undefined) process.env.EMAIL_USER = prevUser; else delete process.env.EMAIL_USER;
    if (prevPass !== undefined) process.env.EMAIL_PASS = prevPass; else delete process.env.EMAIL_PASS;
  }
});

