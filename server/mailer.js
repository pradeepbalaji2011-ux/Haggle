/**
 * server/mailer.js — Multi-Channel Email Dispatcher
 *
 * Primary: Google Apps Script Webhook (Port 443 / HTTPS)
 *   - Completely immune to cloud firewall port blocking on Render/AWS/Heroku
 *   - Uses GMAIL_WEBHOOK_URL with MAIL_WEBHOOK_SECRET verification
 *
 * Fallback: Nodemailer SMTP (Port 587 / 465)
 */

import nodemailer from 'nodemailer';

const SITE_URL = process.env.SITE_URL || 'https://www.haggledeals.in';

function getWebhookUrl() {
  const url = process.env.GMAIL_WEBHOOK_URL ? process.env.GMAIL_WEBHOOK_URL.trim() : null;
  return url || null;
}

function getWebhookSecret() {
  return (process.env.MAIL_WEBHOOK_SECRET || '').trim();
}

function getResendConfig() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = (process.env.RESEND_FROM || '').trim() || 'Haggle <onboarding@resend.dev>';
  return { apiKey, from };
}

function sanitizeEmailHeader(value = '', maxLen = 200) {
  return String(value || '')
    .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function getSmtpCredentials() {
  const user = sanitizeEmailHeader(process.env.EMAIL_USER || '', 254).replace(/["<>]/g, '');
  const pass = (process.env.EMAIL_PASS || '').replace(/[\s\r\n"']/g, '');
  return { user, pass };
}

// Non-sensitive runtime delivery telemetry (never stores recipient addresses or secrets)
let lastEmailStatus = {
  lastChannel: null,
  lastSuccess: null,
  lastErrorReason: null,
  lastAttemptAt: null
};

function recordEmailStatus(channel, success, errorReason = null) {
  lastEmailStatus = {
    lastChannel: channel,
    lastSuccess: Boolean(success),
    lastErrorReason: success ? null : String(errorReason || 'delivery_failed').slice(0, 80),
    lastAttemptAt: new Date().toISOString()
  };
}

export function getMailerStatus() {
  const { user, pass } = getSmtpCredentials();
  const { apiKey } = getResendConfig();
  const hasWebhook = Boolean(getWebhookUrl());
  const hasResend = Boolean(apiKey);
  const hasSmtp = Boolean(user && pass);
  return {
    configured: hasWebhook || hasResend || hasSmtp,
    channels: {
      webhook: hasWebhook,
      webhookHasSecret: hasWebhook && Boolean(getWebhookSecret()),
      resend: hasResend,
      smtp: hasSmtp
    },
    ...lastEmailStatus
  };
}

export function getTransporter(port = 587, secure = false) {
  const { user, pass } = getSmtpCredentials();
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000
  });
}

/**
 * Strips HTML tags to produce a clean plain-text email fallback.
 * Sending multipart/alternative (HTML + plain text) strongly improves Inbox placement.
 */
function htmlToPlainText(html = '') {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|tr|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&copy;/gi, '©')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Returns true if at least one email delivery channel is configured.
 */
export function isMailerConfigured() {
  const { user, pass } = getSmtpCredentials();
  const { apiKey } = getResendConfig();
  return Boolean(getWebhookUrl() || apiKey || (user && pass));
}

/**
 * Sends email via Google Apps Script HTTPS Webhook (Port 443)
 */
async function sendViaWebhook(to, subject, html, text, options = {}) {
  const webhookUrl = getWebhookUrl();
  if (!webhookUrl) return false;

  let webhookSecret = getWebhookSecret();
  if (!webhookSecret && !sendViaWebhook._warnedNoSecret) {
    sendViaWebhook._warnedNoSecret = true;
    console.warn('[mailer] Notice: MAIL_WEBHOOK_SECRET is empty. Set it in env to authenticate your email webhook.');
  }

  try {
    const parsed = new URL(webhookUrl);
    const host = parsed.hostname.toLowerCase();
    const isPrivateHost = host === 'localhost'
      || host === '127.0.0.1'
      || host === '::1'
      || host === '[::1]'
      || host === '169.254.169.254'
      || /^10\./.test(host)
      || /^192\.168\./.test(host)
      || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || isPrivateHost) {
      console.warn('[mailer] Refusing unsafe GMAIL_WEBHOOK_URL');
      return false;
    }
  } catch {
    console.warn('[mailer] Invalid GMAIL_WEBHOOK_URL');
    return false;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  const safeReplyTo = options?.replyTo ? sanitizeEmailHeader(options.replyTo, 254) : '';

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        secret: webhookSecret,
        to,
        subject,
        html,
        text: text || htmlToPlainText(html),
        name: 'Haggle',
        ...(safeReplyTo ? { replyTo: safeReplyTo } : {})
      }),
      signal: controller.signal
    });

    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (res.ok) {
      if (contentType.includes('text/html')) {
        console.warn('[mailer] HTTPS Webhook returned HTML instead of JSON (check Apps Script "Who has access: Anyone").');
        recordEmailStatus('webhook', false, 'webhook_returned_html_check_deploy_access');
        return false;
      }
      const data = await res.json().catch(() => ({}));
      if (data && (data.ok === true || data.success === true || data.status === 'ok')) {
        console.info(`[mailer] ✓ Email delivered via HTTPS Webhook — "${subject}"`);
        recordEmailStatus('webhook', true);
        return true;
      }
      const reason = data && typeof data.error === 'string' && data.error.trim()
        ? data.error.replace(/[\r\n\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 80)
        : 'webhook_returned_non_ok';
      console.warn(`[mailer] HTTPS Webhook returned non-ok response: ${reason}`);
      recordEmailStatus('webhook', false, reason);
      return false;
    }

    console.warn(`[mailer] HTTPS Webhook returned HTTP ${res.status}`);
    recordEmailStatus('webhook', false, `webhook_http_${res.status}`);
    return false;
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    console.warn(`[mailer] HTTPS Webhook failed (${err.message}), falling back to SMTP...`);
    recordEmailStatus('webhook', false, isTimeout ? 'webhook_timeout' : 'webhook_network_error');
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Sends email via Nodemailer SMTP fallback (tries port 587 STARTTLS, then port 465 SSL on connection error)
 */
async function sendViaSmtp(to, subject, html, text, options = {}) {
  const { user, pass } = getSmtpCredentials();
  if (!user || !pass) return false;

  const headers = {
    'Auto-Submitted': 'auto-generated',
    'X-Auto-Response-Suppress': 'OOF, AutoReply'
  };
  if (options.urgent) {
    headers['Importance'] = 'high';
    headers['Priority'] = 'urgent';
  }

  const attempts = [
    { port: 587, secure: false, label: 'smtp-587' },
    { port: 465, secure: true, label: 'smtp-465' }
  ];

  for (const attempt of attempts) {
    const transporter = getTransporter(attempt.port, attempt.secure);
    try {
      const safeReplyTo = options?.replyTo && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(options.replyTo).trim())
        ? sanitizeEmailHeader(options.replyTo, 254)
        : user;
      const info = await transporter.sendMail({
        // Use neutral transactional sender name (avoids "Deals" which triggers Spam/Promotions)
        from: `"Haggle" <${user}>`,
        replyTo: safeReplyTo,
        to,
        subject,
        text: text || htmlToPlainText(html),
        html,
        headers
      });
      console.info(`[mailer] ✓ Email delivered via ${attempt.label} — "${subject}" [msgId: ${info.messageId}]`);
      recordEmailStatus(attempt.label, true);
      return true;
    } catch (err) {
      const msg = String(err?.message || 'smtp_error');
      const isAuthErr = /535|auth|invalid login|username and password/i.test(msg);
      const isTimeout = /timeout|ETIMEDOUT|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH/i.test(msg);
      recordEmailStatus(
        attempt.label,
        false,
        isAuthErr ? 'smtp_auth_failed_check_app_password' : (isTimeout ? 'smtp_port_blocked_or_timeout' : 'smtp_send_failed')
      );
      console.warn(`[mailer] ${attempt.label} delivery failed (${msg})`);
      // Don't retry port 465 on wrong credentials
      if (isAuthErr) return false;
    } finally {
      try { transporter.close(); } catch {}
    }
  }
  return false;
}

