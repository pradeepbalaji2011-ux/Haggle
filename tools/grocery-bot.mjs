// Run on the trusted operator's computer. The store sessions stay in Chromium.
import { chromium } from 'playwright';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { mkdir } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { createInterface } from 'node:readline/promises';
import { pinListing } from '../server/grocery-validation.js';
import { stores, confirmLocation, readVerified, navigate } from './grocery-browser.mjs';

const profile=join(homedir(),'.haggle','grocery-profile');
const mode=process.argv[2];
if(!['login','preview','once','daily'].includes(mode))throw Error('Use login, preview, once or daily');
const publish=['daily','once'].includes(mode);
const token=process.env.GROCERY_BOT_TOKEN;
if(publish && !token)throw Error('Set GROCERY_BOT_TOKEN on this computer before publishing.');
const pins=[...new Set((process.env.GROCERY_PINS || '560102').split(',').map(s=>s.trim()))];
if(!pins.every(pin=>/^[1-9]\d{5}$/.test(pin)))throw Error('Set GROCERY_PINS to comma-separated six-digit delivery PINs');
const channel=process.env.GROCERY_CHROME_CHANNEL;
const endpoint='https://www.haggledeals.in/api/grocery/monitor/prices';
async function send(items){
  if(!publish||!items.length)return 0;
  const response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({items})});
  if(!response.ok)throw Error('Haggle upload failed with HTTP '+response.status+'. Check the grocery token and configuration.');
  return (await response.json()).accepted;
}
async function browser(){
  await mkdir(profile,{recursive:true,mode:0o700});
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/TOKEN|SECRET|PASSWORD|API_KEY/i.test(k)));
  return chromium.launchPersistentContext(profile,{headless:false,channel,env,acceptDownloads:false,viewport:{width:1360,height:890}});
}
async function login(){
  const context=await browser();
  const input=createInterface({input:process.stdin,output:process.stdout});
  try{
    for(const [id,store] of Object.entries(stores)){
      const page=await context.newPage();
      await page.goto(store.home,{waitUntil:'domcontentloaded'}).catch(()=>{});
      await page.bringToFront();
      await input.question('Sign in directly on '+id+' and select PIN '+pins[0]+'. Press Enter here when finished. ');
    }
  } finally {input.close();await context.close();}
}
async function scan(){
  const list=await fetch(new URL('catalog',endpoint),{redirect:'error',signal:AbortSignal.timeout(45000)});
  if(!list.ok)throw Error('Could not fetch the grocery catalogue');
  const queries=[...new Set((await list.json()).filter(x=>typeof x==='string'&&x.length<=120)
    .map(x=>x.replace(/\s*\([^)]*\)/g,'').trim()).filter(Boolean))];
  if(!queries.length)throw Error('No grocery items available');
  const context=await browser();
  let collected=0;
  try {
    for(const [id,store] of Object.entries(stores)){
      const page=await context.newPage();
      for(const pin of pins) {
        const unique=new Map();
        let empty=0;
        const batch=[];
        for(const query of mode==='preview'?queries.slice(0,3):queries){
          try{
            if(!unique.size && !empty){
              await navigate(page,id,store.home);
              if(!await confirmLocation(page,id,pin))throw Error();
            }
            await navigate(page,id,store.search+encodeURIComponent(query));
            const rows=await readVerified(page,id,pin);
            const valid=rows.filter(r=>pinListing(r));
            for(const r of valid) {
              if(!unique.has(r.buyUrl))batch.push(r);
              unique.set(r.buyUrl,r);
            }
            empty=valid.length?0:empty+1;
            if(empty>=4){console.warn(id,pin,'No verifiable cards. Check the store layout or sign-in.');break;}
          }catch{
            console.warn(id,pin,'Paused. Confirm login, delivery PIN and access on the store website.');
            break;
          }
          if(batch.length>=80)await send(batch.splice(0,100));
          await pause(5000);
        }
        while(batch.length)await send(batch.splice(0,100));
        collected+=unique.size;
        console.log(id,pin,unique.size,publish?'verified listings submitted':'verified listings (preview only)');
      }
      await page.close();
    }
  }finally{await context.close();}
  if(!collected)console.warn('No verified prices. Existing prices have not been extended.');
}
if(mode==='login')await login();
else{
  do{
    try { await scan(); }
    catch(error){
      if(mode!=='daily')throw error;
      console.warn('Grocery run interrupted. Check access, network and browser setup before the next daily run.');
    }
    if(mode!=='daily')break;
    // 06:00 IST, with no overlapping jobs.
    const day=86400000;
    const next=day-((Date.now()-1800000)%day);
    console.log('Next scan at 06:00 IST. Keep this process running. Ctrl+C stops it.');
    await pause(next);
  }while(true);
}
