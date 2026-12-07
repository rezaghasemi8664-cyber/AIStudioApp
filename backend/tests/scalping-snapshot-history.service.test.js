'use strict';

const history = require('../services/scalping-snapshot-history.service.cjs');

describe('scalping snapshot history', () => {
  beforeEach(() => history.clearSnapshotHistory());

  const row = (symbol, lastPrice, realBuyVolume = 120, realSellVolume = 80) => ({
    symbol, lastPrice, realBuyVolume, realSellVolume
  });

  test('stores bounded per-symbol history with cumulative real-money counters', () => {
    const base = Date.now();
    for (let i = 0; i < 8; i += 1) {
      history.recordMarketSnapshot([row('فولاد', 100 + i, 120 + i * 20, 80 + i * 10)],
        base + i * 120000, new Date(base + i * 120000));
    }
    const result = history.getSymbolSnapshots('فولاد', { now: base + 7 * 120000 });
    expect(result).toHaveLength(6);
    expect(result[0].lastPrice).toBe(102);
    expect(result[0].realBuyVolume).toBe(160);
    expect(result[0].realSellVolume).toBe(100);
    expect(result[0]).not.toHaveProperty('realNetRatio');
  });

  test('rejects rows without usable real-flow counters and duplicate timestamps', () => {
    const now = Date.now();
    const first = history.recordMarketSnapshot([
      row('فولاد', 100), row('خودرو', 100, null, null), row('', 100)
    ], now, new Date(now));
    const duplicate = history.recordMarketSnapshot([row('فولاد', 101)], now, new Date(now));
    expect(first.recorded).toBe(1);
    expect(first.rejected).toBe(2);
    expect(duplicate.recorded).toBe(0);
    expect(history.getSymbolSnapshots('فولاد', { now })).toHaveLength(1);
  });

  test('clears history on Tehran market-date change', () => {
    const before = new Date('2026-12-05T07:00:00.000Z');
    const after = new Date('2026-12-06T07:00:00.000Z');
    history.recordMarketSnapshot([row('فولاد', 100)], before.getTime(), before);
    expect(history.getSymbolSnapshots('فولاد', { now: before.getTime() })).toHaveLength(1);
    expect(history.getSymbolSnapshots('فولاد', { now: after.getTime() })).toHaveLength(0);
  });

  test('exposes bounded-memory history without storing full market rows', () => {
    const now = Date.now();
    history.recordMarketSnapshot([row('فولاد', 100)], now, new Date(now));
    const status = history.getSnapshotHistoryStatus(now);
    expect(status.symbolsWithHistory).toBe(1);
    expect(status.totalSnapshots).toBe(1);
    expect(status.persistence).toBe('process-memory');
    expect(history.getSymbolSnapshots('فولاد', { now })[0]).toEqual({
      timestamp: now, lastPrice: 100, realBuyVolume: 120, realSellVolume: 80
    });
  });
});
