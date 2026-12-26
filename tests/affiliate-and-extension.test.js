import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  applyAffiliateTag,
  resolveApprovedOutboundUrl,
  getAffiliateStatus,
  recordOutboundClick
} from '../server/affiliate.js';

test('Affiliate: attaches direct tags across platforms, rejects invalid tags, and falls back to CueLinks', () => {
  const saved = { ...process.env };
  try {
    delete process.env.AMAZON_AFFILIATE_TAG;
    delete process.env.FLIPKART_AFFILIATE_TAG;
    delete process.env.AJIO_AFFILIATE_TAG;
    delete process.env.CUELINKS_PUB_ID;

    // Without tags, URLs stay completely clean (no ref_source pollution)
    const rawAmz = 'https://www.amazon.in/dp/B0TEST1234';
    assert.equal(applyAffiliateTag(rawAmz, 'amazon'), rawAmz);

    // Invalid tag with spaces / injection chars is rejected
    process.env.AMAZON_AFFILIATE_TAG = 'bad tag&evil=1';
    assert.equal(applyAffiliateTag(rawAmz, 'amazon'), rawAmz);

    // Valid direct tag attaches param + ref_source
    process.env.AMAZON_AFFILIATE_TAG = 'haggle-21';
    const taggedAmz = new URL(applyAffiliateTag(rawAmz, 'amazon'));
    assert.equal(taggedAmz.searchParams.get('tag'), 'haggle-21');
    assert.equal(taggedAmz.searchParams.get('ref_source'), 'haggle');

    // Newly supported store (AJIO) works directly
    process.env.AJIO_AFFILIATE_TAG = 'ajio_haggle';
    const taggedAjio = new URL(applyAffiliateTag('https://www.ajio.com/shoe/p/12345', 'ajio'));
    assert.equal(taggedAjio.searchParams.get('aff'), 'ajio_haggle');

    // CueLinks fallback applies only when no direct tag exists for that store
    process.env.CUELINKS_PUB_ID = '998877';
    const cuelinksFk = applyAffiliateTag('https://www.flipkart.com/samsung/p/1', 'flipkart');
    assert.ok(cuelinksFk.startsWith('https://linksredirect.com/?cid=998877&source=linkkit&url='));
    assert.ok(cuelinksFk.includes(encodeURIComponent('https://www.flipkart.com/samsung/p/1')));

    // Direct tag still wins over CueLinks on Amazon
    const directAmzAgain = applyAffiliateTag(rawAmz, 'amazon');
    assert.ok(directAmzAgain.startsWith('https://www.amazon.in/'));

    // Safe non-secret status never leaks raw tag values
    const status = getAffiliateStatus();
    assert.equal(status.totalPlatforms, 12);
    assert.equal(status.cuelinksConfigured, true);
    assert.equal(status.directCount, 2);
    assert.equal(status.configuredCount, 12);
    const serialized = JSON.stringify(status);
    assert.equal(serialized.includes('haggle-21'), false);
    assert.equal(serialized.includes('998877'), false);
  } finally {
    process.env = saved;
  }
});

test('Affiliate: resolveApprovedOutboundUrl blocks open redirects, javascript:, and credentials', () => {
  assert.equal(resolveApprovedOutboundUrl('https://evil.example.com/steal'), null);
  assert.equal(resolveApprovedOutboundUrl('javascript:alert(1)'), null);
  assert.equal(resolveApprovedOutboundUrl('https://user:pass@www.amazon.in/dp/B0123'), null);
  assert.equal(resolveApprovedOutboundUrl('https://amazon.in.evil.com/dp/B0123'), null);

  const ok = resolveApprovedOutboundUrl('https://www.flipkart.com/phone/p/itm123', 'flipkart');
  assert.ok(ok);
  assert.equal(ok.platform.id, 'flipkart');
  assert.equal(ok.url, 'https://www.flipkart.com/phone/p/itm123');
});

test('Affiliate: /api/go redirects safely on approved stores and rejects external URLs', async () => {
  const savedAmz = process.env.AMAZON_AFFILIATE_TAG;
  process.env.AMAZON_AFFILIATE_TAG = 'hagglelive-21';

  const app = express();
  app.get('/api/go', (req, res) => {
    const approved = resolveApprovedOutboundUrl(String(req.query.url || ''), String(req.query.platform || ''));
    if (!approved) return res.status(400).json({ ok: false, error: 'Unapproved destination' });
    recordOutboundClick(approved.platform.id);
    return res.redirect(302, applyAffiliateTag(approved.url, approved.platform.id));
  });

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const bad = await fetch(`${baseUrl}/api/go?url=${encodeURIComponent('https://evil.example.com/')}`, { redirect: 'manual' });
    assert.equal(bad.status, 400);

    const good = await fetch(`${baseUrl}/api/go?url=${encodeURIComponent('https://www.amazon.in/dp/B0TEST999')}&platform=amazon`, { redirect: 'manual' });
    assert.equal(good.status, 302);
    const loc = good.headers.get('location') || '';
    assert.ok(loc.includes('tag=hagglelive-21'));
    assert.ok(loc.includes('ref_source=haggle'));
  } finally {
    server.close();
    if (savedAmz === undefined) delete process.env.AMAZON_AFFILIATE_TAG;
    else process.env.AMAZON_AFFILIATE_TAG = savedAmz;
  }
});
