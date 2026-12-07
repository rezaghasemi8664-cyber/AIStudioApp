'use strict';

const {
  ensureMarketDailyHistory,
  parseMarketHistoryDate,
  isValidDailyCandle,
  isUsableMarketSymbol
} = require('../services/market-daily-history.service.cjs');

function candle(date, price = 100) {
  return { date, open: price, high: price + 2, low: price - 2, close: price + 1, volume: 1000, value: 100000, count: 20 };
}

describe('market daily history backfill', () => {
  test('parses only valid Gregorian ISO dates', () => {
    expect(parseMarketHistoryDate('2026-10-11')).toEqual(new Date('2026-10-11T00:00:00.000Z'));
    expect(parseMarketHistoryDate('2026-02-30')).toBeNull();
    expect(parseMarketHistoryDate('1405/07/19')).toBeNull();
  });

  test('rejects invalid OHLC candles', () => {
    expect(isValidDailyCandle(candle('2026-10-10'))).toBe(true);
    expect(isValidDailyCandle({ ...candle('2026-10-10'), high: 50 })).toBe(false);
  });

  test('backfills valid historical candles but never overwrites today or future dates', async () => {
    const stored = [candle('2026-10-12')].map(x => ({ ...x, date: new Date('2026-10-12T00:00:00.000Z') }));
    const upsert = jest.fn(async ({ where, create, update }) => {
      const existing = stored.find(x => x.date.getTime() === where.symbol_date.date.getTime());
      if (existing) Object.assign(existing, update);
      else stored.push({ ...create });
    });
    const prisma = {
      marketDaily: {
        findMany: jest.fn(async ({ take, where }) => stored.filter(row => !where?.date?.lt || row.date < where.date.lt).slice().sort((a, b) => b.date - a.date).slice(0, take)),
        upsert
      }
    };
    const brsService = {
      getSymbolHistory: jest.fn(async () => ({
        data: [
          candle('2026-10-11'),
          candle('2026-10-10'),
          candle('2026-10-12'),
          candle('2026-10-13'),
          { ...candle('2026-10-09'), high: 1 }
        ]
      }))
    };

    const rows = await ensureMarketDailyHistory({
      prisma,
      brsService,
      symbol: 'فزر',
      marketDate: new Date('2026-10-12T00:00:00.000Z')
    });

    expect(brsService.getSymbolHistory).toHaveBeenCalledWith('فزر', 60);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(stored.map(x => x.date.toISOString().slice(0, 10)).sort()).toEqual([
      '2026-10-10', '2026-10-11', '2026-10-12'
    ]);
    expect(rows).toHaveLength(2);
  });

  test('does not call BRS when shared DB already has enough valid candles', async () => {
    const stored = Array.from({ length: 50 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 8, 1 + index));
      return { ...candle(date.toISOString().slice(0, 10)), date };
    });
    const brsService = { getSymbolHistory: jest.fn() };
    const prisma = { marketDaily: { findMany: jest.fn(async () => stored), upsert: jest.fn() } };

    await ensureMarketDailyHistory({
      prisma,
      brsService,
      symbol: 'فولاد',
      marketDate: new Date('2026-10-21T00:00:00.000Z')
    });

    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
    expect(prisma.marketDaily.upsert).not.toHaveBeenCalled();
  });
  test('keeps database history and reports a per-symbol BRS failure instead of aborting', async () => {
    const stored = Array.from({ length: 20 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 8, 1 + index));
      return { ...candle(date.toISOString().slice(0, 10)), date };
    });
    const onHistoryError = jest.fn();
    const brsService = { getSymbolHistory: jest.fn(async () => { throw new Error('BRS HTTP 400'); }) };
    const prisma = { marketDaily: { findMany: jest.fn(async () => stored), upsert: jest.fn() } };
    const rows = await ensureMarketDailyHistory({
      prisma, brsService, symbol: 'فزر', marketDate: new Date('2026-10-21T00:00:00.000Z'), onHistoryError
    });
    expect(rows).toHaveLength(20);
    expect(onHistoryError).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'فزر', stage: 'brs-fetch', error: expect.any(Error)
    }));
    expect(prisma.marketDaily.upsert).not.toHaveBeenCalled();
  });

  test('rejects corrupted symbols before querying the database or BRS', async () => {
    expect(isUsableMarketSymbol('فولاد')).toBe(true);
    expect(isUsableMarketSymbol('کگ��')).toBe(false);
    const onHistoryError = jest.fn();
    const brsService = { getSymbolHistory: jest.fn() };
    const prisma = { marketDaily: { findMany: jest.fn(), upsert: jest.fn() } };
    const rows = await ensureMarketDailyHistory({
      prisma, brsService, symbol: 'کگ��', marketDate: new Date('2026-10-21T00:00:00.000Z'), onHistoryError
    });
    expect(rows).toEqual([]);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
    expect(onHistoryError).toHaveBeenCalledWith(expect.objectContaining({ stage: 'invalid-symbol' }));
  });

});
