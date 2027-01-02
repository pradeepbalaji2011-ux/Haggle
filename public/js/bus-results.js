import { indiaTime } from './bus.js?v=2';

// Public route schedules cover multiple dates. Paytm and redBus URLs are per day.
const recent=new Map(), pending=new Map();
const schedule = site=>['Cleartrip','MakeMyTrip','AbhiBus'].includes(site);
const keyOf = (from,to,date,site)=>JSON.stringify([from,to,schedule(site)?'':date,site]);
function selectDate(result,date) {
  if (!result.schedule) return result;
  const now=indiaTime(Date.now());
  return {...result,rows:result.rows.filter(r=>r.start.startsWith(date) && r.start>now)};
}
export function cachedResult(from,to,date,site) {
  const item=recent.get(keyOf(from,to,date,site));
  return item && item.until>Date.now() ? selectDate(item.result,date) : null;
}
export function loadResult(from,to,date,site) {
  const key=keyOf(from,to,date,site);
  const hit=cachedResult(from,to,date,site);
  if(hit) return Promise.resolve(hit);
  if(!pending.has(key)){
    const params=new URLSearchParams({from,to,date,site});
    if(schedule(site)) params.set('schedule','1');
    const request=fetch('/api/buses?'+params,{signal:AbortSignal.timeout(18000)})
      .then(r=>r.ok?r.json():Promise.reject())
      .then(result=>{
        if(result.site!==site || !Array.isArray(result.rows)) throw Error('Invalid response');
        if(!schedule(site) || result.schedule || result.unavailable){
          if(recent.size>=48) recent.delete(recent.keys().next().value);
          const ttl=result.unavailable?15000:result.rows.length?90000:30000;
          const until=result.snapshot?Math.min(result.checked+7200000,Date.now()+ttl):Date.now()+ttl;
          recent.set(key,{result,until});
        }
        return result;
      }).catch(()=>({site,rows:[],unavailable:true})).finally(()=>pending.delete(key));
    pending.set(key,request);
  }
  return pending.get(key).then(result=>selectDate(result,date));
}
