'use strict';

const history = require('../services/scalping-snapshot-history.service.cjs');

function createPrisma(initialRows = []) {
  const rows = initialRows.slice();
  return {
    rows,
    scalpingSnapshotHistory: {
      findMany: jest.fn(async ({ where }) => {
        if (where.capturedAt && where.capturedAt.gte) {
          return rows.filter(row =>
            row.marketDate.getTime() === where.marketDate.getTime() &&
            row.capturedAt >= where.capturedAt.gte &&
            row.capturedAt <= where.capturedAt.lte
          );
        }
        const symbols = new Set(where.symbol?.in || []);
        return rows.filter(row =>
          row.marketDate.getTime() === where.marketDate.getTime() &&
          row.capturedAt.getTime() === where.capturedAt.getTime() &&
          symbols.has(row.symbol)
        ).map(row => ({ symbol: row.symbol }));
      }),
      createMany: jest.fn(async ({ data }) => {
        rows.push(...data);
        return { count: data.length };
      }),
      deleteMany: jest.fn(async () => ({ count: 0 }))
    }
  };
}

describe('persistent scalping snapshot history', () => {
  beforeEach(() => history.clearSnapshotHistory());

  const row = (symbol, lastPrice, realBuyVolume = 120, realSellVolume = 80) => ({
    symbol, lastPrice, realBuyVolume, realSellVolume
  });

  test('stores bounded per-symbol history with cumulative real-money counters', async () => {
    const base = Date.UTC(2026, 11, 9, 7, 0, 0);
    const prisma = createPrisma();
    for (let i = 0; i < 8; i += 1) {
      await history.recordMarketSnapshot(
        [row('فولاد', 100 + i, 120 + i * 20, 80 + i * 10)],
        base + i * 120000,
        new Date(base + i * 120000),
        prisma
      );
    }
    const result = history.getSymbolSnapshots('فولاد', { now: base + 7 * 120000 });
    expect(result).toHaveLength(6);
    expect(result[0].lastPrice).toBe(102);
    expect(result[0].realBuyVolume).toBe(160);
    expect(result[0].realSellVolume).toBe(100);
    expect(result[0]).not.toHaveProperty('realNetRatio');
  });

  test('rejects rows without usable real-flow counters and duplicate timestamps', async () => {
    const now = Date.UTC(2026, 11, 9, 7, 0, 0);
    const prisma = createPrisma();
    const first = await history.recordMarketSnapshot([
      row('فولاد', 100), row('خودرو', 100, null, null), row('', 100)
    ], now, new Date(now), prisma);
    const duplicate = await history.recordMarketSnapshot([row('فولاد', 101)], now, new Date(now), prisma);
    expect(first.recorded).toBe(1);
    expect(first.rejected).toBe(2);
    expect(duplicate.recorded).toBe(0);
    expect(history.getSymbolSnapshots('فولاد', { now })).toHaveLength(1);
  });

  test('clears history on Tehran market-date change', async () => {
    const before = new Date('2026-12-05T07:00:00.000Z');
    const after = new Date('2026-12-06T07:00:00.000Z');
    const prisma = createPrisma();
    await history.recordMarketSnapshot([row('فولاد', 100)], before.getTime(), before, prisma);
    expect(history.getSymbolSnapshots('فولاد', { now: before.getTime() })).toHaveLength(1);
    expect(history.getSymbolSnapshots('فولاد', { now: after.getTime() })).toHaveLength(0);
  });

  test('restores fresh same-day history after process memory is cleared', async () => {
    const now = Date.UTC(2026, 11, 9, 7, 0, 0);
    const marketDate = new Date(Date.UTC(2026, 11, 9));
    const prisma = createPrisma([6, 4, 2, 1].map(minutes => ({
      symbol: 'TEST',
      marketDate,
      capturedAt: new Date(now - minutes * 60000),
      lastPrice: 100,
      realBuyVolume: 1000 + (6 - minutes) * 100,
      realSellVolume: 500 + (6 - minutes) * 20
    })));

    await history.initializeSnapshotHistory(prisma, now);
    expect(history.getSymbolSnapshots('TEST', { now })).toHaveLength(4);

    history.clearSnapshotHistory();
    const status = await history.initializeSnapshotHistory(prisma, now);

    expect(history.getSymbolSnapshots('TEST', { now })).toHaveLength(4);
    expect(status.restoredSnapshotCount).toBe(4);
    expect(status.persistence).toBe('sql-server');
  });

  test('does not restore snapshots older than the twelve-minute window', async () => {
    const now = Date.UTC(2026, 11, 9, 7, 0, 0);
    const marketDate = new Date(Date.UTC(2026, 11, 9));
    const prisma = createPrisma([{
      symbol: 'TEST',
      marketDate,
      capturedAt: new Date(now - 13 * 60000),
      lastPrice: 100,
      realBuyVolume: 120,
      realSellVolume: 80
    }]);

    await history.initializeSnapshotHistory(prisma, now);
    expect(history.getSymbolSnapshots('TEST', { now })).toHaveLength(0);
    expect(history.getSnapshotHistoryStatus(now).totalSnapshots).toBe(0);
  });

  test('exposes SQL persistence and bounded-memory history status', async () => {
    const now = Date.UTC(2026, 11, 9, 7, 0, 0);
    const prisma = createPrisma();
    await history.recordMarketSnapshot([row('فولاد', 100)], now, new Date(now), prisma);
    const status = history.getSnapshotHistoryStatus(now);
    expect(status.symbolsWithHistory).toBe(1);
    expect(status.totalSnapshots).toBe(1);
    expect(status.persistence).toBe('sql-server');
    expect(status.initialized).toBe(true);
    expect(history.getSymbolSnapshots('فولاد', { now })[0]).toEqual({
      timestamp: now, lastPrice: 100, realBuyVolume: 120, realSellVolume: 80
    });
  });
});
