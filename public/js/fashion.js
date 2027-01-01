// Classify the item itself, never the retailer's entire catalogue.
const sections = [
  ['Dresses & ethnic wear', /\b(dress(?:es)?|gowns?|sarees?|saris?|kurt[ai]s?|lehengas?|anarkali|salwar|sherwani|dupattas?|jumpsuits?|skirts?|co[- ]?ords?)\b/i],
  ['Footwear', /\b(shoes?|sneakers?|sandals?|slippers?|flip[- ]?flops?|footwear|heels?|boots?|loafers?|clogs?|crocs|ballet flats?|sliders?|espadrilles?|mojari|juttis?)\b/i],
  ['Wearable accessories', /\b(earrings?|pendants?|necklaces?|jewell?ery|bangles?|bracelets?|anklets?|rings?|chains?|sunglasses|eyeglasses|watches|watch|belts?|hair clips?|headbands?|caps?|hats?|scarves|scarf|ties|cufflinks?|handbags?|tote bags?|sling bags?|clutches|purses?|wallets?|shawls?)\b/i],
  ['Clothing', /\b(t[- ]?shirts?|shirts?|tees?|blouses?|tops?|jeans|trousers?|pants?|chinos?|joggers?|shorts|leggings?|blazers?|suits?|hoodies|hoodie|sweatshirts?|sweaters?|jackets?|coats?|cardigans?|socks|bras?|lingerie|briefs?|boxers?|pyjamas?|nightwear|tracksuits?|sportswear|activewear|swimwear|denim|apparel|clothing)\b/i]
];

export function fashionSection(title = '') {
  if (/\b(phone|iphone|case|covers?|charger|camera|screen|protector|tripod|ring light|smart ?watch|watch strap|earbuds?|laptop|cable|mirror|bottle|toys?|dolls?|rack|organizer|polish|cleaner|washing|table|set top|gas stove|curtain|key ?chain|pet|dog|shampoo|makeup|perfume|cream|lipstick|diapers?|ceiling|cooktop|cycle|tool|car|bike|fitness band)\b/i.test(title)) return '';
  return sections.find(([, pattern]) => pattern.test(title))?.[0] || '';
}

export function fashionResults(entries, limit = 60) {
  const groups = new Map(sections.map(([label]) => [label, []]));
  const seen = new Set();
  for (const p of entries) {
    if (!p?.name || p.inStock === false || !(Number(p.price) > 0)) continue;
    const group = groups.get(fashionSection(p.name));
    const key = p.name.toLowerCase().trim();
    if (!group || seen.has(key)) continue;
    seen.add(key);
    group.push({ ...p, lowestPrice: p.price });
  }
  const results = [];
  for (let i = 0; results.length < Math.min(limit, seen.size); i++) {
    for (const items of groups.values()) {
      if (items[i] && results.length < limit) results.push(items[i]);
    }
  }
  return results;
}
