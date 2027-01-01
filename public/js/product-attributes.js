// Shared by the server renderer, catalogue indexer and browser cards.
const fields = new Map(Object.entries({
  colour: 'color', color: 'color', shade: 'color', size: 'size', 'shoe size': 'size',
  fabric: 'material', material: 'material', pattern: 'pattern', model: 'model',
  'model number': 'model', mpn: 'mpn', 'manufacturer part number': 'mpn',
  gtin: 'gtin', ean: 'gtin', upc: 'gtin'
}));

function validGtin(value) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(value) || /^0+$/.test(value)) return false;
  return [...value].reverse().reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10 === 0;
}

export function productAttributes(product = {}) {
  const out = {};
  function add(label, raw) {
    const field = fields.get(String(label).trim().toLowerCase());
    if (!field || out[field] || !['string', 'number'].includes(typeof raw)) return;
    const value = String(raw).trim().replace(/\s+/g, ' ');
    if (!value || value.length > 100 || /^(unknown|none|n\/a|null|-)$/i.test(value)) return;
    if (field === 'gtin' && !validGtin(value)) return;
    out[field] = value;
  }
  for (const key of fields.keys()) add(key, product[key]);
  if (Array.isArray(product.specs)) {
    for (const spec of product.specs) add(spec?.label || spec?.name || spec?.key, spec?.value);
  } else {
    for (const [key, value] of Object.entries(product.specs || {})) add(key, value);
  }
  return out;
}

export function attributeKeywords(product) {
  const name = String(product.name || product.title || '');
  const units = name.match(/\b\d+(?:\.\d+)?\s?(?:gb|tb|ml|kg|g|mah|hz|watts?|inch|mm|cm)\b/gi) || [];
  return [...Object.values(productAttributes(product)), ...units, product.unit].filter(Boolean);
}
