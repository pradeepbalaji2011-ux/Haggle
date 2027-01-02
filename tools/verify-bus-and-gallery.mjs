// Run with SITE=http://localhost:3000 node tools/verify-bus-and-gallery.mjs.
// Isolate retailer outages from browser behavior with explicit test fixtures.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
const site = process.env.SITE || 'http://localhost:3000';
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
});
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(site).origin) return route.abort();
    if (url.pathname === '/api/buses') {
      const site = url.searchParams.get('site');
      const date = url.searchParams.get('date');
      return route.fulfill({ json: { site, checked: Date.now(), url: 'https://example.org',
        rows: ['Paytm','MakeMyTrip'].includes(site) ? [{ site, start:date+'T13:00', end:date+'T19:00',
          operator:'Test', coach:'AC Sleeper', ac:true, sleeper:true, seater:false,
          minutes:360, fare:site==='Paytm'?620:550, boarding:['Market'], dropping:[], amenities:[] }] : [] } });
    }
    if (url.pathname === '/api/products/detail') return route.fulfill({ json:{
      title:'Test watch', stores:[], thumbnails:['https://example.org/1.jpg','https://example.org/2.jpg'] } });
    if (url.pathname === '/api/img') return url.searchParams.get('u')==='https://example.org/2.jpg'
      ? route.fulfill({path:'public/images/haggle-icon.png'}) : route.abort();
    return route.continue();
  });
  await page.clock.install();
  await page.goto(site+'/buses');
  await page.locator('.bt-go').click();
  await page.locator('.bt-list summary').first().waitFor();
  await page.getByRole('button',{name:'2+ sites'}).click();
  assert.equal(await page.locator('.bt-list article').count(),1);
  assert.match(await page.locator('.bt-list summary').textContent(),/MakeMyTrip ₹550.*Paytm ₹620/);
  await page.locator('.bt-calc summary').click();
  for (const [i,n] of [550,80,0,620,0,10].entries()) {
    await page.locator('.bt-calc input').nth(i).fill(String(n));
  }
  assert.match(await page.locator('.bt-calc output').textContent(),/B saves ₹20/);
  await page.goto(site+'/#/product/gallery-test');
  await page.waitForFunction(()=>document.querySelector('#mainProductPhoto')?.naturalWidth>0);
  assert.match(await page.locator('#mainProductPhoto').getAttribute('src'),/2\.jpg/);
  assert.equal(await page.locator('.gallery-thumb-btn:visible').count(),1);
  await page.clock.fastForward(125000);
  await page.evaluate(()=>{
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const modal = page.locator('.companion-invite[open]');
  await page.clock.fastForward(301000);
  assert.equal(await modal.count(),0);
  await page.reload();
  await page.clock.fastForward(155000);
  assert.equal(await modal.count(),0);
  await page.clock.fastForward(30000);
  assert.equal(await modal.count(),1);
  await modal.locator('a').click();
  await page.waitForURL('**/#/extension');
  await page.goto(site+'/buses');
  await page.clock.fastForward(307000);
  assert.equal(await modal.count(),0);
  assert.deepEqual(errors,[]);
  console.log('Fare comparison, checkout totals, gallery recovery and five-minute invitation passed.');
} finally {
  await browser.close();
}
