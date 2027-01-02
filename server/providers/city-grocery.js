import { readFileSync } from 'node:fs';

export const sections = {
  'fresh-vegetables': ['fresh-vegetables'], 'fresh-fruits': ['fresh-fruits'],
  'dairy-bread-eggs': ['milk', 'butter', 'eggs', 'paneer-cream', 'breads-buns'],
  'rice-atta-dal': ['rice-more', 'atta'], 'oil-ghee-masala': ['oil'],
  'snacks-munchies': ['chips-crisps'], 'drinks-juices': ['soft-drinks'],
  'tea-coffee': ['tea'], 'breakfast-spreads': ['breakfast-cereals'],
  'biscuits-cookies': ['cookies'], 'chocolates-ice-cream': ['chocolates'],
  'ready-to-eat': ['noodles-vermicelli'], 'cleaning-household': ['dishwash-gels-bars'],
  'personal-care': ['toothpaste']
};

const unescapeText = s => s?.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").trim();
// A public city category page gives a reference, never serviceability or a
// local checkout quote. Require agreement between the visible card and the
// store's structured data. Don't guess the size from a similarly named SKU.
export function readCityPage(html, city, updatedAt) {
  const title = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '';
  if (!title.toLowerCase().includes(' in ' + city.toLowerCase() + ' ')) return [];
  let items;
  try {
    items = JSON.parse(html.match(/<script[^>]*id="itemListSchema"[^>]*>(.*?)<\/script>/s)?.[1]).itemListElement;
  } catch { return []; }
  if (!Array.isArray(items)) return [];
  const rows = [];
  const cards = html.split('data-is-out-of-stock="').slice(1);
  for (const block of cards) {
    if (!block.startsWith('false"')) continue;
    const card = block.slice(0, 5000).replaceAll('<!-- -->', '');
    const name = unescapeText(card.match(/data-slot-id="ProductName"[^>]*><span[^>]*>([^<]+)/)?.[1]);
    const unit = unescapeText(card.match(/data-slot-id="(?:PackSize|QuantityInfo)"[^>]*><span[^>]*>([^<]+)/)?.[1]);
    const price = Number(card.match(/data-slot-id="EdlpPrice"[^>]*><span[^>]*>₹([\d,.]+)/)?.[1]?.replaceAll(',', '')
      ?? card.match(/data-slot-id="SuperstorePrice"[^>]*><span><span[^>]*>₹<\/span><span[^>]*>([\d.]+)/)?.[1]);
    if (!name || !unit || !(price > 0) || !Number.isFinite(price)) continue;
    const variant = card.match(/product_variant\/([0-9a-f-]{36})\//i)?.[1];
    const matches = items.map(entry => entry.item).filter(item =>
      item?.name && (variant ? item.image?.includes('/' + variant + '/') : item.name === name)
      && item.offers?.priceCurrency === 'INR' && Number(item.offers.price) === price
      && item.offers.availability === 'https://schema.org/InStock'
      && /^https:\/\/www\.zepto\.com\/pn\/[^/]+\/pvid\/[\w-]+$/.test(item.url));
    if (matches.length !== 1) continue;
    const buyUrl = matches[0].url;
    if (!rows.some(r => r.buyUrl === buyUrl)) rows.push({ name: matches[0].name, unit, price, buyUrl, updatedAt, storeId: 'zepto', city });
  }
  return rows;
}

// Only parse public store listings. Never execute embedded scripts or infer
// location from the URL (some city links redirect to a different market).
export function readBlinkitPage(html, city, updatedAt) {
  const rows = [];
  try {
    const state = JSON.parse(html.match(/window\.grofers\.PRELOADED_STATE = (.*?);\s*window\.grofers\.CONFIG/s)?.[1]);
    if (state.data.location.coords.locality !== city) return [];
    const variants = new Map();
    for (const card of state.ui.plpContainer.feedData.snippets) {
      const sku = card.data?.atc_action?.add_to_cart?.cart_item;
      if (sku?.inventory > 0 && sku.unit && sku.price > 0) variants.set(String(sku.product_id), sku);
    }
    for (const [, json] of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs)) {
      const schema = JSON.parse(json);
      if (schema['@type'] !== 'CollectionPage') continue;
      for (const { url, item } of schema.mainEntity.itemListElement) {
        const id = url?.match(/^https:\/\/blinkit\.com\/prn\/[\w-]+\/prid\/(\d+)$/)?.[1];
        const sku = variants.get(id);
        if (!sku || sku.product_name !== item.name || item.offers?.priceCurrency !== 'INR'
          || item.offers.availability !== 'https://schema.org/InStock' || Number(item.offers.price) !== sku.price) continue;
        rows.push({ name: item.name, unit: sku.unit, price: sku.price, buyUrl: url, storeId: 'blinkit', city, updatedAt });
        variants.delete(id);
      }
    }
  } catch { return []; }
  return rows;
}

