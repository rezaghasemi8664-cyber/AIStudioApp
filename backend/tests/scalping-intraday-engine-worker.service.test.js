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

const { updateIntradayScalpingOpportunities } = require('../services/scalping-intraday-engine-worker.service.cjs');

function makeHistory(count = 20) {
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const close = 100 + i * 0.4;
    rows.push({
      date: new Date(Date.UTC(2026, 0, i + 1)),
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1000
    });
  }
  return rows;
}

function makePrisma(history) {
  const calls = [];
  const prisma = {
    marketDaily: { findMany: jest.fn(async () => history.slice().reverse()) },
    marketScalpingOpportunity: {
      updateMany: jest.fn(args => { calls.push({ type: 'expire', args }); return Promise.resolve({ count: 0 }); }),
      upsert: jest.fn(args => { calls.push({ type: 'upsert', args }); return Promise.resolve({}); })
    },
    $transaction: jest.fn(async operations => Promise.all(operations))
  };
  return { prisma, calls };
}

describe('Intraday engine worker integration', () => {
  const marketDate = new Date(Date.UTC(2026, 11, 6));
  const now = Date.UTC(2026, 11, 6, 7, 0, 0);
  const item = {
    symbol: 'TEST',
    lastPrice: 110,
    closePrice: 109,
    yesterday: 105,
    open: 106,
    high: 112,
    low: 104,
    volume: 2200,
    value: 1000000000,
    tradeCount: 150,
    realBuyVolume: 700,
    realSellVolume: 300,
    allowedMin: 100,
    allowedMax: 120
  };
  const snapshots = [
    { timestamp: now - 180000, lastPrice: 107, realBuyVolume: 1000, realSellVolume: 900 },
    { timestamp: now - 120000, lastPrice: 108, realBuyVolume: 1020, realSellVolume: 910 },
    { timestamp: now - 60000, lastPrice: 109, realBuyVolume: 1040, realSellVolume: 920 },
    { timestamp: now - 1000, lastPrice: 110, realBuyVolume: 1060, realSellVolume: 930 }
  ];
  const historyService = { getSymbolSnapshots: jest.fn(() => snapshots) };

  test('persists confirmed BUY only in Intraday namespace', async () => {
    const { prisma, calls } = makePrisma(makeHistory());
    const result = await updateIntradayScalpingOpportunities({
      prisma, symbols: [item], marketDate, snapshotHistory: historyService, now,
      marketIndexSnapshots: [
        { marketDate, capturedAt: new Date(now), overallIndex: 1030 },
        { marketDate: new Date(Date.UTC(2026, 11, 5)), capturedAt: new Date(now - 86400000), overallIndex: 1000 }
      ],
      calculateLevels: () => ({ entryPrice: 108, targetPrice: 114, stopLossPrice: 104, entryType: 'MARKET_ENTRY' }),
      detectSetup: () => ({ pattern: 'PULLBACK_REVERSAL', confirmed: true, confirmation: { snapshots: 4, positiveFlowIntervals: 3 } }),
      evaluate: (_item, options) => {
        expect(options.relativeStrengthPct).toBeCloseTo((110 / 105 - 1) * 100 - 3, 3);
        return {
        signal: 'BUY', score: 82, rewardRiskRatio: 1.5, components: { momentum: 12 },
        pct: 4.7, realFlowRatio: 0.4, relativeVolume: 2
        };
      }
    });
    expect(result.count).toBe(1);
    expect(prisma.marketDaily.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { symbol: 'TEST', date: { lt: marketDate } } }));
    expect(calls[0].args.where.strategyName).toEqual({ startsWith: 'scalping:intraday:' });
    expect(calls[1].args.create.strategyName).toBe('scalping:intraday:pullback_reversal:v1');
    expect(calls[1].args.create.signal).toBe('BUY');
  });

  test('uses a completed central-cache history without querying MarketDaily', async () => {
    const history = makeHistory();
    const { prisma } = makePrisma(history);
    const cachedRows = history.slice().reverse();
    centralTechnicalCache.getEngineTechnicalHistory.mockImplementationOnce(async ({ onCacheHit }) => {
      if (onCacheHit) onCacheHit();
      return cachedRows;
    });
    const result = await updateIntradayScalpingOpportunities({
      prisma, symbols: [item], marketDate, snapshotHistory: historyService, now,
      getTechnicalSnapshot: jest.fn().mockResolvedValue({
        marketDate: new Date(Date.UTC(2026, 11, 5)),
        analysis: { scalpingHistoryCandles: cachedRows }
      }),
      detectSetup: () => null
    });
    expect(result.diagnostics.cachedHistoryHits).toBe(1);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
  });

  test('skips isolated invalid candles instead of rejecting the whole daily history', async () => {
    const history = makeHistory();
    history.splice(8, 0, { date: new Date(Date.UTC(2026, 0, 9)), open: 100, high: 0, low: 0, close: 100, volume: 1000 });
    const { prisma } = makePrisma(history);
    const result = await updateIntradayScalpingOpportunities({
      prisma, symbols: [item], marketDate, snapshotHistory: historyService, now,
      calculateLevels: () => ({ entryPrice: 108, targetPrice: 114, stopLossPrice: 104, entryType: 'MARKET_ENTRY' }),
      detectSetup: () => ({ pattern: 'PULLBACK_REVERSAL', confirmed: true }),
      evaluate: () => ({ signal: 'BUY', score: 82, rewardRiskRatio: 1.5, components: {}, pct: 4, realFlowRatio: 0.3, relativeVolume: 2 })
    });
    expect(result.count).toBe(1);
    expect(result.diagnostics.invalidCandlesSkipped).toBe(1);
  });

  test('continues a scan when one symbol history backfill fails', async () => {
    const { prisma } = makePrisma(makeHistory());
    const brsService = { getSymbolHistory: jest.fn(async () => { throw new Error('BRS HTTP 400'); }) };
    const result = await updateIntradayScalpingOpportunities({
      prisma, symbols: [item], marketDate, snapshotHistory: historyService, now, brsService,
      detectSetup: () => null
    });
    expect(result.diagnostics.historyFetchFailures).toBe(1);
    expect(result.diagnostics.rejects.DAILY_HISTORY_BACKFILL_FAILED).toBe(1);
    expect(prisma.marketScalpingOpportunity.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test('skips corrupted symbols before history and snapshot processing', async () => {
    const { prisma } = makePrisma(makeHistory());
    const badItem = { ...item, symbol: 'کگ��' };
    const result = await updateIntradayScalpingOpportunities({
      prisma, symbols: [badItem], marketDate, snapshotHistory: historyService, now
    });
    expect(result.diagnostics.invalidSymbolsSkipped).toBe(1);
    expect(result.diagnostics.considered).toBe(0);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
  });

  test('does not query daily history before four fresh snapshots', async () => {
    const { prisma } = makePrisma(makeHistory());
    const noHistory = { getSymbolSnapshots: jest.fn(() => snapshots.slice(0, 3)) };
    const result = await updateIntradayScalpingOpportunities({
      prisma, symbols: [item], marketDate, snapshotHistory: noHistory, now
    });
    expect(result.count).toBe(0);
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
    expect(prisma.marketScalpingOpportunity.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test('does not expire Intraday rows if the history scan fails', async () => {
    const { prisma } = makePrisma(makeHistory());
    prisma.marketDaily.findMany.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(updateIntradayScalpingOpportunities({
      prisma, symbols: [item], marketDate, snapshotHistory: historyService, now
    })).rejects.toThrow('database unavailable');
    expect(prisma.marketScalpingOpportunity.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test('does not persist unconfirmed setups', async () => {
    const { prisma, calls } = makePrisma(makeHistory());
    const result = await updateIntradayScalpingOpportunities({
      prisma, symbols: [item], marketDate, snapshotHistory: historyService, now,
      calculateLevels: () => ({ entryPrice: 108, targetPrice: 114, stopLossPrice: 104 }),
      detectSetup: () => ({ pattern: 'PULLBACK_REVERSAL', confirmed: false }),
      evaluate: () => ({ signal: 'BUY', score: 99, rewardRiskRatio: 2 })
    });
    expect(result.count).toBe(0);
    expect(calls).toHaveLength(0);
    expect(prisma.marketScalpingOpportunity.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  test('scans all eligible symbols in bounded batches instead of stopping at 100', async () => {
    const { prisma, calls } = makePrisma(makeHistory());
    const manySymbols = Array.from({ length: 125 }, (_, index) => ({ ...item, symbol: 'TEST' + (index + 1) }));
    const result = await updateIntradayScalpingOpportunities({
      prisma, symbols: manySymbols, marketDate, snapshotHistory: historyService, now,
      calculateLevels: () => ({ entryPrice: 108, targetPrice: 114, stopLossPrice: 104, entryType: 'MARKET_ENTRY' }),
      detectSetup: () => ({ pattern: 'PULLBACK_REVERSAL', confirmed: true, confirmation: { snapshots: 3 } }),
      evaluate: () => ({ signal: 'BUY', score: 82, rewardRiskRatio: 1.5, components: {}, pct: 4, realFlowRatio: 0.3, relativeVolume: 2 })
    });
    expect(result.count).toBe(125);
    expect(result.diagnostics.considered).toBe(125);
    expect(result.diagnostics.scanBatches).toBe(3);
    expect(prisma.marketDaily.findMany).toHaveBeenCalledTimes(125);
    expect(calls.filter(call => call.type === 'upsert')).toHaveLength(125);
  });
});
