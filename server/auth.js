/**
 * server/auth.js — Authentication, Password Hashing, Rate Limiting & Sessions
 *
 * Implements:
 * 1. Email normalization (trim whitespace/autofill, lowercase). Never touches password.
 * 2. Password hashing via bcrypt with constant-time verification.
 * 3. Rate limiting: 5 failed attempts per 15 minutes.
 * 4. Specific, actionable errors: "Email not registered", "Wrong password".
 * 5. Secure token sessions & /api/me single source of truth for header & profile.
 * 6. Welcome email on register/login (via mailer.js — never crashes server).
 * 7. Forgot password with OTP: forgot-password / verify-otp / reset-password.
 */

import 'dotenv/config';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import {
  normalizeEmail,
  getAllUsers,
  getUserByEmail,
  getUserById,
  createNewUser,
  upsertGoogleUser,
  updateProfile,
  getWishlist,
  addWishlistItem,
  removeWishlistItem,
  markWelcomeEmailSent,
  storeOtpForUser,
  incrementOtpAttempts,
  storeResetToken,
  applyPasswordReset,
  normalizePhone,
  maskPhoneNumber,
  getUserByVerifiedPhone,
  storePendingPhoneOtp,
  incrementPhoneOtpAttempts,
  finalizePhoneVerification,
  unlinkUserPhone,
  storeWaLoginOtp,
  incrementWaLoginOtpAttempts,
  clearWaLoginOtp,
  flushUsersRemotePush,
  ensureUsersHydrated,
  getUsersPersistenceStatus
} from './users.js';
import {
  sendMail,
  isMailerConfigured,
  getMailerStatus,
  verifyMailerConnection,
  getTransporter,
  getWelcomeEmailHtml,
  getOtpEmailHtml,
  getPasswordChangedEmailHtml
} from './mailer.js';

const router = express.Router();

const SITE_URL = process.env.SITE_URL || 'https://www.haggledeals.in';

const rawJwtSecret = (process.env.JWT_SECRET || '').trim();
if (process.env.NODE_ENV === 'production') {
  if (!rawJwtSecret || rawJwtSecret.length < 32) {
    throw new Error('FATAL: JWT_SECRET must be set and at least 32 characters long in production');
  }
}
export const JWT_SECRET = (rawJwtSecret.length >= 32)
  ? rawJwtSecret
  : crypto.randomBytes(32).toString('hex');

const TOKEN_EXPIRY = '7d';

// ─── Google OAuth (Google Identity Services ID Token Verification) ────────────

let googleClientIdOverride = null;
let googleTokenVerifierOverride = null;
let googleCertsCache = { keysByKid: new Map(), expiresAt: 0 };

