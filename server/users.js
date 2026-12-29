/**
 * server/users.js — User Account Data Store & Wishlist Persistence
 *
 * Stores user records and wishlists in data/users.json with atomic writes.
 * Normalizes emails (lowercase, trimmed whitespace/autofill).
 * Never modifies or logs passwords.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, renameSync, unlinkSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

import { resolveDataDir } from './data-dir.js';
import { normalizeAlertInput } from './price-alerts-helper.js';

const DATA_DIR = resolveDataDir(process.env.DATA_DIR);
let usersFilePath = path.join(DATA_DIR, 'users.json');

// Optional remote persistence (Upstash Redis REST API — reuses existing env vars)
let remoteConfigOverride = null; // used in unit tests
let remoteLastSyncedAt = null;
let remoteLastError = null;
let remotePushQueue = Promise.resolve();
let remotePendingSnapshot = null;
let remotePushTimer = null;
let remoteWarned = false;
let remoteHydratedOk = false;
let remoteHydrateInFlight = null;
const REMOTE_PUSH_DEBOUNCE_MS = 250;

function stripWrappingQuotes(value) {
  const s = String(value || '').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function setUsersFileForTests(customPath) {
  if (remotePushTimer) {
    clearTimeout(remotePushTimer);
    remotePushTimer = null;
  }
  remotePendingSnapshot = null;
  remoteLastSyncedAt = null;
  remoteLastError = null;
  remoteWarned = false;
  remoteHydratedOk = false;
  remoteHydrateInFlight = null;
  usersFilePath = customPath || path.join(DATA_DIR, 'users.json');
}

export function setUsersRemoteConfigForTests(cfg) {
  remoteConfigOverride = cfg || null;
  remoteLastSyncedAt = null;
  remoteLastError = null;
  remoteWarned = false;
  remoteHydratedOk = false;
  remoteHydrateInFlight = null;
}

function getRemoteConfig() {
  const source = remoteConfigOverride || {
    url: process.env.UPSTASH_REDIS_REST_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN,
    key: process.env.USERS_REMOTE_KEY || 'haggle:users:v1',
    encryptionKey: process.env.USERS_ENCRYPTION_KEY || '',
    fetchFn: globalThis.fetch
  };
  const rawUrl = stripWrappingQuotes(source.url).replace(/\/+$/, '');
  const token = stripWrappingQuotes(source.token);
  const key = stripWrappingQuotes(source.key || 'haggle:users:v1')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 120) || 'haggle:users:v1';
  const rawEncKey = stripWrappingQuotes(source.encryptionKey);
  const encryptionKey = rawEncKey.length >= 16
    ? crypto.createHash('sha256').update(rawEncKey).digest()
    : null;
  if (!rawUrl || !token || typeof source.fetchFn !== 'function') {
    return null;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return null;
    }
    return {
      url: parsed.origin + parsed.pathname.replace(/\/+$/, ''),
      token,
      key,
      encryptionKey,
      fetchFn: source.fetchFn
    };
  } catch {
    return null;
  }
}

function encodeSnapshotPayload(jsonStr, encryptionKey) {
  if (!encryptionKey) return jsonStr;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const encrypted = Buffer.concat([cipher.update(jsonStr, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64')
  });
}

function decodeSnapshotPayload(rawStr, encryptionKey) {
  const parsed = JSON.parse(rawStr);
  if (Array.isArray(parsed)) return parsed;
  if (parsed && parsed.alg === 'aes-256-gcm' && parsed.iv && parsed.tag && parsed.data) {
    if (!encryptionKey) {
      throw new Error('USERS_ENCRYPTION_KEY is required to read encrypted remote users snapshot');
    }
    const iv = Buffer.from(parsed.iv, 'base64');
    const tag = Buffer.from(parsed.tag, 'base64');
    const data = Buffer.from(parsed.data, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    const rows = JSON.parse(decrypted);
    return Array.isArray(rows) ? rows : null;
  }
  return null;
}

function parseIsoMs(val) {
  if (typeof val !== 'string' || !val.trim()) return 0;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? ms : 0;
}

function sanitizeGoogleAvatarUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

function sanitizeUserRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = clampString(String(raw.id || ''), 120);
  const email = normalizeEmail(raw.email);
  const googleSub = clampString(String(raw.googleSub || ''), 128) || null;
  const authProvider = raw.authProvider === 'google' || (googleSub && !String(raw.passwordHash || '').startsWith('$2'))
    ? 'google'
    : 'password';
  const rawHash = typeof raw.passwordHash === 'string' && raw.passwordHash.trim()
    ? raw.passwordHash.trim()
    : '';
  const passwordHash = rawHash || (authProvider === 'google' && googleSub ? `!google-oauth-only!:${crypto.randomBytes(16).toString('hex')}` : '');
  if (!id || !email || !passwordHash) return null;

  const wishlist = Array.isArray(raw.wishlist)
    ? raw.wishlist.slice(0, MAX_WISHLIST_ITEMS).map(item => {
        if (!item || typeof item !== 'object') return null;
        const pid = clampString(String(item.id || item.productId || item.product_id || ''), 160);
        if (!pid) return null;
        return {
          id: pid,
          productId: pid,
          name: clampString(item.name || item.title, 240, 'Product'),
          price: sanitizePriceField(item.price),
          addedPrice: sanitizePriceField(item.addedPrice ?? item.price),
          store: clampString(item.store, 80, 'Retailer'),
          image: sanitizeHttpUrl(item.image),
          buyUrl: sanitizeHttpUrl(item.buyUrl || item.buy_url),
          savedAt: typeof item.savedAt === 'string' && parseIsoMs(item.savedAt) > 0
            ? new Date(item.savedAt).toISOString()
            : new Date().toISOString()
        };
      }).filter(Boolean)
    : [];

  const priceAlerts = Array.isArray(raw.priceAlerts)
    ? raw.priceAlerts.slice(0, MAX_PRICE_ALERTS).map(item => {
        if (!item || typeof item !== 'object') return null;
        const pid = clampString(String(item.id || item.productId || ''), 160);
        const target = Number(item.targetPrice);
        if (!pid || !Number.isFinite(target) || target <= 0 || target > 100000000) return null;
        return {
          id: pid,
          productId: pid,
          name: clampString(item.name || item.title, 240, 'Product'),
          currentPrice: item.currentPrice != null && Number.isFinite(Number(item.currentPrice)) ? Number(item.currentPrice) : null,
          targetPrice: target,
          baselinePrice: item.baselinePrice != null && Number.isFinite(Number(item.baselinePrice)) ? Number(item.baselinePrice) : null,
          dropPercent: item.dropPercent != null && Number.isFinite(Number(item.dropPercent)) ? Number(item.dropPercent) : null,
          alertMode: item.alertMode === 'percent' ? 'percent' : 'target',
          store: clampString(item.store, 80, 'Retailer'),
          image: sanitizeHttpUrl(item.image),
          buyUrl: sanitizeHttpUrl(item.buyUrl),
          createdAt: typeof item.createdAt === 'string' && parseIsoMs(item.createdAt) > 0
            ? new Date(item.createdAt).toISOString()
            : new Date().toISOString(),
          lastNotifiedAt: typeof item.lastNotifiedAt === 'string' && parseIsoMs(item.lastNotifiedAt) > 0
            ? new Date(item.lastNotifiedAt).toISOString()
            : undefined,
          lastNotifiedPrice: item.lastNotifiedPrice != null && Number.isFinite(Number(item.lastNotifiedPrice))
            ? Number(item.lastNotifiedPrice)
            : undefined
        };
      }).filter(Boolean)
    : [];

  const createdAt = typeof raw.createdAt === 'string' && parseIsoMs(raw.createdAt) > 0
    ? new Date(raw.createdAt).toISOString()
    : new Date().toISOString();
  const updatedAt = typeof raw.updatedAt === 'string' && parseIsoMs(raw.updatedAt) > 0
    ? new Date(raw.updatedAt).toISOString()
    : createdAt;

  const rawPhoneDigits = typeof raw.phone === 'string' ? raw.phone.replace(/\D/g, '') : '';
  const phone = rawPhoneDigits.length >= 10 && rawPhoneDigits.length <= 15 ? rawPhoneDigits : null;
  const phoneVerified = Boolean(phone && raw.phoneVerified === true);

  return {
    id,
    name: clampString(raw.name, 100, email.split('@')[0]),
    email,
    passwordHash,
    authProvider,
    googleSub,
    avatarUrl: sanitizeGoogleAvatarUrl(raw.avatarUrl),
    tokenVersion: Number.isInteger(raw.tokenVersion) && raw.tokenVersion >= 0 ? raw.tokenVersion : 0,
    phone,
    phoneVerified,
    wishlist,
    priceAlerts,
    welcomeEmailSent: Boolean(raw.welcomeEmailSent),
    otpHash: typeof raw.otpHash === 'string' ? raw.otpHash : null,
    otpExpiry: raw.otpExpiry || null,
    otpAttempts: Number.isInteger(raw.otpAttempts) && raw.otpAttempts >= 0 ? raw.otpAttempts : 0,
    resetToken: typeof raw.resetToken === 'string' ? raw.resetToken : null,
    resetTokenExpiry: raw.resetTokenExpiry || null,
    pendingPhone: typeof raw.pendingPhone === 'string' ? raw.pendingPhone.replace(/\D/g, '').slice(0, 15) : null,
    phoneOtpHash: typeof raw.phoneOtpHash === 'string' ? raw.phoneOtpHash : null,
    phoneOtpExpiry: raw.phoneOtpExpiry || null,
    phoneOtpAttempts: Number.isInteger(raw.phoneOtpAttempts) && raw.phoneOtpAttempts >= 0 ? raw.phoneOtpAttempts : 0,
    waLoginOtpHash: typeof raw.waLoginOtpHash === 'string' ? raw.waLoginOtpHash : null,
    waLoginOtpExpiry: raw.waLoginOtpExpiry || null,
    waLoginOtpAttempts: Number.isInteger(raw.waLoginOtpAttempts) && raw.waLoginOtpAttempts >= 0 ? raw.waLoginOtpAttempts : 0,
    createdAt,
    updatedAt
  };
}

function pushUsersSnapshotToRemote(jsonStr, { skipHydrateGuard = false } = {}) {
  const remote = getRemoteConfig();
  if (!remote) return Promise.resolve(false);

  remotePushQueue = remotePushQueue.then(async () => {
    try {
      // Never overwrite Upstash Redis with a partial local snapshot if we haven't successfully read it yet
      if (!skipHydrateGuard && !remoteHydratedOk) {
        const hyd = await hydrateUsersFromRemote({ skipPushBack: true });
        if (!hyd.ok) {
          return false;
        }
        // Re-read merged local snapshot so remote users are preserved alongside local changes
        jsonStr = JSON.stringify(getAllUsers());
      }

      const payload = encodeSnapshotPayload(jsonStr, remote.encryptionKey);
      const res = await remote.fetchFn(remote.url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${remote.token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(['SET', remote.key, payload]),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
      });
      if (!res.ok) {
        remoteLastError = `HTTP ${res.status}`;
        if (!remoteWarned) {
          remoteWarned = true;
          console.warn(`[users.js] Remote users snapshot push returned HTTP ${res.status}.`);
        }
        return false;
      }
      const resBody = typeof res.json === 'function' ? await res.json().catch(() => null) : null;
      if (resBody && resBody.error) {
        remoteLastError = 'redis_error';
        if (!remoteWarned) {
          remoteWarned = true;
          console.warn('[users.js] Remote users snapshot push returned an error response.');
        }
        return false;
      }
      remoteLastSyncedAt = new Date().toISOString();
      remoteLastError = null;
      remoteWarned = false;
      return true;
    } catch (err) {
      remoteLastError = 'push_failed';
      if (!remoteWarned) {
        remoteWarned = true;
        console.warn('[users.js] Remote users snapshot push failed:', err?.message || 'network_error');
      }
      return false;
    }
  });
  return remotePushQueue;
}

function scheduleRemotePush(jsonStr) {
  if (!getRemoteConfig()) return;
  remotePendingSnapshot = jsonStr;
  if (remotePushTimer) return;
  remotePushTimer = setTimeout(() => {
    remotePushTimer = null;
    if (remotePendingSnapshot === null) return;
    const snap = remotePendingSnapshot;
    remotePendingSnapshot = null;
    pushUsersSnapshotToRemote(snap).catch(() => {});
  }, REMOTE_PUSH_DEBOUNCE_MS);
  if (remotePushTimer.unref) remotePushTimer.unref();
}

export async function flushUsersRemotePush() {
  if (remotePushTimer) {
    clearTimeout(remotePushTimer);
    remotePushTimer = null;
  }
  if (remotePendingSnapshot !== null) {
    const snap = remotePendingSnapshot;
    remotePendingSnapshot = null;
    await pushUsersSnapshotToRemote(snap);
  }
  await remotePushQueue;
}

export function getUsersPersistenceStatus() {
  const remote = getRemoteConfig();
  return {
    mode: remote ? 'remote-redis' : 'local-disk',
    remoteConfigured: Boolean(remote),
    encryptedAtRest: Boolean(remote && remote.encryptionKey),
    remoteLastSyncedAt,
    ...(remoteLastError ? { remoteLastError } : {})
  };
}

/**
 * Hydrates user accounts, wishlists, and price alerts from Upstash Redis on startup
 * (and lazily retries on auth requests if startup hydration hit a transient failure).
 * Merges per user by updatedAt so newer edits (including deletions & alert cooldowns) win.
 */