/**
 * Sends email via Resend HTTPS API (Port 443 — works reliably on Render Free tier)
 */
async function sendViaResend(to, subject, html, text, options = {}) {
  const { apiKey, from } = getResendConfig();
  if (!apiKey) return false;
  const safeReplyTo = options?.replyTo && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(options.replyTo).trim())
    ? sanitizeEmailHeader(options.replyTo, 254)
    : '';

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from,
        to: [to],
        ...(safeReplyTo ? { reply_to: safeReplyTo } : {}),
        subject,
        html,
        text: text || htmlToPlainText(html)
      }),
      signal: controller.signal
    });
    if (res.ok) {
      console.info(`[mailer] ✓ Email delivered via Resend HTTPS API — "${subject}"`);
      recordEmailStatus('resend', true);
      return true;
    }
    const errText = await res.text().catch(() => '');
    const reason = errText ? `resend_http_${res.status}` : `resend_http_${res.status}`;
    console.warn(`[mailer] Resend API returned HTTP ${res.status}: ${errText.slice(0, 180)}`);
    recordEmailStatus('resend', false, reason);
    return false;
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    console.warn(`[mailer] Resend API failed (${err.message})`);
    recordEmailStatus('resend', false, isTimeout ? 'resend_timeout' : 'resend_network_error');
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Public Dispatch Function
 * Automatically tries HTTPS Webhook -> Resend HTTPS API -> direct SMTP.
 * Never throws — returns true if sent, false if all channels failed.
 *
 * @param {string} to
 * @param {string} subject
 * @param {string} html
 * @param {string} [text]
 * @returns {Promise<boolean>}
 */
