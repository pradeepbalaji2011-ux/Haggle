import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { cityPresets, coordinates, coverageFor, locate, neighbourhoods, parsePin } from '../server/grocery-location.js';
import { readCityPage, readBlinkitPage, readInstamartPage } from '../server/providers/city-grocery.js';

test('pincode selection resolves known cities without defaulting unknown pincodes to Bengaluru', () => {
  assert.equal(parsePin(), '560102');
  for (const invalid of ['000000', '56x102', '56010', '', ['560102']]) assert.equal(parsePin(invalid), null);
  assert.equal(locate('999999').city, null);
  assert.equal(coordinates('999999'), null);
  assert.equal(coordinates('400001'), null);
  assert.notDeepEqual(coordinates('560102'), coordinates('560038'));
  assert.equal(neighbourhoods.length, 14);
  for (const { pin } of neighbourhoods) assert.equal(locate(pin).city, 'Bengaluru');
  assert.equal(cityPresets.length, 25);
  for (const { pin, city } of cityPresets) assert.equal(locate(pin).city, city);
});

test('unknown, city listing, observed offers and confirmed non-delivery remain distinct', () => {
  const now = Date.now();
  const reports = new Map();
  const pin = '999999';
  const area = (offers = [], time = now) => coverageFor(pin, reports, offers, time);
  assert.ok(area().stores.every(s => s.status === 'unknown'));
  assert.ok(coverageFor('560102', reports, []).stores.every(s => s.status === 'city'));
  for (const { id } of area().stores) reports.set(pin + ':' + id, { available: false, updatedAt: new Date(now - 5000).toISOString() });
  const offer = { pincode: pin, storeId: 'zepto', updatedAt: new Date(now).toISOString() };
  assert.equal(area().unavailable, true);
  assert.equal(area([{ ...offer, approximate: true }]).unavailable, true);
  assert.equal(area([offer]).stores[0].status, 'observed');
  assert.ok(area([], now + 6 * 3600000).stores.every(s => s.status === 'unknown'));
});

test('store readers reject mismatched city, pack and stock evidence', () => {
  const updated = new Date().toISOString();
  const name = 'Toned milk';
  const offers = { price: 30, priceCurrency: 'INR', availability: 'https://schema.org/InStock' };
  const item = { name, offers, url: 'https://www.zepto.com/pn/taaza/pvid/123' };
  const html = '<title>Milk in Bengaluru - Zepto</title><script id="itemListSchema">' +
    JSON.stringify({ itemListElement: [{ item }] }) + '</script><div data-is-out-of-stock="false">' +
    '<div data-slot-id="ProductName"><span>Toned milk</span><div data-slot-id="PackSize"><span>500 ml</span>' +
    '<div data-slot-id="EdlpPrice"><span>₹30</span>';
  assert.equal(readCityPage(html, 'Bengaluru', updated)[0].unit, '500 ml');
  assert.deepEqual(readCityPage(html, 'Mumbai', updated), []);
  for (const bad of [html.replace('₹30','₹20'), html.replace('PackSize','Other'), html.replace('false','true')]) {
    assert.deepEqual(readCityPage(bad, 'Bengaluru', updated), []);
  }
  const sku = { product_id: 1, price: 30, unit: '500 ml', inventory: 3, product_name: name };
  const state = { data: {location: {coords: {locality: 'Gurugram'}}},
    ui: {plpContainer: {feedData: {snippets: [{data: {atc_action: {add_to_cart: {cart_item: sku}}}}]}}} };
  const page = '<script type="application/ld+json">' + JSON.stringify({'@type':'CollectionPage',
    mainEntity:{itemListElement:[{url:'https://blinkit.com/prn/milk/prid/1',item}]}}) +
    '</script>window.grofers.PRELOADED_STATE = ' + JSON.stringify(state) + '; window.grofers.CONFIG = {}';
  assert.equal(readBlinkitPage(page, 'Gurugram', updated)[0].price, 30);
  assert.deepEqual(readBlinkitPage(page, 'Bengaluru', updated), []);
  const variation = { displayName:name, listingVariant:true, spinId:'SKU1', quantityDescription:'500 ml', category:'Milk',
    inventory:{inStock:true}, slotInfo:{isAvail:true}, price:{offerPrice:{currencyCode:'INR', units:'30'}} };
  const product = {inStock:true, isAvail:true, variations:[variation]};
  const landing = {userLocation:{address:'HSR Layout, Bengaluru, Karnataka',originalLocationSource:'seo'},
    homeV2:{data:{cards:[{card:{card:{gridElements:{infoWithStyle:{items:[product]}}}}}]}}};
  const instamart = 'href="/p/milk-SKU1" window.___INITIAL_STATE___ = ' + JSON.stringify(landing) + '; var App = {}';
  assert.equal(readInstamartPage(instamart, 'Bengaluru', updated)[0].price, 30);
  assert.deepEqual(readInstamartPage(instamart, 'Mumbai', updated), []);
});

