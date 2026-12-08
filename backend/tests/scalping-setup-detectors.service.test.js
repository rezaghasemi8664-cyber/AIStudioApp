'use strict';

const {
  detectIntradaySetup,
  detectSwingSetups,
  MAX_INTRADAY_WINDOW_MS,
  MAX_SNAPSHOT_AGE_MS
} = require('../services/scalping-setup-detectors.service.cjs');

function candles(count = 55) {
  return Array.from({ length: count }, (_, i) => ({
    open: 100 + i, high: 103 + i, low: 99 + i, close: 102 + i, volume: 1000
  }));
}
const levels = { entryPrice: 150, targetPrice: 165, stopLossPrice: 140 };

function positiveFlowSnapshots(now, prices = [150, 150, 149, 151]) {
  return prices.map((lastPrice, i) => ({
    timestamp: now - (3 - i) * 60000,
    lastPrice,
    realBuyVolume: 1000 + i * 20,
    realSellVolume: 1000 + i * 10
  }));
}

describe('scalping setup detectors', () => {
  test('intraday detector fails closed without four fresh snapshots', () => {
    expect(detectIntradaySetup({ snapshots: [], candles: candles(), priceLevels: levels })).toBeNull();
    expect(detectIntradaySetup({
      snapshots: positiveFlowSnapshots(Date.now()).slice(-3),
      candles: candles(), priceLevels: levels
    })).toBeNull();
  });

  test('intraday pullback-reversal requires sequential recovery and aggregate positive flow', () => {
    const now = Date.now();
    const snapshots = positiveFlowSnapshots(now);
    const result = detectIntradaySetup({ snapshots, candles: candles(), priceLevels: levels, now });
    expect(result.pattern).toBe('PULLBACK_REVERSAL');
    expect(result.confirmed).toBe(true);
    expect(result.confirmation.positiveFlowIntervals).toBe(3);
    expect(result.confirmation.aggregateRealFlowRatio).toBeGreaterThan(0);
  });

  test('allows the real worker scheduling delay while keeping the latest snapshot and each gap fresh', () => {
    const now = Date.now();
    const delayed = [0, 1, 2, 3].map(i => ({
      timestamp: now - 90000 - (3 - i) * 120000,
      lastPrice: [150, 150, 149, 151][i],
      realBuyVolume: 1000 + i * 20,
      realSellVolume: 1000 + i * 10
    }));

    expect(MAX_INTRADAY_WINDOW_MS).toBe(8 * 60 * 1000);
    expect(detectIntradaySetup({
      snapshots: delayed, candles: candles(), priceLevels: levels, now
    }).pattern).toBe('PULLBACK_REVERSAL');

    const tooOld = delayed.map(row => ({ ...row }));
    tooOld[0].timestamp = now - MAX_INTRADAY_WINDOW_MS - 1;
    expect(detectIntradaySetup({
      snapshots: tooOld, candles: candles(), priceLevels: levels, now
    })).toBeNull();
  });

  test('intraday detector rejects stale snapshots and any negative interval flow', () => {
    const now = Date.now();
    const stale = positiveFlowSnapshots(now - MAX_SNAPSHOT_AGE_MS - 60000);
    expect(detectIntradaySetup({ snapshots: stale, candles: candles(), priceLevels: levels, now })).toBeNull();

    const negative = positiveFlowSnapshots(now);
    negative[2].realSellVolume = negative[1].realSellVolume + 40;
    expect(detectIntradaySetup({ snapshots: negative, candles: candles(), priceLevels: levels, now })).toBeNull();
  });

  test('ignores invalid older snapshots when the latest four are valid', () => {
    const now = Date.now();
    const snapshots = [
      { timestamp: now - 300000, lastPrice: 0, realBuyVolume: null, realSellVolume: null },
      ...positiveFlowSnapshots(now)
    ];
    const result = detectIntradaySetup({ snapshots, candles: candles(), priceLevels: levels, now });
    expect(result.pattern).toBe('PULLBACK_REVERSAL');
    expect(result.confirmed).toBe(true);
  });

  test('reports a precise rejection reason for missing recent cumulative counters', () => {
    const now = Date.now();
    const reasons = [];
    const snapshots = positiveFlowSnapshots(now);
    snapshots[3].realBuyVolume = null;
    expect(detectIntradaySetup({
      snapshots, candles: candles(), priceLevels: levels, now,
      onReject: reason => reasons.push(reason)
    })).toBeNull();
    expect(reasons).toContain('INVALID_REAL_FLOW_COUNTERS');
  });

  test('swing detector requires at least 50 valid daily candles and valid levels', () => {
    expect(detectSwingSetups({ candles: candles(49), priceLevels: levels })).toBeNull();
    expect(detectSwingSetups({ candles: candles(), priceLevels: null })).toBeNull();
  });

  test('swing detector defers price-level validation when worker calculates levels afterward', () => {
    const rows = candles();
    rows[rows.length - 1] = { open: 154, high: 162, low: 153, close: 160, volume: 1000 };
    expect(detectSwingSetups({ candles: rows, averageVolume20d: 1000 })).toBeNull();
    const result = detectSwingSetups({ candles: rows, averageVolume20d: 1000, deferPriceLevels: true });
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