export async function sendMail(to, subject, html, text = '', options = {}) {
  const safeTo = sanitizeEmailHeader(to, 254);
  if (!safeTo || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(safeTo)) {
    console.warn('[mailer] Invalid recipient email');
    return false;
  }
  const safeSubject = sanitizeEmailHeader(subject, 200) || 'Haggle notification';

  const plainText = text || htmlToPlainText(html);

  // 1. Try Google Apps Script HTTPS Webhook (Port 443 — always open) if configured
  if (getWebhookUrl()) {
    const webhookSuccess = await sendViaWebhook(safeTo, safeSubject, html, plainText, options);
    if (webhookSuccess) return true;
  }

  // 2. Try Resend HTTPS API (Port 443 — always open) if configured
  if (getResendConfig().apiKey) {
    const resendSuccess = await sendViaResend(safeTo, safeSubject, html, plainText, options);
    if (resendSuccess) return true;
  }

  // 3. Fallback to direct SMTP (Port 587 / 465)
  const smtpSuccess = await sendViaSmtp(safeTo, safeSubject, html, plainText, options);
  if (smtpSuccess) return true;

  console.error(`[mailer] ✗ All email delivery channels failed — "${safeSubject}"`);
  return false;
}

/**
 * Test SMTP connection (non-fatal)
 */
export async function verifyMailerConnection() {
  const webhookUrl = getWebhookUrl();
  if (webhookUrl) {
    console.log('[mailer] Email service configured via HTTPS Webhook (GMAIL_WEBHOOK_URL set)');
    return true;
  }
  if (getResendConfig().apiKey) {
    console.log('[mailer] Email service configured via Resend HTTPS API (RESEND_API_KEY set)');
    return true;
  }
  const { user, pass } = getSmtpCredentials();
  if (!user || !pass) {
    console.warn('[mailer] Notice: Neither GMAIL_WEBHOOK_URL, RESEND_API_KEY, nor EMAIL_PASS is configured. Email delivery will be skipped.');
    return false;
  }
  const transporter = getTransporter();
  try {
    await transporter.verify();
    console.log('[mailer] ✓ Direct SMTP connection verified (smtp.gmail.com:587)');
    return true;
  } catch (err) {
    console.warn(`[mailer] SMTP pre-check notice: ${err.message}.`);
    return false;
  } finally {
    try { transporter.close(); } catch {}
  }
}

// ─── Email HTML Templates ─────────────────────────────────────────────────────

const BASE_STYLE = `
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
  background: #f0fdf4;
  padding: 0;
  margin: 0;
`;

