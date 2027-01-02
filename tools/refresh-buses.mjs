// Refresh only public route schedules. No visitor queries or personal data are sent.
import { publishedSchedule } from '../server/routes/buses.js';
import { gzipSync } from 'node:zlib';

const pairs = [['chennai','bangalore'],['mumbai','pune'],['delhi','jaipur'],
  ['hyderabad','bangalore'],['bangalore','coimbatore'],['chennai','madurai'],
  ['chennai','hyderabad'],['chennai','nagercoil']];
const endpoint=new URL('/api/buses/schedules',process.env.HAGGLE_SERVER_URL);
const token=process.env.CATALOG_INGEST_TOKEN;
if (!token || (endpoint.protocol!=='https:' && endpoint.hostname!=='localhost')) throw Error('Missing refresh configuration');
let total=0;
for (const [from,to] of pairs.flatMap(([a,b])=>[[a,b],[b,a]])) {
  await Promise.all(['MakeMyTrip','Cleartrip','AbhiBus'].map(async site=>{
    try {
      const schedule=await publishedSchedule(site,from,to);
      if (!schedule?.rows.length) return;
      const response=await fetch(endpoint,{method:'POST',redirect:'error',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream'},
        body:gzipSync(JSON.stringify(schedule)),signal:AbortSignal.timeout(15000)});
      if (!response.ok) throw Error('Upload HTTP '+response.status);
      total+=schedule.rows.length;
      console.log(site,from,to,schedule.rows.length);
    } catch(e) {console.warn(site,from,to,e.message);}
  }));
}
if (!total) throw Error('No valid schedules refreshed');
