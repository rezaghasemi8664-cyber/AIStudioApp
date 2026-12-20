'use strict';

jest.mock('../services/analysis-data.provider.cjs', () => ({}));
jest.mock('../services/sharedMarket.service.cjs', () => ({}));
jest.mock('../services/technical-analysis-cache-reader.service.cjs', () => ({}));

const { buildSignals, assessExecutableEntry } = require('../services/deterministic-stock-analysis.service.cjs');

function candle(date, open, high, low, close) {
  return { date, open, high, low, close, volume: 1000 };
}

describe('deterministic entry scenarios', () => {
  test('confirms support only after a bullish reclaim of the support zone', () => {
    const candles = Array.from({ length: 60 }, (_, i) =>
      candle(String(i), 100, 103, 99, 101)
    );
    candles[58] = candle('58', 100, 102, 99, 100);
    candles[59] = candle('59', 100, 103, 99, 102);

    const signals = buildSignals({
      currentPrice: 102,
      trend: 'صعودی',
      indicators: { atr14: 10, ema20: 100, sma50: 99 },
      supportResistance: {
        supportZones: [{ price: 100, lower: 99, upper: 101, touches: 3 }],
        resistanceZones: [{ price: 120, lower: 119, upper: 121, touches: 2 }],
      },
    }, candles);

    const support = signals.entryScenarios.find(x => x.type === 'support_pullback');
    expect(support.trigger).toBe('confirmed');
    expect(support.eligible).toBe(true);
    expect(support.executionPrice).toBe(102);
    expect(support.riskReward).toBeGreaterThanOrEqual(1.5);
  });

  test('does not confirm support from a touch without a bullish reclaim', () => {
    const candles = Array.from({ length: 60 }, (_, i) =>
      candle(String(i), 100, 103, 99, 101)
    );
    candles[59] = candle('59', 102, 103, 99, 100);

    const signals = buildSignals({
      currentPrice: 99,
      trend: 'خنثی',
      indicators: { atr14: 2, ema20: 100, sma50: 99 },
      supportResistance: {
        supportZones: [{ price: 98, lower: 97, upper: 99, touches: 3 }],
        resistanceZones: [{ price: 120, lower: 119, upper: 121, touches: 2 }],
      },
    }, candles);

    const support = signals.entryScenarios.find(x => x.type === 'support_pullback');
    expect(support.trigger).toBe('wait_for_price_reaction');
    expect(support.eligible).toBe(false);
  });

  test('confirms breakout only after a later retest of the pre-breakout resistance', () => {
    const candles = Array.from({ length: 60 }, (_, i) =>
      candle(String(i), 105, 107, 103, 105)
    );
    candles[30] = candle('30', 106, 110, 104, 108);
    candles[57] = candle('57', 108, 109, 106, 109);
    candles[58] = candle('58', 109, 113, 108, 112);
    candles[59] = candle('59', 110, 112, 109, 111);

    const signals = buildSignals({
      currentPrice: 111,
      trend: 'صعودی',
      indicators: { atr14: 2, ema20: 108, sma50: 105 },
      supportResistance: {
        supportZones: [{ price: 100, lower: 99, upper: 101, touches: 2 }],
        resistanceZones: [{ price: 120, lower: 119, upper: 121, touches: 2 }],
      },
    }, candles);

    const breakout = signals.entryScenarios.find(x => x.type === 'breakout_retest');
    expect(breakout.trigger).toBe('confirmed');
    expect(breakout.eligible).toBe(true);
    expect(breakout.zone).not.toBeNull();
  });

  test('recalculates risk/reward at the actual execution price after a gap', () => {
    const plan = { entryPrice: 100, stopLoss: 95, targetPrice: 110 };
    expect(assessExecutableEntry(plan, 100).executable).toBe(true);
    const gapExecution = assessExecutableEntry(plan, 106);
    expect(gapExecution.executable).toBe(false);
    expect(gapExecution.riskReward).toBeLessThan(1.5);
    expect(gapExecution.reason).toBe('execution_price_reduced_risk_reward');
  });
});
