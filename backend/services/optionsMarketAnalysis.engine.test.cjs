'use strict';

const { analyzeRegime, analyzeContracts, analyzeUnderlying } = require('./optionsMarketAnalysis.engine.cjs');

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


describe('options underlying trend confirmation', () => {
  function risingHistory(count = 60) {
    return Array.from({ length: count }, (_, i) => {
      const close = 100 + i * 2;
      return { close, high: close + 2, low: close - 2 };
    });
  }

  test('confirms a sustained uptrend using multiple independent signals', () => {
    const result = analyzeUnderlying(risingHistory());
    expect(result.trend).toBe('uptrend');
    expect(result.direction).toBe('call');
    expect(result.bullishScore).toBeGreaterThanOrEqual(4);
    expect(result.sma50).toBeGreaterThan(0);
  });

  test('confirms a sustained downtrend for Put direction', () => {
    const history = risingHistory().map((c, i) => {
      const close = 220 - i * 2;
      return { close, high: close + 2, low: close - 2 };
    });
    const result = analyzeUnderlying(history);
    expect(result.trend).toBe('downtrend');
    expect(result.direction).toBe('put');
    expect(result.bearishScore).toBeGreaterThanOrEqual(4);
  });

  test('does not lose the larger uptrend solely because the latest five candles pull back', () => {
    const history = risingHistory(40);
    for (let i = 35; i < 40; i++) {
      const close = 170 - (i - 35) * 1.2;
      history[i] = { close, high: close + 1, low: close - 1 };
    }
    const result = analyzeUnderlying(history);
    expect(result.return5d).toBeLessThan(0);
    expect(result.return20d).toBeGreaterThan(1);
    expect(result.trend).toBe('uptrend');
    expect(result.direction).toBe('call');
  });

  test('keeps sideways or insufficient history from generating a directional signal', () => {
    const flat = Array.from({ length: 60 }, () => ({ close: 100, high: 101, low: 99 }));
    expect(analyzeUnderlying(flat).direction).toBe('none');
    expect(analyzeUnderlying(flat.slice(-20)).trend).toBe('unknown');
  });
});
