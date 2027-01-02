import crypto from 'node:crypto';
export function verifyIngestToken(req) {
  const expected = String(process.env.CATALOG_INGEST_TOKEN || '').trim();
  if (!expected || expected.length < 16) {
    return { ok: false, status: 503, error: 'Catalog ingestion is not configured on this server.' };
  }
  const auth = String(req.headers.authorization || '');
  const match = auth.match(/^Bearer\s+(.+)$/i);
  const provided = match ? match[1].trim() : '';
  if (!provided) {
    return { ok: false, status: 401, error: 'Missing Bearer token.' };
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 403, error: 'Invalid ingestion token.' };
  }
  return { ok: true };
}
