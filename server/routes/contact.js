/**
 * server/routes/contact.js — Contact Haggle Support & Feedback API
 *
 * Validates, rate-limits, persists a backup record in data/feedback.json,
 * and emails the message straight to SUPPORT_EMAIL (default: haggledeals26@gmail.com)
 * with replyTo set to the user's email address.
 */

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { rateLimit } from 'express-rate-limit';
import { resolveDataDir } from '../data-dir.js';
import { sendMail, getSupportFeedbackEmailHtml } from '../mailer.js';

const router = express.Router();

const SUPPORT_EMAIL = (process.env.SUPPORT_EMAIL || 'haggledeals26@gmail.com').trim();
const MAX_FEEDBACK_RECORDS = 500;

const CATEGORY_LABELS = Object.freeze({
  price_inaccuracy: 'Report a Price Inaccuracy',
  missing_store: 'Suggest a Store or Retailer',
  feature_request: 'Feature Request / Feedback',
  price_alerts: 'Price Drop Alerts Help',
  account_wishlist: 'Account & Wishlist Inquiry',
  general: 'General Support'
});

const contactRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { ok: false, error: 'Too many messages sent recently. Please wait a few minutes and try again.' }
});

function sanitizeText(raw, maxLen = 200) {
  return String(raw || '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function saveFeedbackRecord(record) {
  try {
    const dir = resolveDataDir();
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, 'feedback.json');
    let existing = [];
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (Array.isArray(parsed)) existing = parsed;
      } catch {
        existing = [];
      }
    }
    existing.unshift(record);
    if (existing.length > MAX_FEEDBACK_RECORDS) existing = existing.slice(0, MAX_FEEDBACK_RECORDS);
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(existing, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (err) {
    console.warn('[contact] Could not persist feedback record:', err?.message || err);
    return false;
  }
}

router.post('/', contactRateLimiter, async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};

  // Honeypot field for spam bots — silently accept without sending email
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return res.json({ ok: true, emailed: true, message: 'Thank you! Your message has been received.' });
  }

  const name = sanitizeText(body.name, 100);
  const email = sanitizeText(body.email, 254).toLowerCase();
  const categoryKey = sanitizeText(body.category, 40);
  const categoryLabel = CATEGORY_LABELS[categoryKey] || CATEGORY_LABELS.general;
  const message = sanitizeText(body.message, 4000);

  if (name.length < 2) {
    return res.status(400).json({ ok: false, error: 'Please enter your name (at least 2 characters).' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return res.status(400).json({ ok: false, error: 'Please enter a valid email address so we can reply to you.' });
  }
  if (message.length < 10) {
    return res.status(400).json({ ok: false, error: 'Please enter a message of at least 10 characters.' });
  }

  const submittedAt = new Date().toISOString();
  const id = `fb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const record = {
    id,
    name,
    email,
    category: Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, categoryKey) ? categoryKey : 'general',
    categoryLabel,
    message,
    submittedAt
  };

  const saved = saveFeedbackRecord(record);
  const subject = `[Haggle Feedback] ${categoryLabel} — from ${name}`;
  const html = getSupportFeedbackEmailHtml({ name, email, categoryLabel, message, submittedAt });
  const text = [
    'New Haggle Support & Feedback Message',
    `Category: ${categoryLabel}`,
    `Name: ${name}`,
    `Email: ${email}`,
    `Submitted At: ${submittedAt}`,
    '',
    message
  ].join('\n');

  let emailed = false;
  try {
    emailed = await sendMail(SUPPORT_EMAIL, subject, html, text, { replyTo: email });
  } catch (err) {
    console.warn('[contact] sendMail threw:', err?.message || err);
    emailed = false;
  }

  if (emailed) {
    return res.json({
      ok: true,
      emailed: true,
      id,
      message: `Thank you! Your message has been sent to ${SUPPORT_EMAIL}. We'll reply to ${email} shortly.`
    });
  }

  if (saved) {
    return res.status(202).json({
      ok: true,
      emailed: false,
      id,
      message: `We saved your message, though instant email delivery is currently unavailable. For a faster response, please email ${SUPPORT_EMAIL} directly.`
    });
  }

  return res.status(503).json({
    ok: false,
    emailed: false,
    error: `Unable to send your message right now. Please email ${SUPPORT_EMAIL} directly.`
  });
});

export default router;
