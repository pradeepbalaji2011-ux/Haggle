import { readFile } from 'node:fs/promises';
import { gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { cityName, cityKey } from '../public/js/bus.js';

const unzip = promisify(gunzip);
const shards = new Map();
export async function abhiRoute(a,b) {
  const letter = a[0];
  if (!/^[a-z0-9]$/.test(letter)) return null;
  if (!shards.has(letter)) {
    if (shards.size >= 4) shards.delete(shards.keys().next().value);
    shards.set(letter, readFile(new URL('./bus-index/'+letter+'.gz',import.meta.url))
      .then(unzip).then(buf=>{
        const raw=buf.toString();
        return {raw,lower:raw.toLowerCase()};
      }).catch(()=>null));
  }
  const part=await shards.get(letter);
  if (!part) return null;
  const pos=part.lower.indexOf('/'+a+'-'+b+'\n');
  if (pos<0) return null;
  const path=part.raw.slice(part.raw.lastIndexOf('\n',pos)+1,part.raw.indexOf('\n',pos));
  return 'https://www.abhibus.com/buses/'+path;
}

const base='https://travel.paytm.com/bus/';
async function json(url,signal,body) {
  const res=await fetch(base+url,{signal,redirect:'error',...(body ? {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
  } : {})});
  if (!res.ok) { await res.body?.cancel(); throw Error('Search unavailable'); }
  const chunks=[];
  let size=0;
  for await (const chunk of res.body) {
    size+=chunk.length;
    if (size>12*1024*1024) throw Error('Search too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

const places=new Map();
async function resolvePlace(name,signal,onPlaces) {
  if (places.has(name)) return places.get(name);
  const matches=await json('v2/cities/'+encodeURIComponent(cityName(name))+'?isH5=true&is_phonetic=true',signal);
  onPlaces?.(matches.filter(x=>x.alias_type==='CITY_ORIGINAL' && x.state && x.city_id>0)
    .map(x=>x.display_name || x.name));
  const exact=matches.filter(x=>cityKey(x.display_name)===name ||
    (x.match_type==='EXACT_MATCH' && [x.name,x.city_name].some(v=>cityKey(v)===name)));
  const ids=new Set(exact.map(x=>x.city_id));
  if (ids.size>1) {
    const choices=[...new Set(exact.map(x=>cityKey(x.display_name)).filter(v=>v && v!==name))];
    if (choices.length) throw Object.assign(Error('Choose a state'),{place:name,choices});
  }
  const [id]=ids;
  if (ids.size!==1 || !Number.isSafeInteger(id) || id<=0) throw Error('Ambiguous place');
  if (places.size>=1024) places.delete(places.keys().next().value);
  places.set(name,id);
  return id;
}

export function paytmTrips(body,a,b,date) {
  const trips=[];
  for (const t of body.t || []) {
    if (!t.bid?.startsWith([a,b,date,''].join('::')) || !t.dep_dt?.startsWith(date+' ')
      || t.st?.so || t.st?.d || !(t.seats>0)) continue;
    const fares=(t.df||[]).map(f=>Number(f.fs?.rbf ?? f.bf)).filter(n=>n>0);
    if (!fares.length) continue;
    trips.push({uniqueTripId:t.bid,operatorName:body.d?.op?.[t.oid]?.n || t.propn,
      bus_type_name:t.btn,departure_datetime:t.dep_dt,arrival_datetime:t.arr_dt,
      priceForAll:Math.min(...fares),available_seats:t.seats,flags:t.fs,display_rating:t.d_r,
      boarding_points:t.bp,dropping_points:t.dp,bus_type_tags:t.btt,is_gps_available:t.is_gps});
  }
  return trips;
}
export async function paytmSearch(from,to,date,signal,onPlaces) {
  const [a,b]=await Promise.all([resolvePlace(from,signal,onPlaces),resolvePlace(to,signal,onPlaces)]);
  if (a===b) throw Error('Same city');
  const result=await json('v4/search?client=web&isH5=true&site_id=1&child_site_id=1&isV3=true',signal,{
    source_doc_id:a,destination_doc_id:b,date,sort_by:[{field:'popular',order:'desc'}],
    is_last_minute_booking:true,is_sold_out:true,is_departed:true,is_deal_applicable:true,
    request_type:'one_way',leg_number:0
  });
  if (result.code!==200 || !Array.isArray(result.body?.t)) throw Error('No search data');
  return paytmTrips(result.body,a,b,date);
}

// Rotate through the packaged index. Only accept a slug if the city boundary is unambiguous.
export async function indexedRoute(index,known) {
  const letters='abcdefghijklmnopqrstuvwyz123568';
  const letter=letters[index%letters.length];
  const shard=await readFile(new URL('./bus-index/'+letter+'.gz',import.meta.url)).catch(()=>null);
  if(!shard)return;
  const paths=(await unzip(shard)).toString().trim().split('\n');
  const i=Math.floor(index/letters.length);
  for(let offset=0;offset<Math.min(20,paths.length);offset++) {
    const slug=paths[(i*1000003+offset)%paths.length].split('/')[1];
    const parts=slug.split('-');
    const candidates=[];
    for(let n=1;n<parts.length;n++){
      const from=cityKey(parts.slice(0,n).join(' ')), to=cityKey(parts.slice(n).join(' '));
      if(from!==to && known.has(from) && known.has(to))candidates.push([from,to]);
    }
    if(candidates.length===1)return candidates[0];
  }
}

export async function discoverPlaces(index) {
  const alphabet='abcdefghijklmnopqrstuvwxyz';
  const i=index*37%676;
  const prefix=alphabet[i%26]+alphabet[Math.floor(i/26)];
  const results=await json('v2/cities/'+prefix+'?isH5=true&is_phonetic=true',AbortSignal.timeout(6000));
  return results.filter(x=>x.alias_type==='CITY_ORIGINAL' && x.state && x.city_id>0 &&
    cityKey(x.name).startsWith(prefix)).map(x=>x.display_name || x.name);
}
