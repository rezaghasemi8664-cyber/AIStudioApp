'use strict';

const {
  initializeSnapshotHistory,
  recordMarketSnapshot,
  getSymbolSnapshots,
  getSnapshotHistoryStatus,
  clearSnapshotHistory
} = require('./scalping-snapshot-history.service.cjs');

describe('persistent scalping snapshot history', () => {
  let rows;
  let prisma;
  const now = Date.UTC(2026, 11, 9, 7, 0, 0);
  const marketDate = new Date(Date.UTC(2026, 11, 9));

  beforeEach(() => {
    clearSnapshotHistory();
    rows = [6, 4, 2, 1].map(minutes => ({
      symbol: 'TEST',
      marketDate,
      capturedAt: new Date(now - minutes * 60 * 1000),
      lastPrice: 100,
      realBuyVolume: 1000 + (6 - minutes) * 100,
      realSellVolume: 500 + (6 - minutes) * 20
    }));
    prisma = {
      scalpingSnapshotHistory: {
        findMany: jest.fn(async ({ where }) => rows.filter(row =>
          row.marketDate.getTime() === where.marketDate.getTime() &&
          row.capturedAt >= where.capturedAt.gte &&
          row.capturedAt <= where.capturedAt.lte
        )),
        createMany: jest.fn(async ({ data }) => {
          rows.push(...data);
          return { count: data.length };
        }),
        deleteMany: jest.fn(async () => ({ count: 0 }))
      }
    };
  });

  afterEach(() => clearSnapshotHistory());

  test('restores recent same-day snapshots after process memory is cleared', async () => {
    await initializeSnapshotHistory(prisma, now);
    expect(getSymbolSnapshots('TEST', { now })).toHaveLength(4);

    clearSnapshotHistory();
    const status = await initializeSnapshotHistory(prisma, now);

    expect(getSymbolSnapshots('TEST', { now })).toHaveLength(4);
    expect(status.restoredSnapshotCount).toBe(4);
    expect(status.persistence).toBe('sql-server');
  });

  test('persists a new snapshot before exposing it in memory', async () => {
    await initializeSnapshotHistory(prisma, now);
    const result = await recordMarketSnapshot(
      [{ symbol: 'TEST', lastPrice: 101, realBuyVolume: 1600, realSellVolume: 620 }],
      now + 60 * 1000,
      new Date(now + 60 * 1000),
      prisma
    );

    expect(prisma.scalpingSnapshotHistory.createMany).toHaveBeenCalledTimes(1);
    expect(result.recorded).toBe(1);
    expect(getSymbolSnapshots('TEST', { now: now + 60 * 1000 })).toHaveLength(5);
  });

  test('does not restore snapshots older than the twelve-minute window', async () => {
    rows = rows.map(row => ({ ...row, capturedAt: new Date(now - 13 * 60 * 1000) }));
    await initializeSnapshotHistory(prisma, now);

    expect(getSymbolSnapshots('TEST', { now })).toHaveLength(0);
    expect(getSnapshotHistoryStatus(now).totalSnapshots).toBe(0);
  });
});
