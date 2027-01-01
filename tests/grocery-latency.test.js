import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

test('slow grocery sources do not hide prices or mix locations and pack sizes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-grocery-'));
  process.env.DATA_DIR = dir;
  const name = 'Amul Taaza Toned Milk';
  const rows = [
    ['500 ml', '560102', 25], ['500 ml', '560102', 29],
    ['1 L', '560102', 12], ['500 ml', '110001', 10], ['2 x 500 ml', '560102', 5]
  ].map(([unit, pincode, price], index) => ({
    storeId: 'zepto', name, unit, price, pincode,
    updatedAt: new Date(Date.now() - (5 - index) * 1000).toISOString()
  }));
  fs.writeFileSync(path.join(dir, 'grocery-catalog.json'), JSON.stringify(rows));
  const { default: router } = await import('../server/routes/grocery.js');
  const app = express();
  app.use('/api/grocery', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const request = global.fetch;
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  t.mock.method(global, 'fetch', async url => {
    await slow;
    if (String(url).includes('blinkit.com')) {
      return Response.json({ product_id: 42, name, price: 31, variant: { text: '500 ml' } });
    }
    return new Response('', { status: 404 });
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/grocery/item/dir-amul-taaza-toned-milk?pincode=560102';
  try {
    const start = Date.now();
    const initial = await (await request(url, { signal: AbortSignal.timeout(4000) })).json();
    assert.ok(Date.now() - start < 3500);
    assert.equal(initial.refreshing, true);
    assert.equal(initial.stores.length, 3);
    assert.equal(initial.lowestPrice, 29);
    release();
    const final = await (await request(url + '&poll=1')).json();
    assert.equal(final.refreshing, false);
    assert.equal(final.stores.find(s => s.storeId === 'blinkit').price, 31);
    assert.equal(final.savings, 2);
    assert.equal(final.stores.find(s => s.storeId === 'instamart').price, null);
  } finally {
    release();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('category checks every product and detail fills missing stores from numeric JSON-LD', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-category-'));
  process.env.DATA_DIR = dir;
  process.env.SERPER_API_KEY = 'fixture';
  process.env.ZENROWS_API_KEY = 'fixture';
  const { default: router, GROCERY_CATEGORIES } = await import('../server/routes/grocery.js?category-test');
  const app = express();
  app.use('/api/grocery', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const request = global.fetch;
  const queries = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    if (String(url).includes('google.serper.dev/search')) {
      queries.push(JSON.parse(options.body).q);
      return Response.json({organic: [{ title: 'Amul Gold Full Cream Milk', snippet: '500 ml pouch',
        price: 35, link: 'https://blinkit.com/prn/amul-gold/prid/10' }]});
    }
    if (String(url).includes('api.zenrows.com')) {
      const product = { '@type': 'Product', name: 'Amul Gold Full Cream Milk 500 ml', offers: {price: 37} };
      return new Response('<script type="application/ld+json">' + JSON.stringify(product) + '</script>');
    }
    return Response.json({});
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/grocery';
  try {
    const search = await (await request(base + '/search?category=dairy-bread-eggs')).json();
    const category = GROCERY_CATEGORIES.find(c => c.slug === 'dairy-bread-eggs');
    for (const item of category.items) assert.ok(queries.some(q => q.startsWith(item.query)), item.query);
    assert.equal(search.items.find(i => i.name === 'Amul Gold Full Cream Milk').prices.blinkit.price, 35);
    const item = await (await request(base + '/item/dir-amul-gold-full-cream-milk')).json();
    assert.deepEqual(item.stores.map(s => s.price).sort(), [35, 37, 37]);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
