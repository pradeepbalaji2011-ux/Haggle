import { monitor, startMonitor, checkpoint } from '../bus-monitor.js';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { readFileSync } from 'node:fs';
import { cityKey, cityName, indiaTime, validPlace, validTravelDate } from '../../public/js/bus.js';

import { paytmSearch, abhiRoute, indexedRoute, discoverPlaces } from '../bus-search.js';
import { verifyIngestToken } from '../ingest-token.js';
import { gunzipSync } from 'node:zlib';
const routes = JSON.parse(readFileSync(new URL('../bus-routes.json', import.meta.url)));
const router = express.Router();
const sources = {
  Paytm: (a,b) => `https://tickets.paytm.com/bus/${a}-to-${b}-booking`,
  MakeMyTrip: (a,b) => `https://www.makemytrip.com/bus-tickets/${a}-${b}-bus-ticket-booking.html`,
  Cleartrip: (a,b) => `https://www.cleartrip.com/bus/${a}-to-${b}-bus-tickets`,
  redBus: (a,b) => `https://www.redbus.in/bus-tickets/${a}-to-${b}`,
  AbhiBus: async (a,b) => {
    const indexed=await abhiRoute(a,b);
    if (indexed) return indexed;
    const id = routes[a+'-'+b];
    const cap = s => s[0].toUpperCase()+s.slice(1);
    return id ? `https://www.abhibus.com/buses/${id}/${cap(a)}-${cap(b)}` : null;
  }
};
const clean = s => typeof s === 'string' ? s.trim().slice(0,120) : '';
const labels = list => Array.isArray(list) ? list.slice(0,16).map(v => clean(v?.name ?? v)).filter(Boolean) : [];
const local = s => /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(s) ? Date.parse(s.slice(0,16).replace(' ','T') + ':00+05:30') : NaN;

const operatorKey = name => clean(name).toLowerCase().replace(/[^a-z0-9]/g, '');
const fleet = new Map(Object.entries(JSON.parse(readFileSync(new URL('../bus-fleet.json', import.meta.url))))
  .map(([name, slug]) => [operatorKey(name), slug]));
fleet.set('freshbuselectric','freshbus');
fleet.set('antkingtravels','ant-king');
fleet.set('cozybus','cozy-mobility-pvt-ltd');

// Match the gallery to a dated service, never just its place in the results.
function abhiPhotos(html) {
  const matches = new Map();
  for (const x of records(html,'gallery')) {
    const url = x.busInsights.busThumbnailUrl;
    if (!/^https:\/\/busimages\.abhibus\.com\/\d+\/[\w.-]+\.(?:jpg|jpeg|webp|png)(?:\?v=\d+)?$/i.test(url)) continue;
    const key = JSON.stringify([x.busTypeName, operatorKey(x.travelerAgentName), Date.parse(x.timings?.startTimeDateFormat), x.timings?.arriveTimeTwfFormat]);
    matches.set(key, matches.has(key) ? null : url);
  }
  return matches;
}

// Read only public data embedded in the booking page. Never execute its scripts.
function* records(html, site) {
  if (site === 'Paytm') {
    const raw = html.split('window.App=')[1]?.split('</script>')[0];
    if (!raw) return;
    const seo = JSON.parse(raw.trim().replace(/;$/, '').replace(/:undefined(?=[,}])/g, ':null')).state?.BusHomeSEO;
    yield* seo?.busesInformation?.body || [];
    return;
  }
  for (const [, attr, script] of html.matchAll(/<script([^>]*)>(.*?)<\/script>/gis)) {
    try {
      let value;
      if (site === 'AbhiBus') {
        if (!attr.includes('application/ld+json') || !script.includes('BusTrip')) continue;
        value = JSON.parse(script);
      } else {
        if (!script.startsWith('self.__next_f.push(') || !script.includes(site === 'gallery' ? 'busThumbnailUrl' : site === 'Cleartrip' ? 'BUS_CARD' : 'departureTimeStamp')) continue;
        const data = JSON.parse(script.slice(19,script.lastIndexOf(')')))[1];
        value = JSON.parse(data.slice(data.indexOf(':')+1));
      }
      const stack = [value];
      while (stack.length) {
        const x = stack.pop();
        if (!x || typeof x !== 'object') continue;
        if (site === 'gallery' && x.busTypeName && x.busInsights?.busThumbnailUrl) yield x;
        else if (site === 'AbhiBus' && x['@type'] === 'BusTrip') yield x;
        else if (site === 'Cleartrip' && x.type === 'BUS_CARD') yield x.data;
        else if (site === 'MakeMyTrip' && x.type === 'BUS' && x.journeyInfo) yield x;
        else for (const child of Object.values(x)) if (typeof child === 'object') stack.push(child);
      }
    } catch { /* Independent blocks may contain unrelated streaming markup. */ }
  }
}

