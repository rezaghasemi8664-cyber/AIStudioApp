'use strict';

const {
  detectIntradaySetup,
  detectSwingSetups,
  MAX_SNAPSHOT_AGE_MS
} = require('../services/scalping-setup-detectors.service.cjs');

function candles(count = 55) {
  return Array.from({ length: count }, (_, i) => ({
    open: 100 + i, high: 103 + i, low: 99 + i, close: 102 + i, volume: 1000
  }));
}
const levels = { entryPrice: 150, targetPrice: 165, stopLossPrice: 140 };

describe('scalping setup detectors', () => {
  test('intraday detector fails closed without three fresh snapshots', () => {
    expect(detectIntradaySetup({ snapshots: [], candles: candles(), priceLevels: levels })).toBeNull();
    expect(detectIntradaySetup({
      snapshots: [{ timestamp: Date.now(), lastPrice: 150, realNetRatio: 0.2 }],
      candles: candles(), priceLevels: levels
    })).toBeNull();
  });

  test('intraday pullback-reversal requires sequential recovery and positive flow', () => {
    const now = Date.now();
    const snapshots = [
      { timestamp: now - 120000, lastPrice: 150, realNetRatio: 0.2 },
      { timestamp: now - 60000, lastPrice: 149, realNetRatio: 0.15 },
      { timestamp: now, lastPrice: 151, realNetRatio: 0.25 }
    ];
    const result = detectIntradaySetup({ snapshots, candles: candles(), priceLevels: levels, now });
    expect(result.pattern).toBe('PULLBACK_REVERSAL');
    expect(result.confirmed).toBe(true);
  });

  test('intraday detector rejects stale snapshots and negative flow', () => {
    const now = Date.now();
    const stale = [
      { timestamp: now - MAX_SNAPSHOT_AGE_MS - 180000, lastPrice: 150, realNetRatio: 0.2 },
      { timestamp: now - MAX_SNAPSHOT_AGE_MS - 120000, lastPrice: 149, realNetRatio: 0.2 },
      { timestamp: now - MAX_SNAPSHOT_AGE_MS - 60000, lastPrice: 151, realNetRatio: 0.2 }
    ];
    expect(detectIntradaySetup({ snapshots: stale, candles: candles(), priceLevels: levels, now })).toBeNull();
    const negative = [
      { timestamp: now - 120000, lastPrice: 150, realNetRatio: 0.2 },
      { timestamp: now - 60000, lastPrice: 149, realNetRatio: -0.1 },
      { timestamp: now, lastPrice: 151, realNetRatio: 0.2 }
    ];
    expect(detectIntradaySetup({ snapshots: negative, candles: candles(), priceLevels: levels, now })).toBeNull();
  });

  test('ignores invalid older snapshots when the latest three are valid', () => {
    const now = Date.now();
    const snapshots = [
      { timestamp: now - 300000, lastPrice: 0, realNetRatio: null },
      { timestamp: now - 120000, lastPrice: 150, realNetRatio: 0.2 },
      { timestamp: now - 60000, lastPrice: 149, realNetRatio: 0.15 },
      { timestamp: now, lastPrice: 151, realNetRatio: 0.25 }
    ];
    const result = detectIntradaySetup({ snapshots, candles: candles(), priceLevels: levels, now });
    expect(result.pattern).toBe('PULLBACK_REVERSAL');
    expect(result.confirmed).toBe(true);
  });

  test('reports a precise rejection reason for invalid recent snapshot evidence', () => {
    const now = Date.now();
    const reasons = [];
    const snapshots = [
      { timestamp: now - 120000, lastPrice: 150, realNetRatio: 0.2 },
      { timestamp: now - 60000, lastPrice: 149, realNetRatio: 0.15 },
      { timestamp: now, lastPrice: 151, realNetRatio: null }
    ];
    expect(detectIntradaySetup({ snapshots, candles: candles(), priceLevels: levels, now, onReject: reason => reasons.push(reason) })).toBeNull();
    expect(reasons).toContain('INVALID_RECENT_SNAPSHOT_FLOW');
  });

  test('swing detector requires at least 50 valid daily candles and valid levels', () => {
    expect(detectSwingSetups({ candles: candles(49), priceLevels: levels })).toBeNull();
    expect(detectSwingSetups({ candles: candles(), priceLevels: null })).toBeNull();
  });

  test('swing detector defers price-level validation when worker calculates levels afterward', () => {
    const rows = candles();
    rows[rows.length - 1] = { open: 154, high: 162, low: 153, close: 160, volume: 1000 };

    // Direct calls remain fail-closed when levels are absent.
    expect(detectSwingSetups({ candles: rows, averageVolume20d: 1000 })).toBeNull();

    const result = detectSwingSetups({
      candles: rows,
      averageVolume20d: 1000,
      deferPriceLevels: true
    });
    expect(result.pattern).toBe('TREND_FOLLOWING');
    expect(result.confirmed).toBe(true);
    expect(result.entryPrice).toBeUndefined();
  });

  test('swing detector emits a confirmed trend-following setup', () => {
    const rows = candles();
    rows[rows.length - 1] = { open: 154, high: 162, low: 153, close: 160, volume: 1000 };
    const result = detectSwingSetups({ candles: rows, priceLevels: levels, averageVolume20d: 1000 });
    expect(result.pattern).toBe('TREND_FOLLOWING');
    expect(result.confirmed).toBe(true);
  });
});