function stripQuotes(val) {
  const s = String(val || '').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

export function getGoogleClientId() {
  if (googleClientIdOverride !== null) return googleClientIdOverride;
  return stripQuotes(process.env.GOOGLE_CLIENT_ID || '');
}

export function setGoogleClientIdForTests(value) {
  googleClientIdOverride = value === undefined ? null : stripQuotes(value);
}

export function setGoogleTokenVerifierForTests(fn) {
  googleTokenVerifierOverride = typeof fn === 'function' ? fn : null;
}

async function fetchGooglePublicKeys(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && googleCertsCache.keysByKid.size > 0 && now < googleCertsCache.expiresAt) {
    return googleCertsCache.keysByKid;
  }

  const res = await fetch('https://www.googleapis.com/oauth2/v3/certs', {
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google signing keys (HTTP ${res.status})`);
  }
  const body = await res.json();
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  const nextMap = new Map();
  for (const jwk of keys) {
    if (jwk && typeof jwk.kid === 'string' && jwk.kty === 'RSA') {
      const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      nextMap.set(jwk.kid, pubKey);
    }
  }
  if (nextMap.size === 0) {
    throw new Error('Google signing keys response contained no usable RSA keys');
  }

  const cacheControl = String(res.headers.get('cache-control') || '');
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(24 * 3600, Math.max(60, Number(maxAgeMatch[1]))) : 3600;
  googleCertsCache = { keysByKid: nextMap, expiresAt: now + ttlSec * 1000 };
  return nextMap;
}

export async function verifyGoogleIdToken(credential, clientId) {
  if (!credential || typeof credential !== 'string' || credential.length > 4096) {
    throw new Error('Invalid Google credential');
  }
  if (!clientId) {
    throw new Error('Google OAuth is not configured');
  }

  if (googleTokenVerifierOverride) {
    const payload = await googleTokenVerifierOverride(credential, clientId);
    if (!payload || typeof payload !== 'object') throw new Error('Invalid Google token payload');
    if (payload.aud !== clientId) throw new Error('Token audience mismatch');
    if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
      throw new Error('Token issuer mismatch');
    }
    if (payload.email_verified !== true) throw new Error('Google email is not verified');
    if (!payload.sub || typeof payload.sub !== 'string') throw new Error('Missing Google account ID');
    const email = normalizeEmail(payload.email);
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error('Invalid Google email');
    return {
      googleSub: payload.sub,
      email,
      name: typeof payload.name === 'string' ? payload.name.trim() : '',
      avatarUrl: typeof payload.picture === 'string' ? payload.picture.trim() : ''
    };
  }

  const decodedHeader = jwt.decode(credential, { complete: true });
  const kid = decodedHeader?.header?.kid;
  const alg = decodedHeader?.header?.alg;
  if (!kid || typeof kid !== 'string' || alg !== 'RS256') {
    throw new Error('Invalid Google ID token header');
  }

  let keysByKid = await fetchGooglePublicKeys(false);
  let pubKey = keysByKid.get(kid);
  if (!pubKey) {
    keysByKid = await fetchGooglePublicKeys(true);
    pubKey = keysByKid.get(kid);
  }
  if (!pubKey) {
    throw new Error('Unknown Google signing key');
  }

  const payload = jwt.verify(credential, pubKey, {
    algorithms: ['RS256'],
    audience: clientId,
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    clockTolerance: 60
  });

  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid Google token payload');
  }
  if (payload.email_verified !== true) {
    throw new Error('Google email address is not verified');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Missing Google account identifier');
  }
  const email = normalizeEmail(payload.email);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new Error('Invalid Google email address');
  }

  return {
    googleSub: payload.sub,
    email,
    name: typeof payload.name === 'string' ? payload.name.trim() : '',
    avatarUrl: typeof payload.picture === 'string' ? payload.picture.trim() : ''
  };
}

function serializeUserResponse(user) {
  const isGoogle = user.authProvider === 'google' || (Boolean(user.googleSub) && !String(user.passwordHash || '').startsWith('$2'));
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    authProvider: isGoogle ? 'google' : 'password',
    avatarUrl: typeof user.avatarUrl === 'string' && /^https:\/\//i.test(user.avatarUrl) ? user.avatarUrl : '',
    phoneVerified: Boolean(user.phoneVerified && user.phone),
    phoneMasked: user.phoneVerified && user.phone ? maskPhoneNumber(user.phone) : null,
    createdAt: user.createdAt
  };
}

function sanitizeSubjectName(value, fallback = 'Shopper') {
  const clean = String(value || '')
    .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, 60);
  return clean || fallback;
}

function maskPhone(digits = '') {
  const d = String(digits || '');
  return d.length > 4 ? `${'*'.repeat(d.length - 4)}${d.slice(-4)}` : '****';
}

// ─── Rate Limiters ─────────────────────────────────────────────────────────────

// Rate Limiter: Bounded in-memory store for failed login attempts
// Key: normalized email or IP, Value: { count: number, resetAt: number }
const loginAttempts = new Map();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_TRACKED_ATTEMPTS = 2000;

export function checkLoginRateLimit(key) {
  const record = loginAttempts.get(key);
  const now = Date.now();

  if (record) {
    if (now < record.resetAt) {
      if (record.count >= MAX_FAILED_ATTEMPTS) {
        const remainingMinutes = Math.ceil((record.resetAt - now) / 60000);
        return {
          allowed: false,
          error: `Too many failed login attempts. Please wait ${remainingMinutes} minute(s) before trying again.`
        };
      }
    } else {
      // Window expired, reset
      loginAttempts.delete(key);
    }
  }

  return { allowed: true };
}

export function recordFailedLogin(key) {
  const now = Date.now();
  const record = loginAttempts.get(key);

  if (record && now < record.resetAt) {
    record.count++;
  } else {
    // If tracking cap reached, prune expired entries or oldest to prevent memory leaks
    if (loginAttempts.size >= MAX_TRACKED_ATTEMPTS) {
      for (const [k, v] of loginAttempts.entries()) {
        if (now >= v.resetAt) {
          loginAttempts.delete(k);
        }
      }
      if (loginAttempts.size >= MAX_TRACKED_ATTEMPTS) {
        const oldestKey = loginAttempts.keys().next().value;
        if (oldestKey !== undefined) loginAttempts.delete(oldestKey);
      }
    }
    loginAttempts.set(key, { count: 1, resetAt: now + LOCKOUT_WINDOW_MS });
  }
}

export function resetLoginAttempts(key) {
  loginAttempts.delete(key);
}

// Periodic cleanup of expired rate limits every 15 minutes
const rateLimitCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of loginAttempts.entries()) {
    if (now >= v.resetAt) {
      loginAttempts.delete(k);
    }
  }
}, 15 * 60 * 1000);
if (rateLimitCleanupTimer.unref) rateLimitCleanupTimer.unref();

// OTP / forgot-password request rate limiter: 5 reqs per 15 minutes per IP
const otpRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait 15 minutes and try again.' }
});

// OTP verification rate limiter: 15 reqs per 15 minutes per IP (per-account 5-attempt cap also applies)
const otpVerifyRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Please wait 15 minutes and try again.' }
});

// Authenticated WhatsApp link rate limiter: 10 reqs per 15 minutes per IP (60s per-user cooldown also applies)
const waLinkRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many WhatsApp linking attempts. Please wait 15 minutes and try again.' }
});

// Registration rate limiter: 10 accounts per 15 minutes per IP (prevents email bombing)
const registerRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-up attempts. Please wait 15 minutes and try again.' }
});

// Profile password-change rate limiter: 10 requests per 15 minutes per IP
const profilePasswordRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many profile update attempts. Please wait 15 minutes and try again.' }
});

// Google OAuth sign-in rate limiter: 30 requests per 15 minutes per IP
const googleAuthRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many Google sign-in attempts. Please wait a few minutes and try again.' }
});

// ─── Session Helpers & Token Revocation ────────────────────────────────────────

const revokedTokenJtis = new Map(); // jti -> expMs
const MAX_REVOKED_TOKENS = 10000;

function pruneExpiredRevocations(now = Date.now()) {
  for (const [jti, expMs] of revokedTokenJtis.entries()) {
    if (!expMs || now >= expMs) {
      revokedTokenJtis.delete(jti);
    }
  }
}

export function isTokenRevoked(jti) {
  if (!jti || typeof jti !== 'string') return false;
  const expMs = revokedTokenJtis.get(jti);
  if (!expMs) return false;
  if (Date.now() >= expMs) {
    revokedTokenJtis.delete(jti);
    return false;
  }
  return true;
}

export function signSessionToken(user) {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      tv: user.tokenVersion || 0,
      jti: crypto.randomUUID()
    },
    JWT_SECRET,
    {
      algorithm: 'HS256',
      expiresIn: TOKEN_EXPIRY
    }
  );
}

/**
 * Extracts and verifies JWT from Authorization header or cookie
 */
export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (!decoded || typeof decoded !== 'object') return null;
    if (decoded.jti && isTokenRevoked(decoded.jti)) return null;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Revokes a verified JWT by its jti until its natural expiration
 */
export function revokeToken(token) {
  if (!token || typeof token !== 'string') return false;
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    if (!decoded || !decoded.jti) return false;
    const now = Date.now();
    const expMs = decoded.exp ? decoded.exp * 1000 : now + 7 * 24 * 60 * 60 * 1000;
    if (expMs <= now) return false;
    if (revokedTokenJtis.size >= MAX_REVOKED_TOKENS) {
      pruneExpiredRevocations(now);
      if (revokedTokenJtis.size >= MAX_REVOKED_TOKENS) {
        const oldest = revokedTokenJtis.keys().next().value;
        if (oldest !== undefined) revokedTokenJtis.delete(oldest);
      }
    }
    revokedTokenJtis.set(decoded.jti, expMs);
    return true;
  } catch {
    return false;
  }
}

const revokedCleanupTimer = setInterval(() => pruneExpiredRevocations(), 30 * 60 * 1000);
if (revokedCleanupTimer.unref) revokedCleanupTimer.unref();

/**
 * Express middleware to authenticate session
 */
export async function requireAuth(req, res, next) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Please log in to continue.' });
  }

  const decoded = verifySessionToken(token);
  if (!decoded || !decoded.id) {
    return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
  }

  try {
    const user = await getUserById(decoded.id);
    if (!user) {
      return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    }
    if ((decoded.tv || 0) !== (user.tokenVersion || 0)) {
      return res.status(401).json({ error: 'Session expired due to a password change. Please log in again.' });
    }
    req.userId = user.id;
    next();
  } catch {
    return res.status(500).json({ error: 'Authentication check failed.' });
  }
}

// ─── Auth Routes ───────────────────────────────────────────────────────────────

/**
 * GET /api/auth/google-config
 * Returns non-secret Google OAuth client ID configuration for the Sign-In UI.
 */
router.get('/google-config', (_req, res) => {
  const clientId = getGoogleClientId();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    enabled: Boolean(clientId),
    clientId: clientId || null
  });
});

/**
 * POST /api/auth/google
 * Verifies a Google Identity Services ID token, creates/matches the account by email,
 * preserves existing wishlists & price alerts, persists to Upstash Redis, and issues a JWT session.
 */
router.post('/google', googleAuthRateLimiter, async (req, res) => {
  try {
    const clientId = getGoogleClientId();
    if (!clientId) {
      return res.status(503).json({
        success: false,
        configured: false,
        error: 'Google sign-in is not configured on the server yet. Add GOOGLE_CLIENT_ID in Render Environment to enable it.'
      });
    }

    const { credential } = req.body || {};
    if (!credential || typeof credential !== 'string' || credential.length > 4096) {
      return res.status(400).json({ error: 'Missing or invalid Google sign-in credential.' });
    }

    let googleProfile;
    try {
      googleProfile = await verifyGoogleIdToken(credential, clientId);
    } catch (verifyErr) {
      console.warn('[auth] Google ID token rejected:', verifyErr?.message || 'invalid_token');
      return res.status(401).json({ error: 'Could not verify your Google account. Please try signing in again.' });
    }

    await ensureUsersHydrated().catch(() => {});
    const { user, isNew } = await upsertGoogleUser(googleProfile);
    await flushUsersRemotePush().catch(() => {});

    const token = signSessionToken(user);
    const wishlist = await getWishlist(user.id);

    res.json({
      success: true,
      isNew,
      token,
      user: serializeUserResponse(user),
      wishlist
    });

    if (!user.welcomeEmailSent) {
      const userName = sanitizeSubjectName(user.name || user.email.split('@')[0], 'Shopper');
      sendMail(user.email, `Welcome to Haggle, ${userName}!`, getWelcomeEmailHtml(userName, SITE_URL))
        .then(sent => { if (sent) markWelcomeEmailSent(user.email); })
        .catch(() => {});
    }
  } catch (err) {
    if (err && err.code === 'GOOGLE_SUB_CONFLICT') {
      return res.status(409).json({ error: err.message });
    }
    console.error('Google auth error:', err);
    return res.status(500).json({ error: 'Network problem, try again' });
  }
});

/**
 * POST /api/auth/register
 */
router.post('/register', registerRateLimiter, async (req, res) => {
  try {
    const { name, email, password } = req.body || {};

    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Please enter a password.' });
    }

    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail) || cleanEmail.length > 254) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be between 8 and 128 characters long.' });
    }
    if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
      return res.status(400).json({ error: 'Password must contain at least one letter and one number.' });
    }

    await ensureUsersHydrated().catch(() => {});
    const existingUser = await getUserByEmail(cleanEmail);
    if (existingUser) {
      return res.status(400).json({ error: 'An account with this email already exists. Please log in.' });
    }

    // Hash password with bcrypt
    const passwordHash = await bcrypt.hash(password, 10);

    const user = await createNewUser({
      name,
      email: cleanEmail,
      passwordHash
    });
    await flushUsersRemotePush().catch(() => {});

    const token = signSessionToken(user);

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        createdAt: user.createdAt
      }
    });

    // Send welcome email asynchronously — never blocks response
    const userName = sanitizeSubjectName(user.name || cleanEmail.split('@')[0], 'Shopper');
    sendMail(cleanEmail, `Welcome to Haggle, ${userName}!`, getWelcomeEmailHtml(userName, SITE_URL))
      .then(sent => { if (sent) markWelcomeEmailSent(cleanEmail); })
      .catch(() => {}); // already handled inside sendMail

  } catch (err) {
    if (err && err.code === 'EMAIL_EXISTS') {
      return res.status(400).json({ error: 'An account with this email already exists. Please log in.' });
    }
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Network problem, try again' });
  }
});

/**
 * POST /api/auth/login
 */
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const ip = req.ip || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || '127.0.0.1';

    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    if (password.length > 128) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const cleanEmail = normalizeEmail(email);
    const rateLimitKey = `${cleanEmail}|${ip}`;
    const emailRateKey = `acct|${cleanEmail}`;

    // 1. Check Rate Limiting (per email+IP and looser per-account guard against IP rotation)
    const rateCheck = checkLoginRateLimit(rateLimitKey);
    if (!rateCheck.allowed) {
      return res.status(429).json({ error: rateCheck.error });
    }
    const acctRecord = loginAttempts.get(emailRateKey);
    if (acctRecord && Date.now() < acctRecord.resetAt && acctRecord.count >= 15) {
      return res.status(429).json({ error: 'Too many failed login attempts for this account. Please try again later.' });
    }

    // 2. Ensure remote user store finished hydrating, then lookup user by normalized email
    await ensureUsersHydrated().catch(() => {});
    const user = await getUserByEmail(cleanEmail);

    // 3. Constant-time password check (uses dummy hash for missing or Google-only accounts)
    const DUMMY_HASH = '$2a$10$7EqJtq98hPqEX7fNZaFWoOhiMbxC2/gIer3i2.f4Lh5gQ.Pquf6uG';
    const rawStoredHash = user?.passwordHash || user?.password || '';
    const isBcryptHash = typeof rawStoredHash === 'string' && rawStoredHash.startsWith('$2');
    const hashToCompare = isBcryptHash ? rawStoredHash : DUMMY_HASH;
    const passwordMatch = await bcrypt.compare(password, hashToCompare);

    if (!user || !isBcryptHash || !passwordMatch) {
      recordFailedLogin(rateLimitKey);
      recordFailedLogin(emailRateKey);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Reset rate limiter on successful authentication
    resetLoginAttempts(rateLimitKey);
    resetLoginAttempts(emailRateKey);

    const token = signSessionToken(user);
    const wishlist = await getWishlist(user.id);

    res.json({
      success: true,
      token,
      user: serializeUserResponse(user),
      wishlist
    });

    // If welcome email was never sent, send it now (catch-up on existing users who signed up before this feature)
    if (!user.welcomeEmailSent) {
      const userName = sanitizeSubjectName(user.name || cleanEmail.split('@')[0], 'Shopper');
      sendMail(cleanEmail, `Welcome to Haggle, ${userName}!`, getWelcomeEmailHtml(userName, SITE_URL))
        .then(sent => { if (sent) markWelcomeEmailSent(cleanEmail); })
        .catch(() => {});
    }

  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Network problem, try again' });
  }
});

/**
 * GET /api/me & GET /api/auth/me
 * Single source of truth for both header and profile page
 */
export async function handleMeEndpoint(req, res) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Session expired or not logged in' });
  }

  const decoded = verifySessionToken(token);
  if (!decoded || !decoded.id) {
    return res.status(401).json({ error: 'Session expired or invalid' });
  }

  try {
    const user = await getUserById(decoded.id);
    if (!user) {
      return res.status(404).json({ error: 'User account not found' });
    }
    if ((decoded.tv || 0) !== (user.tokenVersion || 0)) {
      return res.status(401).json({ error: 'Session expired due to a password change. Please log in again.' });
    }

    const wishlist = await getWishlist(user.id);

    res.json({
      user: serializeUserResponse(user),
      wishlistCount: wishlist.length,
      wishlist
    });
  } catch (err) {
    console.error('Me endpoint error:', err);
    res.status(500).json({ error: 'Network problem, try again' });
  }
}

router.get('/me', handleMeEndpoint);
router.get('/profile', handleMeEndpoint);

/**
 * PUT /api/auth/profile — Update name or password
 */
router.put('/profile', requireAuth, profilePasswordRateLimiter, async (req, res) => {
  try {
    const { name, currentPassword, newPassword, confirmPassword } = req.body || {};
    const user = await getUserById(req.userId);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const updates = {};
    let passwordChanged = false;

    if (typeof name === 'string') {
      const cleanName = name.replace(/[\r\n\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
      if (cleanName) {
        updates.name = cleanName;
      }
    }

    if (newPassword !== undefined && newPassword !== '') {
      const storedHash = user.passwordHash || user.password || '';
      if (!String(storedHash).startsWith('$2')) {
        return res.status(400).json({ error: 'This account uses Google Sign-In. Manage your password in your Google account.' });
      }
      const pwdCheckKey = `pwdchg|${user.id}`;
      const rateCheck = checkLoginRateLimit(pwdCheckKey);
      if (!rateCheck.allowed) {
        return res.status(429).json({ error: rateCheck.error });
      }
      if (typeof newPassword !== 'string' || typeof currentPassword !== 'string' || !currentPassword) {
        return res.status(400).json({ error: 'Current password is required to set a new password.' });
      }
      if (currentPassword.length > 128) {
        recordFailedLogin(pwdCheckKey);
        return res.status(400).json({ error: 'Wrong password' });
      }
      const match = await bcrypt.compare(currentPassword, storedHash);
      if (!match) {
        recordFailedLogin(pwdCheckKey);
        return res.status(400).json({ error: 'Wrong password' });
      }
      resetLoginAttempts(pwdCheckKey);
      if (newPassword.length < 8 || newPassword.length > 128) {
        return res.status(400).json({ error: 'New password must be between 8 and 128 characters long.' });
      }
      if (!/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
        return res.status(400).json({ error: 'New password must contain at least one letter and one number.' });
      }
      if (confirmPassword !== undefined && newPassword !== confirmPassword) {
        return res.status(400).json({ error: 'New passwords do not match.' });
      }
      updates.passwordHash = await bcrypt.hash(newPassword, 10);
      passwordChanged = true;
    }

    const updatedUser = await updateProfile(req.userId, updates);
    if (passwordChanged) {
      await flushUsersRemotePush().catch(() => {});
    }
    const refreshedToken = passwordChanged
      ? signSessionToken(updatedUser)
      : undefined;

    res.json({
      success: true,
      message: 'Profile updated successfully',
      ...(refreshedToken ? { token: refreshedToken } : {}),
      user: serializeUserResponse({ ...user, ...updatedUser })
    });

    if (passwordChanged) {
      sendMail(updatedUser.email, 'Your Haggle password was changed', getPasswordChangedEmailHtml(), '', { urgent: true }).catch(() => {});
    }
  } catch (err) {
    console.error('Update profile error:', err);
    res.status(500).json({ error: 'Network problem, try again' });
  }
});

/**
 * POST /api/auth/logout
 */
router.post('/logout', (req, res) => {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (token) {
    revokeToken(token);
  }
  res.json({ success: true, message: 'Logged out successfully' });
});

// ─── Forgot Password / OTP Flow ────────────────────────────────────────────────

// In-memory OTP cooldown tracker (email → timestamp of last OTP send)
const otpCooldowns = new Map();
const OTP_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MAX_TRACKED_COOLDOWNS = 2000;

function recordOtpCooldown(emailKey, timestamp) {
  if (otpCooldowns.size >= MAX_TRACKED_COOLDOWNS) {
    for (const [k, t] of otpCooldowns.entries()) {
      if (timestamp - t >= OTP_COOLDOWN_MS) otpCooldowns.delete(k);
    }
    if (otpCooldowns.size >= MAX_TRACKED_COOLDOWNS) {
      const oldest = otpCooldowns.keys().next().value;
      if (oldest !== undefined) otpCooldowns.delete(oldest);
    }
  }
  otpCooldowns.set(emailKey, timestamp);
}

/**
 * POST /api/auth/forgot-password
 * Generates a 6-digit OTP, stores its hash + expiry, emails it.
 * Always returns the same generic message (no email enumeration).
 */
router.post('/forgot-password', otpRateLimiter, async (req, res) => {
  // Always respond with the same message to prevent email enumeration
  const GENERIC_RESPONSE = { success: true, message: 'If this email is registered, an OTP has been sent.' };

  try {
    const { email } = req.body || {};
    if (!email || typeof email !== 'string') {
      return res.json(GENERIC_RESPONSE);
    }

    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      return res.json(GENERIC_RESPONSE);
    }

    // If email service is not configured globally, return 503 before cooldown/lookup (no lockout or enumeration)
    if (!isMailerConfigured()) {
      console.error('[auth] Cannot send OTP email: neither GMAIL_WEBHOOK_URL nor EMAIL_USER/EMAIL_PASS is configured.');
      return res.status(503).json({
        success: false,
        emailConfigured: false,
        error: 'Email service is not configured yet on the server. Please contact support.'
      });
    }

    // Track cooldown uniformly for both registered and unregistered emails to prevent enumeration
    const lastSent = otpCooldowns.get(cleanEmail);
    const now = Date.now();
    if (lastSent && now - lastSent < OTP_COOLDOWN_MS) {
      const waitSecs = Math.ceil((OTP_COOLDOWN_MS - (now - lastSent)) / 1000);
      return res.status(429).json({ error: `Please wait ${waitSecs} seconds before requesting another OTP.` });
    }
    recordOtpCooldown(cleanEmail, now);

    await ensureUsersHydrated().catch(() => {});
    const user = await getUserByEmail(cleanEmail);
    if (!user) {
      // Return generic response — don't reveal if email exists
      return res.json(GENERIC_RESPONSE);
    }

    // Generate a random 6-digit OTP (upper bound is exclusive)
    const otp = String(crypto.randomInt(100000, 1000000));

    // Hash the OTP — never store plaintext
    const otpHash = await bcrypt.hash(otp, 8);
    const expiresAt = new Date(now + 10 * 60 * 1000).toISOString(); // 10 minutes

    storeOtpForUser(cleanEmail, otpHash, expiresAt);
    await flushUsersRemotePush().catch(() => {});

    // Dispatch email without leaking account existence (failure reason is recorded in mailer status)
    sendMail(cleanEmail, 'Your Haggle password reset code', getOtpEmailHtml(otp), '', { urgent: true })
      .then(delivered => {
        if (!delivered) {
          console.error('[auth] OTP email delivery failed. Check GMAIL_WEBHOOK_URL, RESEND_API_KEY, or Gmail App Password.');
        }
      })
      .catch(() => {
        console.error('[auth] OTP email delivery error.');
      });

    return res.json(GENERIC_RESPONSE);
  } catch (err) {
    console.error('Forgot password error:', err);
    return res.status(500).json({ success: false, error: 'Could not process OTP request. Please try again.' });
  }
});

/**
 * Helper to dispatch OTP via Meta WhatsApp Cloud API (Official) or CallMeBot.
 *
 * Production (any customer): set WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, and
 * WHATSAPP_TEMPLATE_NAME (approved Authentication template in Meta Business Manager).
 * Testing (within 24h customer window): WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID works
 * with plain text messages automatically when WHATSAPP_TEMPLATE_NAME is omitted.
 */
async function sendWhatsAppOtp(phoneDigits, otp, purpose = 'reset') {
  const label = purpose === 'login'
    ? 'sign-in code'
    : (purpose === 'link' ? 'verification code' : 'password reset OTP');
  const message = `Your Haggle ${label} is: ${otp}. It is valid for 10 minutes. Do not share it with anyone.`;

  // Option 1: Meta WhatsApp Cloud API (Official — Works for All Customers)
  const waToken = (process.env.WHATSAPP_TOKEN || '').trim();
  const waPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const waTemplateName = (process.env.WHATSAPP_TEMPLATE_NAME || '').trim();
  const waTemplateLang = (process.env.WHATSAPP_TEMPLATE_LANG || 'en_US').trim();
  const rawVersion = (process.env.WHATSAPP_API_VERSION || 'v20.0').trim();
  const waApiVersion = /^v\d{1,2}\.\d$/.test(rawVersion) ? rawVersion : 'v20.0';

  if (waToken && waPhoneId) {
    const endpoint = `https://graph.facebook.com/${waApiVersion}/${waPhoneId}/messages`;
    const headers = {
      'Authorization': `Bearer ${waToken}`,
      'Content-Type': 'application/json'
    };

    // 1a. Try approved Authentication Template first when configured (required for production OTPs)
    if (waTemplateName) {
      const templatePayload = {
        messaging_product: 'whatsapp',
        to: phoneDigits,
        type: 'template',
        template: {
          name: waTemplateName,
          language: { code: waTemplateLang },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: String(otp) }]
            },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: String(otp) }]
            }
          ]
        }
      };

      const tplRes = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(templatePayload),
        signal: AbortSignal.timeout(10000)
      });
      if (tplRes.ok) {
        console.info(`[whatsapp] ✓ OTP template "${waTemplateName}" sent to ${maskPhone(phoneDigits)} via Meta Cloud API`);
        return { ok: true, provider: 'meta-template' };
      }
      const tplErr = await tplRes.text().catch(() => '');
      console.warn(`[whatsapp] Meta template "${waTemplateName}" failed (${tplRes.status}): ${tplErr.slice(0, 200)}`);
    }

    // 1b. Direct text message (works in Meta test sandbox / within 24h user-initiated window)
    const textRes = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: phoneDigits,
        type: 'text',
        text: { body: message }
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (textRes.ok) {
      console.info(`[whatsapp] ✓ OTP text sent to ${maskPhone(phoneDigits)} via Meta WhatsApp Cloud API`);
      return { ok: true, provider: 'meta-text' };
    }
    const errBody = await textRes.text().catch(() => '');
    console.warn(`[whatsapp] Meta Cloud API failed (${textRes.status}): ${errBody.slice(0, 200)}`);
  }

  // Option 2: CallMeBot (Free personal WhatsApp API fallback)
  const callmebotKey = (process.env.CALLMEBOT_APIKEY || '').trim();
  if (callmebotKey) {
    const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phoneDigits)}&text=${encodeURIComponent(message)}&apikey=${encodeURIComponent(callmebotKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      console.info(`[whatsapp] ✓ OTP sent to ${maskPhone(phoneDigits)} via CallMeBot`);
      return { ok: true, provider: 'callmebot' };
    }
  }

  return { ok: false, configured: Boolean((waToken && waPhoneId) || callmebotKey) };
}

