import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PLATFORM_PROFILES,
  classifyProductForEligibility,
  isPlatformEligibleForProduct,
  getEligiblePlatformIds,
  filterOffersByPlatformEligibility,
  getPlatformCoverageSummary
} from '../public/js/platform-eligibility.js';
import { TOP_PLATFORMS } from '../server/platforms.js';
import { exportCatalogEntries } from '../server/catalog.js';
import { classifyProductCategory } from '../server/category.js';

describe('Platform Eligibility Engine (All 19 Platforms)', () => {
  it('PLATFORM_PROFILES stays 100% synchronized with TOP_PLATFORMS IDs', () => {
    const profileIds = PLATFORM_PROFILES.map(p => p.id).sort();
    const serverIds = TOP_PLATFORMS.map(p => p.id).sort();
    assert.deepEqual(profileIds, serverIds);
    assert.equal(profileIds.length, 19);
  });

  it('Maggi / groceries only include grocery & general marketplaces, excluding electronics, fashion, beauty, baby & brand stores', () => {
    const maggi = 'Maggi 2-Minute Masala Noodles 560g Pack';
    assert.equal(classifyProductForEligibility(maggi).category, 'grocery');
    assert.equal(classifyProductCategory({ name: maggi }), 'grocery');

    const ids = new Set(getEligiblePlatformIds(maggi));
    for (const expected of ['amazon', 'flipkart', 'jiomart', 'bigbasket', 'shopsy']) {
      assert.ok(ids.has(expected), `Expected ${expected} for Maggi`);
    }
    for (const excluded of ['vivo', 'sangeetha', 'poorvika', 'vijaysales', 'paiinternational', 'nykaa', 'firstcry', 'myntra', 'ajio', 'tatacliq', 'snapmint']) {
      assert.ok(!ids.has(excluded), `Did not expect ${excluded} for Maggi`);
    }
  });

  it('Vivo smartphone includes Vivo official store + mobile/electronics retailers, excluding grocery/fashion/beauty/baby', () => {
    const vivoPhone = 'vivo V50 5G (8GB RAM, 256GB Storage)';
    const ids = new Set(getEligiblePlatformIds(vivoPhone));
    for (const expected of ['vivo', 'amazon', 'flipkart', 'vijaysales', 'paiinternational', 'poorvika', 'sangeetha', 'tatacliq', 'jiomart', 'snapmint']) {
      assert.ok(ids.has(expected), `Expected ${expected} for Vivo smartphone`);
    }
    for (const excluded of ['firstcry', 'nykaa', 'myntra', 'ajio', 'bigbasket', 'meesho', 'snapdeal', 'indiamart']) {
      assert.ok(!ids.has(excluded), `Did not expect ${excluded} for Vivo smartphone`);
    }
  });

  it('iPhone / Samsung smartphone excludes Vivo official store and non-electronics retailers', () => {
    for (const phone of ['Apple iPhone 16 128GB Black', 'Samsung Galaxy S25 Ultra 256GB']) {
      const ids = new Set(getEligiblePlatformIds(phone));
      assert.ok(!ids.has('vivo'), `Vivo store must NOT appear for ${phone}`);
      assert.ok(!ids.has('firstcry'));
      assert.ok(!ids.has('nykaa'));
      assert.ok(!ids.has('myntra'));
      assert.ok(!ids.has('ajio'));
      assert.ok(!ids.has('bigbasket'));
      assert.ok(ids.has('amazon'));
      assert.ok(ids.has('flipkart'));
      assert.ok(ids.has('vijaysales'));
      assert.ok(ids.has('paiinternational'));
      assert.ok(ids.has('poorvika'));
      assert.ok(ids.has('sangeetha'));
      assert.ok(ids.has('snapmint'));
    }
  });

  it('Nykaa beauty/cosmetics exclude electronics, mobile stores, and baby-only FirstCry', () => {
    const lipstick = 'Maybelline New York Matte Lipstick 4.2g';
    const ids = new Set(getEligiblePlatformIds(lipstick));
    for (const expected of ['nykaa', 'amazon', 'flipkart', 'myntra', 'ajio', 'tatacliq', 'meesho', 'shopsy', 'jiomart', 'snapdeal']) {
      assert.ok(ids.has(expected), `Expected ${expected} for lipstick`);
    }
    for (const excluded of ['vivo', 'poorvika', 'sangeetha', 'vijaysales', 'paiinternational', 'firstcry', 'bigbasket']) {
      assert.ok(!ids.has(excluded), `Did not expect ${excluded} for lipstick`);
    }
  });

  it('Personal care appliances (beard trimmer) include Vijay Sales, Pai International & Snapmint while skincare excludes them', () => {
    const trimmer = 'Philips BT3101/15 Beard Trimmer';
    const trimmerIds = new Set(getEligiblePlatformIds(trimmer));
    assert.ok(trimmerIds.has('vijaysales'));
    assert.ok(trimmerIds.has('paiinternational'));
    assert.ok(trimmerIds.has('snapmint'));
    assert.ok(trimmerIds.has('nykaa'));
    assert.ok(!trimmerIds.has('firstcry'));
    assert.ok(!trimmerIds.has('bigbasket'));

    const serum = 'Minimalist 10% Vitamin C Face Serum 30ml';
    const serumIds = new Set(getEligiblePlatformIds(serum));
    assert.ok(!serumIds.has('vijaysales'));
    assert.ok(!serumIds.has('paiinternational'));
    assert.ok(serumIds.has('nykaa'));
  });

  it('FirstCry baby items differentiate consumables (BigBasket ok) vs strollers/toys (BigBasket excluded)', () => {
    const stroller = 'LuvLap Baby Stroller Pram Foldable';
    const strollerIds = new Set(getEligiblePlatformIds(stroller));
    assert.ok(strollerIds.has('firstcry'));
    assert.ok(strollerIds.has('amazon'));
    assert.ok(strollerIds.has('flipkart'));
    assert.ok(!strollerIds.has('bigbasket'), 'BigBasket should not appear for baby strollers');
    assert.ok(!strollerIds.has('vivo'));
    assert.ok(!strollerIds.has('poorvika'));
    assert.ok(!strollerIds.has('sangeetha'));
    assert.ok(!strollerIds.has('vijaysales'));
    assert.ok(!strollerIds.has('paiinternational'));
    assert.ok(!strollerIds.has('nykaa'));

    const diapers = 'Pampers Active Baby Diapers Large 64 Count';
    const diaperIds = new Set(getEligiblePlatformIds(diapers));
    assert.ok(diaperIds.has('firstcry'));
    assert.ok(diaperIds.has('bigbasket'));
    assert.ok(diaperIds.has('jiomart'));
    assert.ok(!diaperIds.has('myntra'));
    assert.ok(!diaperIds.has('ajio'));
    assert.ok(!diaperIds.has('nykaa'));
  });

  it('Kitchen appliances vs cookware/bedsheets & smartwatches vs analog watches route accurately', () => {
    const airFryer = 'Philips Digital Air Fryer 4.1L';
    const fryerIds = new Set(getEligiblePlatformIds(airFryer));
    assert.ok(fryerIds.has('vijaysales'));
    assert.ok(fryerIds.has('paiinternational'));
    assert.ok(fryerIds.has('snapmint'));
    assert.ok(!fryerIds.has('bigbasket'));
    assert.ok(!fryerIds.has('myntra'));

    const bedsheet = 'Cotton Double Bedsheet with 2 Pillow Covers';
    const bedIds = new Set(getEligiblePlatformIds(bedsheet));
    assert.ok(bedIds.has('myntra'));
    assert.ok(bedIds.has('ajio'));
    assert.ok(!bedIds.has('vijaysales'));
    assert.ok(!bedIds.has('paiinternational'));
    assert.ok(!bedIds.has('bigbasket'));

    const smartwatch = 'Noise ColorFit Pulse Smartwatch Bluetooth Calling';
    assert.ok(isPlatformEligibleForProduct('poorvika', smartwatch));
    assert.ok(isPlatformEligibleForProduct('sangeetha', smartwatch));
    assert.ok(isPlatformEligibleForProduct('vijaysales', smartwatch));
    assert.ok(!isPlatformEligibleForProduct('nykaa', smartwatch));

    const analogWatch = 'Casio Vintage Analog Watch Stainless Steel';
    assert.ok(!isPlatformEligibleForProduct('poorvika', analogWatch));
    assert.ok(!isPlatformEligibleForProduct('sangeetha', analogWatch));
    assert.ok(!isPlatformEligibleForProduct('vijaysales', analogWatch));
    assert.ok(isPlatformEligibleForProduct('myntra', analogWatch));
    assert.ok(isPlatformEligibleForProduct('nykaa', analogWatch));
  });

  it('filterOffersByPlatformEligibility drops stray incompatible stores and falls back safely if none remain', () => {
    const mixed = [
      { store: 'Amazon India', platformId: 'amazon', price: 140 },
      { store: 'Flipkart', platformId: 'flipkart', price: 145 },
      { store: 'Vijay Sales', platformId: 'vijaysales', price: 150 },
      { store: 'Nykaa', platformId: 'nykaa', price: 160 },
      { store: 'FirstCry', platformId: 'firstcry', price: 155 },
      { store: 'Vivo', platformId: 'vivo', price: 149 }
    ];
    const clean = filterOffersByPlatformEligibility(mixed, 'Maggi 2-Minute Noodles');
    assert.deepEqual(clean.map(s => s.platformId), ['amazon', 'flipkart']);

    const onlyOdd = [{ store: 'Sangeetha Mobiles', platformId: 'sangeetha', price: 140 }];
    const safe = filterOffersByPlatformEligibility(onlyOdd, 'Maggi 2-Minute Noodles');
    assert.equal(safe.length, 1, 'Never wipe out the last verified offer so pages never go blank');
  });

  it('coverage summary never leaks ineligible stores in missingPlatforms across every product in the catalog', () => {
    const allProducts = exportCatalogEntries();
    assert.ok(allProducts.length > 0, 'Catalog should contain products');

    for (const product of allProducts) {
      const ctx = { name: product.name, brand: product.brand, category: product.category };
      const summary = getPlatformCoverageSummary(product.stores || [{ platformId: product.platformId }], ctx);
      assert.ok(summary.total >= 5, `Product "${product.name}" must have at least 5 eligible platforms (got ${summary.total})`);
      assert.equal(summary.eligibleIds.length, summary.total);
      for (const p of summary.missingPlatforms) {
        assert.equal(
          isPlatformEligibleForProduct(p.id, ctx),
          true,
          `Ineligible store ${p.id} leaked into missingPlatforms for "${product.name}" (${summary.category})`
        );
      }
    }
  });

  it('Samsung/Nike fashion & grocery checks report sensible relevant totals', () => {
    const maggiSummary = getPlatformCoverageSummary([{ platformId: 'amazon' }], 'Maggi Masala Noodles 280g');
    assert.ok(maggiSummary.total < 10, `Maggi should compare against focused grocery/general stores, got ${maggiSummary.total}`);
    assert.equal(maggiSummary.matchedCount, 1);

    const shoeSummary = getPlatformCoverageSummary([{ platformId: 'myntra' }], 'Nike Revolution Running Shoes');
    assert.ok(shoeSummary.missingIds.includes('ajio'));
    assert.ok(shoeSummary.missingIds.includes('amazon'));
    assert.ok(!shoeSummary.missingIds.includes('vivo'));
    assert.ok(!shoeSummary.missingIds.includes('poorvika'));
    assert.ok(!shoeSummary.missingIds.includes('sangeetha'));
    assert.ok(!shoeSummary.missingIds.includes('vijaysales'));
    assert.ok(!shoeSummary.missingIds.includes('bigbasket'));
    assert.ok(!shoeSummary.missingIds.includes('firstcry'));
  });
});
