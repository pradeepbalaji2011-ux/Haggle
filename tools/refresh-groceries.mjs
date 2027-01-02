// Collect only public pages. Signed-in browser data never enters this workflow.
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { setTimeout as pause } from 'node:timers/promises';
import { checkCityTarget } from '../server/providers/city-grocery.js';

const seed=Object.values(JSON.parse(await readFile(new URL('../server/grocery-city-seed.json',import.meta.url))));
const output=process.argv[2];
const observed=[];
await Promise.all(['zepto','blinkit','instamart'].map(async store=>{
  for(const target of seed.filter(p=>p.storeId===store)){
    const {page,paused}=await checkCityTarget(target);
    if(paused) break;
    if(page) {
      observed.push(page);
      console.log(store,target.city,target.section,page.rows.length);
    }
    await pause(1500);
  }
}));
if(!observed.length)throw Error('No fresh public city pages');
const encode=rows=>gzipSync(JSON.stringify(rows));
if(output){
  let group=[],i=0;
  const save=()=>writeFile(output+'-'+(i++)+'.json', JSON.stringify({batch:encode(group).toString('base64')}));
  for(const page of observed){
    if(encode([...group,page]).length>44000 && group.length){await save();group=[];}
    group.push(page);
  }
  await save();
}else{
  const url=new URL('/api/grocery/monitor/pages',process.env.HAGGLE_SERVER_URL);
  if(url.protocol!=='https:' || !process.env.CATALOG_INGEST_TOKEN)throw Error('Missing HTTPS ingest configuration');
  const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
    headers:{Authorization:'Bearer '+process.env.CATALOG_INGEST_TOKEN,'Content-Type':'application/octet-stream'},
    body:encode(observed)});
  if(!res.ok)throw Error('Import HTTP '+res.status);
  console.log('Imported', (await res.json()).accepted);
}