let whatsappSenderOverride = null;
export function setWhatsAppSenderForTests(fn) {
  whatsappSenderOverride = typeof fn === 'function' ? fn : null;
}

function isWhatsAppGatewayConfigured() {
  if (whatsappSenderOverride) return true;
  const hasMeta = Boolean((process.env.WHATSAPP_TOKEN || '').trim() && (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim());
  const hasCallMeBot = Boolean((process.env.CALLMEBOT_APIKEY || '').trim());
  return hasMeta || hasCallMeBot;
}

async function dispatchWhatsAppOtp(phoneDigits, otp, purpose = 'reset') {
  if (whatsappSenderOverride) {
    return whatsappSenderOverride(phoneDigits, otp, purpose);
  }
  return sendWhatsAppOtp(phoneDigits, otp, purpose);
}

/**
 * GET /api/auth/whatsapp-status
 * Safe health check indicating whether Meta WhatsApp Cloud API is configured (no secrets exposed).
 */
router.get('/whatsapp-status', (_req, res) => {
  const hasMeta = Boolean((process.env.WHATSAPP_TOKEN || '').trim() && (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim());
  const hasTemplate = Boolean((process.env.WHATSAPP_TEMPLATE_NAME || '').trim());
  const hasCallMeBot = Boolean((process.env.CALLMEBOT_APIKEY || '').trim());
  res.json({
    configured: isWhatsAppGatewayConfigured(),
    provider: hasMeta ? 'meta-cloud-api' : (hasCallMeBot ? 'callmebot' : (whatsappSenderOverride ? 'test-override' : 'none')),
    templateMode: hasMeta && hasTemplate
  });
});

/**
 * GET /api/auth/email-status
 * Safe non-secret health check for Sign-In & Forgot-Password UI.
 * Never exposes credentials, recipient emails, or account existence.
 */
router.get('/email-status', (_req, res) => {
  const mailer = getMailerStatus();
  const persistence = getUsersPersistenceStatus();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    emailConfigured: Boolean(mailer.configured),
    channels: {
      webhook: Boolean(mailer.channels?.webhook),
      resend: Boolean(mailer.channels?.resend),
      smtp: Boolean(mailer.channels?.smtp)
    },
    lastSuccess: mailer.lastSuccess,
    lastErrorReason: mailer.lastErrorReason || null,
    persistenceMode: persistence.mode,
    remotePersistenceConfigured: Boolean(persistence.remoteConfigured),
    remoteLastSyncedAt: persistence.remoteLastSyncedAt || null,
    remoteLastError: persistence.remoteLastError || null
  });
});

