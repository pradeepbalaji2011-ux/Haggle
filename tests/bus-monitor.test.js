import test from 'node:test';
import assert from 'node:assert/strict';
import { BusMonitor, offsetFor } from '../server/bus-monitor.js';
import { travelDay } from '../public/js/bus.js';
import { indexedRoute } from '../server/bus-search.js';
import { readFileSync } from 'node:fs';

test('the rotating horizon includes every day and advances through indexed routes',async()=>{
  assert.equal(new Set(Array.from({length:182},(_,i)=>offsetFor(i))).size,91);
  const places=new Set(readFileSync('public/bus-places.txt','utf8').trim().toLowerCase().split('\n'));
  const pair=await indexedRoute(0,places);
  assert.ok(pair?.length===2 && pair.every(city=>places.has(city)));
  const engine=new BusMonitor();
  assert.ok(Array.from({length:5},()=>engine.next()).some(job=>job.indexed));
});

test('a validated route is revisited without storing arbitrary search strings',()=>{
  const engine=new BusMonitor();
  engine.watch('private arbitrary text','chennai',travelDay(3));
  assert.equal(engine.recent.size,0);
  engine.watch('chennai','bangalore',travelDay(3));
  engine.next();
  assert.deepEqual(engine.next(),{from:'chennai',to:'bangalore',date:travelDay(3)});
});

test('expired, empty, older and reverse-route results cannot create availability',()=>{
  const engine=new BusMonitor(),date=travelDay(1), checked=Date.now();
  const record=(rows,time)=>engine.record('chennai','bangalore',date,rows,time);
  const rows=[{start:date+'T11:00'}];
  record(rows,checked-3700000);
  assert.deepEqual(engine.calendar('chennai','bangalore'),[]);
  record(rows,checked);
  record([],checked-10);
  assert.deepEqual(engine.calendar('chennai','bangalore'),[date]);
  assert.deepEqual(engine.calendar('bangalore','chennai'),[]);
  record([],checked+1);
  assert.deepEqual(engine.calendar('chennai','bangalore'),[]);
});

test('restart restores the cursor and fresh schedules, excludes expired imports',()=>{
  const engine=new BusMonitor();
  engine.addPlaces(['Example Nagar','Chennai','Invalid/path']);
  engine.next();
  const report={site:'Cleartrip',from:'chennai',to:'bangalore',rows:[{fare:560}]};
  engine.saveSchedule({...report,checked:Date.now()});
  engine.saveSchedule({...report,site:'AbhiBus',checked:Date.now()-7201000});
  const restored=new BusMonitor();
  restored.restore(JSON.parse(JSON.stringify(engine.snapshot())));
  assert.deepEqual(restored.next(),engine.next());
  assert.equal(restored.observations.size,1);
  assert.deepEqual([...restored.extra],['example nagar']);
});

test('overlapping ticks coalesce, and failure of one provider does not suppress others',async()=>{
  const engine=new BusMonitor();
  const driver={
    search:async()=>{throw Error('Offline');},
    schedule:async(site,from,to)=>({site,from,to,checked:Date.now(),rows:[{fare:300}]}),
    places:async()=>['Example Nagar']
  };
  await Promise.all([engine.tick(driver),engine.tick(driver)]);
  await engine.tick(driver);
  assert.equal(engine.turn,2);
  assert.equal(engine.stats.Paytm.checks,1);
  assert.ok(engine.retry.Paytm>Date.now());
  assert.equal(engine.stats.MakeMyTrip.lastCount,1);
  assert.equal(engine.extra.size,1);
});
