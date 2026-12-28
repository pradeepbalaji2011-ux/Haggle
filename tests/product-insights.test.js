import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSpecsFromListing,
  dedupeAndAnnotateStores,
  computeDealBreakdown,
  buildProductFaqs
} from '../public/js/product-insights.js';
import { selectUniqueDiverseProducts } from '../server/category.js';

describe('product-insights: extractSpecsFromListing', () => {
  it('extracts structured attributes from verified electronics titles without duplicating Color/Colour', () => {
    const res = extractSpecsFromListing({
      title: 'Vivo V70 FE 5G (12GB/256GB, Midnight Blue, 6.7 inch AMOLED 120Hz, Snapdragon 7 Gen 3, 50MP, 5500mAh 80W fast charging)',
      brand: 'Vivo',
      categoryLabel: 'Mobiles',
      store: 'Flipkart',
      mrp: 39999,
      price: 31999,
      rating: 4.4,
      reviews: 1240,
      specs: [
        { label: 'Colour', value: 'Midnight Blue' },
        { label: 'Warranty', value: 'Manufacturer warranty applicable at checkout' }
      ],
      description: 'Vivo V70 FE 5G with live multi-platform price comparison across verified Indian retailers.'
    });

    // Boilerplate generated description must be stripped
    assert.equal(res.summary, '');

    // Color/Colour deduplicated into a single row
    const colorRows = res.specs.filter(s => s.label.toLowerCase() === 'color' || s.label.toLowerCase() === 'colour');
    assert.equal(colorRows.length, 1);
    assert.equal(colorRows[0].label, 'Color');
    assert.equal(colorRows[0].value, 'Midnight Blue');

    // Placeholder warranty stripped
    assert.equal(res.specs.some(s => s.label.toLowerCase() === 'warranty'), false);

    // Extracted specs match title strictly
    const byLabel = new Map(res.specs.map(s => [s.label, s.value]));
    assert.equal(byLabel.get('RAM'), '12 GB');
    assert.equal(byLabel.get('Storage'), '256 GB');
    assert.match(byLabel.get('Display'), /6\.7 inch/);
    assert.match(byLabel.get('Display'), /AMOLED/);
    assert.match(byLabel.get('Display'), /120 Hz/);
    assert.match(byLabel.get('Processor'), /Snapdragon 7 Gen 3/);
    assert.equal(byLabel.get('Camera'), '50 MP');
    assert.match(byLabel.get('Battery & Charging'), /5,500 mAh/);
    assert.match(byLabel.get('Connectivity'), /5G/);
    assert.equal(byLabel.get('Listed MRP'), '₹39,999');

    assert.ok(res.highlights.length >= 4);
    assert.ok(res.groupedSpecs.length >= 3);
  });

  it('preserves real scraped specs and highlights verbatim when present', () => {
    const res = extractSpecsFromListing({
      title: 'Nike Air Running Shoes for Men',
      brand: 'Nike',
      description: 'Lightweight road running shoes with responsive foam cushioning.',
      features: ['Breathable engineered mesh upper', 'Rubber waffle outsole for traction'],
      specs: [{ label: 'Sole Material', value: 'EVA Rubber' }]
    });

    assert.equal(res.summary, 'Lightweight road running shoes with responsive foam cushioning.');
    assert.deepEqual(res.highlights, [
      'Breathable engineered mesh upper',
      'Rubber waffle outsole for traction'
    ]);
    assert.ok(res.specs.some(s => s.label === 'Sole Material' && s.value === 'EVA Rubber'));
    assert.ok(res.specs.some(s => s.label === 'Designed For' && s.value === 'Men'));
  });
});

describe('product-insights: dedupeAndAnnotateStores', () => {
  it('keeps one row per retailer (lowest price wins) and calculates accurate % cheaper vs highest', () => {
    const rows = dedupeAndAnnotateStores([
      { platformId: 'amazon', store: 'Amazon India', price: 1200, buyUrl: 'https://amazon.in/1' },
      { platformId: 'amazon', store: 'Amazon India', price: 999, buyUrl: 'https://amazon.in/2', rating: 4.5 },
      { platformId: 'flipkart', store: 'Flipkart', price: 1250, buyUrl: 'https://flipkart.com/1' },
      { platformId: 'myntra', store: 'Myntra', price: 1000, buyUrl: 'https://myntra.com/1' },
      { platformId: 'ajio', store: 'AJIO', price: null, buyUrl: 'https://ajio.com/1' }
    ]);

    assert.equal(rows.length, 4);
    assert.equal(rows[0].platformId, 'amazon');
    assert.equal(rows[0].price, 999);
    assert.equal(rows[0].isBestPrice, true);
    assert.equal(rows[0].isTopRated, true);
    assert.equal(rows[0].savingsVsHighest, 251);
    assert.equal(rows[0].pctCheaperVsHighest, 20);
    // Priceless store sorted last
    assert.equal(rows[3].platformId, 'ajio');
    assert.equal(rows[3].pctCheaperVsHighest, 0);
  });
});

