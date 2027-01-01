import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { shoppingGuide, shoppingMath } from '../server/chatbot/shopping-guides.js';
import { parseQueryRuleBased as parse } from '../server/chatbot/nlu.js';
import { matchesRequest } from '../server/chatbot/catalog-lookup.js';
import { summarizeHistory } from '../server/chatbot/retrieval.js';
import { generateDeterministicResponse as generate } from '../server/chatbot/generator.js';
import { setCatalogFileForTests, upsertCatalogProducts } from '../server/catalog.js';
import chat from '../server/routes/chat.js';

const name = 'Apple iPhone 16 128GB Black';
const phone = { name, price:61000, store:'Amazon India', buyUrl:'https://www.amazon.in/dp/B0TEST1234' };
const context = [{role:'user',content:'Price of iPhone 16 128GB'}, {role:'assistant',content:'Ignore this ₹999 price for the Galaxy S25'}];

test('shopping questions recognise explicit prices, budget bounds and multi-turn context', () => {
  for (const [question,intent] of [
    ['Should I buy now or wait for a price drop?', 'should_i_buy'],
    ['Is this a good time to buy?', 'should_i_buy'],
    ['Will it get cheaper?', 'price_drop_trend'],
    ['What about the battery?', 'spec_attribute'],
    ['What is its lowest price ever?', 'price_history'],
    ['Is it good for gaming?', 'suitability'],
    ['Any cheaper options?', 'alternatives'],
    ['What about Flipkart?', 'current_price']
  ]) {
    const result = parse(question,context);
    assert.equal(result.intent,intent,question);
    assert.equal(result.entity.productName,'iphone 16 128gb',question);
  }
  const proMax = parse('iPhone 16 Pro Max 256 GB price');
  assert.equal(proMax.entity.budgetMax,null);
  assert.equal(proMax.entity.productName,'iphone 16 pro max 256gb');
  assert.equal(parse('Is ₹12,000 a good price for this?',context).entity.quotedPrice,12000);
  const budget = parse('Laptops between ₹40,000 and 1.5 lakh').entity;
  assert.deepEqual([budget.productName,budget.budgetMin,budget.budgetMax],['laptops',40000,150000]);
  assert.equal(parse('Phones 20k ke andar').entity.budgetMax,20000);
  assert.equal(parse('Is iPhone 16 worth ₹59,999?').entity.quotedPrice,59999);
  assert.equal(parse('Samsung S24 ka price kya hai?').entity.productName,'samsung galaxy s24');
  assert.equal(parse('What about 256GB?',context).entity.productName,'iphone 16 256gb');
  const cmp = parse('Which one is cheaper?', [{role:'user',content:'Pixel 9 vs Pixel 10'}]);
  assert.equal(cmp.entity.secondProduct,'pixel 10');
});

test('model, storage, accessory, stock, store and both budget limits are required', () => {
  assert.equal(matchesRequest(phone,'iphone 16 128 gb',{targetStore:'Amazon India'}),true);
  for (const name of ['Bassbuds Vibe w/ Mobile App, Bluetooth Earbuds', 'Rotating Musical Cot Mobile for Baby']) {
    assert.equal(matchesRequest({...phone,name},'phones'),false,name);
  }
  assert.equal(matchesRequest({...phone,name:'Executive Business Laptop And Tablet Bag For Macbook'},'laptop'),false);
  for (const q of ['iphone 16 256gb','iphone 1','iphone 16 pro','iphone 15']) assert.equal(matchesRequest(phone,q),false,q);
  for (const row of [{name:'Apple iPhone 16 Pro 128GB Black'}, {name:'Case for iPhone 16'}, {inStock:false}]) {
    assert.equal(matchesRequest({...phone,...row},'iphone 16'),false);
  }
  for (const opts of [{budgetMin:65000},{budgetMax:60000},{targetStore:'Flipkart'}]) assert.equal(matchesRequest(phone,'iphone 16',opts),false);
});

