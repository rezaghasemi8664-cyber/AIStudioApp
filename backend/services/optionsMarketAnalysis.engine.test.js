'use strict';

const {
  normalizeMarketContext,
  analyzeRegime,
  analyzeUnderlying
} = require('./optionsMarketAnalysis.engine.cjs');

describe('options market context normalization', () => {
  test('uses percentage index changes and breadth snapshot instead of raw index points', () => {
    const market = {
      overallChange: -140859.9,
      equalChange: -29293.56,
      positiveStocks: null,
      negativeStocks: null,
      neutralStocks: null,
      updatedAt: new Date('2026-12-20T08:58:00.000Z'),
      isStale: false,
      dataJson: JSON.stringify({
        priceIndexChangePercent: -1.33,
        priceEqualWeightIndexChangePercent: -0.89
      })
    };
    const breadth = {
      positive: 522,
      negative: 943,
      neutral: 29,
      stale: false
    };

    const normalized = normalizeMarketContext(market, breadth);

    expect(normalized.overallChange).toBe(-1.33);
    expect(normalized.equalChange).toBe(-0.89);
    expect(normalized.positiveStocks).toBe(522);
    expect(normalized.negativeStocks).toBe(943);
    expect(normalized.neutralStocks).toBe(29);
    expect(analyzeRegime(normalized).regime).toBe('neutral');
    expect(analyzeRegime(normalized).allowCall).toBe(true);
    expect(analyzeRegime(normalized).allowPut).toBe(true);
  });

  test('does not mistake raw index point changes for percentage changes', () => {
    const normalized = normalizeMarketContext({
      overallChange: -140859.9,
      equalChange: -29293.56,
      positiveStocks: 500,
      negativeStocks: 900,
      neutralStocks: 20,
      updatedAt: new Date(),
      isStale: false,
      dataJson: JSON.stringify({ index_change: -140859.9 })
    }, null);

    expect(normalized.overallChange).toBeNull();
    expect(normalized.equalChange).toBeNull();
    expect(analyzeRegime(normalized).regime).toBe('unknown');
  });

  test('marks the context stale when the breadth snapshot is stale', () => {
    const normalized = normalizeMarketContext({
      updatedAt: new Date(),
      isStale: false,
      dataJson: JSON.stringify({
        priceIndexChangePercent: 0.8,
        priceEqualWeightIndexChangePercent: 0.4
      })
    }, { positive: 800, negative: 400, neutral: 20, stale: true });

    expect(normalized.isStale).toBe(true);
    expect(analyzeRegime(normalized).regime).toBe('unknown');
  });
});

describe('underlying OHLC support and resistance', () => {
  test('uses candle lows and highs rather than closing prices only', () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({
      close: 100 + index,
      high: 102 + index,
      low: 98 + index
    }));

    const result = analyzeUnderlying(rows);

    expect(result.support20).toBe(103);
    expect(result.resistance20).toBe(126);
    expect(result.lastPrice).toBe(124);
  });

  test('falls back to close when high or low is missing', () => {
    const rows = Array.from({ length: 25 }, (_, index) => ({ close: 100 + index }));
    const result = analyzeUnderlying(rows);

    expect(result.support20).toBe(105);
    expect(result.resistance20).toBe(124);
  });
});
