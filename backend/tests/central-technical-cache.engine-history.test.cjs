'use strict';

const {
  getEngineTechnicalHistory
} = require('../services/central-technical-cache.service.cjs');

function candle(date, index) {
  const close = 100 + index * 0.1 + Math.sin(index / 4);
  return {
    date: new Date(date).toISOString(),
    open: close - 0.2,
    high: close + 1,
    low: close - 1,
    close,
    volume: 1000 + index
  };
}

function makePrisma({ cachedCandles = [], storedCandles = [], cacheRowExists = true } = {}) {
  const version = { id: 7, marketDate: new Date('2026-12-08T00:00:00.000Z') };
  const dbRows = storedCandles.map(row => ({ ...row }));
  const cacheWrites = [];
  const prisma = {
    marketTechnicalCacheVersion: {
      findFirst: jest.fn().mockResolvedValue(version)
    },
    marketTechnicalCacheSymbol: {
      findMany: jest.fn().mockResolvedValue(cacheRowExists ? [{
        symbol: 'AAA', candleCount: cachedCandles.length,
        calculatedAt: new Date(), payloadJson: JSON.stringify({
          analysisHistoryCandles: cachedCandles.slice(0, 120),
          scalpingHistoryCandles: cachedCandles,
          valuableHistoryCandles: cachedCandles.slice(0, 40),
          historyQuality: { status: 'LIMITED_HISTORY' }
        })
      }] : []),
      findUnique: jest.fn().mockResolvedValue(cacheRowExists ? {
        id: 11, candleCount: cachedCandles.length,
        payloadJson: JSON.stringify({
          scalpingHistoryCandles: cachedCandles,
          valuableHistoryCandles: cachedCandles.slice(0, 40),
          historyQuality: { status: 'LIMITED_HISTORY' }
        })
      } : null),
      upsert: jest.fn(async args => { cacheWrites.push(args); return {}; })
    },
    marketSymbolCurrent: {
      findUnique: jest.fn().mockResolvedValue({ symbol: 'AAA', volume: BigInt(0), dataJson: null })
    },
    marketDaily: {
      findMany: jest.fn(async () => dbRows.slice().sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 120)),
      upsert: jest.fn(async args => {
        const row = args.create;
        const index = dbRows.findIndex(item => item.date.getTime() === row.date.getTime());
        if (index >= 0) dbRows[index] = row;
        else dbRows.push(row);
        return row;
      })
    }
  };
  return { prisma, dbRows, cacheWrites, version };
}

