'use strict';

const {
  normalizeAdjustedCandle,
  isAfterTehranMarketClose,
  isOneYearCovered,
  syncPortfolioAdjustedSymbol,
  getPortfolioAdjustedHistory,
  runPortfolioAdjustedHistoryRefresh
} = require('../services/portfolio-adjusted-history.service.cjs');

function candle(date, close = 100) {
  return { date, open: close - 1, high: close + 2, low: close - 2, close };
}

function createPrisma({ rows = [], state = null } = {}) {
  const calls = { upserts: [], stateUpserts: [], stateReads: 0 };
  const syncStates = new Map();
  const prisma = {
    marketDailyAdjusted: {
      findMany: async args => rows.filter(item => {
        const where = args && args.where || {};
        if (where.symbol && item.symbol !== where.symbol) return false;
        const date = new Date(item.date);
        if (where.date?.gte && date < where.date.gte) return false;
        if (where.date?.lt && date >= where.date.lt) return false;
        if (where.date?.lte && date > where.date.lte) return false;
        return true;
      }).sort((a, b) => new Date(a.date) - new Date(b.date)),
      upsert: async args => {
        calls.upserts.push(args);
        const row = args.create;
        const index = rows.findIndex(item => item.symbol === row.symbol && new Date(item.date).getTime() === new Date(row.date).getTime());
        if (index >= 0) rows[index] = { ...rows[index], ...row };
        else rows.push(row);
      }
    },
    marketDailyAdjustedSync: {
      findUnique: async args => { calls.stateReads += 1; return syncStates.get(args?.where?.symbol) || state || null; },
      upsert: async args => {
        calls.stateUpserts.push(args);
        const nextState = { ...(args.create || {}), ...(args.update || {}) };
        syncStates.set(args.where.symbol, nextState);
      }
    }
  };
  return { prisma, calls };
}