export function readInstamartPage(html, city, updatedAt) {
  const rows = [];
  try {
    const state = JSON.parse(html.match(/window\.___INITIAL_STATE___ = (.*?);\s*var App =/s)?.[1]);
    if (state.userLocation.originalLocationSource !== 'seo' ||
        !state.userLocation.address.split(', ').includes(city)) return [];
    const links = new Map([...html.matchAll(/href="(\/p\/[\w-]+-([A-Z0-9]+))"/g)].map(m => [m[2], m[1]]));
    for (const group of state.homeV2.data.cards) {
      for (const widget of group.cardList?.cards || [group.card || group]) {
        for (const item of widget.card?.gridElements?.infoWithStyle?.items || []) {
          if (!item.inStock || !item.isAvail) continue;
          for (const v of item.variations || []) {
            const amount = v.price?.offerPrice;
            const link = links.get(v.spinId);
            if (!link || !v.listingVariant || !v.inventory?.inStock || !v.slotInfo?.isAvail
              || !v.quantityDescription || !v.displayName || amount?.currencyCode !== 'INR'
              || v.price.offerApplied?.superOffer || v.price.offerApplied?.movThreshold > 0) continue;
            const price = Number(amount.units) + Number(amount.nanos || 0) / 1e9;
            if (!Number.isFinite(price) || price <= 0) continue;
            const category = ({
              'Fruits': 'fresh-fruits', 'Vegetables': 'fresh-vegetables', 'Leafy and Seasonings': 'fresh-vegetables',
              'Exotic Vegetables': 'fresh-vegetables', 'Batters and Chutneys': 'ready-to-eat',
              'Milk': 'dairy-bread-eggs', 'Eggs': 'dairy-bread-eggs', 'Curd': 'dairy-bread-eggs',
              'Bread and Buns': 'dairy-bread-eggs', 'Indian Breads': 'dairy-bread-eggs', 'Cheese': 'dairy-bread-eggs',
              'Paneer and Cream': 'dairy-bread-eggs', 'Dairy Alternatives': 'dairy-bread-eggs'
            })[v.category];
            if (!category) continue;
            rows.push({ name: v.displayName, unit: v.quantityDescription, price, buyUrl: 'https://instamart.in' + link,
              category, storeId: 'instamart', city, updatedAt });
            links.delete(v.spinId);
          }
        }
      }
    }
  } catch { return []; }
  return rows;
}

const hour = 3600000;
const readers = { zepto: readCityPage, blinkit: readBlinkitPage, instamart: readInstamartPage };
const pages = new Map();
const pending = new Map();
const pauseUntil = new Map();
const seed = JSON.parse(readFileSync(new URL('../grocery-city-seed.json', import.meta.url)));
for (const page of Object.values(seed)) {
  if (page.storeId) pages.set([page.storeId, page.city, page.section].join('/'), { ...page, checked: Date.parse(page.updatedAt) });
}

async function refresh(storeId, city, section) {
  const key = [storeId, city, section].join('/');
  if (pending.has(key)) return pending.get(key);
  if (Date.now() < pauseUntil.get(storeId) || pending.size >= 6) return;
  const page = pages.get(key);
  if (page && Date.now() - page.checked < hour) return;
  const template = pages.get('zepto/Bengaluru/' + section);
  const source = page?.source || (storeId === 'zepto' && template?.source.replace('delivery-in-bengaluru/', 'delivery-in-' + city.toLowerCase() + '/'));
  if (!source) return;
  pages.set(key, { ...page, source, storeId, city, section, checked: Date.now() });
  const work = (async () => {
    try {
      const res = await fetch(source, { signal: AbortSignal.timeout(12000), redirect: 'error' });
      if ([202, 403, 429].includes(res.status)) pauseUntil.set(storeId, Date.now() + hour);
      const mime=res.headers.get('content-type');
      if (res.status !== 200 || (mime && !mime.toLowerCase().includes('text/html'))) {
        await res.body?.cancel();
        return;
      }
      const updatedAt = new Date().toISOString();
      // Some genuine public Blinkit responses omit Content-Type. Still require
      // HTML and all product, inventory, city and currency checks in the reader.
      let size=0;
      const chunks=[];
      for await (const chunk of res.body){
        size+=chunk.length;
        if(size>8*1024*1024)return;
        chunks.push(chunk);
      }
      const html=Buffer.concat(chunks).toString();
      if(!mime && !/<html[\s>]/i.test(html.slice(0,2048)))return;
      const rows = readers[storeId](html, city, updatedAt);
      if (rows.length) pages.set(key, { storeId, city, section, rows, source, updatedAt, checked: Date.now() });
    } catch { /* Retain only unexpired references. */ }
  })().finally(() => pending.delete(key));
  pending.set(key, work);
  return work;
}

