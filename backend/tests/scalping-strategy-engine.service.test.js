'use strict';

const {
  MIN_SCORE,
  MIN_SWING_SCORE,
  MIN_SWING_RELATIVE_STRENGTH_PCT,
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
    expect(MIN_SWING_SCORE).toBe(72);
    expect(MIN_SWING_RELATIVE_STRENGTH_PCT).toBe(-0.5);
    expect(MIN_REWARD_RISK_RATIO).toBe(1.5);
  });

  test('requires explicit entry confirmation and minimum reward/risk', () => {
    expect(evaluateEntry({ confirmed: false, pattern: 'PULLBACK_REVERSAL', entryPrice: 100, targetPrice: 110, stopLossPrice: 95 }).valid).toBe(false);
    expect(evaluateEntry({ confirmed: true, pattern: 'PULLBACK_REVERSAL', entryPrice: 100, targetPrice: 107, stopLossPrice: 95 }).valid).toBe(false);
    expect(evaluateEntry({ confirmed: true, pattern: 'PULLBACK_REVERSAL', entryPrice: 100, targetPrice: 108, stopLossPrice: 95 })).toEqual({
      valid: true, rewardRiskRatio: 1.6
    });
    expect(rewardRisk(100, 105, 95)).toBe(1);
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
      lastPrice: 105, closePrice: 104, yesterday: 110, open: 102,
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

  test('uses confirmed short-window flow for scoring and does not hard-reject negative daily flow', () => {
    const item = {
      lastPrice: 105, closePrice: 104, yesterday: 110, open: 102,
      high: 106, low: 100, volume: 3000000, value: 500000000,
      tradeCount: 500, realBuyVolume: 200000, realSellVolume: 800000
    };
    const setup = {
      confirmed: true, pattern: 'PULLBACK_REVERSAL',
      entryPrice: 104, targetPrice: 112, stopLossPrice: 99,
      confirmation: { aggregateRealFlowRatio: 0.2, reboundPct: 1.5 }
    };
    const result = evaluateIntraday(item, {
      averageVolume20d: 1000000, relativeStrengthPct: 2, setup
    });
    expect(result.realFlowRatio).toBeLessThan(0);
    expect(result.intradayWindowFlowRatio).toBe(0.2);
    expect(result.components.realFlow).toBeGreaterThan(0);
    expect(result.score).toBeGreaterThanOrEqual(MIN_SCORE);
    expect(result.signal).toBe('BUY');

    const neutralDailyFlow = evaluateIntraday({
      ...item, realBuyVolume: 500000, realSellVolume: 500000
    }, { averageVolume20d: 1000000, relativeStrengthPct: 2, setup });
    expect(neutralDailyFlow.signal).toBe('BUY');
  });

  test('requires available relative strength and permits ordinary intraday underperformance', () => {
    const item = {
      lastPrice: 105, closePrice: 104, yesterday: 110, open: 102,
      high: 106, low: 100, volume: 3000000, value: 500000000,
      tradeCount: 500, realBuyVolume: 800000, realSellVolume: 200000
    };
    const setup = { confirmed: true, pattern: 'PULLBACK_REVERSAL', entryPrice: 104, targetPrice: 112, stopLossPrice: 99, confirmation: { reboundPct: 1.5 } };
    const unavailable = evaluateIntraday(item, { averageVolume20d: 1000000, relativeStrengthPct: null, setup });
    expect(unavailable.score).toBeGreaterThanOrEqual(MIN_SCORE);
    expect(unavailable.signal).toBe('NONE');
    expect(unavailable.reason).toBe('RELATIVE_STRENGTH_NOT_CONFIRMED');

    for (const relativeStrengthPct of [-0.6, -4.5, 2]) {
      const result = evaluateIntraday(item, { averageVolume20d: 1000000, relativeStrengthPct, setup });
      expect(result.signal).toBe('BUY');
    }
  });

  test('uses the worker-provided session-normalized relative volume for Swing scoring', () => {
    const dailyCandles = Array.from({ length: 60 }, (_, index) => {
      const close = 100 + index * 0.8 + Math.sin(index * 1.7) * 2;
      return { open: close - 0.3, high: close + 1, low: close - 1, close, volume: 1000000 };
    });
    const item = {
      lastPrice: dailyCandles[59].close + 1, closePrice: dailyCandles[59].close + 1,
      value: 500000000, volume: 100000, realBuyVolume: 800000, realSellVolume: 200000
    };
    const setup = { confirmed: true, pattern: 'TREND_FOLLOWING', entryPrice: item.lastPrice, targetPrice: item.lastPrice + 12, stopLossPrice: item.lastPrice - 7 };
    const lowElapsedVolume = evaluateSwing(item, {
      dailyCandles, averageVolume20d: 1000000, relativeVolume: 0.5,
      relativeStrengthPct: 2, setup
    });
    const strongElapsedVolume = evaluateSwing(item, {
      dailyCandles, averageVolume20d: 1000000, relativeVolume: 1.5,
      relativeStrengthPct: 2, setup
    });
    expect(strongElapsedVolume.components.volume).toBeGreaterThan(lowElapsedVolume.components.volume);
    expect(strongElapsedVolume.relativeVolume).toBe(1.5);
  });

  test('requires available, non-materially-weak relative strength for Swing BUY', () => {
    const dailyCandles = Array.from({ length: 60 }, (_, index) => {
      const close = 100 + index * 0.8 + Math.sin(index * 1.7) * 2;
      return { open: close - 0.3, high: close + 1, low: close - 1, close, volume: 1000000 };
    });
    const item = {
      lastPrice: dailyCandles[59].close + 1, closePrice: dailyCandles[59].close + 1,
      value: 500000000, volume: 3000000, realBuyVolume: 800000, realSellVolume: 200000
    };
    const setup = { confirmed: true, pattern: 'TREND_FOLLOWING', entryPrice: item.lastPrice, targetPrice: item.lastPrice + 12, stopLossPrice: item.lastPrice - 7 };
    const unavailable = evaluateSwing(item, { dailyCandles, averageVolume20d: 1000000, relativeStrengthPct: null, setup });
    expect(unavailable.signal).toBe('NONE');
    expect(unavailable.reason).toBe('RELATIVE_STRENGTH_UNAVAILABLE');

    const materiallyWeak = evaluateSwing(item, { dailyCandles, averageVolume20d: 1000000, relativeStrengthPct: -0.6, setup });
    expect(materiallyWeak.signal).toBe('NONE');
    expect(materiallyWeak.reason).toBe('RELATIVE_STRENGTH_TOO_WEAK');

    for (const relativeStrengthPct of [0, -0.5]) {
      const result = evaluateSwing(item, { dailyCandles, averageVolume20d: 1000000, relativeStrengthPct, setup });
      expect(result.signal).toBe('NONE');
      expect(result.reason).not.toMatch(/^RELATIVE_STRENGTH_/);
    }
  });
});