function normalize(site,x,from,to) {
  if (site === 'Paytm') return {
    id:x.uniqueTripId, operator:x.operatorName, coach:x.bus_type_name,
    start:local(x.departure_datetime), end:local(x.arrival_datetime), fare:x.priceForAll,
    ac:x.flags?.ac, sleeper:x.flags?.sl, seater:x.flags?.st, tracking:x.is_gps_available,
    seats:x.available_seats, rating:x.display_rating?.avg, boarding:x.boarding_points, dropping:x.dropping_points,
    amenities:x.bus_type_tags
  };
  if (site === 'AbhiBus') {
    const a = x.departureBusStop, b = x.arrivalBusStop;
    if (cityKey(a?.address?.addressLocality)!==from || cityKey(b?.address?.addressLocality)!==to || x.offers?.priceCurrency!=='INR') return;
    return { id:x.name, operator:x.provider?.name, coach:x.busName, start:Date.parse(x.departureTime),
      end:Date.parse(x.arrivalTime), fare:x.offers.price, boarding:[a], dropping:[b] };
  }
  if (site === 'Cleartrip') return {
    id:x.solutionId, operator:x.operatorName, coach:x.displayBusType, start:local(x.deptTime), end:local(x.arrTime),
    fare:x.fareTotal, ac:x.hasAc, sleeper:x.isSleeper, seater:x.isSeater, tracking:x.hasGps,
    seats:x.availableSeats, rating:x.rating, boarding:x.pickups, dropping:x.dropOffs, amenities:x.amenities
  };
  const j = x.journeyInfo;
  if (cityKey(j.sourceCityName)!==from || cityKey(j.destinationCityName)!==to) return;
  return { id:x.tripKey, operator:x.operatorName, coach:x.attributes?.type,
    start:j.departureTimeStamp*1000, end:j.arrivalTimeStamp*1000, fare:x.fareDetails?.minPrice,
    seats:x.availability?.totalSeatsLeft, ac:x.attributes?.isAc, sleeper:x.attributes?.isSleeper,
    seater:x.attributes?.isSeater, tracking:x.attributes?.hasLiveTracking, rating:x.extraInfo?.overallRating,
    boarding:x.boardingPoints, dropping:x.dropPoints, amenities:x.extraInfo?.amenities };
}

export function readBuses(site, html, from, to) {
  // Route pages sometimes return another route or a generic page with HTTP 200.
  if (site === 'Paytm' || site === 'Cleartrip') {
    const heading = html.match(/<title[^>]*>([^<]+?) to (.+?) Bus\b/i);
    if (!heading || cityKey(heading[1]) !== from || cityKey(heading[2]) !== to) return [];
  }
  return normalizeTrips(site,records(html,site),from,to,html);
}

function normalizeTrips(site,trips,from,to,html='') {
  const photos = site === 'AbhiBus' ? abhiPhotos(html) : null;
  const rows = new Map();
  for (const x of trips) {
    if (!x) continue;
    const r = normalize(site,x,from,to);
    if (!r || !clean(r.operator) || !clean(r.coach) || !(Number(r.fare)>0 && Number(r.fare)<100000)
        || !(r.start>0 && r.start<4e12 && r.end>r.start && r.end-r.start<=72*3600000)
        || (r.seats != null && !(r.seats>0))) continue;
    const coach = clean(r.coach);
    const start = indiaTime(r.start), end = indiaTime(r.end);
    const key = [r.id,r.operator,start,end,coach].join('|');
    rows.set(key, { site, fleetPhoto:fleet.get(operatorKey(r.operator)),
      servicePhoto:photos?.get(JSON.stringify([coach,operatorKey(r.operator),r.start,end.slice(11)])) || undefined,
      operator:clean(r.operator), coach, start, end, minutes:Math.round((r.end-r.start)/60000),
      fare:Number(r.fare), rating:r.rating>0 && r.rating<=5 ? Number(r.rating) : null,
      seats:r.seats>0 ? Number(r.seats) : null, tracking:r.tracking===true,
      ac:r.ac ?? (!/non[ -]?a\/?c/i.test(coach) && /a\/?c\b/i.test(coach)),
      sleeper:r.sleeper ?? /sleeper/i.test(coach), seater:r.seater ?? /seater/i.test(coach),
      boarding:labels(r.boarding), dropping:labels(r.dropping), amenities:labels(r.amenities) });
  }
  return [...rows.values()];
}