const sectionCategory = new Map(Object.entries(sections).flatMap(([category, keys]) => keys.map(k => [k, category])));
export function cityRows(city, category, query = '') {
  if (!city) return [];
  const words = query.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(t => t.length > 2 && !/\d/.test(t));
  const rows = [];
  for (const page of pages.values()) {
    const age = Date.now() - Date.parse(page.updatedAt);
    if (page.city !== city || !page.rows || !(age >= 0 && age < 24 * hour)) continue;
    for (const row of page.rows) {
      const slug = row.category || sectionCategory.get(page.section);
      if (category && slug !== category) continue;
      const name = row.name.toLowerCase().replace(/['’]/g, '');
      if (words.every(word => name.includes(word))) rows.push({ ...row, category: slug, source: page.source,
        city, updatedAt: page.updatedAt, storeId: page.storeId });
    }
  }
  return rows;
}

export async function refreshCity(city, category, query, stores) {
  const keys = sections[category];
  if (!city || !Array.isArray(keys)) return;
  const selected = keys.find(s => query.toLowerCase().includes(s.split('-')[0]));
  const jobs = [];
  for (const id of stores) {
    if (id === 'instamart') {
      if (['dairy-bread-eggs', 'fresh-fruits', 'fresh-vegetables', 'ready-to-eat'].includes(category)) jobs.push(refresh(id, city, 'home'));
      continue;
    }
    const lastCheck = k => pages.get([id, city, k].join('/'))?.checked || 0;
    const due = keys.filter(k => Date.now() - lastCheck(k) >= hour && (id === 'zepto' || pages.has([id, city, k].join('/'))));
    due.sort((a, b) => Number(b === selected) - Number(a === selected) || lastCheck(a) - lastCheck(b));
    for (const section of due.slice(0, 2)) jobs.push(refresh(id, city, section));
  }
  await Promise.all(jobs);
}

// Build only from verified page templates. A URL is never evidence of a PIN.
export const cityTargets = Object.values(seed).filter(p=>p.storeId).map(({storeId,section,city})=>({storeId,section,city}));
for(const city of new Set(cityTargets.filter(t=>t.storeId==='zepto').map(t=>t.city))) {
  for(const section of Object.values(sections).flat()) {
    if(!pages.has(['zepto',city,section].join('/')))cityTargets.push({storeId:'zepto',city,section});
  }
}

export function citySource({storeId,city,section}) {
  const key=[storeId,city,section].join('/');
  return pages.get(key)?.source || (storeId==='zepto' && pages.get('zepto/Bengaluru/'+section)?.source
    .replace('delivery-in-bengaluru/', 'delivery-in-'+city.toLowerCase()+'/'));
}

export function citySnapshot() {
  return [...pages.values()].filter(p=>p.rows?.length && Date.now()-Date.parse(p.updatedAt)<24*hour);
}

export function installCityPage(page) {
  const {storeId,city,section,updatedAt,rows}=page;
  if(!cityTargets.some(t=>t.storeId===storeId && t.city===city && t.section===section))return false;
  const key=[storeId,city,section].join('/');
  const stamp=Date.parse(updatedAt);
  if(!Number.isFinite(stamp)||stamp>Date.now()||Date.now()-stamp>=24*hour||
    stamp<=Date.parse(pages.get(key)?.updatedAt)||!Array.isArray(rows)||!rows.length)return false;
  const source=citySource(page);
  pages.set(key,{storeId,city,section,rows,source,updatedAt,checked:stamp});
  return true;
}

export async function checkCityTarget(target) {
  const {storeId,city,section}=target;
  const key=[storeId,city,section].join('/');
  if(Date.now()<pauseUntil.get(storeId) || pending.size>=6)return {paused:true};
  await refresh(storeId,city,section);
  const page=pages.get(key);
  return {page:page?.rows?.length && Date.now()-Date.parse(page.updatedAt)<hour?page:null};
}
