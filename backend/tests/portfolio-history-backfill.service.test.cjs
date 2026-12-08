'use strict';

const {
  extractPortfolioSymbols,
  getTehranDateOnly,
  isOneYearCovered,
  backfillPortfolioSymbol,
  runPortfolioHistoryBackfill
} = require('../services/portfolio-history-backfill.service.cjs');

function candle(date, close = 100) {
  return { date, open: close - 1, high: close + 2, low: close - 2, close, volume: 1000, value: 100000, count: 10 };
}

function createPrisma({ rows = [], malformedCount = 0 } = {}) {
  const calls = { upserts: [], deletes: [], userFindMany: 0 };
  const prisma = {
    user: {
      findMany: async () => {
        calls.userFindMany += 1;
        return [{ marketSummary: JSON.stringify({ portfolio: {
          items: [{ symbol: 'AAA' }, { symbol: 'aaa' }, { symbol: 'BBB' }],
          soldTrades: [{ symbol: 'CCC' }]
        } }) }];
      }
    },
    marketDaily: {
      findMany: async () => rows,
      count: async () => malformedCount,
      upsert: async args => { calls.upserts.push(args); },
      deleteMany: async args => { calls.deletes.push(args); return { count: malformedCount }; }
    }
  };
  return { prisma, calls };
}

describe('portfolio history backfill service', () => {
  test('extracts unique symbols from active holdings and sold trades', () => {
    const symbols = extractPortfolioSymbols([
      { marketSummary: JSON.stringify({ portfolio: {
        items: [{ symbol: ' aaa ' }, { symbol: 'AAA' }, { symbol: 'BBB' }],
        soldTrades: [{ symbol: 'CCC' }]
      } }) },
      { marketSummary: '{invalid json' }
    ]);
    expect(symbols).toEqual(['AAA', 'BBB', 'CCC']);
  });

  test('uses Tehran calendar date, not the host timezone', () => {
    const date = getTehranDateOnly(new Date('2026-12-07T21:00:00.000Z'));
    expect(date.toISOString()).toBe('2026-12-08T00:00:00.000Z');
  });

  test('requires a one-year date span and recent data for coverage', () => {
    const start = new Date('2025-12-08T00:00:00.000Z');
    const market = new Date('2026-12-08T00:00:00.000Z');
    expect(isOneYearCovered([
      { ...candle('x'), date: new Date('2025-12-06T00:00:00.000Z') },
      { ...candle('x'), date: new Date('2026-12-07T00:00:00.000Z') }
    ], start, market)).toBe(true);
    expect(isOneYearCovered([
      { ...candle('x'), date: new Date('2026-06-01T00:00:00.000Z') }
    ], start, market)).toBe(false);
  });

  test('does not call BRS when one-year history is already complete', async () => {
    const marketDate = new Date('2026-12-08T00:00:00.000Z');
    const startDate = new Date('2025-12-08T00:00:00.000Z');
    const { prisma, calls } = createPrisma({ rows: [
      { ...candle(100), date: new Date(startDate.getTime() + 2 * 86400000) },
      { ...candle(101), date: new Date('2026-12-07T00:00:00.000Z') }
    ] });
    const brsService = { getSymbolHistory: jest.fn() };
    const result = await backfillPortfolioSymbol({ prisma, brsService, symbol: 'AAA', marketDate });
    expect(result.status).toBe('ALREADY_COMPLETE');
    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
    expect(calls.upserts).toHaveLength(0);
  });

  test('converts Jalali dates and persists normalized candles idempotently', async () => {
    const { prisma, calls } = createPrisma();
    const brsService = { getSymbolHistory: jest.fn().mockResolvedValue({
      data: [candle('1405-09-15', 100), candle('1405-09-16', 101), candle('1405-09-17', 102)]
    }) };
    const result = await backfillPortfolioSymbol({
      prisma, brsService, symbol: 'AAA', marketDate: new Date('2026-12-08T00:00:00.000Z')
    });
    expect(brsService.getSymbolHistory).toHaveBeenCalledWith('AAA', 5000);
    expect(calls.upserts).toHaveLength(2);
    expect(calls.upserts[0].create.date.toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(calls.upserts[1].create.date.toISOString()).toBe('2026-12-07T00:00:00.000Z');
    expect(result.status).toBe('PARTIAL');
  });

  test('does not delete legacy Jalali rows when BRS fetch fails', async () => {
    const { prisma, calls } = createPrisma({ malformedCount: 3 });
    const brsService = { getSymbolHistory: jest.fn().mockRejectedValue(new Error('BRS unavailable')) };
    const result = await backfillPortfolioSymbol({
      prisma, brsService, symbol: 'AAA', marketDate: new Date('2026-12-08T00:00:00.000Z')
    });
    expect(result.status).toBe('FAILED');
    expect(calls.deletes).toHaveLength(0);
  });

  test('deletes legacy Jalali-year rows only after valid history was saved', async () => {
    const { prisma, calls } = createPrisma({ malformedCount: 2 });
    const brsService = { getSymbolHistory: jest.fn().mockResolvedValue({ data: [candle('1405-09-15')] }) };
    await backfillPortfolioSymbol({
      prisma, brsService, symbol: 'AAA', marketDate: new Date('2026-12-08T00:00:00.000Z')
    });
    expect(calls.upserts).toHaveLength(1);
    expect(calls.deletes).toHaveLength(1);
    expect(calls.deletes[0].where.date.gte.toISOString()).toBe('1200-01-01T00:00:00.000Z');
  });

  test('runs one unique-symbol bootstrap over all users and reports outcomes', async () => {
    const { prisma } = createPrisma();
    const brsService = { getSymbolHistory: jest.fn().mockResolvedValue({ data: [candle('1405-09-15')] }) };
    const summary = await runPortfolioHistoryBackfill({
      prisma, brsService, now: new Date('2026-12-08T08:00:00.000Z')
    });
    expect(summary.totalSymbols).toBe(3);
    expect(summary.marketDate).toBe('2026-12-08');
    expect(brsService.getSymbolHistory).toHaveBeenCalledTimes(3);
  });
});
