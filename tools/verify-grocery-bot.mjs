import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { confirmLocation,readVerified,stores } from './grocery-browser.mjs';
import { pinListing } from '../server/grocery-validation.js';
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const links={zepto:'https://www.zepto.com/pn/toned-milk/pvid/abc',blinkit:'https://blinkit.com/prn/toned-milk/prid/123',
  instamart:'https://instamart.in/p/toned-milk-ABCD'};
try{
  for(const [id,store] of Object.entries(stores)) {
    const page=await browser.newPage();
    const card=(extra='')=>`<a href="${links[id]}?ignore=1" data-testid="product-card" data-is-out-of-stock="false">
      <h3>Amul Taaza Toned Milk</h3><div>500 ml</div><span>₹29</span> <del>₹34</del><button>Add</button>${extra}</a>`;
    await page.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`
      <header><button data-testid="location-selector" id="place">Delivery 560001</button></header>
      <input placeholder="Enter pincode"><button role="option" onclick="document.getElementById('place').innerText='Delivery 560102'">HSR Layout 560102</button>
      <main>${card()}</main>`}));
    await page.goto(store.home);
    await assert.rejects(readVerified(page,id,'560102'));
    assert.ok(await confirmLocation(page,id,'560102'));
    const [result]=await readVerified(page,id,'560102');
    assert.ok(result, id+" "+await page.locator("main").innerText());assert.equal(pinListing(result).price,29);
    assert.equal(result.buyUrl,links[id]);
    for(const extra of ['Members only','Out of stock','<span>₹15</span>','<div>1 litre</div>']){
      await page.locator('main').evaluate((el,html)=>{el.innerHTML=html;},card(extra));
      assert.equal((await readVerified(page,id,'560102')).length,0);
    }
    console.log(id,'PIN switching, price, stock, pack and discount checks passed');
    await page.close();
  }
}finally{await browser.close();}
