'use strict';

const {
  calculateIntradayScalpingPriceLevels,
  calculateSwingScalpingPriceLevels
} = require('../services/scalping-engine-price-levels.service.cjs');

function candles(count = 60) {
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + index * 0.25 + Math.sin(index * 0.7) * 0.8;
    return {
      open: close - 0.2,
      high: close + 0.8,
      low: close - 0.8,
      close,
      volume: 1000
    };
  });
}

describe('engine-specific scalping price levels', () => {
  const market = {
    allowedMin: 90,
    allowedMax: 130,
    orderBook: { buy: [], sell: [] }
  };

  test('Intraday builds a same-session plan from the three confirmed snapshots', () => {
    const history = candles(20);
    const snapshots = [
      { timestamp: 1000, lastPrice: 110 },
      { timestamp: 2000, lastPrice: 111 },
      { timestamp: 3000, lastPrice: 112 }
    ];
    const levels = calculateIntradayScalpingPriceLevels(
      history, 'BUY', 112, { ...market, snapshots },
      { pattern: 'PULLBACK_REVERSAL', confirmed: true }
    );
    expect(levels).not.toBeNull();
    expect(levels.method).toBe('intraday-reversal-resistance-atr-v2');
    expect(levels.entryPrice).toBe(112);
    expect(levels.entryPrice).toBeGreaterThanOrEqual(market.allowedMin);
    expect(levels.targetPrice).toBeLessThanOrEqual(market.allowedMax);
    expect((levels.targetPrice - levels.entryPrice) / (levels.entryPrice - levels.stopLossPrice)).toBeGreaterThanOrEqual(1.5);
  });

  test('Intraday rejects a session band that cannot fit the minimum reward/risk target', () => {
    const reasons = [];
    const levels = calculateIntradayScalpingPriceLevels(
      candles(20), 'BUY', 112,
      { ...market, allowedMax: 113, snapshots: [
        { lastPrice: 110 }, { lastPrice: 111 }, { lastPrice: 112 }
      ] },
      { pattern: 'PULLBACK_REVERSAL' },
      reason => reasons.push(reason)
    );
    expect(levels).toBeNull();
    expect(reasons).toContain('INTRADAY_REWARD_RISK_UNAVAILABLE_IN_SESSION');
  });

  test('Swing target is not capped by today upper price limit', () => {
    const history = candles(60);
    const current = history[history.length - 1].close + 0.2;
    const levels = calculateSwingScalpingPriceLevels(
      history, 'BUY', current,
      { allowedMin: 90, allowedMax: current + 0.5, orderBook: { buy: [], sell: [] } },
      { pattern: 'TREND_FOLLOWING', confirmed: true }
    );
    expect(levels).not.toBeNull();
    expect(levels.method).toBe('swing-multisession-atr-structure-v1');
    expect(levels.entryPrice).toBeLessThanOrEqual(current + 0.5);
    expect(levels.targetPrice).toBeGreaterThan(current + 0.5);
    expect((levels.targetPrice - levels.entryPrice) / (levels.entryPrice - levels.stopLossPrice)).toBeGreaterThanOrEqual(1.5);
  });

  test('both engines fail closed for an invalid current legal band', () => {
    const badBand = { allowedMin: 0, allowedMax: 0 };
    expect(calculateIntradayScalpingPriceLevels(candles(20), 'BUY', 112, {
      ...badBand, snapshots: [{ lastPrice: 110 }, { lastPrice: 111 }, { lastPrice: 112 }]
    }, { pattern: 'PULLBACK_REVERSAL' })).toBeNull();
    expect(calculateSwingScalpingPriceLevels(candles(60), 'BUY', 112, badBand, {
      pattern: 'TREND_FOLLOWING'
    })).toBeNull();
  });
});
