'use strict';

const { analyzeRegime, analyzeContracts } = require('./optionsMarketAnalysis.engine.cjs');

function market(overrides = {}) {
  return {
    updatedAt: new Date('2026-12-21T09:15:00+03:30'),
    overallChange: -1.81,
    priceIndexChangePercent: -1.81,
    equalChange: -0.87,
    priceEqualWeightIndexChangePercent: -0.87,
    positiveStocks: 42.3,
    negativeStocks: 57.7,
    neutralStocks: 0,
    ...overrides
  };
}

describe('options market directional regime policy', () => {
  test('keeps selective Put direction available in a high-risk falling market', () => {
    const regime = analyzeRegime(market());
    expect(regime.regime).toBe('high-risk');
    expect(regime.allowPut).toBe(true);
    expect(regime.allowCall).toBe(false);
  });

  test('allows selective Call direction when only one index is sharply weak but breadth and the other index are resilient', () => {
    const regime = analyzeRegime(market({
      overallChange: -1.7,
      equalChange: -0.2,
      positiveStocks: 68,
      negativeStocks: 32
    }));
    expect(regime.regime).toBe('high-risk');
    expect(regime.allowCall).toBe(true);
    expect(regime.allowPut).toBe(false);
  });

  test('keeps both directions blocked when market context is stale or incomplete', () => {
    const stale = analyzeRegime({ ...market(), isStale: true });
    const missing = analyzeRegime(market({ equalChange: null }));
    expect(stale.allowCall).toBe(false);
    expect(stale.allowPut).toBe(false);
    expect(missing.allowCall).toBe(false);
    expect(missing.allowPut).toBe(false);
  });

  test('returns zero-result diagnostics instead of an opaque empty ranking', () => {
    const result = analyzeContracts([], {
      market: market(),
      now: new Date('2026-12-21T09:20:00+03:30').getTime()
    });
    expect(result.eligibleCount).toBe(0);
    expect(result.diagnostics).toEqual({
      topBlockingReasons: [],
      callAllowed: false,
      putAllowed: true
    });
  });
});
