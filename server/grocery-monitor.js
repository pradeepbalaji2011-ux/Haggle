import { cityTargets, citySnapshot, installCityPage, checkCityTarget } from './providers/city-grocery.js';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { resolveDataDir } from './data-dir.js';

const compress=promisify(gzip), expand=promisify(gunzip);
const hour=3600000;
const stores=['zepto','blinkit','instamart'];
const file=()=>join(resolveDataDir(),'grocery-monitor.gz');
const state={running:false,busy:false,stores:Object.fromEntries(stores.map(id=>[id,{cursor:0,attempts:0,failures:0}]))};
const groups=Object.fromEntries(stores.map(id=>[id,cityTargets.filter(t=>t.storeId===id)]));
const cacheKey='haggle:grocery-monitor:v1';
let persist=Promise.resolve(),nextSave=0,local;

async function remote(command) {
  const url=process.env.UPSTASH_REDIS_REST_URL,token=process.env.UPSTASH_REDIS_REST_TOKEN;
  if(!url || !token)return;
  const res=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify(command),signal:AbortSignal.timeout(4500)});
  if(!res.ok)throw Error('Storage unavailable');
  const data=await res.json();
  if(data.error)throw Error('Storage unavailable');
  return data.result;
}

export function saveMonitor(force=false) {
  if(!state.running || (!force && Date.now()<nextSave))return persist;
  nextSave=Date.now()+10*60000;
  persist=persist.then(async()=>{
    const saved=Date.now();
    const data={saved,stores:state.stores,pages:citySnapshot(),local:local.snapshot()};
    const buffer=await compress(JSON.stringify(data));
    await writeFile(file()+'.tmp',buffer,{mode:0o600});
    await rename(file()+'.tmp',file());
    state.saved=saved;
    if(await remote(['SET',cacheKey,buffer.toString('base64'),'EX',86400])==='OK')state.remoteSaved=saved;
  }).catch(()=>console.warn('[grocery] Could not finish monitor checkpoint'));
  return persist;
}

export function groceryStatus() {
  const pages=citySnapshot();
  const localRows=local?.snapshot() || [];
  const status={...state,stores:{}};
  for(const id of stores) {
    const live=pages.filter(p=>p.storeId===id);
    const observations=localRows.filter(r=>r.storeId===id);
    status.stores[id]={...state.stores[id],targets:groups[id].length,
      freshPages:live.length,cityListings:live.reduce((n,p)=>n+p.rows.length,0),
      pinListings:observations.length,
      latestCity:live.map(p=>p.updatedAt).sort().at(-1)||null,
      latestPin:observations.map(r=>r.updatedAt).sort().at(-1)||null};
  }
  return status;
}

export async function advanceStore(stat,targets,check,now=Date.now()) {
  if(!targets.length || stat.next>now)return;
  const target=targets[stat.cursor%targets.length];
  const result=await check(target).catch(()=>({}));
  if(result.paused){stat.next=now+60000;return;}
  stat.cursor=(stat.cursor+1)%targets.length;
  stat.attempts++;
  stat.lastCheck=now;
  if(result.page){
    stat.lastSuccess=Date.parse(result.page.updatedAt);
    stat.failures=0;
  } else stat.failures++;
  // Spread each pass over twelve hours, back off independent provider failures.
  stat.next=now+Math.max(Math.floor(12*hour/targets.length),
    stat.failures>=3?Math.min(hour,60000*2**Math.min(6,stat.failures-2)):0);
}

export async function runGroceryCycle() {
  if(!state.running||state.busy)return;
  state.busy=true;
  try {
    await Promise.all(stores.map(id=>advanceStore(state.stores[id],groups[id],checkCityTarget)));
    await saveMonitor();
  } finally {state.busy=false;}
}

export async function startGroceryEngine(storage) {
  if(state.running || process.env.GROCERY_MONITOR_ENABLED==='false')return;
  local=storage;
  const copies=await Promise.allSettled([readFile(file()),remote(['GET',cacheKey]).then(v=>v&&Buffer.from(v,'base64'))]);
  for(const {value} of copies) {
    if(!value)continue;
    try {
      const data=JSON.parse(await expand(value,{maxOutputLength:40*1024*1024}));
      if(data.saved<=(state.saved||0))continue;
      for(const page of data.pages)installCityPage(page);
      local.restore(data.local);
      state.stores=data.stores;
      state.saved=data.saved;
    }catch{console.warn('[grocery] Invalid monitor checkpoint ignored');}
  }
  state.running=true;
  const run=()=>runGroceryCycle().catch(()=>console.warn('[grocery] Refresh interrupted'));
  setTimeout(run,4000).unref();
  setInterval(run,30000).unref();
}