describe('central technical cache engine history', () => {
  test('serves a complete technical-cache history without reading MarketDaily or BRS', async () => {
    const cached = Array.from({ length: 60 }, (_, index) =>
      candle(Date.UTC(2026, 11, 8 - index), 60 - index));
    const { prisma } = makePrisma({ cachedCandles: cached });
    const brsService = { getSymbolHistory: jest.fn() };
    const onCacheHit = jest.fn();

    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'AAA',
      marketDate: new Date('2026-12-09T00:00:00.000Z'),
      minimumCandles: 15, historyField: 'scalpingHistoryCandles',
      onCacheHit
    });

    expect(result).toHaveLength(60);
    expect(onCacheHit).toHaveBeenCalledTimes(1);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
  });

  test('includes the completed latest market-date candle in valuable-symbols cache history', async () => {
    const cached = Array.from({ length: 40 }, (_, index) =>
      candle(Date.UTC(2026, 11, 9 - index), 40 - index));
    const { prisma } = makePrisma({ cachedCandles: cached });
    const brsService = { getSymbolHistory: jest.fn() };
    const onCacheHit = jest.fn();

    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'AAA',
      marketDate: new Date('2026-12-09T00:00:00.000Z'),
      minimumCandles: 20, historyField: 'valuableHistoryCandles',
      includeCurrentSession: true, allowSupplement: false, onCacheHit
    });

    expect(result).toHaveLength(40);
    expect(new Date(result[0].date).toISOString()).toBe('2026-12-09T00:00:00.000Z');
    expect(onCacheHit).toHaveBeenCalledTimes(1);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
  });
  test('honors the persisted retry cooldown after an incomplete or failed supplement', async () => {
    const cached = Array.from({ length: 10 }, (_, index) => candle(Date.UTC(2026, 11, 8 - index), 10 - index));
    const stored = cached.map(row => ({ ...row, date: new Date(row.date) }));
    const { prisma } = makePrisma({ cachedCandles: cached, storedCandles: stored });
    prisma.marketTechnicalCacheSymbol.findUnique.mockResolvedValue({
      candleCount: 10,
      payloadJson: JSON.stringify({ historySupplementAttemptAt: new Date().toISOString() })
    });
    const brsService = { getSymbolHistory: jest.fn() };

    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'AAA',
      marketDate: new Date('2026-12-09T00:00:00.000Z'),
      minimumCandles: 50, historyField: 'scalpingHistoryCandles'
    });

    expect(result).toHaveLength(10);
    expect(prisma.marketDaily.findMany).toHaveBeenCalledTimes(1);
    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
  });

  test('supplements an incomplete cache once and writes the completed history back to the active cache', async () => {
    const cached = Array.from({ length: 10 }, (_, index) =>
      candle(Date.UTC(2026, 11, 8 - index), 10 - index));
    const { prisma, cacheWrites } = makePrisma({ cachedCandles: cached });
    const providerRows = Array.from({ length: 120 }, (_, index) => {
      const row = candle(Date.UTC(2026, 3, 30 - index), 120 - index);
      return { ...row, date: row.date.slice(0, 10), value: 100000, count: 10 };
    });
    const brsService = { getSymbolHistory: jest.fn().mockResolvedValue({ data: providerRows }) };
    const onSupplement = jest.fn();

    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'AAA',
      marketDate: new Date('2026-12-09T00:00:00.000Z'),
      minimumCandles: 50, historyField: 'scalpingHistoryCandles',
      onSupplement
    });

    expect(brsService.getSymbolHistory).toHaveBeenCalledTimes(1);
    expect(brsService.getSymbolHistory).toHaveBeenCalledWith('AAA', 120);
    expect(onSupplement).toHaveBeenCalledTimes(1);
    expect(result.length).toBeGreaterThanOrEqual(50);
    expect(cacheWrites.length).toBe(2);
    const persisted = JSON.parse(cacheWrites[1].update.payloadJson);
    expect(persisted.scalpingHistoryCandles.length).toBe(60);
    expect(persisted.valuableHistoryCandles.length).toBe(40);
    expect(persisted.historySupplementAttemptAt).toBeTruthy();
  });
  test('serves analysis history from the central cache at the 50-candle requirement', async () => {
    const cached = Array.from({ length: 120 }, (_, index) =>
      candle(Date.UTC(2026, 11, 8 - index), 120 - index));
    const { prisma } = makePrisma({ cachedCandles: cached });
    const brsService = { getSymbolHistory: jest.fn() };
    const onCacheHit = jest.fn();

    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'AAA',
      marketDate: new Date('2026-12-09T00:00:00.000Z'),
      minimumCandles: 50, historyField: 'analysisHistoryCandles',
      onCacheHit
    });

    expect(result.length).toBeGreaterThanOrEqual(50);
    expect(onCacheHit).toHaveBeenCalledTimes(1);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
  });

  test('supplements analysis history centrally only to the requested 50 candles', async () => {
    const cached = Array.from({ length: 20 }, (_, index) =>
      candle(Date.UTC(2026, 11, 8 - index), 20 - index));
    const stored = cached.map(row => ({ ...row, date: new Date(row.date) }));
    const { prisma, cacheWrites } = makePrisma({ cachedCandles: cached, storedCandles: stored });
    const providerRows = Array.from({ length: 120 }, (_, index) => {
      const row = candle(Date.UTC(2026, 3, 30 - index), 120 - index);
      return { ...row, date: row.date.slice(0, 10), value: 100000, count: 10 };
    });
    const brsService = { getSymbolHistory: jest.fn().mockResolvedValue({ data: providerRows }) };

    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'BBB',
      marketDate: new Date('2026-12-10T00:00:00.000Z'),
      minimumCandles: 50, historyField: 'analysisHistoryCandles'
    });

    expect(brsService.getSymbolHistory).toHaveBeenCalledTimes(1);
    expect(brsService.getSymbolHistory).toHaveBeenCalledWith('BBB', 50);
    expect(result.length).toBeGreaterThanOrEqual(50);
    const persisted = JSON.parse(cacheWrites[1].update.payloadJson);
    expect(persisted.analysisHistoryCandles.length).toBe(50);
  });


  test('diagnostic cache-only mode reads MarketDaily without writing retry markers or calling BRS', async () => {
    const cached = Array.from({ length: 10 }, (_, index) => candle(Date.UTC(2026, 11, 8 - index), 10 - index));
    const stored = Array.from({ length: 35 }, (_, index) => ({
      ...candle(Date.UTC(2026, 11, 8 - index), 35 - index),
      date: new Date(Date.UTC(2026, 11, 8 - index))
    }));
    const { prisma, cacheWrites } = makePrisma({ cachedCandles: cached, storedCandles: stored });
    const brsService = { getSymbolHistory: jest.fn() };
    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'AAA',
      marketDate: new Date('2026-12-09T00:00:00.000Z'),
      minimumCandles: 20, historyField: 'valuableHistoryCandles',
      allowSupplement: false
    });
    expect(result).toHaveLength(35);
    expect(prisma.marketDaily.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.marketTechnicalCacheSymbol.upsert).not.toHaveBeenCalled();
    expect(cacheWrites).toHaveLength(0);
    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
  });

  test('does not supplement an existing valuable-symbols cache row even when its history has fewer than 40 candles', async () => {
    const cached = Array.from({ length: 20 }, (_, index) =>
      candle(Date.UTC(2026, 11, 8 - index), 20 - index));
    const { prisma } = makePrisma({ cachedCandles: cached });
    const brsService = { getSymbolHistory: jest.fn() };
    const onCacheHit = jest.fn();

    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'AAA',
      marketDate: new Date('2026-12-09T00:00:00.000Z'),
      minimumCandles: 20, historyField: 'valuableHistoryCandles',
      includeCurrentSession: false, requireCurrentSession: false,
      supplementOnlyWhenCacheMissing: true, onCacheHit
    });

    expect(result).toHaveLength(20);
    expect(onCacheHit).toHaveBeenCalledTimes(1);
    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
    expect(prisma.marketTechnicalCacheSymbol.upsert).not.toHaveBeenCalled();
  });

  test('requests BRS only when the active cache row is absent and persists the fetched history', async () => {
    const { prisma, cacheWrites } = makePrisma({ cacheRowExists: false });
    const providerRows = Array.from({ length: 120 }, (_, index) => {
      const row = candle(Date.UTC(2026, 11, 8 - index), 120 - index);
      return { ...row, date: row.date.slice(0, 10), value: 100000, count: 10 };
    });
    const brsService = { getSymbolHistory: jest.fn().mockResolvedValue({ data: providerRows }) };
    const onSupplement = jest.fn();

    const result = await getEngineTechnicalHistory({
      prisma, brsService, symbol: 'MISSINGROW',
      marketDate: new Date('2026-12-09T00:00:00.000Z'),
      minimumCandles: 20, historyField: 'valuableHistoryCandles',
      includeCurrentSession: false, requireCurrentSession: false,
      supplementOnlyWhenCacheMissing: true, onSupplement
    });

    expect(brsService.getSymbolHistory).toHaveBeenCalledTimes(1);
    expect(brsService.getSymbolHistory).toHaveBeenCalledWith('MISSINGROW', 120);
    expect(onSupplement).toHaveBeenCalledTimes(1);
    expect(result.length).toBeGreaterThanOrEqual(40);
    expect(cacheWrites).toHaveLength(1);
    expect(cacheWrites[0].create.symbol).toBe('MISSINGROW');
    const persisted = JSON.parse(cacheWrites[0].create.payloadJson);
    expect(persisted.valuableHistoryCandles).toHaveLength(40);
    expect(persisted.historySupplementAttemptAt).toBeTruthy();
    expect(providerRows.some(row => row.date === '2026-12-09')).toBe(false);
  });

});
