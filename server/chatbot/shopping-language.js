// Labelled shopping utterances. Compile each example into a full-query
// matcher with a product slot. A model number never comes from an example.
const examples = {
  should_i_buy: [
    'is it a good time to buy *', 'is this a good time to buy *', 'is now a good time to buy *',
    'is this the right time to buy *', 'is it worth buying *', 'should i buy * now or wait',
    'should i buy * or wait', 'should i wait to buy *', 'should i wait for *',
    'should i buy * now', 'should i buy *', 'is * worth buying', 'is * worth it',
    'is * a good deal', 'is * overpriced', 'when should i buy *', 'when is the best time to buy *',
    'is * good value for money', 'is * worth the price', 'would you buy *',
    'is * a good buy', 'abhi * kharidu', '* abhi kharidu ya wait karu', '* lena chahiye'
  ],
  price_drop_trend: [
    'will the price of * drop', 'will * get cheaper', 'will * price drop', 'will * become cheaper',
    'is the price of * going to drop', 'has * gone down in price', 'has the price of * dropped',
    'when will * go on sale', 'when will * price drop', 'is * getting cheaper',
    'will * be cheaper next month', '* ka price kab girega'
  ],
  price_history: [
    'what was the lowest price of *', 'lowest price ever for *', 'what is the all time low for *',
    'historical low for *', 'price trend for *', 'price trend of *', '* price trend',
    '* price history', '* price chart', 'show me the price history for *', 'track price of *',
    'has * been cheaper', 'how has the price of * changed'
  ],
  compare_platforms: [
    'compare prices for *', 'compare prices of *', 'compare * across stores', 'where can i buy *',
    'where is * cheapest', 'which store has the lowest price for *', 'which site is cheapest for *',
    'where can i get * cheaper', 'which store sells *', 'which platform is cheapest for *',
    'best price for *', 'where can i find *', '* sabse sasta kaha milega', '* sabse sasta kahan hai'
  ],
  current_price: [
    'how much is *', 'how much does * cost', 'what does * cost', 'what is the current price of *',
    'what is the price of *', 'what is the price for *', 'how much would * cost', 'how much for *', 'what is * selling for', 'price of *', 'price for *',
    '* ka price kya hai', '* kitne ka hai', '* ka daam kya hai', '* ki kimat kya hai'
  ],
  alternatives: ['anything cheaper than *', 'what is cheaper than *', 'cheaper options than *',
    'suggest alternatives to *', 'similar cheaper alternatives to *', 'cheaper alternatives to *'],
  offers_discounts: ['any offers on *', 'what is the mrp of *', 'how much can i save on *',
    'are there any coupons for *', 'which site gives the best discount on *', 'any bank offers for *'],
  availability: ['is * available', 'is * in stock', 'can i get * delivered'],
  warranty_delivery: ['does * have a warranty', 'what is the return policy for *', 'can i return *',
    'what is the warranty on *', 'is cod available for *', 'how long is the warranty on *'],
  reviews_ratings: ['is * well rated', 'what do customers say about *', 'what are the reviews for *']
};

const templates = Object.entries(examples).flatMap(([intent, phrases]) => phrases.map(phrase => ({
  intent, phrase, match: new RegExp('^' + phrase.replace('*', '(.+?)') + '$', 'i')
}))).sort((a, b) => b.phrase.length - a.phrase.length);

const amount = '(?:rs[.]?|inr|₹)? *([0-9][0-9,]*(?:[.][0-9]+)? *(?:k|thousand|lakhs?|lacs?)?)(?![a-z0-9])';
const range = new RegExp('(?:between|from) +' + amount + ' *(?:to|and|[-–]) *' + amount, 'i');
const upper = new RegExp('(?:\\b(?:under|below|less than|within|upto|up to|sub|max(?:imum)?|budget(?: of| is)?)|<=?) *' + amount, 'i');
const lower = new RegExp('(?:\\b(?:above|over|more than|min(?:imum)?|starting from)|>=?) *' + amount, 'i');
const hindi = new RegExp(amount + ' *(?:ke andar|se kam|tak)\\b', 'i');
function rupees(s) {
  return parseFloat(s.replaceAll(',', '')) * (/k$|thousand$/i.test(s) ? 1000 : /la(?:kh|c)s?$/i.test(s) ? 100000 : 1);
}

