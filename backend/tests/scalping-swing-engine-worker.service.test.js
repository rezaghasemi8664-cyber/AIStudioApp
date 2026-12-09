'use strict';

jest.mock('../services/central-technical-cache.service.cjs', () => ({
  getEngineTechnicalHistory: jest.fn(async ({ prisma, symbol, marketDate, minimumCandles, onCacheHit, brsService, onSupplement, onSupplementError }) => {
    const rows = await prisma.marketDaily.findMany({ where: { symbol, date: { lt: marketDate } }, orderBy: { date: 'desc' }, take: 60 });
    const valid = rows.filter(row => row && Number(row.open) > 0 && Number(row.high) >= Number(row.low) && Number(row.open) >= Number(row.low) && Number(row.open) <= Number(row.high) && Number(row.close) >= Number(row.low) && Number(row.close) <= Number(row.high));
    if (valid.length >= minimumCandles) { if (onCacheHit) onCacheHit(); }
    else if (brsService && typeof brsService.getSymbolHistory === 'function') { if (onSupplement) onSupplement(); try { await brsService.getSymbolHistory(symbol, 120); } catch (error) { if (onSupplementError) onSupplementError(error); } }
    return rows;
  })
}));
const centralTechnicalCache = require('../services/central-technical-cache.service.cjs');

const { updateSwingScalpingOpportunities } = require('../services/scalping-swing-engine-worker.service.cjs');

function dailyCandles(count = 55) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const close = 100 + i * 0.45 + Math.sin(i * 1.25) * 1.8;
    rows.push({
      date: new Date(Date.UTC(2026, 0, i + 1)),
      open: close - 0.7,
      high: close + 1.1,
      low: close - 1.2,
      close,
      volume: 1000
    });
  }
  const last = rows[rows.length - 1];
  last.open = last.close - 1;
  last.high = last.close + 1;
  last.low = last.close - 1.5;
  last.close = rows[rows.length - 2].high + 1.5;
  last.high = last.close + 0.5;
  last.volume = 2200;
  return rows;
}

function makePrisma(history) {
  const calls = [];
  const prisma = {
    marketDaily: {
      findMany: jest.fn(async () => history.slice().reverse())
    },
    marketScalpingOpportunity: {
      updateMany: jest.fn(args => { calls.push({ type: 'expire', args }); return Promise.resolve({ count: 0 }); }),
      upsert: jest.fn(args => { calls.push({ type: 'upsert', args }); return Promise.resolve({}); })
    },
    $transaction: jest.fn(async operations => Promise.all(operations))
  };
  return { prisma, calls };
}