function emailWrapper(content) {
  const user = (process.env.EMAIL_USER || '').trim();
  const safeUser = escapeEmailHtml(user);
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Haggle</title>
</head>
<body style="${BASE_STYLE}">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0fdf4; padding: 32px 16px;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff; border-radius:16px; overflow:hidden; box-shadow:0 4px 24px rgba(0,0,0,0.08); max-width:600px; width:100%;">
        <!-- Header -->
        <tr>
          <td style="background:linear-gradient(135deg,#059669 0%,#047857 100%); padding:28px 32px; text-align:center;">
            <h1 style="margin:0; color:#ffffff; font-size:2rem; font-weight:900; letter-spacing:-0.5px;">Haggle</h1>
            <p style="margin:4px 0 0; color:rgba(255,255,255,0.85); font-size:0.9rem;">India's Smart Price Comparison Engine</p>
          </td>
        </tr>
        <!-- Body -->
        <tr>
          <td style="padding:32px;">
            ${content}
          </td>
        </tr>
        <!-- Footer -->
        <tr>
          <td style="background:#f9fafb; padding:20px 32px; text-align:center; border-top:1px solid #e5e7eb;">
            ${user ? `<p style="margin:0 0 8px; font-size:0.8rem; color:#6b7280;">
              To make sure our emails reach your inbox, please add<br/>
              <a href="mailto:${safeUser}" style="color:#059669; font-weight:600;">${safeUser}</a> to your contacts.
            </p>` : ''}
            <p style="margin:0; font-size:0.75rem; color:#9ca3af;">
              This email was sent by Haggle &mdash; India's Smart Price Comparison Engine.<br/>
              &copy; 2026 Haggle. All rights reserved.
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/**
 * Welcome email HTML for new/existing users
 * @param {string} name
 * @param {string} siteUrl
 */
export function getWelcomeEmailHtml(name, siteUrl = SITE_URL) {
  const user = (process.env.EMAIL_USER || '').trim();
  const safeUser = escapeEmailHtml(user);
  const firstName = escapeEmailHtml(String(name || 'Shopper').trim().split(' ')[0].slice(0, 60));
  const safeSiteUrl = (typeof siteUrl === 'string' && /^https?:\/\//i.test(siteUrl.trim()))
    ? escapeEmailHtml(siteUrl.trim())
    : escapeEmailHtml(SITE_URL);
  const content = `
    <h2 style="margin:0 0 8px; font-size:1.5rem; font-weight:800; color:#111827;">
      Welcome to Haggle, ${firstName}!
    </h2>
    <p style="margin:0 0 24px; font-size:1rem; color:#374151; line-height:1.6;">
      You've just joined thousands of smart shoppers who never overpay again. Here's what you can do:
    </p>

    <table cellpadding="0" cellspacing="0" style="width:100%; margin-bottom:24px;">
      <tr>
        <td style="padding:14px 18px; background:#f0fdf4; border-left:4px solid #059669; border-radius:0 8px 8px 0; margin-bottom:10px; display:block;">
          <strong style="color:#047857;"><span style="display:inline-block;background:#059669;color:#fff;border-radius:50%;width:20px;height:20px;text-align:center;line-height:20px;font-size:12px;margin-right:6px;">&#10003;</span>Compare prices</strong>
          <span style="color:#374151;"> across 12 top Indian stores including Amazon, Flipkart, Meesho, Myntra, Nykaa and more.</span>
        </td>
      </tr>
      <tr><td style="height:10px;"></td></tr>
      <tr>
        <td style="padding:14px 18px; background:#f0fdf4; border-left:4px solid #059669; border-radius:0 8px 8px 0;">
          <strong style="color:#047857;"><span style="display:inline-block;background:#059669;color:#fff;border-radius:50%;width:20px;height:20px;text-align:center;line-height:20px;font-size:12px;margin-right:6px;">&#8593;</span>Track price history</strong>
          <span style="color:#374151;"> and see when prices drop so you always buy at the right time.</span>
        </td>
      </tr>
      <tr><td style="height:10px;"></td></tr>
      <tr>
        <td style="padding:14px 18px; background:#f0fdf4; border-left:4px solid #059669; border-radius:0 8px 8px 0;">
          <strong style="color:#047857;"><span style="display:inline-block;background:#059669;color:#fff;border-radius:50%;width:20px;height:20px;text-align:center;line-height:20px;font-size:12px;margin-right:6px;">&#9829;</span>Save your wishlist</strong>
          <span style="color:#374151;"> and get instant price alerts the moment your dream product goes on sale.</span>
        </td>
      </tr>
    </table>

    <div style="text-align:center; margin:28px 0;">
      <a href="${safeSiteUrl}" style="display:inline-block; background:linear-gradient(135deg,#059669,#047857); color:#ffffff; text-decoration:none; padding:14px 36px; border-radius:50px; font-size:1rem; font-weight:700; letter-spacing:0.3px; box-shadow:0 4px 12px rgba(5,150,105,0.35);">
        Start Shopping →
      </a>
    </div>

    ${user ? `<p style="margin:24px 0 0; font-size:0.9rem; color:#6b7280; text-align:center; line-height:1.5;">
      Questions? Reply to this email or reach us at<br/>
      <a href="mailto:${safeUser}" style="color:#059669;">${safeUser}</a>
    </p>` : ''}
  `;
  return emailWrapper(content);
}

/**
 * OTP email HTML for forgot-password flow
 * @param {string|number} otp
 */
export function getOtpEmailHtml(otp) {
  const content = `
    <h2 style="margin:0 0 8px; font-size:1.4rem; font-weight:800; color:#111827;">
      Password Reset Code
    </h2>
    <p style="margin:0 0 24px; font-size:1rem; color:#374151; line-height:1.6;">
      We received a request to reset your Haggle password. Use the code below:
    </p>

    <div style="text-align:center; margin:28px 0;">
      <div style="display:inline-block; background:#f0fdf4; border:2px dashed #059669; border-radius:14px; padding:24px 48px;">
        <p style="margin:0 0 4px; font-size:0.8rem; font-weight:700; text-transform:uppercase; color:#059669; letter-spacing:1px;">Your OTP Code</p>
        <p style="margin:0; font-size:3rem; font-weight:900; color:#047857; letter-spacing:10px; font-family:'Courier New', monospace;">${escapeEmailHtml(otp)}</p>
      </div>
    </div>

    <div style="background:#fef9c3; border:1px solid #fde047; border-radius:10px; padding:14px 18px; margin-bottom:20px;">
      <p style="margin:0; font-size:0.9rem; color:#713f12;">
        <strong>Valid for 10 minutes only.</strong> Do not share this code with anyone.
      </p>
    </div>

    <p style="margin:0; font-size:0.85rem; color:#9ca3af; text-align:center;">
      Didn't request a password reset? Ignore this email — your account is safe.
    </p>
  `;
  return emailWrapper(content);
}

/**
 * Password changed confirmation email HTML
 */
export function getPasswordChangedEmailHtml() {
  const user = (process.env.EMAIL_USER || '').trim();
  const safeUser = escapeEmailHtml(user);
  const safeSiteUrl = (typeof SITE_URL === 'string' && /^https?:\/\//i.test(SITE_URL.trim()))
    ? escapeEmailHtml(SITE_URL.trim())
    : '#';
  const content = `
    <h2 style="margin:0 0 8px; font-size:1.4rem; font-weight:800; color:#111827;">
      Password Changed Successfully
    </h2>
    <p style="margin:0 0 24px; font-size:1rem; color:#374151; line-height:1.6;">
      Your Haggle account password was just changed. You can now log in with your new password.
    </p>

    <div style="background:#fef2f2; border:1px solid #fecaca; border-radius:10px; padding:14px 18px; margin-bottom:24px;">
      <p style="margin:0; font-size:0.9rem; color:#991b1b;">
        <strong>Did not request this change?</strong> Your account may be compromised.
        ${user ? `Please contact us immediately at <a href="mailto:${safeUser}" style="color:#dc2626;">${safeUser}</a>` : 'Please contact us immediately.'}
      </p>
    </div>

    <div style="text-align:center; margin:20px 0;">
      <a href="${safeSiteUrl}" style="display:inline-block; background:linear-gradient(135deg,#059669,#047857); color:#ffffff; text-decoration:none; padding:12px 32px; border-radius:50px; font-size:0.95rem; font-weight:700;">
        Login to Haggle →
      </a>
    </div>
  `;
  return emailWrapper(content);
}


const mailerInrFmt = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0
});

function escapeEmailHtml(str = '') {
  return String(str || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

/**
 * Price drop alert notification email HTML
 */
export function getPriceDropEmailHtml(productName, currentPrice, targetPrice, store = 'Verified Store', buyUrl = '', siteUrl = SITE_URL) {
  const safeName = escapeEmailHtml(productName || 'Tracked Product');
  const safeStore = escapeEmailHtml(store || 'Verified Store');
  const safeCurrent = mailerInrFmt.format(Number(currentPrice || 0));
  const safeTarget = mailerInrFmt.format(Number(targetPrice || 0));
  const safeUrl = (typeof buyUrl === 'string' && /^https?:\/\//i.test(buyUrl.trim()))
    ? escapeEmailHtml(buyUrl.trim())
    : escapeEmailHtml(siteUrl);

  const content = `
    <h2 style="margin:0 0 8px; font-size:1.4rem; font-weight:800; color:#111827;">
      Price Drop Alert Triggered
    </h2>
    <p style="margin:0 0 18px; font-size:1rem; color:#374151; line-height:1.6;">
      Good news! <strong>${safeName}</strong> has dropped to <strong>${safeCurrent}</strong> on <strong>${safeStore}</strong> — hitting your target of ${safeTarget}.
    </p>
    <div style="background:#ecfdf5; border:1px solid #a7f3d0; border-radius:12px; padding:16px 20px; margin-bottom:24px;">
      <p style="margin:0; font-size:1.15rem; font-weight:800; color:#065f46;">
        Live Price: ${safeCurrent} &nbsp;|&nbsp; Your Target: ${safeTarget}
      </p>
    </div>
    <div style="text-align:center; margin:20px 0;">
      <a href="${safeUrl}" style="display:inline-block; background:#007BA7; color:#ffffff; text-decoration:none; padding:12px 32px; border-radius:50px; font-size:0.95rem; font-weight:700;">
        View Offer on ${safeStore} →
      </a>
    </div>
  `;
  return emailWrapper(content);
}

/**
 * Contact Support / User Feedback email HTML sent to haggledeals26@gmail.com
 */
export function getSupportFeedbackEmailHtml({ name, email, categoryLabel, message, submittedAt }) {
  const safeName = escapeEmailHtml(name || 'Shopper');
  const safeEmail = escapeEmailHtml(email || '');
  const safeCategory = escapeEmailHtml(categoryLabel || 'General Support');
  const safeMessage = escapeEmailHtml(message || '').replace(/\r?\n/g, '<br/>');
  const safeTime = escapeEmailHtml(submittedAt || new Date().toISOString());

  const content = `
    <h2 style="margin:0 0 8px; font-size:1.35rem; font-weight:800; color:#111827;">
      New Support &amp; Feedback Message
    </h2>
    <p style="margin:0 0 18px; font-size:0.95rem; color:#4b5563;">
      Submitted via the Haggle Contact Support page. Reply directly to respond to <strong>${safeName}</strong>.
    </p>
    <table cellpadding="0" cellspacing="0" style="width:100%; border-collapse:collapse; margin-bottom:20px; border:1px solid #e5e7eb; border-radius:10px; overflow:hidden;">
      <tr>
        <td style="padding:10px 14px; background:#f9fafb; font-weight:600; color:#374151; width:130px; border-bottom:1px solid #e5e7eb;">Name</td>
        <td style="padding:10px 14px; color:#111827; border-bottom:1px solid #e5e7eb;">${safeName}</td>
      </tr>
      <tr>
        <td style="padding:10px 14px; background:#f9fafb; font-weight:600; color:#374151; border-bottom:1px solid #e5e7eb;">Email</td>
        <td style="padding:10px 14px; color:#111827; border-bottom:1px solid #e5e7eb;"><a href="mailto:${safeEmail}" style="color:#0F52BA; text-decoration:none;">${safeEmail}</a></td>
      </tr>
      <tr>
        <td style="padding:10px 14px; background:#f9fafb; font-weight:600; color:#374151; border-bottom:1px solid #e5e7eb;">Category</td>
        <td style="padding:10px 14px; color:#111827; border-bottom:1px solid #e5e7eb;">${safeCategory}</td>
      </tr>
      <tr>
        <td style="padding:10px 14px; background:#f9fafb; font-weight:600; color:#374151;">Submitted At</td>
        <td style="padding:10px 14px; color:#6b7280; font-size:0.88rem;">${safeTime}</td>
      </tr>
    </table>
    <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:16px 18px; color:#0f172a; font-size:0.95rem; line-height:1.6;">
      ${safeMessage}
    </div>
  `;
  return emailWrapper(content);
}