export function shoppingLanguage(raw) {
  let text = raw.toLowerCase().replace(/[’']/g, "'").replace(/what's/g, 'what is')
    .replace(/^(?:hi|hey|hello|please|can you|could you)[, ]+/, '').replace(/[?!.]+$/, '')
    .replace(/\s+/g, ' ').trim();
  text = text.replace(/^(?:will )?(.+?) (?:price )?drop (?:soon|next month|tomorrow)$/, 'will $1 price drop')
    .replace(/^(?:is |are )?there (?:any )?(?:deals|offers) (?:on|for) /,'any offers on ')
    .replace(/^when should i buy$/, 'should i buy')
    .replace(/^(?:which|what) (?:is|are) the best /, 'best ')
    .replace(/\b(price|cost) (?:please|in india)$/, '$1');
  text = text.replace(/\b(\d+)\s+(gb|tb|mah|ml|kg|inch|hz|mp)\b/g, '$1$2')
    .replace(/^(?:can i get |is there )?(?:a )?discount on /, 'any offers on ')
    .replace(/^compare (.+?) to (.+)$/, 'compare $1 vs $2')
    .replace(/^is (.+?) (?:a )?(?:good|fair) price for (.+)$/, 'is $1 a good deal for $2');
  text = text.replace(/^any (cheaper|similar) (options|alternatives)$/, '$1 $2')
    .replace(/^(?:is it|is this) good time to buy/, 'is it a good time to buy')
    .replace(/^what time should i buy /,'when should i buy ');
  text = text.replace(/^(?:help me |please )?(?:find|choose|pick|recommend|suggest) (?:me )?(?:a |an |some )?/, 'show ');
  const bounds = text.match(range);
  const max = !bounds && (text.match(upper) || text.match(hindi));
  const min = !bounds && text.match(lower);
  const quote = /worth|buy|good deal|fair price|overpriced/.test(text) &&
    text.match(new RegExp('(?: at | for |^is | worth )' + amount + '(?= |$)', 'i'));
  let quotedPrice = null;
  if (quote && /₹|rs|inr|\d[k,]|\d{3}/i.test(quote[0]) && !max && !min && !bounds) {
    quotedPrice = rupees(quote[1]);
    text = text.replace(quote[0], quote[0].startsWith('is ') ? 'is ' : quote[0].startsWith(' worth') ? ' worth it' : '');
    text = text.replace(/\s+/g,' ').replace(/^is (?:a )?good deal for (.+)$/, 'is $1 a good deal').replace(/^is (?:a )?good deal$/, 'is this a good deal');
  }
  for (const part of [bounds, min, max]) if (part) text = text.replace(part[0], ' ');
  const period = text.match(/\b(?:in |for |over |during )?(?:the )?(?:last|past) (\d{1,3}) days?\b/);
  if (period) text = text.replace(period[0], '').trim().replace(/ for$/, '');
  text = text.replace(/\b(?:today|right now|in india|on all (?:sites|stores|platforms))$/i, '').replace(/\s+/g, ' ').trim();
  const result = {
    text, budgetMax: bounds ? rupees(bounds[2]) : max ? rupees(max[1]) : null,
    budgetMin: bounds ? rupees(bounds[1]) : min ? rupees(min[1]) : null,
    quotedPrice, days: period ? Math.min(365, Number(period[1])) : null
  };
  for (const {intent, match} of templates) {
    const hit = text.match(match);
    if (hit) return { ...result, intent, name: hit[1] };
  }
  return result;
}
