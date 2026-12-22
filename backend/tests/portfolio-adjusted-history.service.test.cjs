'use strict';

const {
  normalizeAdjustedCandle,
  isAfterTehranMarketClose,
  stagePortfolioAdjustedSymbol,
  commitStagedSymbol,
  getPortfolioAdjustedHistory,
  runPortfolioAdjustedHistoryRefresh
} = require('../services/portfolio-adjusted-history.service.cjs');
const centralMarketCache = require('../services/centralMarketCache.service.cjs');

function candle(date, close = 100) {
  return { date, open: close - 1, high: close + 2, low: close - 2, close };
}

function createPrisma({ activeRows = [], states = [] } = {}) {
  const active = activeRows.slice();
  const staged = [];
  const sync = new Map(states.map(item => [item.symbol, { ...item }]));
  const calls = { activeDeletes: [], activeCreates: [], stageCreates: [], stageDeletes: [], stateWrites: [] };

  const prisma = {
    $transaction: async callback => callback(prisma),
    marketDailyAdjusted: {
      aggregate: async args => {
        const rows = active.filter(row => row.symbol === args.where.symbol);
        const dates = rows.map(row => new Date(row.date)).sort((x, y) => x - y);
        return { _count: { _all: rows.length }, _min: { date: dates[0] || null }, _max: { date: dates[dates.length - 1] || null } };
      },
      findMany: async args => active.filter(row => {
        const where = args?.where || {};
        if (where.symbol && row.symbol !== where.symbol) return false;
        const date = new Date(row.date);
        if (where.date?.gte && date < where.date.gte) return false;
        if (where.date?.lt && date >= where.date.lt) return false;
        if (where.date?.lte && date > where.date.lte) return false;
        return true;
      }).sort((a, b) => new Date(a.date) - new Date(b.date)),
      deleteMany: async args => {
        calls.activeDeletes.push(args);
        for (let i = active.length - 1; i >= 0; i--) {
          if (active[i].symbol === args.where.symbol) active.splice(i, 1);
        }
        return { count: 1 };
      },
      createMany: async args => {
        calls.activeCreates.push(args);
        active.push(...args.data);
        return { count: args.data.length };
      }
    },
    marketDailyAdjustedStage: {
      findMany: async args => staged.filter(row =>
        row.symbol === args.where.symbol &&
        new Date(row.runDate).getTime() === new Date(args.where.runDate).getTime()
      ).sort((a, b) => new Date(a.date) - new Date(b.date)),
      deleteMany: async args => {
        calls.stageDeletes.push(args);
        for (let i = staged.length - 1; i >= 0; i--) {
          if (staged[i].symbol === args.where.symbol &&
              new Date(staged[i].runDate).getTime() === new Date(args.where.runDate).getTime()) staged.splice(i, 1);
        }
        return { count: 1 };
      },
      createMany: async args => {
        calls.stageCreates.push(args);
        staged.push(...args.data);
        return { count: args.data.length };
      }
    },
    marketDailyAdjustedSync: {
      findUnique: async args => sync.get(args.where.symbol) || null,
      findMany: async args => Array.from(sync.values()).filter(item => {
        const where = args.where || {};
        if (where.status?.in && !where.status.in.includes(item.status)) return false;
        if (where.status && typeof where.status === 'string' && item.status !== where.status) return false;
        if (where.symbol?.in && !where.symbol.in.includes(item.symbol)) return false;
        if (where.lastAttemptMarketDate?.lt &&
            !(new Date(item.lastAttemptMarketDate) < where.lastAttemptMarketDate.lt)) return false;
        if (where.lastAttemptMarketDate && !where.lastAttemptMarketDate.lt &&
            new Date(item.lastAttemptMarketDate).getTime() !== new Date(where.lastAttemptMarketDate).getTime()) return false;
        return true;
      }).map(item => ({ ...item })),
      upsert: async args => {
        calls.stateWrites.push(args);
        sync.set(args.where.symbol, { ...(args.create || {}), ...(sync.get(args.where.symbol) || {}), ...(args.update || {}) });
      }
    }
  };
  return { prisma, active, staged, sync, calls };
}

