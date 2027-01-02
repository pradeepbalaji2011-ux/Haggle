import test from 'node:test';
import assert from 'node:assert/strict';
import { advanceStore } from '../server/grocery-monitor.js';
import { pinListing } from '../server/grocery-validation.js';
import { cityTargets, installCityPage, cityRows } from '../server/providers/city-grocery.js';
import { trusted } from '../tools/grocery-browser.mjs';

const row={name:'Amul Taaza Toned Milk',unit:'500 ml',price:29,storeId:'blinkit',
  buyUrl:'https://blinkit.com/prn/amul-taaza/prid/123',pincode:'560102',confirmedPin:'560102',
  inStock:true,standardPrice:true,updatedAt:new Date().toISOString()};

test('browser uploads require a matching PIN, a public product link, standard price and recent stock',()=>{
  const price=pinListing({...row,address:'Never store this',token:'test'});
  assert.equal(price.price,29);
  assert.ok(!('address' in price) && !('token' in price));
  for(const patch of [{confirmedPin:'560001'},{price:0},{inStock:false},{standardPrice:false},
    {updatedAt:new Date(Date.now()-3600000).toISOString()},{buyUrl:row.buyUrl+'?address=1'},
    {storeId:'zepto'},{buyUrl:'https://blinkit.com.example.org/prn/a/prid/123'}]){
    assert.equal(pinListing({...row,...patch}),undefined);
  }
  assert.equal(trusted('https://example.com/instamart','instamart'),false);
  assert.equal(trusted('https://www.swiggy.com/checkout','instamart'),false);
});

test('stores rotate independently, skip cooling providers and never mark failed requests as successful',async()=>{
  const stat={attempts:0,failures:0,cursor:0};
  const at=Date.now();
  await advanceStore(stat,[1,2],async()=>({paused:true}),at);
  assert.equal(stat.attempts,0);
  await advanceStore(stat,[1,2],async()=>{throw Error('No connection');},at+60001);
  assert.equal(stat.lastSuccess,undefined);
  assert.equal(stat.cursor,1);
  await advanceStore(stat,[1,2],async n=>{assert.equal(n,2);return {page:{updatedAt:new Date(at).toISOString()}};},stat.next);
  assert.equal(stat.lastSuccess,at);
  assert.equal(stat.cursor,0);
  assert.equal(stat.failures,0);
});

test('city import checks known targets and prevents replay from overwriting newer prices',()=>{
  const target=cityTargets.find(t=>t.storeId==='blinkit');
  const page={...target,updatedAt:new Date().toISOString(),rows:[{name:'Fixture Tomato',price:21,unit:'500 g',buyUrl:row.buyUrl}]};
  assert.equal(installCityPage({...page,city:'Imaginary'}),false);
  assert.equal(installCityPage(page),true);
  assert.equal(installCityPage({...page,updatedAt:new Date(Date.now()-3600000).toISOString()}),false);
  assert.equal(cityRows(target.city,null,'Fixture Tomato')[0].price,21);
  assert.equal(cityRows('Bengaluru',null,'Fixture Tomato').length,0);
});
