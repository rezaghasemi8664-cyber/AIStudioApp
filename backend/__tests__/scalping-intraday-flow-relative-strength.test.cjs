'use strict';

const { detectIntradaySetup } = require('../services/scalping-setup-detectors.service.cjs');
const { evaluateIntraday } = require('../services/scalping-strategy-engine.service.cjs');

function snapshotsFromIntervals(prices, flows, now) {
  let buy = 1000;
  let sell = 1000;
  const rows = [{ timestamp: now - 540000, lastPrice: prices[0], realBuyVolume: buy, realSellVolume: sell }];
  for (let i = 0; i < 3; i += 1) {
    buy += flows[i][0];
    sell += flows[i][1];
    rows.push({ timestamp: now - 360000 + i * 179000, lastPrice: prices[i + 1], realBuyVolume: buy, realSellVolume: sell });
  }
  return rows;
}

function candles() {
  return Array.from({ length: 15 }, () => ({ open: 100, high: 102, low: 98, close: 100, volume: 1000 }));
}

describe('intraday scalping pattern-aware flow confirmation', () => {
  test('allows a pullback reclaim when aggregate flow is negative but the newest interval turns positive', () => {
    const now = Date.now();
    const snapshots = snapshotsFromIntervals([100, 99, 98, 99], [[100, 200], [100, 200], [400, 100]], now);
    const setup = detectIntradaySetup({ snapshots, candles: candles(), now, deferPriceLevels: true });
    expect(setup).toEqual(expect.objectContaining({ confirmed: true, pattern: 'PULLBACK_REVERSAL' }));
    expect(setup.confirmation.aggregateRealFlowRatio).toBeLessThan(0);
  });

  test('does not confirm a pullback when both newest traded intervals have negative flow', () => {
    const now = Date.now();
    const snapshots = snapshotsFromIntervals([100, 99, 98, 99], [[100, 200], [100, 200], [100, 200]], now);
    const rejects = [];
    const setup = detectIntradaySetup({ snapshots, candles: candles(), now, deferPriceLevels: true, onReject: reason => rejects.push(reason) });
    expect(setup).toBeNull();
    expect(rejects).toContain('PATTERN_FLOW_NOT_CONFIRMED');
  });
});

describe('intraday relative-strength tolerance', () => {
  test('does not automatically veto a valid negative/flat candidate for ordinary market underperformance', () => {
    const result = evaluateIntraday({
      lastPrice: 99, closePrice: 99, yesterday: 100, open: 98, high: 100, low: 97,
      volume: 3000, value: 5000000000, tradeCount: 250,
      realBuyVolume: 800, realSellVolume: 200
    }, {
      setup: {
        confirmed: true, pattern: 'PULLBACK_REVERSAL', entryPrice: 100,
        targetPrice: 106, stopLossPrice: 97,
        confirmation: { reboundPct: 1.5, aggregateRealFlowRatio: 0.5 }
      },
      averageVolume20d: 1000,
      relativeStrengthPct: -4.5
    });
    expect(result.signal).toBe('BUY');
  });

  test('continues to reject extreme relative weakness', () => {
    const result = evaluateIntraday({
      lastPrice: 99, closePrice: 99, yesterday: 100, open: 98, high: 100, low: 97,
      volume: 3000, value: 5000000000, tradeCount: 250,
      realBuyVolume: 800, realSellVolume: 200
    }, {
      setup: {
        confirmed: true, pattern: 'PULLBACK_REVERSAL', entryPrice: 100,
        targetPrice: 106, stopLossPrice: 97,
        confirmation: { reboundPct: 1.5, aggregateRealFlowRatio: 0.5 }
      },
      averageVolume20d: 1000,
      relativeStrengthPct: -6.5
    });
    expect(result.signal).toBe('NONE');
    expect(result.reason).toBe('RELATIVE_STRENGTH_NOT_CONFIRMED');
  });
});
