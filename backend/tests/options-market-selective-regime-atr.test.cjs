'use strict';

const { analyzeRegime, analyzeUnderlying } = require('../services/optionsMarketAnalysis.engine.cjs');

describe('options market selective regime and ATR targets', () => {
  test('allows only selective Call evaluation in a high-risk but resilient market', () => {
    const regime = analyzeRegime({
      updatedAt: new Date(),
      overallChange: -1.54,
      equalChange: -0.43,
      positiveStocks: 536,
      negativeStocks: 464,
      neutralStocks: 0
    });

    expect(regime.regime).toBe('high-risk');
    expect(regime.allowCall).toBe(true);
    expect(regime.allowPut).toBe(true);
  });

  test('does not enable Calls during a broad market breakdown', () => {
    const regime = analyzeRegime({
      updatedAt: new Date(),
      overallChange: -2.7,
      equalChange: -1.8,
      positiveStocks: 200,
      negativeStocks: 780,
      neutralStocks: 20
    });

    expect(regime.regime).toBe('bearish');
    expect(regime.allowCall).toBe(false);
    expect(regime.allowPut).toBe(true);
  });

  test('calculates ATR and keeps a confirmed uptrend eligible after a short pullback', () => {
    const rows = [];
    for (let i = 0; i < 55; i += 1) {
      const close = 100 + i * 2;
      rows.push({ close, high: close + 2, low: close - 2 });
    }
    for (const close of [207, 206, 205, 204, 203]) {
      rows.push({ close, high: close + 2, low: close - 2 });
    }

    const trend = analyzeUnderlying(rows);
    expect(trend.direction).toBe('call');
    expect(trend.trendScore).toBeGreaterThanOrEqual(4);
    expect(trend.atr14).toBeGreaterThan(0);
    expect(trend.return5d).toBeLessThan(0);
    expect(trend.callEntryTimingBlocked).toBe(false);
  });

  test('still blocks an extreme, accelerating overbought Call entry', () => {
    const rows = Array.from({ length: 60 }, (_, i) => {
      const close = 100 + i * 2;
      return { close, high: close + 2, low: close - 2 };
    });

    const trend = analyzeUnderlying(rows);
    expect(trend.direction).toBe('call');
    expect(trend.overbought).toBe(true);
    expect(trend.callEntryTimingBlocked).toBe(true);
  });
});
