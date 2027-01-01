import test from 'node:test';
import assert from 'node:assert/strict';
import { detectKnowledgeTopic, buildKnowledgeResponse } from '../server/chatbot/knowledge.js';
import { parseQueryRuleBased } from '../server/chatbot/nlu.js';
import { generateDeterministicResponse } from '../server/chatbot/generator.js';
import { searchHaggleCatalog, getCatalogOverview, lookupPlatformCatalog } from '../server/chatbot/catalog-lookup.js';

test('Knowledge base detects and answers all core Haggle platform topics truthfully', () => {
  const cases = [
    ['How do I use Haggle?', 'about_haggle', 'top Indian retailers'],
    ['Which stores does Haggle support?', 'platforms', 'IndiaMART'],
    ['Tell me about the Haggle Chrome extension', 'extension', '1.2.5'],
    ['How do I install the Haggle web app?', 'pwa', 'Add to Home Screen'],
    ['Can I sign in with WhatsApp?', 'account', 'only sign-in method'],
    ['How do I set a price alert?', 'alerts', 'Price Drop Alert'],
    ['How does wishlist work?', 'wishlist', 'heart icon'],
    ['How can I contact Haggle support?', 'contact', 'haggledeals26@gmail.com'],
    ['Tell me about Haggle privacy policy', 'privacy_terms', 'Privacy'],
    ['Is Haggle free?', 'business_model', '100% free'],
    ['Does Haggle sell products directly?', 'trust_safety', 'does not sell products'],
    ['Why is a price different on the store page?', 'accuracy', 'live-verified price'],
    ['How do I enable dark mode?', 'preferences', 'Dark mode'],
    ['Hi', 'greeting', 'Haggle Assistant'],
    ['Thanks!', 'thanks', 'Happy to help']
  ];

  const stats = { totalProducts: 453, byPlatform: { flipkart: 95, indiamart: 20 } };
  for (const [query, expectedTopic, expectedSnippet] of cases) {
    const topic = detectKnowledgeTopic(query);
    assert.equal(topic, expectedTopic, `Topic mismatch for "${query}": got ${topic}`);
    const res = buildKnowledgeResponse(topic, stats, query);
    assert.ok(res && res.text.includes(expectedSnippet), `Expected "${expectedSnippet}" in response for "${query}"`);
    assert.ok(!/whatsapp.*otp|whatsapp.*login.*available/i.test(res.text), 'Must never claim WhatsApp sign-in works');
  }
});

test('NLU resolves pageContext product and platform references', () => {
  const prodCtx = {
    route: '#/product/amz-B0H1BMBX9R',
    productId: 'amz-B0H1BMBX9R',
    productTitle: 'realme NARZO 80 Lite 4G (Obsidian Black, 4GB+64GB) | 6300mAh Battery'
  };

  const summary = parseQueryRuleBased('Tell me everything about this product', [], prodCtx);
  assert.equal(summary.intent, 'product_summary');
  assert.equal(summary.entity.productName, prodCtx.productTitle);

  const battery = parseQueryRuleBased('What is the battery of this phone?', [], prodCtx);
  assert.equal(battery.intent, 'spec_attribute');
  assert.equal(battery.entity.specAttribute, 'battery');
  assert.equal(battery.entity.productName, prodCtx.productTitle);

  const platCtx = { route: '#/platform/indiamart', platformId: 'indiamart' };
  const platQuery = parseQueryRuleBased('What is cheapest here?', [], platCtx);
  assert.equal(platQuery.intent, 'platform_catalog');
  assert.equal(platQuery.entity.targetStore, 'IndiaMART');
});

test('Generator answers specific product attributes from real listing data with zero fake ratings or warranties', () => {
  const product = {
    id: 'test-phone-1',
    productId: 'test-phone-1',
    name: 'realme NARZO 80 Lite 4G (Obsidian Black, 4GB+64GB) | 6300mAh Battery',
    brand: 'Realme',
    category: 'Mobiles',
    price: 12999,
    lowestPrice: 12999,
    store: 'Amazon India',
    rating: null,
    reviews: null,
    stores: [{ store: 'Amazon India', price: 12999, inStock: true }]
  };

  const batteryRes = generateDeterministicResponse(
    'spec_attribute',
    { productName: product.name, specAttribute: 'battery' },
    { query: product.name, products: [product] },
    null
  );
  assert.ok(batteryRes.text.includes('6300mAh'), `Expected 6300mAh in: ${batteryRes.text}`);

  const connRes = generateDeterministicResponse(
    'spec_attribute',
    { productName: product.name, specAttribute: 'connectivity' },
    { query: product.name, products: [product] },
    null
  );
  assert.ok(connRes.text.toLowerCase().includes('4g'), `Expected 4G answer in: ${connRes.text}`);

  const reviewRes = generateDeterministicResponse(
    'reviews_ratings',
    { productName: product.name },
    { query: product.name, products: [product] },
    null
  );
  assert.ok(!reviewRes.text.includes('4.4') && !reviewRes.text.includes('4.3'), 'Must NOT invent ratings when missing');
  assert.ok(reviewRes.text.toLowerCase().includes('never invents'), 'Must clearly state missing rating honestly');

  const specsRes = generateDeterministicResponse(
    'specifications',
    { productName: product.name },
    { query: product.name, products: [product] },
    null
  );
  assert.ok(Array.isArray(specsRes.specTable) && specsRes.specTable.length > 0, 'Must emit structured specTable for UI');

  const warrantyRes = generateDeterministicResponse(
    'warranty_delivery',
    { productName: product.name },
    { query: product.name, products: [product] },
    null
  );
  assert.ok(!warrantyRes.text.includes('1-year official brand manufacturer warranty'), 'Must NOT fabricate generic 1-year warranty');
});

test('Catalog lookup queries real products, platform catalogs, and overview stats', () => {
  const overview = getCatalogOverview();
  assert.ok(overview.stats && overview.stats.totalProducts > 0, 'Catalog overview must return real product counts');

  const flipkart = lookupPlatformCatalog('flipkart', { sort: 'price_asc', limit: 3 });
  assert.equal(flipkart.platform?.id, 'flipkart');
  assert.ok(flipkart.products.length > 0, 'Flipkart catalog lookup must return real products');

  const searchHits = searchHaggleCatalog('laptop', { limit: 3 });
  assert.ok(searchHits.length > 0, 'Catalog search for laptop must return real catalog items');
});

test('Trending intent uses real products passed in and never fabricates iPhone 16 list when empty', () => {
  const realProduct = { id: 'p-1', productId: 'p-1', name: 'Bonfino AirLuxe Stroller', price: 8772, store: 'FirstCry' };
  const withReal = generateDeterministicResponse('trending', {}, { query: 'trending', products: [realProduct] }, null);
  assert.ok(withReal.text.includes('Bonfino AirLuxe Stroller'));
  assert.equal(withReal.cards.length, 1);

  const empty = generateDeterministicResponse('trending', {}, { query: 'trending', products: [] }, null);
  assert.ok(!empty.text.includes('iPhone 16'), 'Must NOT hardcode fake trending product list when empty');
});
