'use strict';

const {
  normalizeMarketDate,
  mapWithConcurrency,
  buildAndPublishTechnicalCache
} = require('../services/central-technical-cache.service.cjs');
const { parseMarketHistoryDate } = require('../services/market-daily-history.service.cjs');

describe('central technical cache helpers', () => {
  test('converts Jalali BRS history dates to Gregorian MarketDaily dates', () => {
    expect(parseMarketHistoryDate('1405-09-15').toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(parseMarketHistoryDate('1405-09-17').toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(parseMarketHistoryDate('1403-12-30').toISOString()).toBe('2025-03-20T00:00:00.000Z');
  });

  test('preserves Gregorian history dates and rejects invalid calendar dates', () => {
    expect(parseMarketHistoryDate('2026-12-08').toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(parseMarketHistoryDate('1405-12-30')).toBeNull();
    expect(parseMarketHistoryDate('2026-02-31')).toBeNull();
  });

  test('normalizes Tehran market date keys as UTC date-only values', () => {
    expect(normalizeMarketDate('2026-12-08').toISOString()).toBe('2026-12-08T00:00:00.000Z');
    expect(() => normalizeMarketDate('2026-02-31')).toThrow('not a valid calendar date');
  });

  test('respects the configured concurrency ceiling', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async value => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise(resolve => setImmediate(resolve));
      running -= 1;
      return value * 2;
    });
    expect(peak).toBeLessThanOrEqual(2);
    expect(result.every(item => item.ok)).toBe(true);
    expect(result.map(item => item.value)).toEqual([2, 4, 6, 8, 10, 12]);
  });
});

function candles(count, marketDate) {
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(marketDate.getTime());
    date.setUTCDate(date.getUTCDate() - (count - index));
    const close = 100 + index;
    return {
      date,
      open: close - 1,
      high: close + 2,
      low: close - 2,
      close,
      volume: BigInt(1000 + index),
      value: BigInt(100000 + index),
      trades: 10
    };
  });
}

function createPrismaMock(historyBySymbol, symbolRows = [
  { symbol: 'AAA', volume: BigInt(0) },
  { symbol: 'BBB', volume: BigInt(0) }
]) {
  const calls = { versionUpdates: [], createMany: [], transactions: 0 };
  const prisma = {
    marketSymbolCurrent: {
      findMany: jest.fn().mockResolvedValue(symbolRows)
    },
    marketDaily: {
      findMany: jest.fn(async args => historyBySymbol[args.where.symbol] || []),
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(async args => {
        const symbol = args.where.symbol_date.symbol;
        const date = args.create.date.getTime();
        const rows = historyBySymbol[symbol] || [];
        const index = rows.findIndex(row => new Date(row.date).getTime() === date);
        if (index >= 0) rows[index] = { ...rows[index], ...args.update };
        else rows.push(args.create);
        historyBySymbol[symbol] = rows;
        return { count: 1 };
      })
    },
    marketTechnicalCacheVersion: {
      create: jest.fn().mockResolvedValue({ id: 77 }),
      update: jest.fn(async args => { calls.versionUpdates.push(args.data); return args; }),
      updateMany: jest.fn()
    },
    marketTechnicalCacheSymbol: {
      createMany: jest.fn(async args => { calls.createMany.push(args.data); return { count: args.data.length }; })
    },
    $transaction: jest.fn(async callback => {
      calls.transactions += 1;
      return callback({
        marketTechnicalCacheVersion: {
          updateMany: jest.fn(),
          update: jest.fn()
        }
      });
    })
  };
  return { prisma, calls };
}

