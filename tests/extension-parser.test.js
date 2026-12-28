import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchAllowedRetailer,
  parsePriceNumber,
  detectBlockPage,
  extractProductFromHtml,
  classifyMissingPrice
} from '../extension/parser.js';

function padHtml(inner, minLen = 2000) {
  const pad = '<!-- padding -->'.repeat(Math.ceil(Math.max(0, minLen - inner.length) / 16));
  return `<!doctype html><html><head><title>Sample Product Page</title></head><body>${inner}${pad}</body></html>`;
}

test('parsePriceNumber handles INR formats and price ranges without concatenating digits', () => {
  assert.equal(parsePriceNumber(1499), 1499);
  assert.equal(parsePriceNumber('₹2,499.00'), 2499);
  assert.equal(parsePriceNumber('₹1,199.00 — ₹1,499.00'), 1199);
  assert.equal(parsePriceNumber('Rs. 12,990 to Rs. 15,990'), 12990);
  assert.equal(parsePriceNumber('19'), null);
  assert.equal(parsePriceNumber(null), null);
});

test('matchAllowedRetailer accepts HTTPS supported stores and rejects others', () => {
  assert.equal(matchAllowedRetailer('https://www.amazon.in/dp/B0TEST')?.platformId, 'amazon');
  assert.equal(matchAllowedRetailer('https://www.meesho.com/item/p/12345')?.platformId, 'meesho');
  assert.equal(matchAllowedRetailer('https://www.nykaaman.com/product/p/99')?.platformId, 'nykaa');
  assert.equal(matchAllowedRetailer('http://www.amazon.in/dp/B0TEST'), null);
  assert.equal(matchAllowedRetailer('https://evil.example.com/amazon.in/dp/1'), null);
});

test('detectBlockPage avoids false positives on normal JS bundles and catches real challenges', () => {
  const normalWithStrings = padHtml(
    `<script>const msgs = { err: "Access Denied", path: "/errors/validateCaptcha", x: "captcha-delivery" };</script><h1>Running Shoes</h1>`,
    12000
  );
  assert.equal(detectBlockPage(normalWithStrings, 200), false);

  assert.equal(detectBlockPage(padHtml('ok'), 403), true);
  assert.equal(detectBlockPage(padHtml('ok'), 429), true);
  assert.equal(detectBlockPage(padHtml('ok'), 503), true);
  assert.equal(detectBlockPage('<html><body>tiny</body></html>', 200), true);
  assert.equal(detectBlockPage('<html><head><title>Robot Check</title></head><body>' + 'a'.repeat(2000) + '</body></html>', 200), true);
  assert.equal(detectBlockPage(padHtml('<form action="/errors/validateCaptcha"><input id="captchacharacters"/></form>'), 200), true);
  assert.equal(detectBlockPage(padHtml('<form id="challenge-form"></form>'), 200), true);
  assert.equal(detectBlockPage('<html><body><h1>Access Denied</h1>' + 'x'.repeat(2000) + '</body></html>', 200), true);
});

