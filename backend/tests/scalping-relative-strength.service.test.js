'use strict';

const {
  calculateIntradayRelativeStrength,
  calculateSwingRelativeStrength,
  loadMarketIndexSnapshots,
  INDEX_HISTORY_QUERY_LIMIT
} = require('../services/scalping-relative-strength.service.cjs');

describe('scalping relative strength', () => {
  test('compares intraday stock return with the market index return', () => {
    const marketDate = new Date('2026-12-06T00:00:00.000Z');
    const snapshots = [
      { marketDate: new Date('2026-12-06T00:00:00.000Z'), capturedAt: new Date('2026-12-06T08:00:00.000Z'), overallIndex: 1030 },
      { marketDate: new Date('2026-12-05T00:00:00.000Z'), capturedAt: new Date('2026-12-05T08:00:00.000Z'), overallIndex: 1000 }
    ];
    const now = Date.UTC(2026, 11, 6, 8, 1, 0);
    const result = calculateIntradayRelativeStrength({ lastPrice: 110, yesterday: 100 }, snapshots, marketDate, now);
    expect(result.stockReturnPct).toBe(10);
    expect(result.marketReturnPct).toBe(3);
    expect(result.relativeStrengthPct).toBe(7);
  });

  test('returns stock, market and relative returns when relative strength is negative', () => {
    const marketDate = new Date('2026-12-06T00:00:00.000Z');
    const snapshots = [
      { marketDate, capturedAt: new Date('2026-12-06T08:01:00.000Z'), overallIndex: 1100 },
      { marketDate: new Date('2026-12-05T00:00:00.000Z'), capturedAt: new Date('2026-12-05T08:00:00.000Z'), overallIndex: 1000 }
    ];
    const now = Date.UTC(2026, 11, 6, 8, 2, 0);
    const result = calculateIntradayRelativeStrength({ lastPrice: 105, yesterday: 100 }, snapshots, marketDate, now);
    expect(result.stockReturnPct).toBe(5);
    expect(result.marketReturnPct).toBe(10);
    expect(result.relativeStrengthPct).toBe(-5);
  });

  test('rejects stale intraday benchmark snapshots', () => {
    const marketDate = new Date('2026-12-06T00:00:00.000Z');
    const snapshots = [
      { marketDate, capturedAt: new Date('2026-12-06T07:00:00.000Z'), overallIndex: 1030 },
      { marketDate: new Date('2026-12-05T00:00:00.000Z'), capturedAt: new Date('2026-12-05T08:00:00.000Z'), overallIndex: 1000 }
    ];
    expect(calculateIntradayRelativeStrength({ lastPrice: 110, yesterday: 100 }, snapshots, marketDate, Date.UTC(2026, 11, 6, 8, 0, 0))).toBeNull();
  });

  test('reports missing current benchmark snapshot separately from missing prior session', () => {
    const marketDate = new Date('2026-12-06T00:00:00.000Z');
    const reasons = [];
    const snapshots = [
      { marketDate: new Date('2026-12-05T00:00:00.000Z'), capturedAt: new Date('2026-12-05T08:00:00.000Z'), overallIndex: 1000 }
    ];
    expect(calculateIntradayRelativeStrength({ lastPrice: 110, yesterday: 100 }, snapshots, marketDate, Date.UTC(2026, 11, 6, 8, 0, 0), reason => reasons.push(reason))).toBeNull();
    expect(reasons).toContain('CURRENT_INDEX_SNAPSHOT_MISSING');
  });

  test('uses the last index snapshot of each completed session for Swing', () => {
    const marketDate = new Date('2026-12-06T00:00:00.000Z');
    const candles = [];
    const snapshots = [];
    for (let i = 1; i <= 21; i += 1) {
      const day = new Date(Date.UTC(2026, 10, i));
      candles.push({ date: day, close: 100 + i });
      snapshots.push(
        { marketDate: day, capturedAt: new Date(day.getTime() + 1000), overallIndex: 1000 + i * 20 - 1 },
        { marketDate: day, capturedAt: new Date(day.getTime() + 2000), overallIndex: 1000 + i * 20 }
      );
    }
    const result = calculateSwingRelativeStrength(candles, snapshots, marketDate, 20);
    expect(result).not.toBeNull();
    expect(result.sessions).toBe(20);
    expect(result.stockReturnPct).toBeGreaterThan(0);
    expect(result.marketReturnPct).toBeGreaterThan(0);
    expect(result.relativeStrengthPct).toBeLessThan(0);
  });

  test('fails closed when 20 aligned completed sessions are unavailable', () => {
    const candles = [{ date: new Date('2026-12-01T00:00:00.000Z'), close: 100 }];
    const snapshots = [{ marketDate: candles[0].date, capturedAt: candles[0].date, overallIndex: 1000 }];
    expect(calculateSwingRelativeStrength(candles, snapshots, new Date('2026-12-06T00:00:00.000Z'))).toBeNull();
  });

  test('loads a bounded index history without requiring a schema change', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = { marketIndexIntradaySnapshot: { findMany } };
    const marketDate = new Date('2026-12-06T00:00:00.000Z');
    await loadMarketIndexSnapshots(prisma, marketDate);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { marketDate: { lte: marketDate } },
      take: INDEX_HISTORY_QUERY_LIMIT
    }));
  });

  test('returns an empty history when the optional index history model is unavailable', async () => {
    await expect(loadMarketIndexSnapshots({}, new Date())).resolves.toEqual([]);
  });
});