const maxAge=2*60*60*1000;
const scheduleSites=['MakeMyTrip','AbhiBus','Cleartrip'];
const routeKey=(site,from,to)=>JSON.stringify([site,from,to]);

// The refresh job supplies normalized public schedules, never arbitrary booking URLs.
router.post('/schedules',rateLimit({windowMs:60000,max:100}), (req,res,next)=>{
  const auth=verifyIngestToken(req);
  if (!auth.ok) return res.status(auth.status).json({error:auth.error});
  next();
},express.raw({type:'application/octet-stream',limit:'2mb'}),(req,res)=>{
  try {
    const {site,from,to,checked,rows}=JSON.parse(gunzipSync(req.body,{maxOutputLength:8*1024*1024}));
    if (!scheduleSites.includes(site) || typeof from!=='string' || typeof to!=='string' || !validPlace(from) || !validPlace(to)
      || !Number.isFinite(checked) || checked>Date.now()+60000 || checked<Date.now()-maxAge
      || !Array.isArray(rows) || !rows.length || !rows.every(r=>r.site===site && typeof r.operator==='string'
      && typeof r.coach==='string' && r.fare>0 && r.fare<100000 && typeof r.start==='string' && r.start<r.end
      && Array.isArray(r.boarding) && Array.isArray(r.dropping) && Array.isArray(r.amenities))) throw Error();
    monitor.saveSchedule({site,from,to,checked,rows});
    checkpoint();
    res.json({count:rows.length});
  } catch {res.status(400).json({error:'Invalid schedule'});}
});

export async function publishedSchedule(site,from,to) {
  const url=await sources[site](from.replaceAll(' ','-'),to.replaceAll(' ','-'));
  if (!url) return;
  const {checked,rows}=await listings(site,url,from,to);
  const now=indiaTime(Date.now());
  return {site,from,to,checked,rows:rows.filter(row=>row.start>now)};
}

const cache = new Map(), pending = new Map();
async function listings(site,routeUrl,from,to,date) {
  const key=routeKey(site,from,to)+(site==='Paytm'?date:'');
  const hit = cache.get(key);
  if (hit && Date.now()-hit.checked < (hit.rows.length ? 180000 : 30000)) return hit;
  if (pending.has(key)) return pending.get(key);
  if (pending.size>=(site==='Paytm'?16:12)) throw Error('Busy');
  const work = (async () => {
    if (site==='Paytm') {
      try {
        const trips=await paytmSearch(from,to,date,AbortSignal.timeout(12000),names=>monitor.addPlaces(names));
        return {checked:Date.now(), exact:true, rows:normalizeTrips(site,trips,from,to)};
      } catch (err) {
        if (err.choices) return {checked:Date.now(),rows:[],place:err.place,choices:err.choices};
        // The route page may still have independently dated offers.
      }
    }
    const res = await fetch(routeUrl,{ signal:AbortSignal.timeout(!date?12500:site==='Paytm'?4000:5500),
      headers:{ Accept:'text/html', 'Accept-Language':'en-IN,en;q=0.9' },redirect:'error' });
    if (!res.ok || !res.headers.get('content-type')?.includes('text/html')) {
      await res.body?.cancel();
      throw Error('Unavailable');
    }
    let size=0;
    const chunks=[];
    for await (const chunk of res.body) {
      size+=chunk.length;
      if (size>9*1024*1024) throw Error('Page too large');
      chunks.push(chunk);
    }
    const html=Buffer.concat(chunks).toString();
    if (site==='redBus') {
      const query=html.match(/let newUrl = "([^"]+)"/)?.[1];
      const target=new URL(query || '/',routeUrl);
      const q=target.searchParams;
      if (target.origin!==new URL(routeUrl).origin || target.pathname!==new URL(routeUrl).pathname ||
          cityKey(q.get('fromCityName'))!==from || cityKey(q.get('toCityName'))!==to ||
          !/^\d+$/.test(q.get('fromCityId')) || !/^\d+$/.test(q.get('toCityId'))) throw Error('Route unavailable');
      return {checked:Date.now(),rows:[],target:target.href};
    }
    return {checked:Date.now(),rows:readBuses(site,html,from,to)};
  })().catch(err=>{
    if (site==='Paytm' || !date) throw err;
    return {checked:Date.now(),rows:[],unavailable:true};
  }).then(result=>{
    if (cache.size>=48) cache.delete(cache.keys().next().value);
    cache.set(key,result);
    return result;
  }).finally(()=>pending.delete(key));
  pending.set(key,work);
  return work;
}

