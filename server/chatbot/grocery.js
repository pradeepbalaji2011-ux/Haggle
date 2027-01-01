import { groceryFacts, GROCERY_CATEGORIES, GROCERY_STORES } from '../routes/grocery.js';
import { classifyProductCategory } from '../category.js';
import { cityPresets, parsePin } from '../grocery-location.js';

const groceries = /\b(grocery|groceries|zepto|blinkit|instamart|amul|nandini|milk|atta|paneer|butter|ghee|bread|eggs?|onions?|tomatoes|potatoes|rice|dal|maggi|basmati|curd|aashirvaad)\b/i;
const names = new Map(GROCERY_STORES.map(s => [s.id,s.name]));
const items = GROCERY_CATEGORIES.flatMap(c => c.items);

export function groceryAnswer(message, entity, ctx, history) {
  const previous = history.filter(m => m.role === 'user').at(-1)?.content || '';
  const follow = /^(?:(?:what|how) about |and |on |in |at )?(?:(?:on |in )?(?:blinkit|instamart|zepto|[1-9]\d{5}))\??$/i.test(message);
  const onPage = ctx?.route?.includes('/grocery');
  const asksHere = /\b(it|this|here|its|my area|my pincode)\b|^(?:price|compare prices|which is cheapest)\??$/i.test(message);
  const local = onPage && asksHere;
  if (/\b(rice cooker|milk frother|bread maker|milk boiler|egg boiler|bread toaster|atta maker)\b/i.test(message)) return null;
  if (classifyProductCategory({name:message}) !== 'grocery' && !groceries.test(message) && !local && !(groceries.test(previous) && (follow || asksHere))) return null;
  if (/\b(?:allergy|allergic|nutrition|calories|ingredients|expiry|lactose)\b/i.test(message)) {
    return {text:'I can compare grocery listings. For ingredients, allergens and expiry, check the current pack label and manufacturer information.',source:'grocery'};
  }
  const pinOf = text => text.match(/\b[1-9]\d{5}\b/)?.[0];
  const explicit = pinOf(message);
  const cityName = message.toLowerCase().replace(/\bbangalore\b/g, 'bengaluru').replace(/\bgurgaon\b/g, 'gurugram');
  const city = cityPresets.find(c => cityName.includes(c.city.toLowerCase()));
  const previousPin = (follow || asksHere) && pinOf(previous);
  const pin = explicit || city?.pin || previousPin || ctx?.pincode || '560102';
  const link = [{ label:'Open Grocery Compare', href:'#/grocery' }];
  const reply = text => ({text, spokenSummary:text.replaceAll('**',''), actionLinks:link, source:'grocery'});
  if (!parsePin(pin) || /\b0\d{5}\b/.test(message)) return reply('Which six-digit delivery pincode should I check? Please include the grocery name and pack size.');
  const requested = GROCERY_STORES.filter(s => message.toLowerCase().includes(s.id)).map(s => s.id);
  const pageItem = local && items.find(i => i.name.toLowerCase() === ctx.productTitle?.toLowerCase());
  const input = (follow || (asksHere && !local && !groceries.test(message))) && groceries.test(previous) ? previous : entity.productName || message;
  const query = pageItem ? pageItem.query : input.toLowerCase().replace(/\bbangalore\b/g,'bengaluru').replace(/\bgurgaon\b/g,'gurugram').replace(/\b\d{6}\b/g,'')
    .replace(/\b(?:how|much|what|about|does|is|the|of|price|prices|rate|cost|cheapest|best|cheap|lowest|compare|show|me|find|available|where|which|stores?|can|i|buy|now|today|this|it|any|delivery|for|on|at|in|my|area|pincode|near|from|across|all|and|vs|zepto|blinkit|swiggy|instamart|grocery|groceries|check|please|to|kya|hai|ka|kitne)\b/g,' ')
    .replace(city?.city.toLowerCase() || ' ', ' ').replace(/[?.!]+$/,'').replace(/\s+/g,' ').trim();
  const { area, products } = groceryFacts(pin, query, requested);
  const place = [area.area, area.city, pin].filter(Boolean).join(' · ');
  const unavailable = area.stores.filter(s => s.status === 'unavailable').map(s => s.name);
  if (area.unavailable) return reply(`Zepto, Blinkit and Swiggy Instamart report no delivery to ${pin} right now. Try another pincode.`);
  if (area.stores.every(s => ['unknown','unavailable'].includes(s.status))) return reply(`Haggle has no verified delivery coverage for ${pin} yet. Check your address at the store.`);
  if (query) link.unshift({ label:'Compare packs', href:'#/grocery?q=' + encodeURIComponent(query) });
  let text = '**' + place + '**' + (city && !explicit ? ' · sample pincode' : !explicit && !ctx?.pincode && !previousPin ? ' · default area' : '') + '\n';
  if (unavailable.length) text += 'Unavailable here — ' + unavailable.join(', ') + '.\n';
  if (!query) return reply(text + 'Tell me a grocery name and pack size. Confirm delivery to your address at checkout.');
  if (!products.length) return reply(text + `I couldn’t verify a recent offer for **${query}**${requested.length ? ' on ' + requested.map(id=>names.get(id)).join(', ') : ''}. A missing quote doesn’t establish that an item is sold out.`);
  const shown = [];
  for (const id of names.keys()) {
    const first = products.find(p => p.storeId === id);
    if (first) shown.push(first);
  }
  for (const p of products) if (!shown.includes(p) && shown.length < 5) shown.push(p);
  for (const p of shown) {
    const date = new Date(p.updatedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'short',timeStyle:'short'});
    text += `\n• **${names.get(p.storeId)}** · ${p.name} ${p.unit || ''} — ₹${Number(p.price).toLocaleString('en-IN')} (${p.scope}, ${date} IST)`;
  }
  text += '\n\nCity and nearby prices may differ at checkout. Confirm pack size, stock and delivery fees.';
  if (ctx?.pincode !== pin) text += ` Select ${pin} in Grocery Compare to use the same area.`;
  return reply(text);
}
