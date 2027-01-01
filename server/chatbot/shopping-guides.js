// Small supervised nearest-neighbour classifier for general shopping questions.
// Fit IDF weights at startup using only the labelled examples below. Product
// facts and numbers always come from retrieval or explicit calculations.
const guides = [
  [
    ['how do i know if a deal is good', 'how to spot fake discounts', 'is this a real discount', 'how to check if a sale is genuine'],
    'Compare the checkout total with the usual price for the same model and pack. A large percentage off MRP can still be expensive. Check past prices, delivery fees and the seller’s return policy.'
  ],
  [
    ['when is the best time to buy', 'should i wait for a sale', 'when is the next big sale', 'when are prices lowest', 'when should i shop online'],
    'Sale dates and discounts vary by store. If you can wait, compare the same variant’s price history and set an alert near a price it has actually reached. Share a model and I can check its recorded prices.'
  ],
  [
    ['how does no cost emi work', 'is emi cheaper than cash', 'what is no cost emi', 'should i pay by emi or upfront'],
    'Add the down payment, every instalment, processing fees and applicable taxes. Compare that total with the cash price after any instant discount. Check whether the EMI option removes a coupon or cashback.'
  ],
  [
    ['how do bank offers work', 'can i combine coupons and cashback', 'how to use a coupon code', 'why is my coupon not working', 'cashback vs instant discount'],
    'Check the minimum spend, discount cap, eligible card, seller and payment method. An instant discount reduces the amount due now. Count cashback separately until it is credited. Confirm whether offers can be combined at checkout.'
  ],
  [
    ['how can i tell if a seller is genuine', 'how do i avoid fake products', 'is the seller trustworthy', 'how to check authenticity', 'how to avoid online shopping scams'],
    'Check the seller name, recent verified reviews, invoice, manufacturer warranty and return window. Pay only through the retailer. Never share an OTP or UPI PIN with a seller.'
  ],
  [
    ['how do i return an order', 'where is my order', 'how to cancel my order', 'i need a refund', 'track my delivery', 'who handles returns'],
    'Open the order history on the retailer where you paid. Use that order’s tracking, cancellation or return option. Haggle compares listings and cannot access orders, issue refunds or change delivery details.'
  ],
  [
    ['what is the difference between mrp and selling price', 'what does mrp mean', 'what is mrp', 'how is discount calculated'],
    'MRP is the maximum retail price printed on the pack. The selling price is the listed offer. Divide the difference by MRP and multiply by 100 for the percentage discount. Check fees separately.'
  ],
  [
    ['how do i compare pack sizes', 'how do i compare unit prices', 'which pack is better value', 'what is price per kg'],
    'Convert both packs to the same unit and divide each final price by its total quantity. For a multipack, include every unit. Try asking “500 g for ₹80 vs 1 kg for ₹150”.'
  ],
  [
    ['how to choose a laptop', 'what laptop specs matter', 'what to look for in a laptop'],
    'For study and office work, compare memory, SSD storage, battery life, screen and weight. For gaming or editing, also check the exact GPU, cooling and display. Share your budget and preferred brand to narrow the choices.'
  ],
  [
    ['how do i choose a phone', 'what to look for in a smartphone', 'what phone specs matter'],
    'Start with your budget and main use. Compare software support, storage, battery and display. For photos, look for independent camera samples. For games, check sustained performance and cooling. Tell me a model to check its listing.'
  ],
  [
    ['why are grocery prices missing', 'how to change grocery location', 'which grocery stores are supported', 'why is my pincode unavailable', 'how does grocery comparison work'],
    'In Grocery Compare, choose Change and enter your delivery pincode. Haggle checks Zepto, Blinkit and Swiggy Instamart. City references may differ at your address. Missing prices can mean a store has not supplied a recent quote.',
    '#/grocery'
  ]
];

function features(raw) {
  const words = raw.toLowerCase().replace(/\b(?:check|verify|tell)\b/g, 'check').match(/[a-z]+/g) || [];
  return new Set(words.filter(t => !/^(i|a|the|is|can|do|to|what|how|my|are|in|of|it|an|for|you)$/.test(t)).map(t => t.replace(/s$/, '')));
}
const samples = guides.flatMap(([questions, text, href]) => questions.map(q => ({ terms:features(q), text, href })));
const frequencies = new Map();
for (const { terms } of samples) for (const t of terms) frequencies.set(t, 1 + (frequencies.get(t) || 0));
function weight(t) {
  return Math.log((1 + samples.length) / (1 + (frequencies.get(t) || 0))) ** 2;
}
function norm(set) {
  return Math.sqrt([...set].reduce((total, t) => total + weight(t), 0));
}

export function shoppingGuide(query) {
  if (/\d|₹/.test(query)) return null;
  const words = features(query);
  if (!words.size) return null;
  let best = 0.77;
  let match;
  for (const sample of samples) {
    const common = [...words].filter(t => sample.terms.has(t));
    if (common.length < Math.min(2, sample.terms.size)) continue;
    const score = common.reduce((total,t) => total + weight(t), 0) / (norm(words) * norm(sample.terms));
    if (score > best) { best = score; match = sample; }
  }
  if (!match) return null;
  return { text:match.text, spokenSummary:match.text, source:'shopping_guide',
    actionLinks:match.href ? [{label:'Grocery Compare',href:match.href}] : [] };
}

const money = n => '₹' + n.toLocaleString('en-IN',{maximumFractionDigits:2});
export function shoppingMath(query) {
  const raw = query.toLowerCase().replace(/(?<=\d),(?=\d)/g,'').replace(/(?:₹|rs\.?|inr)\s*/g,'').trim().replace(/\?$/, '').replace(/^(?:how much is |which is cheaper[, ]+|what do i pay (?:after )?)/, '');
  const packs = raw.match(/^(?:compare )?(\d+(?:\.\d+)?)\s*(kg|g|ml|l) (?:at|for) (\d+(?:\.\d+)?) (?:vs\.?|or|versus) (\d+(?:\.\d+)?)\s*(kg|g|ml|l) (?:at|for) (\d+(?:\.\d+)?)$/);
  const discount = raw.match(/^(?:what is |calculate )?(\d+(?:\.\d+)?)\s*%\s*(?:off|discount on) (\d+(?:\.\d+)?)$/);
  let text;
  if (packs) {
    const [,a,u,x,b,v,y] = packs;
    if (![a,x,b,y].every(n => Number(n)>0 && Number(n)<1e9)) return null;
    if (u.endsWith('g') !== v.endsWith('g')) return { text:'Weight and volume need a conversion for this product. Use the same kind of unit on both packs.' };
    const unit = u.endsWith('g') ? 'kg' : 'litre';
    const first = x / a * (['ml','g'].includes(u) ? 1000 : 1);
    const second = y / b * (['ml','g'].includes(v) ? 1000 : 1);
    text = `At your prices, the first pack costs **${money(first)} per ${unit}** and the second costs **${money(second)} per ${unit}**. ` +
      (Math.abs(first-second) < 0.005 ? 'Both cost the same per unit.' : `The ${first < second ? 'first' : 'second'} pack is cheaper per unit.`);
  } else if (discount && Number(discount[1]) <= 100 && discount[2] > 0 && discount[2] < 1e9) {
    const saving = discount[2] * discount[1] / 100;
    text = `With ${discount[1]}% off ${money(Number(discount[2]))}, you save **${money(saving)}** and pay **${money(discount[2] - saving)}** before fees.`;
  }
  return text ? { text, spokenSummary:text.replaceAll('**',''),source:'calculation' } : null;
}