/**
 * POST /api/auth/whatsapp/link/request
 * Sends a 6-digit verification OTP to link a WhatsApp number to the signed-in user's account.
 */
router.post('/whatsapp/link/request', requireAuth, waLinkRateLimiter, async (req, res) => {
  try {
    const { phone } = req.body || {};
    const digits = normalizePhone(phone);
    if (!digits) {
      return res.status(400).json({ error: 'Please enter a valid WhatsApp number with country code (e.g. 919876543210).' });
    }

    if (!isWhatsAppGatewayConfigured()) {
      return res.status(503).json({
        success: false,
        whatsappConfigured: false,
        error: 'WhatsApp gateway is not configured on the server yet.'
      });
    }

    const cooldownKey = `wa-link|${req.userId}`;
    const lastSent = otpCooldowns.get(cooldownKey);
    const now = Date.now();
    if (lastSent && now - lastSent < OTP_COOLDOWN_MS) {
      const waitSecs = Math.ceil((OTP_COOLDOWN_MS - (now - lastSent)) / 1000);
      return res.status(429).json({ error: `Please wait ${waitSecs} seconds before requesting another code.` });
    }

    // Check if another account already verified this number
    const existingOwner = await getUserByVerifiedPhone(digits);
    if (existingOwner && String(existingOwner.id) !== String(req.userId)) {
      return res.status(400).json({ error: 'This WhatsApp number is already linked to another account.' });
    }

    recordOtpCooldown(cooldownKey, now);

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = await bcrypt.hash(otp, 8);
    const expiresAt = new Date(now + 10 * 60 * 1000).toISOString();

    const waRes = await dispatchWhatsAppOtp(digits, otp, 'link');
    if (!waRes || !waRes.ok) {
      return res.status(502).json({ error: 'Could not deliver WhatsApp code. Please verify your number and try again.' });
    }

    storePendingPhoneOtp(req.userId, digits, otpHash, expiresAt);
    return res.json({
      success: true,
      phoneMasked: maskPhoneNumber(digits),
      message: `A 6-digit verification code has been sent to ${maskPhoneNumber(digits)} on WhatsApp.`
    });
  } catch (err) {
    console.error('WhatsApp link request error:', err);
    return res.status(500).json({ error: 'Could not send WhatsApp verification code.' });
  }
});