export async function ensureUsersHydrated() {
  if (remoteHydratedOk || !getRemoteConfig()) return { ok: remoteHydratedOk, skipped: true };
  if (remoteHydrateInFlight) return remoteHydrateInFlight;
  remoteHydrateInFlight = hydrateUsersFromRemote().finally(() => {
    remoteHydrateInFlight = null;
  });
  return remoteHydrateInFlight;
}

export async function hydrateUsersFromRemote({ skipPushBack = false } = {}) {
  const remote = getRemoteConfig();
  if (!remote) return { ok: false, configured: false, added: 0, updated: 0 };

  const localUsers = getAllUsers();
  try {
    const res = await remote.fetchFn(remote.url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${remote.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(['GET', remote.key]),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined
    });
    if (!res.ok) {
      remoteLastError = `HTTP ${res.status}`;
      console.warn(`[users.js] Remote users hydrate returned HTTP ${res.status}.`);
      return { ok: false, configured: true, error: `HTTP ${res.status}`, added: 0, updated: 0 };
    }
    const payload = await res.json().catch(() => null);
    if (payload && payload.error) {
      remoteLastError = 'redis_error';
      console.warn('[users.js] Remote users hydrate returned an error response.');
      return { ok: false, configured: true, error: 'Remote users store returned an error', added: 0, updated: 0 };
    }
    const rawStr = payload && typeof payload.result === 'string' ? payload.result : null;

    if (!rawStr) {
      remoteHydratedOk = true;
      remoteLastSyncedAt = new Date().toISOString();
      remoteLastError = null;
      if (!skipPushBack && localUsers.length > 0) {
        await pushUsersSnapshotToRemote(JSON.stringify(localUsers), { skipHydrateGuard: true });
      }
      return { ok: true, configured: true, added: 0, updated: 0, seededRemote: !skipPushBack && localUsers.length > 0 };
    }

    const remoteRows = decodeSnapshotPayload(rawStr, remote.encryptionKey);
    if (!Array.isArray(remoteRows)) {
      remoteLastError = 'invalid_snapshot';
      return { ok: false, configured: true, error: 'Remote users snapshot is invalid', added: 0, updated: 0 };
    }

    const byKey = new Map();
    const keyOf = (u) => normalizeEmail(u.email) || `id:${u.id}`;
    for (const u of localUsers) {
      byKey.set(keyOf(u), u);
    }

    let added = 0;
    let updated = 0;
    let shouldPushBack = false;

    for (const rawRow of remoteRows) {
      const cleanRemote = sanitizeUserRecord(rawRow);
      if (!cleanRemote) continue;
      const key = keyOf(cleanRemote);
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, cleanRemote);
        added++;
        continue;
      }

      const localMs = parseIsoMs(existing.updatedAt || existing.createdAt);
      const remoteMs = parseIsoMs(cleanRemote.updatedAt || cleanRemote.createdAt);
      if (remoteMs > localMs) {
        byKey.set(key, {
          ...cleanRemote,
          tokenVersion: Math.max(Number(existing.tokenVersion || 0), Number(cleanRemote.tokenVersion || 0))
        });
        updated++;
      } else if (localMs > remoteMs) {
        shouldPushBack = true;
      }
    }

    const merged = Array.from(byKey.values());
    if (merged.length > remoteRows.length) {
      shouldPushBack = true;
    }
    if (added > 0 || updated > 0) {
      saveAllUsers(merged, { skipRemoteSync: true });
      console.info(`[users.js] Hydrated ${added} new and ${updated} updated user record(s) from remote store.`);
    }

    remoteHydratedOk = true;
    remoteLastSyncedAt = new Date().toISOString();
    remoteLastError = null;
    if (!skipPushBack && shouldPushBack) {
      await pushUsersSnapshotToRemote(JSON.stringify(merged), { skipHydrateGuard: true });
    }

    return { ok: true, configured: true, added, updated, total: merged.length };
  } catch (err) {
    remoteLastError = /ENCRYPTION_KEY/i.test(err?.message || '') ? 'encryption_key_required' : 'hydrate_failed';
    console.warn('[users.js] Remote users hydrate failed:', err?.message || 'network_error');
    return { ok: false, configured: true, error: err?.message || 'network_error', added: 0, updated: 0 };
  }
}

