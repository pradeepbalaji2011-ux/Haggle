import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readBuses } from '../server/routes/buses.js';
import { groupDepartures, indiaTime } from '../public/js/bus.js';
import { photoCandidates } from '../public/js/img.js';
import { readSnapdealDetail, snapdealUrl } from '../server/providers/snapdeal-detail.js';

test('Gallery skips invalid assets, fixes malformed CDN paths and retains alternate photos', () => {
  const a = 'https://g.sdlcdn.com/imgs/watch.jpg';
  const b = 'https://g.sdlcdn.com/imgs/watch-2.jpg';
  assert.deepEqual(photoCandidates({image:'https:/g.sdlcdn.com/imgs/watch.jpg', images:[null,a,'https://cdn.test/star.svg',b]}),[a,b]);
  assert.deepEqual(photoCandidates({image:'https://www.snapdeal.com/product/watch/imgs/watch.jpg'}),[a]);
  assert.deepEqual(photoCandidates({image:'https://not-snapdeal.com/product/watch/imgs/watch.jpg'}),['https://not-snapdeal.com/product/watch/imgs/watch.jpg']);
  assert.deepEqual(photoCandidates({thumbnail:'javascript:void(0)',stores:[{image:b}]}),[b]);
});

test('Snapdeal recovery requires the exact product URL and an in-stock INR offer',()=>{
  const url=snapdealUrl('url:snapdeal:snapdeal.com/product/watch/123');
  assert.equal(url,'https://www.snapdeal.com/product/watch/123');
  assert.equal(snapdealUrl('https://snapdeal.com.example.org/product/watch/123'),'');
  const product={'@type':'Product',name:'Watch',image:['imgs/one.jpg','imgs/two.jpg'],
    offers:{url,price:249,priceCurrency:'INR',availability:'https://schema.org/InStock'}};
  const html=()=>`<script type="application/ld+json">${JSON.stringify(product)}</script>`;
  assert.equal(readSnapdealDetail(html(),url).stores[0].price,249);
  assert.equal(readSnapdealDetail(html(),url+'4'),null);
  product.offers.availability='https://schema.org/OutOfStock';
  assert.equal(readSnapdealDetail(html(),url).stores.length,0);
  assert.equal(readSnapdealDetail(html(),url).thumbnails.length,2);
});

test('Bundled thumbnails match exact catalogue URLs and all grocery photo files are present',()=>{
  for (const row of JSON.parse(readFileSync('data/catalog.seed.json'))) {
    if (!row.image) continue;
    const file=createHash('sha256').update(row.image).digest('hex').slice(0,24);
    assert.ok(existsSync('public/images/catalog/'+file+'.webp'),row.image);
  }
  for (const key of Object.values(JSON.parse(readFileSync('server/grocery-photos.json')))) {
    assert.ok(existsSync('public/images/grocery/'+key+'.webp'));
  }
});

const title='<title>Bengaluru to Chennai Bus Tickets</title>';
const a={operatorName:'Example',bus_type_name:'AC Sleeper',departure_datetime:'2027-05-01 23:00:00',
  arrival_datetime:'2027-05-02 04:15:00',available_seats:4,priceForAll:650};
test('Bus listings reject the wrong route, sold out, missing fare and negative duration',()=>{
  const data={state:{BusHomeSEO:{busesInformation:{body:[a,{...a,priceForAll:null},{...a,available_seats:0},{...a,arrival_datetime:'2027-05-01 01:00'}]}}}};
  const page=title+'<script>window.App='+JSON.stringify(data)+'</script>';
  assert.deepEqual(readBuses('Paytm',page,'delhi','chennai'),[]);
  const rows=readBuses('Paytm',page,'bangalore','chennai');
  assert.equal(rows.length,1);
  assert.equal(rows[0].minutes,315);
  assert.equal(rows[0].end,'2027-05-02T04:15');
  assert.equal(indiaTime(Date.parse('2027-05-01T18:31Z')),'2027-05-02T00:01');
});

test('Compare exact departures only, keep ambiguous and different-class offers separate',()=>{
  const row={site:'Paytm',operator:'Example',start:'2027-05-01T23:00',end:'2027-05-02T04:15',ac:true,seater:false,sleeper:true,fare:600};
  const other={...row,site:'Cleartrip',fare:580};
  assert.equal(groupDepartures([row,other])[0].fare,580);
  assert.equal(groupDepartures([row,other,other]).length,3);
  for (const patch of [{ac:false},{seater:true},{operator:'Other'},{start:'2027-05-02T23:00'},{end:'2027-05-02T04:30'}])
    assert.equal(groupDepartures([row,{...other,...patch}]).length,2);
});

test('Read public streaming data as JSON and collapse duplicate listings',()=>{
  const trip={type:'BUS',tripKey:'A',operatorName:'Example',availability:{totalSeatsLeft:8},attributes:{type:'AC Sleeper'},
    journeyInfo:{sourceCityName:'Bengaluru',destinationCityName:'Chennai',departureTimeStamp:1798998000,arrivalTimeStamp:1799021100},
    fareDetails:{minPrice:700}};
  const page='<script>self.__next_f.push('+JSON.stringify([1,'15:'+JSON.stringify([trip,trip])])+')</script>';
  assert.equal(readBuses('MakeMyTrip',page,'bangalore','chennai').length,1);
  assert.equal(readBuses('MakeMyTrip',page,'bangalore','delhi').length,0);
});

test('Use one lowest quote per observation for the historical average', async () => {
  const {extractHistoryPrices} = await import('../public/js/price-verdict.js');
  assert.deepEqual(extractHistoryPrices([
    { date:'2027-01-01T14:30Z', price:249 },
    { date:'2027-01-02T14:30Z', price:319 },
    { date:'2027-01-02T14:30Z', price:249 }
  ]),[249,249]);
});

test('Every mapped fleet and backup photo is packaged', () => {
  const fleet = JSON.parse(readFileSync('server/bus-fleet.json'));
  for (const slug of [...Object.values(fleet), 'coach', 'airavat', 'express', 'sleeper']) {
    assert.ok(existsSync('public/images/buses/' + slug + '.webp'), slug);
  }
});

test('Only unique matching AbhiBus departures receive a service photo', () => {
  const trip = {
    '@type':'BusTrip', provider:{name:'KBS Luxury Bus'}, busName:'AC Sleeper',
    departureTime:'2027-05-01T23:00:00+05:30', arrivalTime:'2027-05-02T04:15:00+05:30',
    offers:{priceCurrency:'INR',price:500}, departureBusStop:{address:{addressLocality:'Bangalore'}},
    arrivalBusStop:{address:{addressLocality:'Chennai'}}
  };
  const row = {
    busTypeName:trip.busName, travelerAgentName:trip.provider.name,
    timings:{startTimeDateFormat:trip.departureTime,arriveTimeTwfFormat:'04:15'},
    busInsights:{busThumbnailUrl:'https://busimages.abhibus.com/123/front.jpg'}
  };
  const render = rows => readBuses('AbhiBus',
    '<script type="application/ld+json">'+JSON.stringify(trip)+'</script><script>self.__next_f.push('+
    JSON.stringify([1,'21:'+JSON.stringify(rows)])+')</script>', 'bangalore','chennai')[0];
  assert.equal(render([row]).fleetPhoto, 'kbs-travels');
  assert.equal(render([row]).servicePhoto, row.busInsights.busThumbnailUrl);
  assert.equal(render([{...row, busTypeName:'Seater'}]).servicePhoto, undefined);
  assert.equal(render([row,row]).servicePhoto, undefined);
});
