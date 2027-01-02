import { readFileSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { join } from 'node:path';
import { resolveDataDir } from './data-dir.js';
import { cityKey, indiaTime, travelDay, validPlace } from '../public/js/bus.js';

const zip=promisify(gzip), unzip=promisify(gunzip);
const hour=3600000;
const known=new Set(readFileSync(new URL('../public/bus-places.txt',import.meta.url),'utf8')
  .trim().split('\n').map(cityKey));
const seeds=[['chennai','bangalore'],['mumbai','pune'],['delhi','jaipur rajasthan'],
  ['hyderabad','bangalore'],['chennai','madurai'],['chennai','nagercoil'],
  ['chennai','hyderabad'],['bangalore','coimbatore']].flatMap(([a,b])=>[[a,b],[b,a]]);
const providers=['MakeMyTrip','AbhiBus','Cleartrip'];
const key=(a,b)=>a+'|'+b;
const near=[1,2,7,14,30,60,90,3];
const bounded=(map,k,value,max)=>{
  map.delete(k);
  map.set(k,value);
  if(map.size>max)map.delete(map.keys().next().value);
};

// Interleave near dates with a complete sweep of the next 90 days, in India time.
export function offsetFor(turn) {
  return turn%2 ? Math.floor(turn/2)%91 : near[(turn/2)%near.length];
}

export class BusMonitor {
  constructor() {
    this.recent=new Map();
    this.dates=new Map();
    this.extra=new Set();
    this.observations=new Map();
    this.stats={};
    this.turn=0;
    this.counters={dateOpenings:0,increases:0};
    this.index=0;
    this.retry={};
    this.running=false;
    this.busy=false;
  }
  addPlaces(names) {
    for(const name of names) {
      const k=cityKey(name);
      if(validPlace(k) && !known.has(k) && this.extra.size<25000)this.extra.add(k);
    }
  }
  watch(from,to,date) {
    if(![from,to].every(c=>known.has(c)||this.extra.has(c)))return;
    const k=key(from,to);
    const last=this.recent.get(k);
    bounded(this.recent,k,{from,to,date,seen:Date.now(),due:last?.due||0,step:last?.step||0},256);
  }
  record(from,to,date,rows,checked) {
    const k=key(from,to)+'|'+date;
    const old=this.dates.get(k);
    if(old && old.checked>=checked)return;
    const trips=rows.filter(r=>r.start.startsWith(date+'T'));
    if(!trips.length){this.dates.delete(k);return;}
    if(!old)this.counters.dateOpenings++;
    else if(trips.length>old.count)this.counters.increases+=trips.length-old.count;
    bounded(this.dates,k,{checked,last:trips.reduce((v,r)=>r.start>v?r.start:v,''),count:trips.length},2048);
  }
  calendar(from,to) {
    const prefix=key(from,to)+'|', now=indiaTime(Date.now());
    const available=[];
    for(const [k,item] of this.dates) {
      if(item.checked<Date.now()-hour || item.last<=now)this.dates.delete(k);
      else if(k.startsWith(prefix))available.push(k.slice(prefix.length));
    }
    return available.sort();
  }
  next() {
    const turn=this.turn++;
    const now=Date.now();
    for(const [k,item] of this.recent)if(item.seen<now-24*hour)this.recent.delete(k);
    if(turn%5===4) return {indexed:true};
    if(turn%5!==0) {
      const item=[...this.recent.values()].sort((a,b)=>a.due-b.due)[0];
      if(item && item.due<=now) {
        item.due=now+180000;
        const step=item.step++;
        const date=step%3===0 && item.date>=travelDay()?item.date:travelDay(offsetFor(step-Math.floor(step/3)-1));
        return {from:item.from,to:item.to,date};
      }
    }
    const i=this.seedTurn||0;
    this.seedTurn=i+1;
    const [from,to]=seeds[i%seeds.length];
    return {from,to,date:travelDay(offsetFor(Math.floor(i/seeds.length)))};
  }
  async check(site,fn) {
    if(this.retry[site]>Date.now())return;
    const stat=this.stats[site] ||= {checks:0,failures:0};
    stat.checks++;
    stat.attempt=Date.now();
    try {
      const count=await fn();
      stat.success=Date.now();
      stat.lastCount=count;
      stat.failures=0;
      delete this.retry[site];
    } catch {
      stat.failures++;
      this.retry[site]=Date.now()+Math.min(hour,60000*2**Math.min(6,stat.failures-1));
    }
  }
  async tick(driver) {
    if(this.busy)return;
    this.busy=true;
    try {
      let job=this.next();
      if(job.indexed) {
        const index=this.index++;
        const pair=await driver.route(index,known);
        if(!pair)return;
        job={from:pair[0],to:pair[1],date:travelDay(1)};
      }
      const {from,to,date}=job;
      const tasks=[this.check('Paytm',async()=>{
        const data=await driver.search(from,to,date);
        this.record(from,to,date,data.rows,data.checked);
        return data.rows.length;
      })];
      if(this.turn%3===1) {
        const site=providers[Math.floor(this.turn/3)%providers.length];
        tasks.push(this.check(site,async()=>{
          const data=await driver.schedule(site,from,to);
          if(!data?.rows.length)throw Error('No published schedule');
          this.saveSchedule(data);
          return data.rows.length;
        }));
      }
      if(this.turn%10===1)tasks.push(this.check('places',async()=>{
        const names=await driver.places(Math.floor(this.turn/10));
        this.addPlaces(names);
        return names.length;
      }));
      await Promise.all(tasks);
    } finally {this.busy=false;}
  }
  saveSchedule({site,from,to,checked,rows}) {
    const k=JSON.stringify([site,from,to]);
    if((this.observations.get(k)?.checked||0)>=checked)return;
    bounded(this.observations,k,{checked,rows,snapshot:true},96);
  }
  status() {
    return {running:this.running,busy:this.busy,observedRouteDates:this.dates.size,session:this.counters,cycles:this.turn,watched:this.recent.size,addedPlaces:this.extra.size,
      lastSaved:this.lastSaved,remoteSaved:this.remoteSaved,providers:this.stats,retryAfter:this.retry};
  }
  snapshot() {
    for(const [k,item] of this.observations)if(item.checked<Date.now()-2*hour)this.observations.delete(k);
    return {saved:Date.now(),turn:this.turn,index:this.index,seedTurn:this.seedTurn,
      recent:[...this.recent],dates:[...this.dates],extra:[...this.extra],observations:[...this.observations]};
  }
  restore(data) {
    this.turn=data.turn;
    this.index=data.index;
    this.seedTurn=data.seedTurn;
    this.recent=new Map(data.recent);
    this.dates=new Map(data.dates);
    this.extra=new Set(data.extra);
    this.observations=new Map(data.observations.filter(([,v])=>v.checked>Date.now()-2*hour));
    this.lastSaved=data.saved;
  }
}

export const monitor=new BusMonitor();
let queue=Promise.resolve(), nextRemote=0;
const disk=()=>join(resolveDataDir(),'bus-monitor.json.gz');
const remoteKey='haggle:bus-monitor:v1';
async function remote(command) {
  const url=process.env.UPSTASH_REDIS_REST_URL, token=process.env.UPSTASH_REDIS_REST_TOKEN;
  if(!url || !token)return;
  const response=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(4000),body:JSON.stringify(command)});
  if(!response.ok)throw Error('Bus storage unavailable');
  const data=await response.json();
  if(data.error)throw Error('Bus storage error');
  return data.result;
}
export function checkpoint(force=false) {
  if(!monitor.running)return;
  queue=queue.then(async()=>{
    const state=monitor.snapshot();
    const buffer=await zip(JSON.stringify(state),{level:3});
    await writeFile(disk()+'.tmp',buffer,{mode:0o600});
    await rename(disk()+'.tmp',disk());
    monitor.lastSaved=state.saved;
    if(force || Date.now()>=nextRemote) {
      nextRemote=Date.now()+300000;
      const result=await remote(['SET',remoteKey,buffer.toString('base64'),'EX',86400]);
      if (result==='OK') monitor.remoteSaved=state.saved;
    }
  }).catch(()=>console.warn('[buses] Could not complete monitor checkpoint'));
  return queue;
}
export async function startMonitor(driver) {
  if(monitor.running || process.env.BUS_MONITOR_ENABLED==='false')return;
  monitor.running=true;
  const copies=await Promise.allSettled([readFile(disk()),remote(['GET',remoteKey]).then(v=>v&&Buffer.from(v,'base64'))]);
  for(const copy of copies) {
    if(!copy.value)continue;
    try {
      const state=JSON.parse(await unzip(copy.value,{maxOutputLength:32*1024*1024}));
      if(state.saved>(monitor.lastSaved||0))monitor.restore(state);
    } catch {console.warn('[buses] Ignoring unreadable monitor state');}
  }
  const run=async()=>{
    if(monitor.busy)return;
    try {await monitor.tick(driver);await checkpoint();}
    catch {console.warn('[buses] Monitor cycle interrupted');}
  };
  setTimeout(run,3000).unref();
  setInterval(run,30000).unref();
}
