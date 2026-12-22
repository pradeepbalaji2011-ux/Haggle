/**
 * cloudflare/storage.js — Cloudflare D1 & KV Adapter Helpers (Option 3)
 *
 * Uses parameterized D1 prepared statements (safe against SQL injection) and
 * KV JSON helpers with TTL expiration for search/detail/featured caching.
 */

export async function kvGetJson(env, key) {
  if (!env?.CACHE || !key) return null;
  try {
    return await env.CACHE.get(key, { type: 'json' });
  } catch {
    return null;
  }
}

export async function kvPutJson(env, key, value, ttlSeconds = 180) {
  if (!env?.CACHE || !key) return false;
  try {
    await env.CACHE.put(key, JSON.stringify(value), {
      expirationTtl: Math.max(60, Number(ttlSeconds) || 180)
    });
    return true;
  } catch {
    return false;
  }
}

export async function getUserByEmailD1(env, rawEmail) {
  if (!env?.DB || !rawEmail) return null;
  const email = String(rawEmail).trim().toLowerCase();
  return env.DB
    .prepare('SELECT * FROM users WHERE email = ? LIMIT 1')
    .bind(email)
    .first();
}

export async function getWishlistD1(env, userId) {
  if (!env?.DB || !userId) return [];
  const res = await env.DB
    .prepare('SELECT product_id, name, price, added_price, store, image, buy_url, saved_at FROM wishlists WHERE user_id = ? ORDER BY saved_at DESC')
    .bind(String(userId))
    .all();
  return res?.results || [];
}

export async function recordPriceHistoryD1(env, entries = []) {
  if (!env?.DB || !Array.isArray(entries) || entries.length === 0) return 0;
  const stmt = env.DB.prepare(
    'INSERT INTO price_history (product_key, product_name, store, price, currency, observed_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const now = new Date().toISOString();
  const batch = entries
    .filter(e => e && e.productKey && e.store && Number.isFinite(Number(e.price)) && Number(e.price) > 0)
    .slice(0, 50)
    .map(e => stmt.bind(
      String(e.productKey).toLowerCase(),
      String(e.name || e.productKey).slice(0, 200),
      String(e.store).slice(0, 80),
      Number(e.price),
      String(e.currency || 'INR'),
      now
    ));
  if (batch.length === 0) return 0;
  await env.DB.batch(batch);
  return batch.length;
}

export async function getPriceHistoryD1(env, productKey, limit = 180) {
  if (!env?.DB || !productKey) return [];
  const res = await env.DB
    .prepare('SELECT product_name, store, price, currency, observed_at FROM price_history WHERE product_key = ? ORDER BY observed_at DESC LIMIT ?')
    .bind(String(productKey).toLowerCase(), Math.min(500, Math.max(1, Number(limit) || 180)))
    .all();
  return res?.results || [];
}
