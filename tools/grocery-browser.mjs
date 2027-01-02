// These functions run on visible storefronts in the owner's dedicated profile.
// Never read browser storage, addresses, authentication forms or checkout pages.
export const stores={
  zepto:{home:'https://www.zepto.com/',search:'https://www.zepto.com/search?query=',card:'[data-is-out-of-stock], [data-testid="product-card"], a[href*="/pvid/"]'},
  blinkit:{home:'https://blinkit.com/',search:'https://blinkit.com/s/?q=',card:'[data-test-id="plp-product"], [class*="plp-product"], a[href*="/prn/"], div[role="button"][id]'},
  instamart:{home:'https://www.swiggy.com/instamart',search:'https://www.swiggy.com/instamart/search?custom_back=true&query=',card:'[data-testid="ItemWidgetContainer"], [data-testid*="item-collection-card"], a[href*="/instamart/item/"], a[href*="/p/"]'}
};
const locationSelector='[data-testid="user-address"], [data-testid="address"], [data-testid="location-selector"], [data-testid="location-text"], [class*="LocationBar"], [class*="LocationSelector"], header [class*="address" i], header [class*="location" i]';

export function hasPin({selector,pin}) {
  const pins=new Set();
  for(const el of document.querySelectorAll(selector)) {
    if(!el.getClientRects().length || el.closest('[role="dialog"],[role="listbox"]'))continue;
    for(const value of el.innerText.match(/\b[1-9]\d{5}\b/g)||[])pins.add(value);
  }
  return pins.size===1 && pins.has(pin);
}
export function trusted(url,id) {
  const u=new URL(url);
  if(u.protocol!=='https:')return false;
  const host=u.hostname.replace(/^www\./,'');
  return id==='instamart' ? host==='instamart.in'||(host==='swiggy.com' && u.pathname.startsWith('/instamart')) :
    id==='blinkit'?host==='blinkit.com':['zepto.com','zeptonow.com'].includes(host);
}
export async function navigate(page,id,url) {
  const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
  if(!response?.ok() || !trusted(page.url(),id))throw Error('Store unavailable');
  await page.waitForTimeout(1800);
  if(await page.getByText(/verify you are human|access denied|unusual traffic|enter otp|too many requests/i).first().isVisible())throw Error('Manual review needed');
}
export async function confirmLocation(page,id,pin) {
  if(!trusted(page.url(),id) || !/^[1-9]\d{5}$/.test(pin))return false;
  const args={selector:locationSelector,pin};
  if(await page.evaluate(hasPin,args))return true;
  const input=page.locator('input[placeholder*="location" i],input[placeholder*="area" i],input[placeholder*="pincode" i],input[placeholder*="address" i]').filter({visible:true}).first();
  if(!await input.isVisible())await page.locator(locationSelector).filter({visible:true}).first().click({timeout:5000});
  await input.fill(pin,{timeout:5000});
  const option=page.locator('[role="option"],[data-testid*="location-suggestion"],[class*="LocationSearchList__LocationListItem"],[data-testid*="address-suggestion"]')
    .filter({hasText:new RegExp('\\b'+pin+'\\b'),visible:true});
  await option.first().waitFor({timeout:7000});
  await page.waitForTimeout(500);
  if(await option.count()!==1 || !trusted(page.url(),id))return false;
  await option.click({timeout:5000});
  await page.waitForFunction(hasPin,args,{timeout:8000});
  return trusted(page.url(),id) && await page.evaluate(hasPin,args);
}

export function readCards({selector,id}) {
  const results=new Map();
  const visible=e=>e && e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
  for(const card of document.querySelectorAll(selector)) {
    if(!visible(card)||card.dataset.isOutOfStock==='true')continue;
    const text=card.innerText;
    const add=[...card.querySelectorAll('button,[role="button"]')].some(el=>visible(el)&&!el.disabled&&
      el.getAttribute('aria-disabled')!=='true' && /^add(?: to cart)?$/i.test(el.innerText.trim()));
    if(!text || text.length>700 || (!add && !/^add(?: to cart)?$/im.test(text)) ||
      /out of stock|sold out|notify me|unavailable|members? only|membership|coupon|cashback|first order|for you|with pass|with gold|bank offer|minimum order|on orders|pack of \d|free gift|\d\s*[x×]\s*\d/i.test(text))continue;
    const link=card.closest('a[href]')||card.querySelector('a[href]');
    if(!link || card.querySelectorAll('a[href]').length>1)continue;
    const title=card.querySelector('[data-slot-id="ProductName"],[data-testid="product-card-name"],[data-testid="item-name"],[class*="ProductTitle"],[class*="ProductName"],h2,h3,h4,h5');
    if(!visible(title))continue;
    const name=title.innerText.trim();
    const qty=card.querySelector('[data-slot-id="PackSize"],[data-slot-id="QuantityInfo"],[data-testid="product-card-quantity"]');
    const sizes=((visible(qty)?qty.innerText:text).match(/\b\d+(?:\.\d+)?\s*(?:kg|g|gm|ml|l|litres?|ltr|pcs?|pieces?|eggs?)\b/gi)||[]);
    if(sizes.length!==1 || !name || name.length>180)continue;
    const prices=[];
    for(const e of card.querySelectorAll('span,div,p,strong,b')) {
      if(!visible(e) || e.closest('del,s,strike,[class*="mrp" i]') || getComputedStyle(e).textDecorationLine.includes('line-through'))continue;
      const m=e.innerText.trim().match(/^₹\s*([\d,]+(?:\.\d{1,2})?)$/);
      if(m && !Array.from(e.children).some(c=>c.innerText?.includes('₹')))prices.push(Number(m[1].replaceAll(',','')));
    }
    if(prices.length!==1 || !(prices[0]>0))continue;
    const u=new URL(link.href);
    const buyUrl=u.origin+u.pathname;
    results.set(buyUrl,{storeId:id,name,unit:sizes[0],price:prices[0],buyUrl});
  }
  return [...results.values()];
}
export async function readVerified(page,id,pin) {
  const args={selector:locationSelector,pin};
  if(!trusted(page.url(),id)||!await page.evaluate(hasPin,args))throw Error('Delivery PIN not confirmed');
  const rows=await page.evaluate(readCards,{id,selector:stores[id].card});
  if(!trusted(page.url(),id)||!await page.evaluate(hasPin,args))throw Error('Delivery PIN changed');
  return rows.map(r=>({...r,updatedAt:new Date().toISOString(),inStock:true,standardPrice:true,pincode:pin,confirmedPin:pin}));
}