/**
 * POST /api/auth/whatsapp/link/verify
 * Verifies the 6-digit OTP and marks the WhatsApp number as verified on the user's account.
 */
router.post('/whatsapp/link/verify', requireAuth, otpVerifyRateLimiter, async (req, res) => {
  try {
    const { otp } = req.body || {};
    const cleanOtp = typeof otp === 'string' ? otp.trim() : '';
    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit verification code.' });
    }

    const user = await getUserById(req.userId);
    if (!user || !user.pendingPhone || !user.phoneOtpHash || !user.phoneOtpExpiry) {
      return res.status(400).json({ error: 'No pending WhatsApp verification. Please request a new code.' });
    }
    if (Date.now() > new Date(user.phoneOtpExpiry).getTime()) {
      return res.status(400).json({ error: 'Code expired. Please request a new WhatsApp code.' });
    }
    if ((user.phoneOtpAttempts || 0) >= 5) {
      return res.status(400).json({ error: 'Too many failed attempts. Please request a new WhatsApp code.' });
    }

    const valid = await bcrypt.compare(cleanOtp, user.phoneOtpHash);
    if (!valid) {
      const attempts = incrementPhoneOtpAttempts(req.userId);
      const remaining = Math.max(0, 5 - attempts);
      return res.status(400).json({
        error: remaining > 0
          ? `Invalid code. ${remaining} attempt(s) remaining.`
          : 'Too many failed attempts. Please request a new WhatsApp code.'
      });
    }

    const linked = finalizePhoneVerification(req.userId, user.pendingPhone);
    return res.json({
      success: true,
      ...linked,
      message: 'WhatsApp number verified and linked! You can now sign in with WhatsApp.'
    });
  } catch (err) {
    if (err && err.code === 'PHONE_EXISTS') {
      return res.status(400).json({ error: err.message });
    }
    console.error('WhatsApp link verify error:', err);
    return res.status(500).json({ error: 'Could not verify WhatsApp code.' });
  }
});

