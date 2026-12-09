'use strict';

const {
  normalizeMarketDate,
  CACHE_HISTORY_CANDLES,
  mapWithConcurrency,
  buildAndPublishTechnicalCache,
  getActiveTechnicalSnapshots,
  getActiveTechnicalSnapshotsForProfile,
  getSnapshotForProfile
} = require('../services/central-technical-cache.service.cjs');
const { parseMarketHistoryDate } = require('../services/market-daily-history.service.cjs');
const { createTechnicalHistorySignature } = require('../services/technical-history-signature.service.cjs');

describe('central technical cache helpers', () => {
  test('creates a stable signature across Date and numeric/BigInt storage representations', () => {
    const date = new Date('2026-12-08T00:00:00.000Z');
    const fromCache = createTechnicalHistorySignature([{
      date, open: 100, high: 110, low: 90, close: 105, volume: BigInt(123456)
    }]);
    const fromProvider = createTechnicalHistorySignature([{
      date: '2026-12-08', open: 100, high: 110, low: 90, close: 105, volume: 123456
    }]);
    expect(fromCache).toBe(fromProvider);
    expect(createTechnicalHistorySignature([{
      date: '2026-12-08', open: 100, high: 110, low: 90, close: 106, volume: 123456
    }])).not.toBe(fromProvider);
  });

  test('rejects candles without a canonical date or numeric OHLCV', () => {
    expect(createTechnicalHistorySignature([{ open: 1, high: 2, low: 1, close: 2, volume: 3 }])).toBeNull();
  });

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

  test('uses a 120-candle cache history depth', () => {
    expect(CACHE_HISTORY_CANDLES).toBe(120);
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
    const cachedPayload = JSON.parse(calls.createMany.flat().find(row => row.symbol === 'AAA').payloadJson);
    expect(cachedPayload.valuableHistoryCandles).toHaveLength(40);
    expect(new Date(cachedPayload.valuableHistoryCandles[0].date).getTime())
      .toBeGreaterThan(new Date(cachedPayload.valuableHistoryCandles[39].date).getTime());
  });


  test('stores the latest 60 raw candles in descending order for shared strategy engines', async () => {
    const { prisma, calls } = createPrismaMock({
      AAA: candles(65, marketDate)
    }, [{ symbol: 'AAA', volume: BigInt(0) }]);
    await buildAndPublishTechnicalCache({ prisma, brsService, marketDate, concurrency: 1 });
    const payload = JSON.parse(calls.createMany.flat()[0].payloadJson);
    expect(payload.scalpingHistoryCandles).toHaveLength(60);
    expect(new Date(payload.scalpingHistoryCandles[0].date).getTime())
      .toBeGreaterThan(new Date(payload.scalpingHistoryCandles[59].date).getTime());
  });

  test('requests 120 candles from BRS when stored history is incomplete', async () => {
    const { prisma } = createPrismaMock({ AAA: candles(119, marketDate) }, [
      { symbol: 'AAA', volume: BigInt(0) }
    ]);
    const historyBRS = { getSymbolHistory: jest.fn().mockResolvedValue({ data: [] }) };
    await buildAndPublishTechnicalCache({ prisma, brsService: historyBRS, marketDate, concurrency: 1 });
    expect(historyBRS.getSymbolHistory).toHaveBeenCalledWith('AAA', 120);
    expect(prisma.marketDaily.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 120 }));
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


describe('getActiveTechnicalSnapshots', () => {
  test('loads the active version once and fetches requested symbols in one query', async () => {
    const version = {
      id: 91,
      marketDate: new Date('2026-12-08T00:00:00.000Z'),
      expectedSymbols: 2,
      processedSymbols: 2,
      limitedHistorySymbols: 0,
      insufficientHistorySymbols: 0,
      publishedAt: new Date('2026-12-08T16:00:00.000Z'),
      source: 'MarketDaily+BRS'
    };
    const findFirst = jest.fn().mockResolvedValue(version);
    const findMany = jest.fn().mockResolvedValue([
      {
        symbol: 'AAA',
        candleCount: 60,
        payloadJson: JSON.stringify({ success: true, indicators: { rsi: 55 } }),
        calculatedAt: new Date('2026-12-08T16:01:00.000Z')
      },
      {
        symbol: 'BBB',
        candleCount: 12,
        payloadJson: '{invalid-json',
        calculatedAt: new Date('2026-12-08T16:01:00.000Z')
      }
    ]);
    const result = await getActiveTechnicalSnapshots({
      marketTechnicalCacheVersion: { findFirst },
      marketTechnicalCacheSymbol: { findMany }
    }, ['AAA', 'BBB', 'AAA', '', null]);

    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { versionId: 91, symbol: { in: ['AAA', 'BBB'] } }
    }));
    expect(result.version).toEqual(version);
    expect(result.snapshots.AAA.analysis.indicators.rsi).toBe(55);
    expect(result.snapshots.BBB).toBeUndefined();
    expect(result.missingSymbols).toEqual(['BBB']);
  });

  test('chunks large symbol lists below SQL Server parameter limits while reading one active version', async () => {
    const symbols = Array.from({ length: 2105 }, (_, index) => `SYM${index}`);
    const findMany = jest.fn().mockResolvedValue([]);
    const result = await getActiveTechnicalSnapshots({
      marketTechnicalCacheVersion: { findFirst: jest.fn().mockResolvedValue({ id: 92 }) },
      marketTechnicalCacheSymbol: { findMany }
    }, symbols);

    expect(findMany).toHaveBeenCalledTimes(3);
    expect(findMany.mock.calls.map(call => call[0].where.symbol.in.length)).toEqual([1000, 1000, 105]);
    expect(result.missingSymbols).toHaveLength(2105);
  });

  test('returns all requested symbols as missing when no active version exists', async () => {
    const findMany = jest.fn();
    const result = await getActiveTechnicalSnapshots({
      marketTechnicalCacheVersion: { findFirst: jest.fn().mockResolvedValue(null) },
      marketTechnicalCacheSymbol: { findMany }
    }, ['AAA', 'BBB']);
    expect(result).toEqual({ version: null, snapshots: {}, missingSymbols: ['AAA', 'BBB'] });
    expect(findMany).not.toHaveBeenCalled();
  });

  test('returns an empty result without querying the database for an empty symbol list', async () => {
    const findFirst = jest.fn();
    const result = await getActiveTechnicalSnapshots({
      marketTechnicalCacheVersion: { findFirst },
      marketTechnicalCacheSymbol: { findMany: jest.fn() }
    }, [' ', null]);
    expect(result).toEqual({ version: null, snapshots: {}, missingSymbols: [] });
    expect(findFirst).not.toHaveBeenCalled();
  });
});