describe('Swing engine worker integration', () => {
  const marketDate = new Date(Date.UTC(2026, 11, 6));
  const symbol = {
    symbol: 'TEST',
    lastPrice: 130,
    closePrice: 130,
    volume: 2200,
    value: 1000000000,
    tradeCount: 150,
    realBuyVolume: 700,
    realSellVolume: 300,
    allowedMin: 100,
    allowedMax: 150
  };

  test('refreshes only Swing namespace and persists namespaced opportunities', async () => {
    const history = dailyCandles();
    const { prisma, calls } = makePrisma(history);
    const result = await updateSwingScalpingOpportunities({
      prisma, symbols: [symbol], marketDate, now: new Date('2026-12-08T07:45:00.000Z'),
      marketIndexSnapshots: dailyCandles().slice(-21).map((candle, index) => ({
        marketDate: candle.date,
        capturedAt: new Date(candle.date.getTime() + 2000),
        overallIndex: 1000 + (index + 35) * 2
      })),
      calculateLevels: () => ({ entryPrice: 128, targetPrice: 140, stopLossPrice: 120, method: 'test-atr' }),
      detectSetups: () => ({ pattern: 'TREND_FOLLOWING', confirmed: true, confirmation: { test: true } }),
      evaluate: (_item, options) => {
        expect(options.relativeStrengthPct).toBeGreaterThan(0);
        expect(options.relativeVolume).toBeGreaterThan(0);
        expect(options.volumeElapsedFraction).toBeCloseTo(135 / 210, 2);
        return {
        engine: 'SWING', signal: 'BUY', score: 82, rewardRiskRatio: 1.5,
        components: { momentum: 20 }, ema20: 125, ema50: 118, rsi14: 60, atr14: 3, momentumPct: 4
        };
      }
    });

    expect(result.count).toBe(1);
    expect(prisma.marketDaily.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { symbol: 'TEST', date: { lt: marketDate } } }));
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(calls[0].args.where.strategyName).toEqual({ startsWith: 'scalping:swing:' });
    expect(calls[1].args.create.strategyName).toBe('scalping:swing:trend_following:v1');
    expect(calls[1].args.create.signal).toBe('BUY');
  });

  test('uses a completed central-cache history without querying MarketDaily', async () => {
    const history = dailyCandles(55);
    const { prisma } = makePrisma(history);
    centralTechnicalCache.getEngineTechnicalHistory.mockImplementationOnce(async ({ onCacheHit }) => {
      if (onCacheHit) onCacheHit();
      return history.slice().reverse();
    });
    const result = await updateSwingScalpingOpportunities({
      prisma, symbols: [symbol], marketDate,
      getTechnicalSnapshot: jest.fn(),
      detectSetups: () => null
    });
    expect(result.diagnostics.cachedHistoryHits).toBe(1);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
  });

  test('skips isolated invalid candles and still evaluates the remaining valid history', async () => {
    const history = dailyCandles();
    history.splice(20, 0, { date: new Date(Date.UTC(2026, 0, 21)), open: 100, high: 0, low: 0, close: 100, volume: 1000 });
    const { prisma } = makePrisma(history);
    const result = await updateSwingScalpingOpportunities({
      prisma, symbols: [symbol], marketDate,
      marketIndexSnapshots: dailyCandles().slice(-21).map((candle, index) => ({
        marketDate: candle.date, capturedAt: new Date(candle.date.getTime() + 2000),
        overallIndex: 1000 + (index + 35) * 2
      })),
      calculateLevels: () => ({ entryPrice: 128, targetPrice: 140, stopLossPrice: 120, method: 'test-atr' }),
      detectSetups: () => ({ pattern: 'TREND_FOLLOWING', confirmed: true }),
      evaluate: () => ({ signal: 'BUY', score: 82, rewardRiskRatio: 1.5, components: {}, ema20: 125, ema50: 118, rsi14: 60, atr14: 3, momentumPct: 4 })
    });
    expect(result.count).toBe(1);
    expect(result.diagnostics.invalidCandlesSkipped).toBe(1);
  });

  test('continues a Swing scan when one symbol history backfill fails', async () => {
    const shortHistory = dailyCandles().slice(0, 40);
    const { prisma } = makePrisma(shortHistory);
    const brsService = { getSymbolHistory: jest.fn(async () => { throw new Error('BRS HTTP 400'); }) };
    const result = await updateSwingScalpingOpportunities({
      prisma, symbols: [symbol], marketDate, brsService
    });
    expect(result.diagnostics.historyFetchFailures).toBe(1);
    expect(result.diagnostics.rejects.DAILY_HISTORY_BACKFILL_FAILED).toBe(1);
    expect(result.diagnostics.rejects.INSUFFICIENT_VALID_DAILY_HISTORY).toBe(1);
    expect(prisma.marketScalpingOpportunity.updateMany).toHaveBeenCalled();
  });

  test('skips corrupted symbols before requesting daily history', async () => {
    const { prisma } = makePrisma(dailyCandles());
    const badSymbol = { ...symbol, symbol: 'کگ��' };
    const result = await updateSwingScalpingOpportunities({
      prisma, symbols: [badSymbol], marketDate
    });
    expect(result.diagnostics.invalidSymbolsSkipped).toBe(1);
    expect(result.diagnostics.considered).toBe(0);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
  });

  test('does not expire existing Swing opportunities if history scan fails', async () => {
    const { prisma } = makePrisma([]);
    prisma.marketDaily.findMany.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(updateSwingScalpingOpportunities({
      prisma, symbols: [symbol], marketDate
    })).rejects.toThrow('database unavailable');
    expect(prisma.marketScalpingOpportunity.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test('does not persist unconfirmed or low-score setups', async () => {
    const { prisma, calls } = makePrisma(dailyCandles());
    const result = await updateSwingScalpingOpportunities({
      prisma, symbols: [symbol], marketDate,
      calculateLevels: () => ({ entryPrice: 128, targetPrice: 140, stopLossPrice: 120 }),
      detectSetups: () => ({ pattern: 'TREND_FOLLOWING', confirmed: false }),
      evaluate: () => ({ signal: 'NONE', score: 99 })
    });
    expect(result.count).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].type).toBe('expire');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.marketScalpingOpportunity.updateMany.mock.calls[0][0].where.strategyName)
      .toEqual({ startsWith: 'scalping:swing:' });
  });

  test('scans all eligible symbols in bounded batches instead of stopping at 100', async () => {
    const { prisma, calls } = makePrisma(dailyCandles());
    const manySymbols = Array.from({ length: 125 }, (_, index) => ({ ...symbol, symbol: 'TEST' + (index + 1) }));
    const result = await updateSwingScalpingOpportunities({
      prisma, symbols: manySymbols, marketDate,
      calculateLevels: () => ({ entryPrice: 128, targetPrice: 140, stopLossPrice: 120, method: 'test-atr' }),
      detectSetups: () => ({ pattern: 'TREND_FOLLOWING', confirmed: true, confirmation: { test: true } }),
      evaluate: () => ({ signal: 'BUY', score: 82, rewardRiskRatio: 1.5, components: {}, ema20: 125, ema50: 118, rsi14: 60, atr14: 3, momentumPct: 4 })
    });
    expect(result.count).toBe(125);
    expect(result.diagnostics.considered).toBe(125);
    expect(result.diagnostics.scanBatches).toBe(3);
    expect(prisma.marketDaily.findMany).toHaveBeenCalledTimes(125);
    expect(calls.filter(call => call.type === 'upsert')).toHaveLength(125);
  });
});
