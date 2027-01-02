import test from 'node:test';
import assert from 'node:assert/strict';
import { abhiRoute, paytmTrips } from '../server/bus-search.js';
import { cityKey, travelDay, validTravelDate, validPlace } from '../public/js/bus.js';

test('India dates beyond 90 days and long place names',()=>{
  assert.equal(validTravelDate(travelDay(400)),true);
  for (const date of [travelDay(-1),'2099-02-29','2099-12-32','2099-04-31','bad']) assert.equal(validTravelDate(date),false);
  assert.ok(validPlace(cityKey('38 Mile (Jodhpur) Rajasthan')));
  assert.equal(validPlace(cityKey('Chennai/Delhi')),false);
  assert.equal(cityKey('New Delhi'),'delhi');
});

test('Indexed AbhiBus paths keep their original spelling and match complete slugs',async()=>{
  assert.equal(await abhiRoute('bangalore','chennai'),'https://www.abhibus.com/buses/2/Bangalore-Chennai');
  assert.equal(await abhiRoute('chavara','ramanattukara'),'https://www.abhibus.com/buses/504320/Chavara-Ramanattukara');
  assert.equal(await abhiRoute('chavara','ramanattu'),null);
});

test('Paytm only returns bookable services on the exact route and day',()=>{
  const date=travelDay(7);
  const bus={bid:'1::2::'+date+'::a',dep_dt:date+' 20:20:00',propn:'Example',seats:3,df:[{bf:800},{bf:700,fs:{rbf:630}}]};
  const trips=paytmTrips({t:[bus,{...bus,st:{so:true}},{...bus,st:{d:true}},{...bus,seats:0},
    {...bus,bid:'2::1::'+date+'::a'},{...bus,dep_dt:travelDay(6)+' 08:12:00'},{...bus,df:[]}]},1,2,date);
  assert.equal(trips.length,1);
  assert.equal(trips[0].priceForAll,630);
});
