import test from 'node:test';
import assert from 'node:assert/strict';
import { travelDay } from '../public/js/bus.js';
import { loadResult, cachedResult } from '../public/js/bus-results.js';

test('Concurrent dates reuse a provider schedule and isolate each day and direction',async t=>{
  const dates=[travelDay(1),travelDay(2)];
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({
    schedule:true,site:'MakeMyTrip',rows:dates.map(day=>({start:day+'T11:00'}))
  }));
  const results=await Promise.all(dates.map(day=>loadResult('Kochi','Chennai',day,'MakeMyTrip')));
  assert.equal(mock.mock.callCount(),1);
  for(const [index,result] of results.entries()){
    assert.deepEqual(result.rows,[{start:dates[index]+'T11:00'}]);
  }
  assert.equal(cachedResult('Chennai','Kochi',dates[0],'MakeMyTrip'),null);
  assert.deepEqual(cachedResult('Kochi','Chennai',travelDay(3),'MakeMyTrip').rows,[]);
});

test('Paytm cache shares repeat lookups but keeps dated booking links separate',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async url=>Response.json({site:'Paytm',rows:[],url}));
  const query=d=>loadResult('Kochi','Chennai',travelDay(d),'Paytm');
  const [a,b,c]=await Promise.all([query(1),query(1),query(2)]);
  assert.equal(mock.mock.callCount(),2);
  assert.equal(a.url,b.url);
  assert.notEqual(b.url,c.url);
});