/**
 * DELETE /api/auth/whatsapp/link
 * Unlinks the verified WhatsApp number from the signed-in user's account.
 */
router.delete('/whatsapp/link', requireAuth, async (req, res) => {
  try {
    unlinkUserPhone(req.userId);
    return res.json({
      success: true,
      phoneVerified: false,
      phoneMasked: null,
      message: 'WhatsApp number unlinked from your account.'
    });
  } catch (err) {
    console.error('WhatsApp unlink error:', err);
    return res.status(500).json({ error: 'Could not unlink WhatsApp number.' });
  }
});

/**
 * POST /api/auth/login/whatsapp/request
 * Sends a 6-digit single-use sign-in OTP to a verified linked WhatsApp number.
 * Always returns the same neutral message to prevent phone-number enumeration.
 */
router.post('/login/whatsapp/request', otpRateLimiter, async (req, res) => {
  const GENERIC_LOGIN_WA = {
    success: true,
    channel: 'whatsapp',
    message: 'If this WhatsApp number is linked to an account, a 6-digit sign-in code has been sent.'
  };

  try {
    const { phone } = req.body || {};
    const digits = normalizePhone(phone);
    if (!digits) {
      return res.status(400).json({ error: 'Please enter a valid WhatsApp number with country code (e.g. 919876543210).' });
    }

    if (!isWhatsAppGatewayConfigured()) {
      return res.status(503).json({
        success: false,
        whatsappConfigured: false,
        error: 'WhatsApp sign-in is not configured on the server yet.'
      });
    }

    const cooldownKey = `wa-login|${digits}`;
    const lastSent = otpCooldowns.get(cooldownKey);
    const now = Date.now();
    if (lastSent && now - lastSent < OTP_COOLDOWN_MS) {
      const waitSecs = Math.ceil((OTP_COOLDOWN_MS - (now - lastSent)) / 1000);
      return res.status(429).json({ error: `Please wait ${waitSecs} seconds before requesting another sign-in code.` });
    }
    recordOtpCooldown(cooldownKey, now);

    const user = await getUserByVerifiedPhone(digits);
    if (!user) {
      return res.json(GENERIC_LOGIN_WA);
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = await bcrypt.hash(otp, 8);
    const expiresAt = new Date(now + 10 * 60 * 1000).toISOString();

    const waRes = await dispatchWhatsAppOtp(digits, otp, 'login');
    if (waRes && waRes.ok) {
      storeWaLoginOtp(user.id, otpHash, expiresAt);
    } else {
      console.warn('[whatsapp] Sign-in OTP delivery failed for verified account.');
    }

    return res.json(GENERIC_LOGIN_WA);
  } catch (err) {
    console.error('WhatsApp login request error:', err);
    return res.status(500).json({ error: 'Could not request WhatsApp sign-in code.' });
  }
});

/**
 * POST /api/auth/login/whatsapp/verify
 * Verifies the single-use 6-digit WhatsApp OTP and signs the user in with a JWT session.
 */
router.post('/login/whatsapp/verify', otpVerifyRateLimiter, async (req, res) => {
  try {
    const { phone, otp } = req.body || {};
    const digits = normalizePhone(phone);
    const cleanOtp = typeof otp === 'string' ? otp.trim() : '';
    if (!digits) {
      return res.status(400).json({ error: 'Please enter a valid WhatsApp number with country code.' });
    }
    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit sign-in code.' });
    }

    const user = await getUserByVerifiedPhone(digits);
    const DUMMY_HASH = '$2a$10$7EqJtq98hPqEX7fNZaFWoOhiMbxC2/gIer3i2.f4Lh5gQ.Pquf6uG';
    if (!user || !user.waLoginOtpHash || !user.waLoginOtpExpiry) {
      await bcrypt.compare(cleanOtp, DUMMY_HASH);
      return res.status(400).json({ error: 'Invalid or expired sign-in code. Please request a new one.' });
    }

    if (Date.now() > new Date(user.waLoginOtpExpiry).getTime()) {
      clearWaLoginOtp(user.id);
      return res.status(400).json({ error: 'Sign-in code expired. Please request a new one.' });
    }

    if ((user.waLoginOtpAttempts || 0) >= 5) {
      return res.status(400).json({ error: 'Too many failed attempts. Please request a new sign-in code.' });
    }

    const valid = await bcrypt.compare(cleanOtp, user.waLoginOtpHash);
    if (!valid) {
      const attempts = incrementWaLoginOtpAttempts(user.id);
      const remaining = Math.max(0, 5 - attempts);
      return res.status(400).json({
        error: remaining > 0
          ? `Invalid sign-in code. ${remaining} attempt(s) remaining.`
          : 'Too many failed attempts. Please request a new sign-in code.'
      });
    }

    // Consume OTP immediately (single-use)
    clearWaLoginOtp(user.id);

    const token = signSessionToken(user);
    const wishlist = await getWishlist(user.id);

    return res.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phoneVerified: true,
        phoneMasked: maskPhoneNumber(user.phone),
        createdAt: user.createdAt
      },
      wishlist
    });
  } catch (err) {
    console.error('WhatsApp login verify error:', err);
    return res.status(500).json({ error: 'Could not verify WhatsApp sign-in code.' });
  }
});