test('ingest isolates all three stores by pin and filters blocked, ambiguous and stale offers', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'haggle-local-'));
  process.env.DATA_DIR = dir;
  process.env.CATALOG_INGEST_TOKEN = 'fixture';
  const { default: router } = await import('../server/routes/grocery.js');
  const app = express();
  app.use(express.json(), router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); fs.rmSync(dir, {recursive:true, force:true}); });
  const request = global.fetch;
  t.mock.method(global, 'fetch', async () => new Response('', {status:403}));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = async route => (await request(base + route)).json();
  const ingest = async data => (await request(base + '/ingest', {method:'POST', headers:{
    authorization:'Bearer fixture','content-type':'application/json'
  }, body: JSON.stringify(data)})).json();
  const detail = '/item/dir-amul-taaza-toned-milk?poll=1&pincode=';
  const search = '/search?category=dairy-bread-eggs&poll=1&pincode=';
  assert.equal((await request(base + search + '056102')).status, 400);
  assert.deepEqual((await get(search + '999999')).items, []);
  const name = 'Amul Taaza Toned Milk';
  const stores = ['zepto','blinkit','instamart'];
  const pin = '560102';
  const observed = new Date(Date.now() - 5000).toISOString();
  const item = {storeId:'zepto', name, unit:'500 ml', price:1, pincode:pin, updatedAt:observed};
  const items = [...stores.map((storeId,i) => ({...item, storeId, price:30+i})), {...item,pincode:'560038',price:28},
    {...item,pincode:null}, {...item,unit:'2 x 500 ml'}, {...item,unit:'1 L'}, {...item,name:name+' Combo'},
    {...item,pincode:'bad'}, {...item,updatedAt:'2000-01-01'}, {...item,inStock:false}];
  assert.equal((await ingest({items})).accepted, 8);
  const status = await get('/status?pincode=' + pin);
  assert.equal(status.stores[1].pinObservations, 1);
  assert.equal(status.stores[1].nearbyObservations, 0);
  const local = await get(detail + pin);
  assert.deepEqual(local.stores.map(s => s.price), [30,31,32]);
  assert.equal(local.savings, 2);
  const card = (await get(search + pin)).items.find(it => it.name === name);
  assert.deepEqual(stores.map(id => card.prices[id].price), [30,31,32]);
  assert.equal((await get(detail + '560038')).lowestPrice, 28);
  const elsewhere = await get(detail + '400001');
  assert.equal(elsewhere.savings, 0);
  assert.equal(elsewhere.lowestPrice, null);
  assert.ok(elsewhere.stores.every(s => !s.reference || s.reference.city === 'Mumbai'));
  const reports = stores.map(storeId => ({pincode:pin, storeId, available:false}));
  assert.equal((await ingest({coverage:reports.slice(0,1)})).coverageAccepted, 1);
  const partial = await get(detail + pin);
  assert.equal(partial.lowestPrice, 31);
  assert.deepEqual(partial.stores.map(s => s.storeId), ['blinkit','instamart']);
  await ingest({coverage:reports.slice(1)});
  const blocked = await get(search + pin);
  assert.equal(blocked.area.unavailable, true);
  assert.deepEqual(blocked.items, []);
  assert.deepEqual(blocked.references, []);
  assert.deepEqual((await get(detail + pin)).stores, []);
  await ingest({coverage:[{...reports[0], available:true}]});
  assert.equal((await get(detail + pin)).lowestPrice, null);
});