test('extractProductFromHtml parses all 12 Indian retailer fixtures', () => {
  const cases = [
    {
      name: 'myntra',
      url: 'https://www.myntra.com/shoes/roadster/12345/buy',
      html: `<script>window.__myx = {"pdpData":{"name":"Sneakers","brand":{"name":"Roadster"},"price":{"discounted":1299,"mrp":2499},"media":{"albums":[{"images":[{"src":"https://assets.myntassets.com/h_100,q_80,w_100/img.jpg"}]}]}}};</script>`,
      price: 1299,
      titleIncludes: 'Roadster Sneakers'
    },
    {
      name: 'meesho',
      url: 'https://www.meesho.com/cotton-kurti/p/abc12',
      html: `<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"data":{"name":"Cotton Kurti Set","min_product_price":499,"images":["https://images.meesho.com/k.jpg"]}}}}</script>`,
      price: 499,
      titleIncludes: 'Cotton Kurti'
    },
    {
      name: 'ajio',
      url: 'https://www.ajio.com/puma-shoes/p/123',
      html: `<script>window.__PRELOADED_STATE__ = {"product":{"productDetails":{"brandName":"Puma","name":"Runner V2","offerPrice":{"value":2199},"images":[{"url":"https://assets.ajio.com/p.jpg"}]}}};</script>`,
      price: 2199,
      titleIncludes: 'Puma Runner V2'
    },
    {
      name: 'tatacliq',
      url: 'https://www.tatacliq.com/watch/p-mp0001',
      html: `<script id="__NEXT_DATA__" type="application/json">{"props":{"pdp":{"productTitle":"Titan Neo Watch","brandname":"Titan","winningSellerPrice":{"doubleValue":3495}}}}</script>`,
      price: 3495,
      titleIncludes: 'Titan Neo Watch'
    },
    {
      name: 'nykaa',
      url: 'https://www.nykaa.com/serum/p/555',
      html: `<script>window.__PRELOADED_STATE__ = {"productPage":{"product":{"name":"Vitamin C Serum","brandName":"Minimalist","offerPrice":599,"imageUrl":"https://images-static.nykaa.com/s.jpg"}}};</script>`,
      price: 599,
      titleIncludes: 'Vitamin C Serum'
    },
    {
      name: 'jiomart',
      url: 'https://www.jiomart.com/p/groceries/rice/123',
      html: `<h1 id="pdp_product_name">Basmati Rice 5kg</h1><span id="final_product_price">₹649.00</span>`,
      price: 649,
      titleIncludes: 'Basmati Rice'
    },
    {
      name: 'snapdeal',
      url: 'https://www.snapdeal.com/product/wallet/123',
      html: `<h1 class="pdp-e-i-head">Leather Wallet</h1><span class="payBlkBig">399</span>`,
      price: 399,
      titleIncludes: 'Leather Wallet'
    },
    {
      name: 'firstcry',
      url: 'https://www.firstcry.com/diapers/123/product-detail',
      html: `<h1 id="prod_name">Baby Diapers XL Pack</h1><span class="prod-price">₹1,099</span>`,
      price: 1099,
      titleIncludes: 'Baby Diapers'
    },
    {
      name: 'indiamart',
      url: 'https://www.indiamart.com/proddetail/drill-123.html',
      html: `<meta property="og:title" content="Cordless Drill Machine - IndiaMART" /><span class="prc">₹2,850</span>`,
      price: 2850,
      titleIncludes: 'Cordless Drill'
    },
    {
      name: 'amazon',
      url: 'https://www.amazon.in/dp/B0EXAMPLE1',
      html: `<span id="productTitle">Sony WH-1000XM5 Headphones</span><span class="priceToPay"><span class="a-offscreen">₹29,990.00</span></span><script>var x={"hiRes":"https://m.media-amazon.com/images/I/abc.jpg"};</script>`,
      price: 29990,
      titleIncludes: 'Sony WH-1000XM5'
    },
    {
      name: 'flipkart',
      url: 'https://www.flipkart.com/phone/p/itm123',
      html: `<script>window.__INITIAL_STATE__ = {"pageDataV4":{"card":{"title":"Redmi Note 13","finalPrice":{"decimalValue":16999}}}}</script>`,
      price: 16999,
      titleIncludes: 'Redmi Note 13'
    },
    {
      name: 'shopsy',
      url: 'https://www.shopsy.in/earbuds/p/itm456',
      html: `<meta property="og:title" content="Wireless Earbuds | Shopsy" /><div class="Nx9bqj">₹799</div>`,
      price: 799,
      titleIncludes: 'Wireless Earbuds'
    }
  ];

  for (const tc of cases) {
    const out = extractProductFromHtml(padHtml(tc.html), tc.url);
    assert.ok(out, `${tc.name} should extract a product`);
    assert.equal(out.platformId, tc.name, `${tc.name} platformId mismatch`);
    assert.equal(out.price, tc.price, `${tc.name} price mismatch`);
    assert.ok(out.name.includes(tc.titleIncludes), `${tc.name} title "${out.name}" should include "${tc.titleIncludes}"`);
  }
});

test('extractProductFromHtml supports JSON-LD fallback cleanly', () => {
  const html = padHtml(`<script type="application/ld+json">{"@type":"Product","name":"Steel Flask 1L","brand":{"name":"Milton"},"image":"https://cdn.example.com/f.jpg","offers":{"price":"749"}}</script>`);
  const out = extractProductFromHtml(html, 'https://www.jiomart.com/p/flask/999');
  assert.ok(out);
  assert.equal(out.price, 749);
  assert.equal(out.name, 'Steel Flask 1L');
  assert.equal(out.brand, 'Milton');
});

test('classifyMissingPrice distinguishes empty JS SPA shells from regular no-price HTML', () => {
  assert.equal(classifyMissingPrice(''), 'empty');
  assert.equal(classifyMissingPrice('<html><body><div id="__next"></div></body></html>'), 'js_only');
  assert.equal(classifyMissingPrice('<html><body><div id="root"></div></body></html>'), 'js_only');
  assert.equal(classifyMissingPrice(padHtml('<p>Out of stock item</p>', 35000)), 'no_price');
});