describe('central technical cache consumer profiles', () => {
  const validSnapshot = {
    symbol: 'AAA',
    candleCount: 60,
    analysis: {
      success: true,
      version: '1.1.1',
      indicators: { rsi: 55 },
      historyQuality: {
        status: 'READY',
        validCandleCount: 60,
        currentSessionCandleStatus: 'AVAILABLE',
        historyProviderStatus: 'OK'
      }
    }
  };

  test('accepts only a full-quality snapshot matching the requested engine and history contract', () => {
    expect(getSnapshotForProfile(validSnapshot, {
      engineVersion: '1.1.1',
      minimumCandles: 50
    })).toEqual(validSnapshot.analysis);
    expect(getSnapshotForProfile(validSnapshot, {
      engineVersion: '1.0.0',
      minimumCandles: 50
    })).toBeNull();
    expect(getSnapshotForProfile(validSnapshot, {
      engineVersion: '1.1.1',
      minimumCandles: 120
    })).toBeNull();
  });

  test('rejects limited, missing-current-session, unavailable-provider and inconsistent payloads', () => {
    const variants = [
      { ...validSnapshot, analysis: { ...validSnapshot.analysis, historyQuality: { ...validSnapshot.analysis.historyQuality, status: 'LIMITED_HISTORY' } } },
      { ...validSnapshot, analysis: { ...validSnapshot.analysis, historyQuality: { ...validSnapshot.analysis.historyQuality, currentSessionCandleStatus: 'MISSING' } } },
      { ...validSnapshot, analysis: { ...validSnapshot.analysis, historyQuality: { ...validSnapshot.analysis.historyQuality, historyProviderStatus: 'SYMBOL_UNAVAILABLE' } } },
      { ...validSnapshot, candleCount: 59 }
    ];
    for (const snapshot of variants) {
      expect(getSnapshotForProfile(snapshot, { engineVersion: '1.1.1', minimumCandles: 50 })).toBeNull();
    }
  });

  test('profile reader treats mismatched or incomplete cache rows as misses', async () => {
    const prisma = {
      marketTechnicalCacheVersion: {
        findFirst: jest.fn().mockResolvedValue({ id: 9, status: 'ACTIVE' })
      },
      marketTechnicalCacheSymbol: {
        findMany: jest.fn().mockResolvedValue([
          {
            symbol: 'AAA',
            candleCount: 60,
            payloadJson: JSON.stringify(validSnapshot.analysis),
            calculatedAt: new Date('2026-12-08T16:00:00.000Z')
          },
          {
            symbol: 'BBB',
            candleCount: 12,
            payloadJson: JSON.stringify({
              success: true,
              version: '1.1.1',
              historyQuality: { status: 'LIMITED_HISTORY', validCandleCount: 12 }
            }),
            calculatedAt: new Date('2026-12-08T16:00:00.000Z')
          }
        ])
      }
    };
    const result = await getActiveTechnicalSnapshotsForProfile(prisma, ['AAA', 'BBB'], {
      engineVersion: '1.1.1',
      minimumCandles: 50
    });
    expect(Object.keys(result.snapshots)).toEqual(['AAA']);
    expect(result.missingSymbols).toEqual(['BBB']);
  });
});
