'use strict';

const {
  detectIntradaySetup,
  MIN_INTRADAY_SNAPSHOTS
} = require('../services/scalping-setup-detectors.service.cjs');
const {
  recordMarketSnapshot,
  getSymbolSnapshots,
  clearSnapshotHistory
} = require('../services/scalping-snapshot-history.service.cjs');

const NOW = Date.UTC(2026, 11, 7, 8, 0, 0);
const snapshots = [
  { timestamp: NOW - 360000, lastPrice: 98, realBuyVolume: 100, realSellVolume: 120 },
  { timestamp: NOW - 240000, lastPrice: 99, realBuyVolume: 125, realSellVolume: 130 },
  { timestamp: NOW - 120000, lastPrice: 100, realBuyVolume: 150, realSellVolume: 140 },
  { timestamp: NOW, lastPrice: 101, realBuyVolume: 175, realSellVolume: 150 }
];
const candles = Array.from({ length: 15 }, () => ({
  open: 105, high: 110, low: 100, close: 105
}));

describe('intraday real-flow interval confirmation', () => {
  beforeEach(() => clearSnapshotHistory());

  test('requires four cumulative snapshots to confirm three positive intervals', () => {
    expect(MIN_INTRADAY_SNAPSHOTS).toBe(4);
    const rejected = [];
    const setup = detectIntradaySetup({
      snapshots,
      candles,
      now: NOW,
      deferPriceLevels: true,
      onReject: reason => rejected.push(reason)
    });

    expect(setup).not.toBeNull();
    expect(setup.pattern).toBe('SUPPORT_REBOUND');
    expect(setup.confirmation.positiveFlowIntervals).toBe(3);
    expect(rejected).toEqual([]);
  });

  test('does not reject positive recent intervals merely because cumulative daily net began negative', () => {
    expect(snapshots[0].realBuyVolume - snapshots[0].realSellVolume).toBeLessThan(0);
    const setup = detectIntradaySetup({
      snapshots,
      candles,
      now: NOW,
      deferPriceLevels: true
    });
    expect(setup).not.toBeNull();
  });

  test('fails closed if any interval has a negative cumulative-counter delta', () => {
    const invalid = snapshots.map(row => ({ ...row }));
    invalid[2].realBuyVolume = 120;
    const rejected = [];
    const setup = detectIntradaySetup({
      snapshots: invalid,
      candles,
      now: NOW,
      deferPriceLevels: true,
      onReject: reason => rejected.push(reason)
    });
    expect(setup).toBeNull();
    expect(rejected).toContain('INVALID_REAL_FLOW_COUNTER_DELTA');
  });

  test('accepts one non-positive interval when two intervals and aggregate window flow are positive', () => {
    const mixed = snapshots.map(row => ({ ...row }));
    mixed[2].realSellVolume = 160;
    mixed[3].realSellVolume = 180;
    const setup = detectIntradaySetup({
      snapshots: mixed, candles, now: NOW, deferPriceLevels: true
    });
    expect(setup).not.toBeNull();
    expect(setup.confirmation.positiveFlowIntervals).toBe(2);
    expect(setup.confirmation.aggregateRealFlowRatio).toBeGreaterThan(0);
  });

  test('accepts positive, negative and neutral intervals when two intervals traded and aggregate flow is positive', () => {
    const mixed = snapshots.map(row => ({ ...row }));
    // Interval 1: positive; interval 2: negative; interval 3: neutral.
    mixed[1].realSellVolume = 150; // First interval turns negative.
    mixed[2].realSellVolume = 160; // Second interval turns positive.
    mixed[3].realBuyVolume = mixed[2].realBuyVolume;
    mixed[3].realSellVolume = mixed[2].realSellVolume;
    const setup = detectIntradaySetup({
      snapshots: mixed, candles, now: NOW, deferPriceLevels: true
    });
    expect(setup).not.toBeNull();
    expect(setup.confirmation.positiveFlowIntervals).toBe(1);
    expect(setup.confirmation.tradedFlowIntervals).toBe(2);
    expect(setup.confirmation.neutralFlowIntervals).toBe(1);
    expect(setup.confirmation.aggregateRealFlowRatio).toBeGreaterThan(0);
  });

  test('rejects a window with only one traded interval even if its aggregate flow is positive', () => {
    const sparse = snapshots.map(row => ({ ...row }));
    sparse[1].realBuyVolume = sparse[0].realBuyVolume;
    sparse[1].realSellVolume = sparse[0].realSellVolume;
    sparse[2].realBuyVolume = sparse[0].realBuyVolume;
    sparse[2].realSellVolume = sparse[0].realSellVolume;
    sparse[3].realBuyVolume = sparse[3 - 1].realBuyVolume + 30;
    sparse[3].realSellVolume = sparse[3 - 1].realSellVolume + 10;
    const rejected = [];
    const setup = detectIntradaySetup({
      snapshots: sparse, candles, now: NOW, deferPriceLevels: true,
      onReject: reason => rejected.push(reason)
    });
    expect(setup).toBeNull();
    expect(rejected).toContain('INSUFFICIENT_TRADED_FLOW_INTERVALS');
  });

  test('treats one unchanged cumulative-counter interval as neutral rather than invalid', () => {
    const neutral = snapshots.map(row => ({ ...row }));
    neutral[1].realBuyVolume = neutral[0].realBuyVolume;
    neutral[1].realSellVolume = neutral[0].realSellVolume;
    const rejected = [];
    const setup = detectIntradaySetup({
      snapshots: neutral, candles, now: NOW, deferPriceLevels: true,
      onReject: reason => rejected.push(reason)
    });
    expect(setup).not.toBeNull();
    expect(setup.confirmation.positiveFlowIntervals).toBe(2);
    expect(setup.confirmation.neutralFlowIntervals).toBe(1);
    expect(rejected).toEqual([]);
  });

  test('fails closed when aggregate real flow is not positive', () => {
    const negative = snapshots.map(row => ({ ...row }));
    negative[2].realSellVolume = 170;
    negative[3].realSellVolume = 200;
    const rejected = [];
    const setup = detectIntradaySetup({
      snapshots: negative, candles, now: NOW, deferPriceLevels: true,
      onReject: reason => rejected.push(reason)
    });
    expect(setup).toBeNull();
    expect(rejected).toContain('PATTERN_FLOW_NOT_CONFIRMED');
  });

  test('snapshot history retains cumulative buy and sell counters', async () => {
    const result = await recordMarketSnapshot([{
      symbol: 'TEST',
      lastPrice: 101,
      realBuyVolume: 175,
      realSellVolume: 150
    }], NOW, new Date(NOW));

    expect(result.recorded).toBe(1);
    expect(getSymbolSnapshots('TEST', { now: NOW })).toEqual([{
      timestamp: NOW,
      lastPrice: 101,
      realBuyVolume: 175,
      realSellVolume: 150
    }]);
  });
});