describe('buildAndPublishTechnicalCache', () => {
  const marketDate = new Date('2026-12-08T00:00:00.000Z');
  const brsService = { getSymbolHistory: jest.fn().mockResolvedValue({ data: [] }) };

  test('publishes full-quality symbols after processing all 50+ candles', async () => {
    const { prisma, calls } = createPrismaMock({
      AAA: candles(50, marketDate),
      BBB: candles(50, marketDate)
    });
    const result = await buildAndPublishTechnicalCache({ prisma, brsService, marketDate, concurrency: 2 });
    expect(result.published).toBe(true);
    expect(result.processedSymbols).toBe(2);
    expect(result.failedSymbols).toBe(0);
    expect(calls.transactions).toBe(1);
    expect(calls.versionUpdates.some(update => update.status === 'READY')).toBe(true);
    expect(calls.createMany.flat().length).toBe(2);
  });


  test('uses the verified ALL SYMBOLS snapshot to complete the current-session candle', async () => {
    const currentSymbol = {
      symbol: 'AAA',
      volume: BigInt(5000),
      dataJson: JSON.stringify({
        open: 148,
        high: 152,
        low: 146,
        closePrice: 150,
        volume: 5000,
        value: 750000,
        tradeCount: 25
      })
    };
    const { prisma, calls } = createPrismaMock({
      AAA: candles(49, marketDate)
    }, [currentSymbol]);
    const noHistoryBRS = { getSymbolHistory: jest.fn().mockResolvedValue({ data: [] }) };
    const result = await buildAndPublishTechnicalCache({ prisma, brsService: noHistoryBRS, marketDate, concurrency: 1 });
    expect(result.published).toBe(true);
    expect(result.processedSymbols).toBe(1);
    expect(result.limitedHistorySymbols).toBe(0);
    expect(result.insufficientHistorySymbols).toBe(0);
    expect(noHistoryBRS.getSymbolHistory).not.toHaveBeenCalled();
    expect(prisma.marketDaily.upsert).toHaveBeenCalledTimes(1);
    expect(calls.createMany.flat()[0].candleCount).toBe(50);
  });

  test('publishes limited and insufficient history with explicit quality statuses', async () => {
    const { prisma, calls } = createPrismaMock({
      AAA: candles(12, marketDate),
      BBB: candles(1, marketDate)
    });
    const result = await buildAndPublishTechnicalCache({ prisma, brsService, marketDate, concurrency: 2 });
    expect(result.published).toBe(true);
    expect(result.processedSymbols).toBe(2);
    expect(result.failedSymbols).toBe(0);
    expect(result.limitedHistorySymbols).toBe(1);
    expect(result.insufficientHistorySymbols).toBe(1);
    expect(calls.transactions).toBe(1);
    const cached = calls.createMany.flat();
    expect(JSON.parse(cached.find(row => row.symbol === 'AAA').payloadJson).historyQuality.status).toBe('LIMITED_HISTORY');
    expect(JSON.parse(cached.find(row => row.symbol === 'BBB').payloadJson).historyQuality.status).toBe('INSUFFICIENT_HISTORY');
    expect(calls.versionUpdates.some(update =>
      update.status === 'READY' && update.limitedHistorySymbols === 1 && update.insufficientHistorySymbols === 1
    )).toBe(true);
  });

  test('publishes validated historical candles when the current-session candle is unavailable', async () => {
    const currentSymbol = {
      symbol: 'AAA',
      volume: BigInt(5000),
      dataJson: JSON.stringify({ volume: 5000 })
    };
    const { prisma, calls } = createPrismaMock({
      AAA: candles(50, marketDate)
    }, [currentSymbol]);
    const noCurrentCandleBRS = {
      getSymbolHistory: jest.fn().mockResolvedValue({ data: [] })
    };
    const result = await buildAndPublishTechnicalCache({
      prisma,
      brsService: noCurrentCandleBRS,
      marketDate,
      concurrency: 1
    });
    expect(result.published).toBe(true);
    expect(result.failedSymbols).toBe(0);
    expect(result.limitedHistorySymbols).toBe(1);
    const cached = calls.createMany.flat()[0];
    const quality = JSON.parse(cached.payloadJson).historyQuality;
    expect(quality.currentSessionCandleStatus).toBe('MISSING');
    expect(quality.status).toBe('LIMITED_HISTORY');
  });

  test('uses validated MarketDaily history when BRS reports an unavailable symbol', async () => {
    const currentSymbol = {
      symbol: 'AAA',
      volume: BigInt(5000),
      dataJson: JSON.stringify({ volume: 5000 })
    };
    const { prisma, calls } = createPrismaMock({
      AAA: candles(49, marketDate)
    }, [currentSymbol]);
    const unavailableSymbolBRS = {
      getSymbolHistory: jest.fn().mockRejectedValue(new Error(
        'BRS HTTP 400: {"status":"invalid_param","message_error":"incorrect or no data is available"}'
      ))
    };
    const result = await buildAndPublishTechnicalCache({
      prisma,
      brsService: unavailableSymbolBRS,
      marketDate,
      concurrency: 1
    });
    expect(result.published).toBe(true);
    expect(result.failedSymbols).toBe(0);
    expect(result.limitedHistorySymbols).toBe(1);
    const quality = JSON.parse(calls.createMany.flat()[0].payloadJson).historyQuality;
    expect(quality.historyProviderStatus).toBe('SYMBOL_UNAVAILABLE');
    expect(quality.currentSessionCandleStatus).toBe('MISSING');
  });

  test('does not replace the active cache when BRS history retrieval fails', async () => {
    const { prisma, calls } = createPrismaMock({
      AAA: candles(50, marketDate),
      BBB: candles(49, marketDate)
    });
    const failingBRS = { getSymbolHistory: jest.fn().mockRejectedValue(new Error('BRS unavailable')) };
    const result = await buildAndPublishTechnicalCache({ prisma, brsService: failingBRS, marketDate, concurrency: 2 });
    expect(result.published).toBe(false);
    expect(result.processedSymbols).toBe(1);
    expect(result.failedSymbols).toBe(1);
    expect(calls.transactions).toBe(0);
    expect(calls.versionUpdates.some(update => update.status === 'FAILED')).toBe(true);
  });
});