const driver={
    route:indexedRoute, places:discoverPlaces, schedule:publishedSchedule,
    async search(from,to,date) {
      const result=await listings('Paytm',sources.Paytm(from.replaceAll(' ','-'),to.replaceAll(' ','-')),from,to,date);
      if (!result.exact) throw Error('Could not confirm dated inventory');
      return result;
    }
};
export function startBusMonitor() {
  return startMonitor(driver);
}
router.post('/monitor/run',rateLimit({windowMs:60000,max:3}),async (req,res)=>{
  const auth=verifyIngestToken(req);
  if(!auth.ok)return res.status(auth.status).json({error:auth.error});
  if(!monitor.running)return res.status(503).json({error:'Bus monitor disabled'});
  if(monitor.busy)return res.status(202).json({running:true});
  await monitor.tick(driver);
  await checkpoint(true);
  res.json(monitor.status());
});
router.get('/monitor',(_req,res)=>res.set('Cache-Control','no-store').json(monitor.status()));
router.get('/places',(_req,res)=>res.set('Cache-Control','public, max-age=300').json([...monitor.extra].map(cityName)));

router.get('/',rateLimit({windowMs:60000,max:64}),async (req,res)=>{
  const from=cityKey(req.query.from), to=cityKey(req.query.to);
  const {date,site}=req.query;
  if (!validPlace(from) || !validPlace(to) || from===to || typeof site!=='string' || !Object.hasOwn(sources,site)
      || !validTravelDate(date))
    return res.status(400).json({error:'Check your route and travel date.'});
  const routeUrl=await sources[site](from.replaceAll(' ','-'),to.replaceAll(' ','-'));
  res.set('Cache-Control','no-store');
  if (!routeUrl) return res.json({site,url:'https://www.abhibus.com/',unavailable:true,rows:[]});
  let url=site==='Paytm' ? 'https://tickets.paytm.com/bus/search/'+[cityName(from),cityName(to)].map(encodeURIComponent).join('/')+'/'+date+'/1' : routeUrl;
  try {
    const saved=monitor.observations.get(routeKey(site,from,to));
    const result=saved && saved.checked>Date.now()-maxAge && saved.rows.some(x=>x.start>indiaTime(Date.now()))
      ? saved : await listings(site,routeUrl,from,to,date);
    if (result.unavailable) return res.json({site,url,unavailable:true,rows:[]});
    const {rows,checked,target,place,choices,snapshot}=result;
    if (target) {
      const search=new URL(target);
      const formatted=new Date(date).toUTCString().slice(5,16).replaceAll(' ','-');
      for (const k of ['doj','onward']) search.searchParams.set(k,formatted);
      url=search.href;
    }
    const now=indiaTime(Date.now());
    const future=rows.filter(r=>r.start>now);
    if(site==='Paytm' && result.exact) {
      monitor.watch(from,to,date);
      monitor.record(from,to,date,rows,checked);
    }
    const dates=new Set(future.map(r=>r.start.slice(0,10)));
    if(site==='Paytm')for(const day of monitor.calendar(from,to))dates.add(day);
    const schedule=req.query.schedule==='1' && scheduleSites.includes(site);
    const selected=schedule ? future : future.filter(r=>r.start.startsWith(date));
    res.json({site,url,checked,place,choices,snapshot,schedule,dated:site==='Paytm'||!!target,
      dates:[...dates].sort(),
      rows:snapshot ? selected.map(r=>({...r,seats:null})) : selected});
  } catch { res.json({site,url,unavailable:true,rows:[]}); }
});
export default router;