describe('portfolio adjusted history service', () => {
  const marketDate = new Date('2026-12-08T00:00:00.000Z');
  const startDate = new Date('2025-12-08T00:00:00.000Z');

  test('normalizes Jalali adjusted candles and validates OHLC', () => {
    const mapped = normalizeAdjustedCandle(candle('1405-09-15'), 'AAA', startDate, marketDate);
    expect(mapped.date.toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(normalizeAdjustedCandle({ ...candle('1405-09-15'), high: 1 }, 'AAA', startDate, marketDate)).toBeNull();
    expect(normalizeAdjustedCandle(candle('1405-09-17'), 'AAA', startDate, marketDate)).toBeNull();
    expect(normalizeAdjustedCandle(candle('1405-09-17'), 'AAA', startDate, marketDate, true).date.toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  test('uses Tehran close time to decide whether the current session is complete', () => {
    expect(isAfterTehranMarketClose(new Date('2026-12-08T14:29:00.000Z'))).toBe(false);
    expect(isAfterTehranMarketClose(new Date('2026-12-08T15:30:00.000Z'))).toBe(true);
  });

  test('requires a one-year date span and recent last candle', () => {
    expect(isOneYearCovered([
      { date: new Date('2025-12-09T00:00:00.000Z') },
      { date: new Date('2026-12-07T00:00:00.000Z') }
    ], startDate, marketDate)).toBe(true);
    expect(isOneYearCovered([{ date: new Date('2026-01-01T00:00:00.000Z') }], startDate, marketDate)).toBe(false);
  });

  test('includes the completed market-date candle when explicitly enabled', async () => {
    const { prisma, calls } = createPrisma();
    const brsService = { getAdjustedDailyCandlestick: jest.fn().mockResolvedValue({ data: [candle('1405-09-17', 123)] }) };
    const result = await syncPortfolioAdjustedSymbol({ prisma, brsService, symbol: 'AAA', marketDate, includeMarketDate: true });
    expect(calls.upserts).toHaveLength(1);
    expect(calls.upserts[0].create.date.toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(result.rows).toHaveLength(1);
  });

  test('does not request BRS when one-year adjusted history exists', async () => {
    const { prisma, calls } = createPrisma({ rows: [
      { symbol: 'AAA', date: new Date('2025-12-09T00:00:00.000Z'), open: 99, high: 102, low: 98, close: 100 },
      { symbol: 'AAA', date: new Date('2026-12-07T00:00:00.000Z'), open: 119, high: 122, low: 118, close: 120 }
    ] });
    const brsService = { getAdjustedDailyCandlestick: jest.fn() };
    const result = await syncPortfolioAdjustedSymbol({ prisma, brsService, symbol: 'AAA', marketDate });
    expect(result.status).toBe('ALREADY_COMPLETE');
    expect(brsService.getAdjustedDailyCandlestick).not.toHaveBeenCalled();
    expect(calls.upserts).toHaveLength(0);
  });

  test('uses strict adjusted endpoint and stores normalized dates separately', async () => {
    const { prisma, calls } = createPrisma();
    const brsService = { getAdjustedDailyCandlestick: jest.fn().mockResolvedValue({
      data: [candle('1405-09-15'), candle('1405-09-16'), candle('1405-09-17')]
    }) };
    const result = await syncPortfolioAdjustedSymbol({ prisma, brsService, symbol: 'AAA', marketDate });
    expect(brsService.getAdjustedDailyCandlestick).toHaveBeenCalledWith('AAA', 5000, { strict: true });
    expect(calls.upserts).toHaveLength(2);
    expect(calls.upserts[0].create.date.toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(result.status).toBe('PARTIAL');
  });

  test('does not retry a partial or failed symbol twice in the same Tehran day', async () => {
    const { prisma } = createPrisma({ state: {
      status: 'PARTIAL',
      lastAttemptMarketDate: marketDate
    } });
    const brsService = { getAdjustedDailyCandlestick: jest.fn() };
    const result = await syncPortfolioAdjustedSymbol({ prisma, brsService, symbol: 'AAA', marketDate });
    expect(result.status).toBe('PARTIAL');
    expect(brsService.getAdjustedDailyCandlestick).not.toHaveBeenCalled();
  });


  test('incremental refresh requests only the active portfolio symbol set and writes only newer candles', async () => {
    const rows = [
      { symbol: 'AAA', date: new Date('2025-12-09T00:00:00.000Z'), open: 99, high: 102, low: 98, close: 100 },
      { symbol: 'AAA', date: new Date('2026-12-07T00:00:00.000Z'), open: 119, high: 122, low: 118, close: 120 }
    ];
    const { prisma, calls } = createPrisma({ rows });
    prisma.user = { findMany: jest.fn().mockResolvedValue([{ marketSummary: JSON.stringify({ portfolio: {
      items: [{ symbol: 'AAA' }, { symbol: 'AAA' }, { symbol: 'BBB' }],
      soldTrades: [{ symbol: 'CCC' }]
    } }) }]) };
    const brsService = { getAdjustedDailyCandlestick: jest.fn().mockResolvedValue({
      data: [
        candle('2026-11-20', 110),
        candle('1405-09-16', 121),
        candle('1405-09-17', 122)
      ]
    }) };
    const result = await runPortfolioAdjustedHistoryRefresh({
      prisma, brsService, now: new Date('2026-12-08T15:30:00.000Z')
    });
    expect(result.totalSymbols).toBe(3);
    expect(brsService.getAdjustedDailyCandlestick).toHaveBeenCalledTimes(3);
    const aaaWrites = calls.upserts.filter(call => call.create.symbol === 'AAA');
    expect(aaaWrites).toHaveLength(2);
    expect(aaaWrites.every(call => call.create.date >= new Date('2026-11-27T00:00:00.000Z'))).toBe(true);
    expect(aaaWrites.some(call => call.create.date.toISOString() === '2026-12-07T00:00:00.000Z')).toBe(true);
    expect(aaaWrites.some(call => call.create.date.toISOString() === '2026-12-08T00:00:00.000Z')).toBe(true);
  });

  test('portfolio reader is DB-only and never triggers BRS when adjusted history is missing', async () => {
    const { prisma } = createPrisma();
    const brsService = { getAdjustedDailyCandlestick: jest.fn() };
    const result = await getPortfolioAdjustedHistory({
      prisma, brsService, symbol: 'AAA', now: new Date('2026-12-08T08:00:00.000Z')
    });
    expect(result).toEqual([]);
    expect(brsService.getAdjustedDailyCandlestick).not.toHaveBeenCalled();
  });

  test('portfolio reader returns stored adjusted closes without a provider request', async () => {
    const { prisma } = createPrisma({ rows: [
      { symbol: 'AAA', date: new Date('2026-12-06T00:00:00.000Z'), open: 99, high: 102, low: 98, close: 100 },
      { symbol: 'AAA', date: new Date('2026-12-07T00:00:00.000Z'), open: 109, high: 112, low: 108, close: 110 }
    ] });
    const brsService = { getAdjustedDailyCandlestick: jest.fn() };
    const result = await getPortfolioAdjustedHistory({
      prisma, brsService, symbol: 'AAA', now: new Date('2026-12-08T08:00:00.000Z')
    });
    expect(result).toEqual([
      { date: '2026-12-06', close: 100 },
      { date: '2026-12-07', close: 110 }
    ]);
    expect(brsService.getAdjustedDailyCandlestick).not.toHaveBeenCalled();
  });
});
