'use strict';

const { detectIntradaySetup } = require('../services/scalping-setup-detectors.service.cjs');
const snapshotHistory = require('../services/scalping-snapshot-history.service.cjs');

function candles() {
  return Array.from({ length: 20 }, (_, index) => ({
    open: 98, high: 101, low: 97, close: 99, volume: 100000 + index
  }));
}

function queueSnapshots({ tradedVolume = [100000, 102500, 105500, 108500], sellVolumes = [10000, 8000, 5000, 1000] } = {}) {
  const prices = [90, 90, 92, 95];
  const buy = [1000, 1300, 1800, 2500];
  const sell = [1000, 1200, 1400, 1500];
  return prices.map((lastPrice, index) => ({
    timestamp: 1000000 + index * 120000,
    lastPrice,
    realBuyVolume: buy[index],
    realSellVolume: sell[index],
    tradedVolume: tradedVolume[index],
    bestSellPrice: index < 3 ? 90 : 95,
    bestSellVolume: sellVolumes[index],
    bestBuyPrice: index < 3 ? 89 : 94,
    bestBuyVolume: 5000 + index * 100
  }));
}

describe('sell queue reversal detection', () => {
  const now = 1360000;
  const market = {
    allowedMin: 90,
    orderBook: { buy: [{ price: 94, volume: 5000 }], sell: [{ price: 95, volume: 1000 }] }
  };

  test('confirms queue depletion supported by traded volume and rising price', () => {
    const setup = detectIntradaySetup({
      snapshots: queueSnapshots(), candles: candles(), market, now, deferPriceLevels: true
    });
    expect(setup).toEqual(expect.objectContaining({
      confirmed: true,
      pattern: 'SELL_QUEUE_REVERSAL'
    }));
    expect(setup.confirmation.depletionIntervals).toBeGreaterThanOrEqual(2);
    expect(setup.confirmation.executionCoverage).toBeGreaterThanOrEqual(0.7);
  });

  test('rejects queue reduction that is not supported by executed volume', () => {
    const reasons = [];
    const snapshots = queueSnapshots({ tradedVolume: [100000, 100100, 100200, 100300] });
    const setup = detectIntradaySetup({
      snapshots, candles: candles(), market, now, deferPriceLevels: true,
      onReject: reason => reasons.push(reason)
    });
    expect(setup).toBeNull();
    expect(reasons).toContain('SELL_QUEUE_CANCEL_ONLY');
  });

  test('fails closed when a current lower-limit queue has no historical order-book evidence', () => {
    const reasons = [];
    const snapshots = queueSnapshots().map(({ tradedVolume, bestSellPrice, bestSellVolume, ...row }) => row);
    const setup = detectIntradaySetup({
      snapshots,
      candles: candles(),
      market: { allowedMin: 90, orderBook: { buy: [{ price: 89, volume: 1000 }], sell: [{ price: 90, volume: 5000 }] } },
      now,
      deferPriceLevels: true,
      onReject: reason => reasons.push(reason)
    });
    expect(setup).toBeNull();
    expect(reasons).toContain('SELL_QUEUE_DATA_UNAVAILABLE');
  });
});

describe('order-book snapshot persistence', () => {
  beforeEach(async () => {
    snapshotHistory.clearSnapshotHistory();
    await snapshotHistory.initializeSnapshotHistory(null, 1730000000000);
  });

  test('retains traded volume and top-of-book levels in fresh snapshot history', async () => {
    const timestamp = 1730000000000;
    await snapshotHistory.recordMarketSnapshot([{
      symbol: 'TEST',
      lastPrice: 90,
      realBuyVolume: 100,
      realSellVolume: 80,
      volume: 1200,
      orderBook: {
        buy: [{ price: 89, volume: 400 }],
        sell: [{ price: 90, volume: 900 }]
      }
    }], timestamp, new Date(timestamp), null);
    const rows = snapshotHistory.getSymbolSnapshots('TEST', { now: timestamp + 1000 });
    expect(rows[0]).toEqual(expect.objectContaining({
      tradedVolume: 1200,
      bestSellPrice: 90,
      bestSellVolume: 900,
      bestBuyPrice: 89,
      bestBuyVolume: 400
    }));
  });
});
