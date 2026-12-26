import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import authRouter, { setWhatsAppSenderForTests } from '../server/auth.js';
import {
  setUsersFileForTests,
  setUsersRemoteConfigForTests,
  hydrateUsersFromRemote,
  flushUsersRemotePush,
  getAllUsers
} from '../server/users.js';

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

test('WhatsApp status & unconfigured guard return honest 503', async () => {
  const origToken = process.env.WHATSAPP_TOKEN;
  const origPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const origCallMeBot = process.env.CALLMEBOT_APIKEY;
  delete process.env.WHATSAPP_TOKEN;
  delete process.env.WHATSAPP_PHONE_NUMBER_ID;
  delete process.env.CALLMEBOT_APIKEY;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-wa-unconf-'));
  setUsersFileForTests(path.join(tmpDir, 'users.json'));
  setWhatsAppSenderForTests(null);
  const { server, baseUrl } = await startTestApp();

  try {
    const statusRes = await fetch(`${baseUrl}/api/auth/whatsapp-status`);
    assert.equal(statusRes.status, 200);
    const statusData = await statusRes.json();
    assert.equal(statusData.configured, false);
    assert.equal(statusData.provider, 'none');

    const reqRes = await fetch(`${baseUrl}/api/auth/login/whatsapp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '919876543210' })
    });
    assert.equal(reqRes.status, 503);
    const reqData = await reqRes.json();
    assert.equal(reqData.whatsappConfigured, false);
  } finally {
    server.close();
    setWhatsAppSenderForTests(null);
    setUsersFileForTests(null);
    if (origToken !== undefined) process.env.WHATSAPP_TOKEN = origToken;
    if (origPhoneId !== undefined) process.env.WHATSAPP_PHONE_NUMBER_ID = origPhoneId;
    if (origCallMeBot !== undefined) process.env.CALLMEBOT_APIKEY = origCallMeBot;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('WhatsApp link, duplicate block, Redis sync, OTP sign-in, replay protection, and unlink', async () => {
  const tmp1 = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-wa-1-'));
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-wa-2-'));
  const redis = createFakeRedis();
  const sentOtps = [];

  setUsersFileForTests(path.join(tmp1, 'users.json'));
  setUsersRemoteConfigForTests({
    url: 'https://example-upstash.test',
    token: 'test-token-wa-123',
    key: 'haggle:users:wa-test',
    fetchFn: redis.fetchFn
  });
  setWhatsAppSenderForTests(async (phoneDigits, otp, purpose) => {
    sentOtps.push({ phoneDigits, otp, purpose });
    return { ok: true, provider: 'test' };
  });

  const { server, baseUrl } = await startTestApp();

  try {
    // 1. Register two users
    const reg1 = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Asha', email: 'asha@example.com', password: 'Password1' })
    });
    assert.equal(reg1.status, 200);
    const { token: token1 } = await reg1.json();

    const reg2 = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Vikram', email: 'vikram@example.com', password: 'Password1' })
    });
    assert.equal(reg2.status, 200);
    const { token: token2 } = await reg2.json();

    // 2. Reject invalid phone format
    const badPhoneRes = await fetch(`${baseUrl}/api/auth/whatsapp/link/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ phone: '12345' })
    });
    assert.equal(badPhoneRes.status, 400);

    // 3. Request link OTP for user 1
    const linkPhone = '919876543210';
    const linkReq = await fetch(`${baseUrl}/api/auth/whatsapp/link/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ phone: linkPhone })
    });
    assert.equal(linkReq.status, 200);
    const linkReqData = await linkReq.json();
    assert.equal(linkReqData.success, true);
    assert.ok(linkReqData.phoneMasked.includes('3210'));
    assert.equal(linkReqData.phoneMasked.includes(linkPhone), false);
    assert.equal(sentOtps.at(-1)?.purpose, 'link');
    const linkOtp = sentOtps.at(-1).otp;

    // 4. Wrong OTP decrements remaining attempts
    const badVerify = await fetch(`${baseUrl}/api/auth/whatsapp/link/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ otp: linkOtp === '000000' ? '111111' : '000000' })
    });
    assert.equal(badVerify.status, 400);
    const badVerifyData = await badVerify.json();
    assert.match(badVerifyData.error, /4 attempt/i);

    // 5. Correct OTP links & verifies number without exposing raw digits
    const goodVerify = await fetch(`${baseUrl}/api/auth/whatsapp/link/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token1}` },
      body: JSON.stringify({ otp: linkOtp })
    });
    assert.equal(goodVerify.status, 200);
    const goodVerifyData = await goodVerify.json();
    assert.equal(goodVerifyData.phoneVerified, true);
    assert.ok(goodVerifyData.phoneMasked.includes('3210'));

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token1}` }
    });
    const meData = await meRes.json();
    assert.equal(meData.user.phoneVerified, true);
    assert.equal(JSON.stringify(meData).includes(linkPhone), false);

    // 6. Second user cannot link the same verified phone
    const dupRes = await fetch(`${baseUrl}/api/auth/whatsapp/link/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token2}` },
      body: JSON.stringify({ phone: linkPhone })
    });
    assert.equal(dupRes.status, 400);

    // 7. Redis persistence round-trip preserves phone & phoneVerified
    await flushUsersRemotePush();
    assert.ok(redis.store.has('haggle:users:wa-test'));

    setUsersFileForTests(path.join(tmp2, 'users.json'));
    const hydrated = await hydrateUsersFromRemote();
    assert.equal(hydrated.ok, true);
    assert.equal(hydrated.added, 2);
    const restoredAsha = getAllUsers().find(u => u.email === 'asha@example.com');
    assert.equal(restoredAsha?.phone, linkPhone);
    assert.equal(restoredAsha?.phoneVerified, true);

    // 8. Unknown phone returns identical neutral 200 response (no enumeration)
    const unknownLoginReq = await fetch(`${baseUrl}/api/auth/login/whatsapp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '919000000099' })
    });
    assert.equal(unknownLoginReq.status, 200);
    const unknownData = await unknownLoginReq.json();
    const prevSentCount = sentOtps.length;

    // 9. Verified phone receives sign-in OTP and signs in with matching neutral message
    const loginReq = await fetch(`${baseUrl}/api/auth/login/whatsapp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: linkPhone })
    });
    assert.equal(loginReq.status, 200);
    const loginReqData = await loginReq.json();
    assert.equal(loginReqData.message, unknownData.message);
    assert.equal(sentOtps.length, prevSentCount + 1);
    assert.equal(sentOtps.at(-1)?.purpose, 'login');
    const loginOtp = sentOtps.at(-1).otp;

    const loginVerify = await fetch(`${baseUrl}/api/auth/login/whatsapp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: linkPhone, otp: loginOtp })
    });
    assert.equal(loginVerify.status, 200);
    const loginVerifyData = await loginVerify.json();
    assert.ok(loginVerifyData.token);
    assert.equal(loginVerifyData.user.email, 'asha@example.com');
    assert.equal(loginVerifyData.user.phoneVerified, true);
    assert.equal(JSON.stringify(loginVerifyData).includes(linkPhone), false);

    // Verify issued JWT works on /api/auth/me
    const waMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginVerifyData.token}` }
    });
    assert.equal(waMe.status, 200);

    // 10. Replay protection: reusing consumed OTP fails
    const replay = await fetch(`${baseUrl}/api/auth/login/whatsapp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: linkPhone, otp: loginOtp })
    });
    assert.equal(replay.status, 400);

    // 11. Unlink clears phone & phoneVerified
    const unlinkRes = await fetch(`${baseUrl}/api/auth/whatsapp/link`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token1}` }
    });
    assert.equal(unlinkRes.status, 200);
    const unlinkData = await unlinkRes.json();
    assert.equal(unlinkData.phoneVerified, false);
    assert.equal(unlinkData.phoneMasked, null);

    const meAfterUnlink = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token1}` }
    });
    const meAfterData = await meAfterUnlink.json();
    assert.equal(meAfterData.user.phoneVerified, false);
  } finally {
    server.close();
    setWhatsAppSenderForTests(null);
    setUsersRemoteConfigForTests(null);
    setUsersFileForTests(null);
    fs.rmSync(tmp1, { recursive: true, force: true });
    fs.rmSync(tmp2, { recursive: true, force: true });
  }
});
