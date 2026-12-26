import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAlertInput,
  computeTargetFromDropPercent,
  parseDropPercent
} from '../server/price-alerts-helper.js';
import {
  computePriceVerdict,
  computeDropTargetPrice,
  DROP_PRESETS
} from '../public/js/price-verdict.js';

test('normalizeAlertInput supports percentage-drop alerts and computes targetPrice', () => {
  const res = normalizeAlertInput({
    productId: 'prod-123',
    currentPrice: 60000,
    dropPercent: 10
  });
  assert.equal(res.error, undefined);
  assert.equal(res.value.alertMode, 'percent');
  assert.equal(res.value.dropPercent, 10);
  assert.equal(res.value.baselinePrice, 60000);
  assert.equal(res.value.targetPrice, 54000);
});

test('normalizeAlertInput rejects out-of-range dropPercent and invalid targets', () => {
  assert.ok(normalizeAlertInput({ productId: 'p1', currentPrice: 1000, dropPercent: 0 }).error);
  assert.ok(normalizeAlertInput({ productId: 'p1', currentPrice: 1000, dropPercent: 90 }).error);
  assert.ok(normalizeAlertInput({ productId: 'p1', currentPrice: 1000, dropPercent: 'abc' }).error);
  assert.ok(normalizeAlertInput({ productId: 'p1', targetPrice: -5 }).error);
  assert.ok(normalizeAlertInput({ productId: '', targetPrice: 500 }).error);
  assert.equal(Number.isNaN(parseDropPercent(76)), true);
  assert.equal(computeTargetFromDropPercent(10000, 15), 8500);
});

test('normalizeAlertInput supports explicit fixed target price mode', () => {
  const res = normalizeAlertInput({
    productId: 'prod-fixed',
    currentPrice: 50000,
    targetPrice: 44999,
    alertMode: 'target',
    dropPercent: null
  });
  assert.equal(res.error, undefined);
  assert.equal(res.value.alertMode, 'target');
  assert.equal(res.value.dropPercent, null);
  assert.equal(res.value.targetPrice, 44999);
});

test('computePriceVerdict returns All-Time Low only with real multi-point lower price', () => {
  const atl = computePriceVerdict({
    lowestPrice: 49990,
    avgPrice: 55000,
    highestPrice: 59990,
    priceHistory: {
      hasData: true,
      allPoints: [
        { price: 59990 },
        { price: 54990 },
        { price: 49990 }
      ]
    }
  });
  assert.equal(atl.tier, 'atl');
  assert.equal(atl.isAllTimeLow, true);
  assert.equal(atl.label, 'All-Time Low');
  assert.equal(atl.pctBelowHigh, 17);
  assert.equal(atl.awayFromAtl, 0);

  // Flat 2-point history must NOT falsely claim All-Time Low
  const flat = computePriceVerdict({
    lowestPrice: 1999,
    avgPrice: 1999,
    highestPrice: 1999,
    priceHistory: [{ price: 1999 }, { price: 1999 }]
  });
  assert.equal(flat.isAllTimeLow, false);
  assert.equal(flat.tier, 'fair');
  assert.equal(flat.label, 'Steady Price');
});

test('computePriceVerdict classifies Great Deal, Good time to buy, and Above Average', () => {
  const great = computePriceVerdict({ lowestPrice: 9000, avgPrice: 10000, highestPrice: 11000 });
  assert.equal(great.tier, 'great');
  assert.equal(great.label, 'Great Deal');
  assert.equal(great.pctBelowAvg, 10);

  const good = computePriceVerdict({ lowestPrice: 9700, avgPrice: 10000, highestPrice: 10200 });
  assert.equal(good.tier, 'good');
  assert.equal(good.label, 'Good time to buy');

  const high = computePriceVerdict({
    lowestPrice: 12000,
    avgPrice: 10000,
    highestPrice: 12500,
    priceHistory: [{ price: 9500 }, { price: 10500 }, { price: 12000 }]
  });
  assert.equal(high.tier, 'high');
  assert.equal(high.label, 'Above Average');
  assert.equal(high.awayFromAtl, 2500);

  assert.deepEqual(DROP_PRESETS, [5, 10, 15, 20]);
  assert.equal(computeDropTargetPrice(20000, 15), 17000);
});
