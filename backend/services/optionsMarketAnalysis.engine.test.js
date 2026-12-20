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


describe('option target versus fee-adjusted break-even', () => {
  const { analyzeContracts } = require('./optionsMarketAnalysis.engine.cjs');

  test('does not accept a call whose underlying target remains below strike and break-even', () => {
    const history = Array.from({ length: 30 }, (_, index) => {
      const close = 28000 + index * 20 + (index % 3) * 7;
      return { close, high: close + 25, low: close - 18 };
    });
    const spot = history[history.length - 1].close;
    const result = analyzeContracts([{
      l18: 'TEST-CALL',
      base_l18: 'TEST',
      underlyingLastPrice: spot,
      strikePrice: 38000,
      bestAskPrice: 58,
      bestBidPrice: 56,
      optionKind: 'call',
      expiryDate: '2027/01/20',
      tradedVolume: 10000,
      openInterest: 20000
    }], {
      now: new Date('2026-12-20T08:00:00.000Z').getTime(),
      market: {
        updatedAt: new Date('2026-12-20T08:00:00.000Z'),
        isStale: false,
        dataJson: JSON.stringify({
          priceIndexChangePercent: 0.8,
          priceEqualWeightIndexChangePercent: 0.5
        })
      },
      breadth: { positive: 800, negative: 400, neutral: 20, stale: false },
      underlyingHistories: { TEST: history }
    });

    const candidate = result.candidates[0];
    expect(candidate.breakEvenPrice).toBeGreaterThan(candidate.underlying.resistance20);
    expect(candidate.targetUnderlyingPrice).toBeNull();
    expect(candidate.targetOptionValue).toBeNull();
    expect(candidate.riskReward).toBeNull();
    expect(candidate.reasons).toContain('هدف تکنیکال نماد پایه به نقطه سربه‌سر اختیار پس از کارمزد نمی‌رسد');
    expect(candidate.status).not.toBe('eligible');
  });
});


describe('underlying spot and persisted history consistency', () => {
  const { analyzeContracts } = require('./optionsMarketAnalysis.engine.cjs');
  const baseContext = {
    now: new Date('2026-12-20T08:00:00.000Z').getTime(),
    market: {
      updatedAt: new Date('2026-12-20T08:00:00.000Z'),
      isStale: false,
      dataJson: JSON.stringify({
        priceIndexChangePercent: 0.8,
        priceEqualWeightIndexChangePercent: 0.5
      })
    },
    breadth: { positive: 800, negative: 400, neutral: 20, stale: false }
  };
  const history = Array.from({ length: 30 }, (_, index) => {
    const close = 100000 + index * 100;
    return { close, high: close + 150, low: close - 150 };
  });
  const contract = spot => ({
    l18: 'TEST-CALL',
    base_l18: 'TEST',
    underlyingLastPrice: spot,
    strikePrice: 101000,
    bestAskPrice: 1000,
    bestBidPrice: 990,
    optionKind: 'call',
    expiryDate: '2027/01/20',
    tradedVolume: 10000,
    openInterest: 20000
  });

  test('blocks valuation when live spot differs from latest persisted close by more than 2%', () => {
    const historyLastPrice = history[history.length - 1].close;
    const result = analyzeContracts([contract(historyLastPrice * 1.044)], {
      ...baseContext,
      underlyingHistories: { TEST: history }
    });
    const candidate = result.candidates[0];
    expect(candidate.spotConsistencyStatus).toBe('mismatch');
    expect(candidate.spotDeviationPercent).toBeGreaterThan(2);
    expect(candidate.status).toBe('rejected');
    expect(candidate.breakEvenPrice).toBeNull();
    expect(candidate.iv).toBeNull();
    expect(candidate.reasons.some(reason => reason.includes('اختلاف قیمت پایه زنده'))).toBe(true);
  });

  test('allows calculations only when live spot is within the 2% tolerance', () => {
    const historyLastPrice = history[history.length - 1].close;
    const result = analyzeContracts([contract(historyLastPrice * 1.01)], {
      ...baseContext,
      underlyingHistories: { TEST: history }
    });
    const candidate = result.candidates[0];
    expect(candidate.spotConsistencyStatus).toBe('consistent');
    expect(candidate.spotDeviationPercent).toBeLessThanOrEqual(2);
    expect(candidate.breakEvenPrice).not.toBeNull();
  });

  test('blocks valuation when no persisted history price is available', () => {
    const result = analyzeContracts([contract(102000)], {
      ...baseContext,
      underlyingHistories: { TEST: [] }
    });
    const candidate = result.candidates[0];
    expect(candidate.spotConsistencyStatus).toBe('unverified');
    expect(candidate.status).toBe('rejected');
    expect(candidate.breakEvenPrice).toBeNull();
  });
});