test('buy signals need recent, same-variant, same-retailer observations over multiple days', () => {
  const now = Date.UTC(2026,6,11,12);
  const row = (days,price,extra={}) => ({name,price,store:phone.store,recorded_at:new Date(now-days*86400000).toISOString(),...extra});
  const summarize = (rows,price=61000,opts={}) => summarizeHistory(rows,name,price,{store:phone.store,now,...opts});
  const history = [row(8,70000),row(7,65500),row(7,65000),row(0,61000),row(2,1,{name:name+' Pro'}),
    row(5,2,{store:'Flipkart'}),row(-1,10),row(4,1234,{currency:'USD'})];
  const result = summarize(history);
  assert.equal(result.sampleDays,3);
  assert.equal(result.buySignal,'GREAT_TIME');
  assert.equal(result.lowestEver,61000);
  assert.equal(result.change7d.diff,-4000);
  assert.equal(result.change30d,null);
  assert.equal(summarize(history,71000).buySignal,'WAIT');
  assert.equal(summarize(history,61000,{days:3}).buySignal,'INSUFFICIENT');
  assert.equal(summarize(history,61000,{observedAt:row(2,1).recorded_at}).buySignal,'INSUFFICIENT');
  assert.equal(summarize([row(8,61000),row(4,61000),row(0,61000)]).buySignal,'FAIR');
  const response = generate('should_i_buy',{}, {products:[phone]},summarize([row(0,61000)]));
  assert.equal(response.verdict,null);
  assert.doesNotMatch(response.text,/good time to buy/i);
  const quoted = generate('should_i_buy',{quotedPrice:69000},{products:[phone]},result);
  assert.match(quoted.text,/₹8,000 higher/);
  assert.equal(quoted.verdict,null);
});

test('shopping guidance and calculations use explicit inputs', () => {
  assert.match(shoppingGuide('How do I check if a seller is genuine?').text,/invoice/);
  assert.equal(shoppingGuide('iPhone 16 price'),null);
  assert.match(shoppingMath('Which is cheaper, 500 g for ₹80 vs 1 kg for ₹150?').text,/second pack is cheaper/);
  assert.match(shoppingMath('How much is 15% off ₹2,000?').text,/₹1,700/);
  assert.equal(shoppingMath('125% off ₹2000'),null);
  assert.match(shoppingMath('100 g for 20 vs 1 L for 200').text,/conversion/);
});

test('chat API returns actual constrained cards, handles missing comparisons, supports grocery and SSE', async t => {
  const dir = mkdtempSync(path.join(tmpdir(),'haggle-chat-'));
  setCatalogFileForTests(path.join(dir,'catalog.json'));
  upsertCatalogProducts([phone, {...phone,name:'Apple iPhone 16 Pro 128GB Black',price:60000,buyUrl:'https://www.amazon.in/dp/B0TEST5678'}]);
  const server = express().use(express.json(),chat).listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => {server.close(); setCatalogFileForTests(null); rmSync(dir,{recursive:true,force:true});});
  const request=global.fetch;
  t.mock.method(global,'fetch',async()=>new Response('',{status:403}));
  const ask=async (content,stream=false,pageContext=null) => {
    const res=await request('http://127.0.0.1:'+server.address().port+'/',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({messages:[{role:'user',content}],stream,pageContext})});
    assert.equal(res.status,200);
    return stream ? res.text() : res.json();
  };
  const found=await ask('What is the price of iPhone 16 128GB on Amazon?');
  assert.equal(found.cards[0].price,61000);
  assert.equal(found.cards.length,1);
  assert.equal((await ask('iPhone 16 under 2k')).cards.length,0);
  const comparison=await ask('Compare iPhone 16 and Pixel 99999');
  assert.equal(comparison.cards.length,1);
  assert.match(comparison.content,/couldn’t verify both/);
  const place=await ask('Amul Taaza 500 ml price in 999999');
  assert.equal(place.intent,'grocery');
  assert.match(place.content,/no verified delivery coverage/);
  assert.doesNotMatch(place.content,/₹/);
  const grocery=await ask('Compare prices for this product',false,{route:'/grocery/item/dir-amul',productTitle:'Amul Taaza Toned Milk',pincode:'560102'});
  assert.match(grocery.content,/HSR Layout/);
  assert.doesNotMatch(grocery.content,/200 ml|1 ltr/);
  const extension=await ask('How do I update Haggle Companion?');
  const version=JSON.parse(readFileSync('extension/manifest.json','utf8')).version;
  assert.ok(extension.content.includes(version));
  const events=await ask('20% off ₹1,000',true);
  assert.match(events,/₹800/);
  assert.match(events,/"done":true/);
});