/**
 * POST /api/auth/forgot-password-whatsapp
 * Sends a 6-digit password reset OTP ONLY to the verified phone number linked to the user's account.
 * Never sends an account's reset OTP to an arbitrary user-supplied phone number.
 */
router.post('/forgot-password-whatsapp', otpRateLimiter, async (req, res) => {
  const GENERIC_WA_RESPONSE = {
    success: true,
    channel: 'whatsapp',
    message: 'If this email has a matching verified WhatsApp number on file, an OTP has been sent.'
  };

  try {
    const { email, phone } = req.body || {};
    if (typeof phone !== 'string' || phone.length > 32) {
      return res.status(400).json({ error: 'Please enter a valid mobile number with country code (e.g. 919876543210).' });
    }
    const digits = phone.replace(/\D/g, '');
    if (!digits || digits.length < 10 || digits.length > 15) {
      return res.status(400).json({ error: 'Please enter a valid mobile number with country code (e.g. 919876543210).' });
    }

    if (!isWhatsAppGatewayConfigured()) {
      return res.status(503).json({
        success: false,
        whatsappConfigured: false,
        error: 'WhatsApp OTP gateway is not configured on the server yet.'
      });
    }

    const cleanEmail = (typeof email === 'string' && email.length <= 254) ? normalizeEmail(email) : '';
    if (cleanEmail) {
      const lastSent = otpCooldowns.get(cleanEmail);
      const now = Date.now();
      if (lastSent && now - lastSent < OTP_COOLDOWN_MS) {
        const waitSecs = Math.ceil((OTP_COOLDOWN_MS - (now - lastSent)) / 1000);
        return res.status(429).json({ error: `Please wait ${waitSecs} seconds before requesting another OTP.` });
      }
      recordOtpCooldown(cleanEmail, now);
    }

    const user = cleanEmail ? await getUserByEmail(cleanEmail) : null;

    // Require an exact match against a verified phone number saved on the user's account
    const registeredDigits = user && user.phone && user.phoneVerified === true
      ? String(user.phone).replace(/\D/g, '')
      : '';
    const bufA = Buffer.from(digits);
    const bufB = Buffer.from(registeredDigits);
    const phonesMatch = registeredDigits.length >= 10 &&
      bufA.length === bufB.length &&
      crypto.timingSafeEqual(bufA, bufB);

    if (!user || !phonesMatch) {
      return res.json(GENERIC_WA_RESPONSE);
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = await bcrypt.hash(otp, 8);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const waResult = await dispatchWhatsAppOtp(registeredDigits, otp, 'reset');
    if (waResult && waResult.ok) {
      storeOtpForUser(cleanEmail, otpHash, expiresAt);
    } else {
      console.warn('[whatsapp] OTP delivery failed for verified account.');
    }

    return res.json(GENERIC_WA_RESPONSE);
  } catch (err) {
    console.error('WhatsApp OTP error:', err);
    return res.status(500).json({ error: 'Could not send WhatsApp OTP. Please try again.' });
  }
});

/**
 * POST /api/auth/verify-otp
 * Validates OTP against hash + expiry. Returns a short-lived single-use reset token.
 */
router.post('/verify-otp', otpVerifyRateLimiter, async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    if (typeof email !== 'string' || typeof otp !== 'string') {
      return res.status(400).json({ error: 'Email and OTP are required.' });
    }
    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit OTP code.' });
    }

    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail || cleanEmail.length > 254) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    const user = await getUserByEmail(cleanEmail);

    if (!user || !user.otpHash || !user.otpExpiry) {
      await bcrypt.compare(cleanOtp, '$2a$10$7EqJtq98hPqEX7fNZaFWoOhiMbxC2/gIer3i2.f4Lh5gQ.Pquf6uG');
      return res.status(400).json({ error: 'Invalid or expired OTP. Please request a new one.' });
    }

    // Check expiry
    if (Date.now() > new Date(user.otpExpiry).getTime()) {
      return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
    }

    // Check attempt limit (max 5)
    if ((user.otpAttempts || 0) >= 5) {
      return res.status(400).json({ error: 'Too many failed attempts. Please request a new OTP.' });
    }

    // Verify OTP
    const isValid = await bcrypt.compare(cleanOtp, user.otpHash);
    if (!isValid) {
      const attempts = incrementOtpAttempts(cleanEmail);
      const remaining = Math.max(0, 5 - attempts);
      return res.status(400).json({
        error: remaining > 0
          ? `Invalid OTP. ${remaining} attempt(s) remaining.`
          : 'Too many failed attempts. Please request a new OTP.'
      });
    }

    // OTP valid — generate a single-use reset token (random 48-char hex)
    const resetToken = crypto.randomBytes(24).toString('hex');
    const resetTokenExpiry = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 min

    storeResetToken(cleanEmail, resetToken, resetTokenExpiry);
    await flushUsersRemotePush().catch(() => {});

    return res.json({ success: true, resetToken });
  } catch (err) {
    console.error('Verify OTP error:', err);
    return res.status(500).json({ error: 'Network problem, try again.' });
  }
});

