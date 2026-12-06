'use strict';

const {
  MIN_SCORE,
  MIN_REWARD_RISK_RATIO,
  ema,
  rsi,
  atr,
  rewardRisk,
  evaluateEntry,
  evaluateIntraday,
  evaluateSwing
} = require('../services/scalping-strategy-engine.service.cjs');

describe('scalping strategy engine policy', () => {
  test('uses the conservative score and reward/risk thresholds', () => {
    expect(MIN_SCORE).toBe(75);
    expect(MIN_REWARD_RISK_RATIO).toBe(1.5);
  });

  test('requires explicit entry confirmation and minimum reward/risk', () => {
    expect(evaluateEntry({ confirmed: false, pattern: 'PULLBACK_REVERSAL', entryPrice: 100, targetPrice: 110, stopLossPrice: 95 }).valid).toBe(false);
    expect(evaluateEntry({ confirmed: true, pattern: 'PULLBACK_REVERSAL', entryPrice: 100, targetPrice: 107, stopLossPrice: 95 }).valid).toBe(false);
    expect(evaluateEntry({ confirmed: true, pattern: 'PULLBACK_REVERSAL', entryPrice: 100, targetPrice: 108, stopLossPrice: 95 })).toEqual({
      valid: true, rewardRiskRatio: 1.6
    });
    expect(rewardRisk(100, 105, 95)).toBe(0.5);
  });

  test('calculates EMA, RSI and ATR from daily candles', () => {
    const values = Array.from({ length: 60 }, (_, index) => 100 + index);
    expect(ema(values, 20)).toBeGreaterThan(ema(values, 50));
    expect(rsi(values)).toBe(100);
    const candles = values.map(close => ({ high: close + 2, low: close - 2, close }));
    expect(atr(candles)).toBe(4);
  });

  test('does not emit intraday BUY without a confirmed setup', () => {
    const item = {
      lastPrice: 105, closePrice: 104, yesterday: 100, open: 102,
      high: 106, low: 100, volume: 3000000, value: 500000000,
      tradeCount: 500, realBuyVolume: 800000, realSellVolume: 200000
    };
    const result = evaluateIntraday(item, {
      averageVolume20d: 1000000, relativeStrengthPct: 2,
      setup: { confirmed: false, pattern: 'PULLBACK_REVERSAL', entryPrice: 104, targetPrice: 110, stopLossPrice: 100 }
    });
    expect(result.engine).toBe('INTRADAY');
    expect(result.signal).toBe('NONE');
    expect(result.reason).toBe('ENTRY_NOT_CONFIRMED');
  });

  test('does not emit swing BUY without enough daily candles', () => {
    const result = evaluateSwing({ lastPrice: 120, value: 500000000 }, {
      dailyCandles: Array.from({ length: 30 }, () => ({ open: 100, high: 121, low: 99, close: 120 })),
      setup: { confirmed: true, entryPrice: 120, targetPrice: 135, stopLossPrice: 110 }
    });
    expect(result.signal).toBe('NONE');
    expect(result.reason).toBe('INSUFFICIENT_DAILY_HISTORY');
  });

  test('does not score negative real-money flow as positive intraday evidence', () => {
    const item = {
      lastPrice: 105, closePrice: 104, yesterday: 100, open: 102,
      high: 106, low: 100, volume: 3000000, value: 500000000,
      tradeCount: 500, realBuyVolume: 200000, realSellVolume: 800000
    };
    const result = evaluateIntraday(item, {
      averageVolume20d: 1000000, relativeStrengthPct: 2,
      setup: { confirmed: true, pattern: 'PULLBACK_REVERSAL', entryPrice: 104, targetPrice: 112, stopLossPrice: 99 }
    });
    expect(result.signal).toBe('NONE');
    expect(result.components.realFlow).toBeLessThan(20);
  });
});