export function ensureDataDirectory() {
  const dir = path.dirname(usersFilePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  if (!existsSync(usersFilePath)) {
    writeFileSync(usersFilePath, '[]', 'utf8');
  }
}

/**
 * Normalizes email address:
 * - Trims accidental leading/trailing whitespace and mobile autofill characters
 * - Converts to lowercase
 */
export function normalizeEmail(email = '') {
  if (!email || typeof email !== 'string') return '';
  return email
    .trim()
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // remove zero-width spaces from autofill
    .toLowerCase();
}

const MAX_WISHLIST_ITEMS = 50;
const MAX_PRICE_ALERTS = 50;

export function sanitizeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function clampString(value, maxLen, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function sanitizePriceField(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 && value <= 100000000 ? value : '';
  }
  if (typeof value === 'string') {
    return value.trim().slice(0, 64);
  }
  return '';
}

function hashResetToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/**
 * Reads all users from disk with automatic backup recovery
 */
export function getAllUsers() {
  ensureDataDirectory();
  try {
    const raw = readFileSync(usersFilePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error('users.json root value is not an array');
    }
    return parsed;
  } catch (err) {
    console.warn('[users.js] Could not parse users.json, attempting backup recovery:', err.message);
    try {
      const bakFile = `${usersFilePath}.bak`;
      if (existsSync(bakFile)) {
        const bakRaw = readFileSync(bakFile, 'utf8');
        const recovered = JSON.parse(bakRaw);
        if (Array.isArray(recovered)) {
          console.info('[users.js] Successfully recovered users from backup.');
          return recovered;
        }
      }
    } catch (bakErr) {
      console.error('[users.js] Backup recovery failed:', bakErr.message);
    }
    return [];
  }
}

/**
 * Writes users atomically to disk using temp file + rename and maintains a .bak file.
 * Also queues a remote Upstash Redis snapshot push when configured.
 */
export function saveAllUsers(users, { skipRemoteSync = false } = {}) {
  ensureDataDirectory();
  const tempFile = `${usersFilePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const payload = JSON.stringify(users, null, 2);
  try {
    writeFileSync(tempFile, payload, 'utf8');

    // Create backup before replacing
    if (existsSync(usersFilePath)) {
      try {
        copyFileSync(usersFilePath, `${usersFilePath}.bak`);
      } catch {}
    }

    // Atomic replace
    try {
      renameSync(tempFile, usersFilePath);
    } catch {
      // Windows lock fallback
      copyFileSync(tempFile, usersFilePath);
      try { unlinkSync(tempFile); } catch {}
    }
  } catch (err) {
    console.error('[users.js] Failed to atomically write users.json:', err.message);
    try {
      if (existsSync(tempFile)) unlinkSync(tempFile);
    } catch {}
    throw err;
  }

  if (!skipRemoteSync) {
    scheduleRemotePush(JSON.stringify(users));
  }
}

/**
 * Finds user by normalized email
 */
export async function getUserByEmail(rawEmail) {
  const email = normalizeEmail(rawEmail);
  if (!email) return null;

  const users = getAllUsers();
  return users.find(u => normalizeEmail(u.email) === email) || null;
}

/**
 * Finds user by ID
 */
export async function getUserById(id) {
  if (!id) return null;
  const users = getAllUsers();
  return users.find(u => String(u.id) === String(id)) || null;
}

/**
 * Creates a new user record
 */
export async function createNewUser({ name, email, passwordHash }) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) throw new Error('Invalid email address');

  const users = getAllUsers();
  if (users.some(u => normalizeEmail(u.email) === cleanEmail)) {
    const error = new Error('Email already registered');
    error.code = 'EMAIL_EXISTS';
    throw error;
  }

  const cleanName = (name && typeof name === 'string' && name.trim()) || cleanEmail.split('@')[0];

  const newUser = {
    id: `u_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    name: clampString(cleanName, 100, cleanEmail.split('@')[0]),
    email: cleanEmail,
    passwordHash,
    tokenVersion: 0,
    wishlist: [],
    welcomeEmailSent: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  users.push(newUser);
  saveAllUsers(users);

  return {
    id: newUser.id,
    name: newUser.name,
    email: newUser.email,
    authProvider: 'password',
    avatarUrl: '',
    tokenVersion: newUser.tokenVersion,
    createdAt: newUser.createdAt
  };
}

/**
 * Finds or creates a user authenticated via Google OAuth (ID token).
 * Matches by googleSub first, then normalized email so existing wishlists and alerts carry over seamlessly.
 */
export async function upsertGoogleUser({ googleSub, email, name, avatarUrl }) {
  const cleanSub = clampString(String(googleSub || ''), 128);
  const cleanEmail = normalizeEmail(email);
  if (!cleanSub || !cleanEmail) {
    throw new Error('Invalid Google account details');
  }

  const cleanName = clampString(name, 100, cleanEmail.split('@')[0]);
  const safeAvatar = sanitizeGoogleAvatarUrl(avatarUrl);
  const nowIso = new Date().toISOString();
  const users = getAllUsers();

  let idx = users.findIndex(u => u && u.googleSub && String(u.googleSub) === cleanSub);
  if (idx === -1) {
    idx = users.findIndex(u => normalizeEmail(u.email) === cleanEmail);
  }

  let isNew = false;
  let user;

  if (idx !== -1) {
    const existing = users[idx];
    if (existing.googleSub && String(existing.googleSub) !== cleanSub) {
      const err = new Error('This email is already linked to a different Google account.');
      err.code = 'GOOGLE_SUB_CONFLICT';
      throw err;
    }
    const updated = {
      ...existing,
      googleSub: cleanSub,
      authProvider: 'google',
      avatarUrl: safeAvatar || sanitizeGoogleAvatarUrl(existing.avatarUrl),
      name: existing.name && existing.name.trim() ? existing.name : cleanName,
      updatedAt: nowIso
    };
    users[idx] = updated;
    user = updated;
  } else {
    isNew = true;
    const newUser = {
      id: `u_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      name: cleanName,
      email: cleanEmail,
      passwordHash: `!google-oauth-only!:${crypto.randomBytes(24).toString('hex')}`,
      authProvider: 'google',
      googleSub: cleanSub,
      avatarUrl: safeAvatar,
      tokenVersion: 0,
      wishlist: [],
      priceAlerts: [],
      welcomeEmailSent: false,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    users.push(newUser);
    user = newUser;
  }

  saveAllUsers(users);
  return {
    isNew,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      authProvider: 'google',
      avatarUrl: sanitizeGoogleAvatarUrl(user.avatarUrl),
      phoneVerified: Boolean(user.phoneVerified && user.phone),
      phoneMasked: user.phoneVerified && user.phone ? maskPhoneNumber(user.phone) : null,
      tokenVersion: user.tokenVersion || 0,
      welcomeEmailSent: Boolean(user.welcomeEmailSent),
      createdAt: user.createdAt
    }
  };
}

/**
 * Updates user profile details (e.g. editable display name)
 */
export async function updateProfile(id, updates = {}) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(id));
  if (idx === -1) throw new Error('User not found');

  if (updates.name && typeof updates.name === 'string' && updates.name.trim()) {
    users[idx].name = clampString(updates.name, 100, users[idx].name);
  }

  if (updates.passwordHash) {
    users[idx].passwordHash = updates.passwordHash;
    users[idx].tokenVersion = (users[idx].tokenVersion || 0) + 1;
  }

  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);

  return {
    id: users[idx].id,
    name: users[idx].name,
    email: users[idx].email,
    tokenVersion: users[idx].tokenVersion || 0,
    createdAt: users[idx].createdAt
  };
}

/**
 * Retrieves user's saved wishlist from server
 */
export async function getWishlist(userId) {
  const user = await getUserById(userId);
  if (!user || !Array.isArray(user.wishlist)) return [];

  return user.wishlist.map(item => ({
    id: String(item.id || item.product_id),
    productId: String(item.productId || item.product_id || item.id),
    name: item.name || item.title || 'Product',
    price: sanitizePriceField(item.price),
    store: item.store || 'Retailer',
    image: sanitizeHttpUrl(item.image),
    buyUrl: sanitizeHttpUrl(item.buyUrl || item.buy_url),
    savedAt: item.savedAt || item.saved_at || new Date().toISOString()
  }));
}

/**
 * Adds a product to user's server wishlist
 */
export async function addWishlistItem(userId, product) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) throw new Error('User not found');

  const list = Array.isArray(users[idx].wishlist) ? users[idx].wishlist : [];
  const prodId = clampString(String(product.id || product.productId || product.product_id), 160);
  if (!prodId) throw new Error('Invalid product ID');

  const formatted = {
    id: prodId,
    productId: prodId,
    name: clampString(product.name || product.title, 240, 'Product'),
    price: sanitizePriceField(product.price),
    addedPrice: sanitizePriceField(product.addedPrice ?? product.price),
    store: clampString(product.store, 80, 'Retailer'),
    image: sanitizeHttpUrl(product.image),
    buyUrl: sanitizeHttpUrl(product.buyUrl || product.buy_url),
    savedAt: new Date().toISOString()
  };

  const existingIdx = list.findIndex(p => String(p.id || p.productId || p.product_id) === prodId);
  if (existingIdx !== -1) {
    list[existingIdx] = {
      ...formatted,
      addedPrice: list[existingIdx].addedPrice ?? formatted.addedPrice
    };
  } else {
    list.unshift(formatted);
    if (list.length > MAX_WISHLIST_ITEMS) list.length = MAX_WISHLIST_ITEMS;
  }

  users[idx].wishlist = list;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);

  return getWishlist(userId);
}

/**
 * Removes a product from user's server wishlist
 */
export async function removeWishlistItem(userId, productId) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) throw new Error('User not found');

  const prodId = String(productId);
  const list = Array.isArray(users[idx].wishlist) ? users[idx].wishlist : [];
  users[idx].wishlist = list.filter(p => String(p.id || p.productId || p.product_id) !== prodId);
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);

  return getWishlist(userId);
}

/**
 * Retrieves user's active price alerts
 */
export async function getPriceAlerts(userId) {
  const user = await getUserById(userId);
  if (!user || !Array.isArray(user.priceAlerts)) return [];

  return user.priceAlerts.map(item => ({
    id: String(item.id || item.productId),
    productId: String(item.productId || item.id),
    name: item.name || item.title || 'Product',
    currentPrice: item.currentPrice != null ? item.currentPrice : null,
    targetPrice: item.targetPrice != null ? item.targetPrice : null,
    baselinePrice: item.baselinePrice != null ? item.baselinePrice : null,
    dropPercent: item.dropPercent != null ? item.dropPercent : null,
    alertMode: item.alertMode === 'percent' ? 'percent' : 'target',
    store: item.store || 'Retailer',
    image: sanitizeHttpUrl(item.image),
    buyUrl: sanitizeHttpUrl(item.buyUrl),
    createdAt: item.createdAt || new Date().toISOString()
  }));
}

/**
 * Sets or updates a price alert for a product
 */
export async function setPriceAlert(userId, alertData) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) throw new Error('User not found');

  const normalized = normalizeAlertInput(alertData);
  if (normalized.error) {
    throw new Error(normalized.error);
  }
  const { productId: prodId, targetPrice, currentPrice, baselinePrice, dropPercent, alertMode } = normalized.value;

  const alerts = Array.isArray(users[idx].priceAlerts) ? users[idx].priceAlerts : [];
  const entry = {
    id: prodId,
    productId: prodId,
    name: clampString(alertData.name || alertData.title, 240, 'Product'),
    currentPrice,
    targetPrice,
    baselinePrice,
    dropPercent,
    alertMode,
    store: clampString(alertData.store, 80, 'Retailer'),
    image: sanitizeHttpUrl(alertData.image),
    buyUrl: sanitizeHttpUrl(alertData.buyUrl),
    createdAt: new Date().toISOString()
  };

  const existingIdx = alerts.findIndex(a => String(a.id || a.productId) === prodId);
  if (existingIdx !== -1) {
    alerts[existingIdx] = entry;
  } else {
    alerts.unshift(entry);
    if (alerts.length > MAX_PRICE_ALERTS) alerts.length = MAX_PRICE_ALERTS;
  }

  users[idx].priceAlerts = alerts;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);

  return getPriceAlerts(userId);
}

/**
 * Removes a price alert
 */
export async function removePriceAlert(userId, productId) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) throw new Error('User not found');

  const prodId = String(productId);
  const alerts = Array.isArray(users[idx].priceAlerts) ? users[idx].priceAlerts : [];
  users[idx].priceAlerts = alerts.filter(a => String(a.id || a.productId) !== prodId);
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);

  return getPriceAlerts(userId);
}

// ─── OTP & Reset Token Helpers ────────────────────────────────────────────────

/**
 * Marks the user's welcomeEmailSent flag as true
 */
export function markWelcomeEmailSent(email) {
  const cleanEmail = normalizeEmail(email);
  const users = getAllUsers();
  const idx = users.findIndex(u => normalizeEmail(u.email) === cleanEmail);
  if (idx === -1) return;
  users[idx].welcomeEmailSent = true;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
}

/**
 * Stores an OTP hash + expiry on the user record
 */
export function storeOtpForUser(email, otpHash, expiresAt) {
  const cleanEmail = normalizeEmail(email);
  const users = getAllUsers();
  const idx = users.findIndex(u => normalizeEmail(u.email) === cleanEmail);
  if (idx === -1) return false;
  users[idx].otpHash = otpHash;
  users[idx].otpExpiry = expiresAt;
  users[idx].otpAttempts = 0;
  users[idx].resetToken = null;
  users[idx].resetTokenExpiry = null;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return true;
}

/**
 * Increments OTP failed attempt count and returns current count
 */
export function incrementOtpAttempts(email) {
  const cleanEmail = normalizeEmail(email);
  const users = getAllUsers();
  const idx = users.findIndex(u => normalizeEmail(u.email) === cleanEmail);
  if (idx === -1) return 0;
  users[idx].otpAttempts = (users[idx].otpAttempts || 0) + 1;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return users[idx].otpAttempts;
}

/**
 * Clears OTP fields and stores a single-use reset token
 */
export function storeResetToken(email, resetToken, expiresAt) {
  const cleanEmail = normalizeEmail(email);
  const users = getAllUsers();
  const idx = users.findIndex(u => normalizeEmail(u.email) === cleanEmail);
  if (idx === -1) return false;
  users[idx].otpHash = null;
  users[idx].otpExpiry = null;
  users[idx].otpAttempts = 0;
  users[idx].resetToken = hashResetToken(resetToken);
  users[idx].resetTokenExpiry = expiresAt;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return true;
}

/**
 * Resets password using a valid reset token; clears token on success
 */
export function applyPasswordReset(resetToken, newPasswordHash) {
  if (!resetToken || typeof resetToken !== 'string') return null;
  const tokenHashBuf = Buffer.from(hashResetToken(resetToken), 'hex');
  const users = getAllUsers();
  const now = Date.now();
  const idx = users.findIndex(u => {
    if (!u.resetToken || typeof u.resetToken !== 'string' || !u.resetTokenExpiry) return false;
    if (now >= new Date(u.resetTokenExpiry).getTime()) return false;
    if (!/^[a-f0-9]{64}$/i.test(u.resetToken)) return false;
    const storedBuf = Buffer.from(u.resetToken, 'hex');
    return storedBuf.length === tokenHashBuf.length && crypto.timingSafeEqual(storedBuf, tokenHashBuf);
  });
  if (idx === -1) return null;
  const email = users[idx].email;
  users[idx].passwordHash = newPasswordHash;
  users[idx].tokenVersion = (users[idx].tokenVersion || 0) + 1;
  users[idx].resetToken = null;
  users[idx].resetTokenExpiry = null;
  users[idx].otpHash = null;
  users[idx].otpExpiry = null;
  users[idx].otpAttempts = 0;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return email;
}

// ─── WhatsApp Phone Linking & OTP Sign-In Helpers ─────────────────────────────

export function normalizePhone(rawPhone = '') {
  if (typeof rawPhone !== 'string' && typeof rawPhone !== 'number') return '';
  const digits = String(rawPhone).replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return '';
  return digits;
}

export function maskPhoneNumber(rawPhone = '') {
  const digits = normalizePhone(rawPhone);
  if (!digits) return '';
  return digits.length > 4 ? `+${'*'.repeat(Math.max(2, digits.length - 4))}${digits.slice(-4)}` : '****';
}

/**
 * Finds a user strictly by a verified WhatsApp phone number (constant-time compare).
 */
export async function getUserByVerifiedPhone(rawPhone) {
  const digits = normalizePhone(rawPhone);
  if (!digits) return null;
  const bufTarget = Buffer.from(digits);
  const users = getAllUsers();
  return users.find(u => {
    if (!u || u.phoneVerified !== true || !u.phone) return false;
    const saved = normalizePhone(u.phone);
    if (!saved) return false;
    const bufSaved = Buffer.from(saved);
    return bufSaved.length === bufTarget.length && crypto.timingSafeEqual(bufSaved, bufTarget);
  }) || null;
}

export function storePendingPhoneOtp(userId, phoneDigits, otpHash, expiresAt) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) return false;
  users[idx].pendingPhone = phoneDigits;
  users[idx].phoneOtpHash = otpHash;
  users[idx].phoneOtpExpiry = expiresAt;
  users[idx].phoneOtpAttempts = 0;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return true;
}

export function incrementPhoneOtpAttempts(userId) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) return 0;
  users[idx].phoneOtpAttempts = (users[idx].phoneOtpAttempts || 0) + 1;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return users[idx].phoneOtpAttempts;
}

export function finalizePhoneVerification(userId, phoneDigits) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) return null;
  // Prevent two accounts from claiming the same verified phone
  const taken = users.some((u, i) => i !== idx && u.phoneVerified === true && normalizePhone(u.phone) === phoneDigits);
  if (taken) {
    const err = new Error('This WhatsApp number is already linked to another account.');
    err.code = 'PHONE_EXISTS';
    throw err;
  }
  users[idx].phone = phoneDigits;
  users[idx].phoneVerified = true;
  users[idx].pendingPhone = null;
  users[idx].phoneOtpHash = null;
  users[idx].phoneOtpExpiry = null;
  users[idx].phoneOtpAttempts = 0;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return {
    phoneVerified: true,
    phoneMasked: maskPhoneNumber(phoneDigits)
  };
}

export function unlinkUserPhone(userId) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) return false;
  users[idx].phone = null;
  users[idx].phoneVerified = false;
  users[idx].pendingPhone = null;
  users[idx].phoneOtpHash = null;
  users[idx].phoneOtpExpiry = null;
  users[idx].phoneOtpAttempts = 0;
  users[idx].waLoginOtpHash = null;
  users[idx].waLoginOtpExpiry = null;
  users[idx].waLoginOtpAttempts = 0;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return true;
}

export function storeWaLoginOtp(userId, otpHash, expiresAt) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) return false;
  users[idx].waLoginOtpHash = otpHash;
  users[idx].waLoginOtpExpiry = expiresAt;
  users[idx].waLoginOtpAttempts = 0;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return true;
}

export function incrementWaLoginOtpAttempts(userId) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) return 0;
  users[idx].waLoginOtpAttempts = (users[idx].waLoginOtpAttempts || 0) + 1;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return users[idx].waLoginOtpAttempts;
}

export function clearWaLoginOtp(userId) {
  const users = getAllUsers();
  const idx = users.findIndex(u => String(u.id) === String(userId));
  if (idx === -1) return false;
  users[idx].waLoginOtpHash = null;
  users[idx].waLoginOtpExpiry = null;
  users[idx].waLoginOtpAttempts = 0;
  users[idx].updatedAt = new Date().toISOString();
  saveAllUsers(users);
  return true;
}