/**
 * POST /api/auth/reset-password
 * Accepts a valid reset token + new password, updates password, sends confirmation email.
 */
router.post('/reset-password', otpVerifyRateLimiter, async (req, res) => {
  try {
    const { resetToken, newPassword, confirmPassword } = req.body || {};

    if (!resetToken || typeof resetToken !== 'string' || !/^[a-f0-9]{48}$/i.test(resetToken) || !newPassword || typeof newPassword !== 'string') {
      return res.status(400).json({ error: 'Invalid or expired reset token. Please request a new OTP.' });
    }

    // Validate password
    if (newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({ error: 'Password must be between 8 and 128 characters long.' });
    }
    if (!/[a-zA-Z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      return res.status(400).json({ error: 'Password must contain at least one letter and one number.' });
    }
    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'Passwords do not match.' });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const email = applyPasswordReset(resetToken, passwordHash);

    if (!email) {
      return res.status(400).json({ error: 'Invalid or expired reset token. Please request a new OTP.' });
    }
    await flushUsersRemotePush().catch(() => {});

    res.json({ success: true, message: 'Password updated successfully. Please log in with your new password.' });

    // Send confirmation email (fire-and-forget)
    sendMail(email, 'Your Haggle password was changed', getPasswordChangedEmailHtml(), '', { urgent: true }).catch(() => {});

  } catch (err) {
    console.error('Reset password error:', err);
    return res.status(500).json({ error: 'Network problem, try again.' });
  }
});

// Rate limit diagnostic email requests: max 3 requests per 10 minutes
const diagnosticAttempts = new Map();
function checkDiagnosticRateLimit(key) {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  if (diagnosticAttempts.size > 500) {
    for (const [k, v] of diagnosticAttempts.entries()) {
      if (now > v.resetAt) diagnosticAttempts.delete(k);
    }
  }
  const existing = diagnosticAttempts.get(key);
  if (!existing || now > existing.resetAt) {
    diagnosticAttempts.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= 3) return false;
  existing.count++;
  return true;
}

/**
 * POST /api/auth/diagnostic-email
 * Protected diagnostic route. Requires admin check (ADMIN_EMAIL + valid JWT),
 * rate-limited, and only ever sends to admin's own address.
 */
router.post('/diagnostic-email', async (req, res) => {
  try {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const decoded = verifySessionToken(token);
    if (!decoded || !decoded.id || !decoded.email) {
      return res.status(401).json({ error: 'Invalid or expired session token.' });
    }

    const user = await getUserById(decoded.id);
    if (!user || (decoded.tv || 0) !== (user.tokenVersion || 0)) {
      return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    }

    const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    if (!adminEmail || normalizeEmail(user.email) !== adminEmail) {
      return res.status(403).json({ error: 'Admin access required.' });
    }

    const ip = req.ip || req.connection?.remoteAddress || 'unknown';
    if (!checkDiagnosticRateLimit(`${adminEmail}:${ip}`)) {
      return res.status(429).json({ error: 'Too many diagnostic requests. Please wait a few minutes.' });
    }

    const sent = await sendMail(
      adminEmail,
      '🎉 Haggle Admin Email Test (Diagnostic)',
      getWelcomeEmailHtml('Admin', SITE_URL)
    );
    const status = getMailerStatus();

    if (sent) {
      return res.json({ ok: true, deliveredTo: adminEmail, channel: status.lastChannel });
    } else {
      return res.status(500).json({
        ok: false,
        error: 'Email delivery failed across all channels.',
        reason: status.lastErrorReason || 'delivery_failed',
        channels: status.channels
      });
    }
  } catch (err) {
    console.error('[auth] Diagnostic email error:', err);
    return res.status(500).json({ ok: false, error: 'Diagnostic email failed.' });
  }
});

export default router;