describe('full-market adjusted history staging', () => {
  const marketDate = new Date('2026-12-08T00:00:00.000Z');
  const startDate = new Date('2025-12-08T00:00:00.000Z');

  test('normalizes adjusted candles and validates OHLC/date bounds', () => {
    const mapped = normalizeAdjustedCandle(candle('1405-09-15'), 'AAA', startDate, marketDate);
    expect(mapped.date.toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(normalizeAdjustedCandle({ ...candle('1405-09-15'), high: 1 }, 'AAA', startDate, marketDate)).toBeNull();
    expect(normalizeAdjustedCandle(candle('1405-09-17'), 'AAA', startDate, marketDate)).toBeNull();
    expect(normalizeAdjustedCandle(candle('1405-09-17'), 'AAA', startDate, marketDate, true).date.toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  test('uses Tehran close time only to include the current session candle', () => {
    expect(isAfterTehranMarketClose(new Date('2026-12-08T14:29:00.000Z'))).toBe(false);
    expect(isAfterTehranMarketClose(new Date('2026-12-08T15:30:00.000Z'))).toBe(true);
  });

  test('stages the full adjusted response without deleting active history', async () => {
    const old = { symbol: 'AAA', date: new Date('2026-12-05T00:00:00.000Z'), open: 99, high: 102, low: 98, close: 100 };
    const { prisma, active, staged, calls } = createPrisma({ activeRows: [old] });
    const brsService = { getAdjustedDailyCandlestick: jest.fn().mockResolvedValue({
      data: [candle('1405-09-15'), candle('1405-09-16'), candle('1405-09-17')]
    }) };
    const result = await stagePortfolioAdjustedSymbol({
      prisma, brsService, symbol: 'AAA', marketDate, includeMarketDate: true
    });
    expect(brsService.getAdjustedDailyCandlestick).toHaveBeenCalledWith('AAA', 0, { strict: true, cache: false });
    expect(result.status).toBe('STAGED');
    expect(staged).toHaveLength(3);
    expect(active).toEqual([old]);
    expect(calls.activeDeletes).toHaveLength(0);
  });

  test('commits staged rows atomically and replaces only that symbol history', async () => {
    const old = { symbol: 'AAA', date: new Date('2026-12-05T00:00:00.000Z'), open: 99, high: 102, low: 98, close: 100 };
    const { prisma, active, staged, calls } = createPrisma({ activeRows: [old] });
    staged.push(
      { runDate: marketDate, ...candle('2026-12-05', 105), symbol: 'AAA' },
      { runDate: marketDate, ...candle('2026-12-06', 110), symbol: 'AAA' }
    );
    const adjustedCacheKey = 'market:adjusted-history:AAA:120';
    centralMarketCache.set(adjustedCacheKey, [{ close: 100 }]);
    const result = await commitStagedSymbol(prisma, 'AAA', marketDate);
    expect(centralMarketCache.get(adjustedCacheKey)).toBeNull();
    expect(result.status).toBe('COMPLETE');
    expect(active).toHaveLength(1);
    expect(active[0].close).toBe(110);
    expect(calls.activeDeletes).toHaveLength(1);
    expect(staged).toHaveLength(0);
  });

  test('incomplete staged snapshot preserves the previous active history', async () => {
    const oldRows = [
      { symbol: 'AAA', date: new Date('2026-12-05T00:00:00.000Z'), open: 99, high: 102, low: 98, close: 100 },
      { symbol: 'AAA', date: new Date('2026-12-06T00:00:00.000Z'), open: 100, high: 103, low: 99, close: 101 }
    ];
    const { prisma, active, staged, sync, calls } = createPrisma({ activeRows: oldRows });
    staged.push({ runDate: marketDate, ...candle('2026-12-06', 110), symbol: 'AAA' });
    const result = await commitStagedSymbol(prisma, 'AAA', marketDate);
    expect(result.status).toBe('INCOMPLETE');
    expect(result.preservedCandles).toBe(2);
    expect(active).toEqual(oldRows);
    expect(calls.activeDeletes).toHaveLength(0);
    expect(sync.get('AAA').status).toBe('FAILED');
    expect(staged).toHaveLength(0);
  });

  test('failed provider request preserves active history and records only that symbol as failed', async () => {
    const old = { symbol: 'AAA', date: new Date('2026-12-05T00:00:00.000Z'), open: 99, high: 102, low: 98, close: 100 };
    const { prisma, active, sync, calls } = createPrisma({ activeRows: [old] });
    const brsService = { getAdjustedDailyCandlestick: jest.fn().mockRejectedValue(new Error('BRS unavailable')) };
    const result = await stagePortfolioAdjustedSymbol({ prisma, brsService, symbol: 'AAA', marketDate });
    expect(result.status).toBe('FAILED');
    expect(active).toEqual([old]);
    expect(sync.get('AAA').status).toBe('FAILED');
    expect(sync.get('AAA').lastError).toBe('BRS unavailable');
    expect(calls.activeDeletes).toHaveLength(0);
  });

  test('retries prior failed symbols and commits staged successes when the full universe succeeds', async () => {
    const { prisma, staged, sync, calls } = createPrisma({ states: [
      { symbol: 'OLDFAIL', status: 'FAILED', lastAttemptMarketDate: new Date('2026-12-07T00:00:00.000Z') }
    ] });
    const brsService = { getAdjustedDailyCandlestick: jest.fn().mockResolvedValue({
      data: [candle('1405-09-15'), candle('1405-09-16'), candle('1405-09-17')]
    }) };
    const result = await runPortfolioAdjustedHistoryRefresh({
      prisma, brsService, now: new Date('2026-12-08T16:00:00.000Z'),
      symbols: ['AAA', 'BBB']
    });
    expect(brsService.getAdjustedDailyCandlestick).toHaveBeenCalledTimes(3);
    expect(result.allSymbolsReceived).toBe(true);
    expect(result.committed).toBe(3);
    expect(staged).toHaveLength(0);
    expect(sync.get('OLDFAIL').status).toBe('COMPLETE');
    expect(sync.get('OLDFAIL').lastError).toBeNull();
    expect(calls.activeCreates).toHaveLength(3);
  });

  test('portfolio reader is DB-only and returns stored adjusted closes', async () => {
    const { prisma } = createPrisma({ activeRows: [
      { symbol: 'AAA', date: new Date('2026-12-06T00:00:00.000Z'), open: 99, high: 102, low: 98, close: 100 },
      { symbol: 'AAA', date: new Date('2026-12-07T00:00:00.000Z'), open: 109, high: 112, low: 108, close: 110 }
    ] });
    const result = await getPortfolioAdjustedHistory({
      prisma, symbol: 'AAA', now: new Date('2026-12-08T08:00:00.000Z')
    });
    expect(result).toEqual([
      { date: '2026-12-06', close: 100 },
      { date: '2026-12-07', close: 110 }
    ]);
  });
});
