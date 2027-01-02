// Refresh only public route schedules. No visitor queries or personal data are sent.
import { publishedSchedule } from '../server/routes/buses.js';
import { gzipSync, gunzipSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';

const pairs = [['chennai','bangalore'],['mumbai','pune'],['delhi','jaipur'],
  ['hyderabad','bangalore'],['bangalore','coimbatore'],['chennai','madurai'],
  ['chennai','hyderabad'],['chennai','nagercoil']];
const routes=pairs.flatMap(([a,b])=>[[a,b],[b,a]]);
const sites=['MakeMyTrip','Cleartrip','AbhiBus'];
const output=process.argv[2];
const batches=[];
const encode=rows=>gzipSync(JSON.stringify(rows)).toString('base64');
const endpoint=output?null:new URL('/api/buses/schedules',process.env.HAGGLE_SERVER_URL);
const token=process.env.CATALOG_INGEST_TOKEN;
if (!output && (!token || (endpoint.protocol!=='https:' && endpoint.hostname!=='localhost'))) throw Error('Missing refresh configuration');
let total=0;
async function publish(schedule) {
  if (!schedule?.rows.length) return;
  const {from,to,site,rows}=schedule;
  if (!routes.some(([a,b])=>from===a && to===b) || !sites.includes(site)) throw Error('Unknown route');
  if (output) {
    batches.push(schedule);
  } else {
    const response=await fetch(endpoint,{method:'POST',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/octet-stream'},
      body:gzipSync(JSON.stringify(schedule)),signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('Upload HTTP '+response.status);
  }
  total+=rows.length;
  console.log(site,from,to,rows.length);
}
if (process.env.SCHEDULE_BATCH) {
  // Optional manual import from an authorized collector without copying server secrets.
  const data=gunzipSync(Buffer.from(process.env.SCHEDULE_BATCH,'base64'),{maxOutputLength:4000000});
  for (const schedule of JSON.parse(data)) await publish(schedule);
} else {
  for (const [from,to] of routes) {
    await Promise.all(sites.map(async site=>{
      try { await publish(await publishedSchedule(site,from,to)); }
      catch(e) {console.warn(site,from,to,e.message);}
    }));
  }
}
if (!total) throw Error('No valid schedules refreshed');
if (output) {
  // Keep dispatch input below GitHub's payload limit.
  let entries=[], index=0;
  for (const schedule of batches) {
    if (encode([...entries,schedule]).length>60000 && entries.length) {
      await writeFile(output+'-'+(index++)+'.json',JSON.stringify({batch:encode(entries)}));
      entries=[];
    }
    entries.push(schedule);
  }
  if(entries.length) await writeFile(output+'-'+index+'.json',JSON.stringify({batch:encode(entries)}));
}