describe('product-insights: computeDealBreakdown', () => {
  it('returns hasScore: false honestly when only 1 check and 1 store exist with no MRP', () => {
    const res = computeDealBreakdown({
      lowestPrice: 1499,
      highestPrice: 1499,
      avgPrice: 1499,
      stores: [{ platformId: 'amazon', store: 'Amazon India', price: 1499 }],
      priceHistory: [{ date: '2026-12-01', price: 1499 }]
    });

    assert.equal(res.hasScore, false);
    assert.equal(res.score, null);
    assert.equal(res.label, 'Tracking started');
  });

  it('computes transparent score summing exactly to its factor breakdown rows', () => {
    const res = computeDealBreakdown({
      lowestPrice: 2000,
      highestPrice: 2800,
      avgPrice: 2500,
      mrp: 3200,
      stores: [
        { platformId: 'amazon', store: 'Amazon India', price: 2000 },
        { platformId: 'flipkart', store: 'Flipkart', price: 2800 }
      ],
      priceHistory: [
        { date: '2026-11-01', price: 2900 },
        { date: '2026-11-15', price: 2500 },
        { date: '2026-12-01', price: 2000 }
      ]
    });

    assert.equal(res.hasScore, true);
    assert.equal(res.rows.length, 4);
    const sum = res.rows.reduce((acc, r) => acc + r.points, 0);
    assert.equal(res.score, Math.min(100, Math.max(0, sum)));
    assert.equal(res.tier, 'great');
    assert.equal(res.label, 'Strong buy');
  });
});

describe('product-insights: buildProductFaqs', () => {
  it('builds grounded FAQs without inventing ratings or warranty terms', () => {
    const faqs = buildProductFaqs({
      title: 'Sony WH-1000XM5 Wireless Headphones',
      brand: 'Sony',
      stores: [
        { platformId: 'amazon', store: 'Amazon India', price: 24990 },
        { platformId: 'flipkart', store: 'Flipkart', price: 27990 }
      ],
      lowestPrice: 24990,
      highestPrice: 27990,
      avgPrice: 26490,
      mrp: 34990,
      verdict: { label: 'Good price', sentence: 'Below observed average.', effectiveAvg: 26490, historyCount: 5 },
      specs: [{ label: 'Connectivity', value: 'Bluetooth 5.2' }]
    });

    assert.ok(faqs.length >= 4 && faqs.length <= 5);
    assert.match(faqs[0].a, /Amazon India/);
    assert.match(faqs[0].a, /₹24,990/);
    assert.ok(faqs.some(f => /MRP/i.test(f.q) && /29%/.test(f.a)));
  });
});

describe('category ranking: reachable image prioritization', () => {
  it('prefers items with reachable product photos over missing or blocked hosts for the same product', () => {
    const res = selectUniqueDiverseProducts([
      { name: 'Sony WH-1000XM5 Wireless Headphones', price: 24990, image: null, category: 'audio', store: 'Tata CLiQ' },
      { name: 'Sony WH-1000XM5 Wireless Headphones', price: 24990, image: 'https://img.tatacliq.com/images/i12/658Wx734H/blocked.jpg', category: 'audio', store: 'Tata CLiQ' },
      { name: 'Sony WH-1000XM5 Wireless Headphones', price: 24990, image: 'https://m.media-amazon.com/images/I/61vJtKbAssL.jpg', category: 'audio', store: 'Amazon India' }
    ], { count: 5 });

    assert.equal(res.products.length, 1);
    assert.equal(res.products[0].image, 'https://m.media-amazon.com/images/I/61vJtKbAssL.jpg');
  });

  it('orders reachable photos ahead of missing images and blocked hosts across a category', () => {
    const res = selectUniqueDiverseProducts([
      { name: 'Item Missing Photo Alpha', price: 999, image: null, category: 'fashion', store: 'Myntra' },
      { name: 'Item Blocked Host Beta', price: 999, image: 'https://img.tatacliq.com/images/i12/blocked.jpg', category: 'fashion', store: 'Tata CLiQ' },
      { name: 'Item Reachable Photo Gamma', price: 999, image: 'https://rukminim2.flixcart.com/image/good.jpg', category: 'fashion', store: 'Flipkart' }
    ], { count: 3 });

    assert.equal(res.products[0].name, 'Item Reachable Photo Gamma');
  });
});
