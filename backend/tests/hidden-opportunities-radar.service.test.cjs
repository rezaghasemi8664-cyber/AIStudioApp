'use strict';

jest.mock('../config/prisma.cjs', () => ({
  appConfig: { findUnique: jest.fn(), upsert: jest.fn() },
  marketDailyAdjusted: { findMany: jest.fn() },
  marketDaily: { findMany: jest.fn() },
  marketCurrent: { findUnique: jest.fn() }
}));
jest.mock('../services/allSymbolsSnapshot.service.cjs', () => ({
  getSnapshot: jest.fn(),
  tehranDateKey: jest.fn(() => '2026-12-09')
}));

const prisma = require('../config/prisma.cjs');
const allSymbolsSnapshotService = require('../services/allSymbolsSnapshot.service.cjs');
const {
  calculateRsi,
  calculateIndicators,
  scoreOpportunity,
  runHiddenOpportunitiesRadarScan
} = require('../services/hidden-opportunities-radar.service.cjs');

describe('hidden opportunities radar deterministic rules', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.marketCurrent.findUnique.mockResolvedValue({ marketDate: new Date('2026-12-09T00:00:00.000Z') });
  });

  test('RSI returns 100 for uninterrupted gains and 50 for flat prices', () => {
    expect(calculateRsi(Array.from({ length: 16 }, (_, index) => 100 + index), 14)).toBe(100);
    expect(calculateRsi(Array.from({ length: 16 }, () => 100), 14)).toBe(50);
  });

  test('requires enough adjusted candles and historical volume before scoring', () => {
    const adjusted = Array.from({ length: 54 }, (_, index) => ({
      close: 100 + index, high: 102 + index, low: 98 + index
    }));
    const volumes = Array.from({ length: 20 }, () => ({ volume: 1000 }));
    expect(calculateIndicators(adjusted, volumes, { lastPrice: 160, tradeVolume: 3000 }, new Date('2026-12-09T06:30:00.000Z'))).toBeNull();
    expect(calculateIndicators([...adjusted, { close: 155, high: 157, low: 153 }], volumes.slice(0, 19), { lastPrice: 160, tradeVolume: 3000 }, new Date('2026-12-09T06:30:00.000Z'))).toBeNull();
  });

  test('keeps early signals separate until all confirmation conditions pass', () => {
    const indicators = {
      priceAboveSma20: true,
      sma20AboveSma50: true,
      nearTwentyDayHigh: true,
      earlyVolume: true,
      positiveRealFlow: true,
      rsiHealthy: true,
      breakout: false,
      strongVolume: false,
      rsiConfirmed: true
    };
    const early = scoreOpportunity(indicators);
    expect(early.group).toBe('early');
    expect(early.score).toBe(100);
    const confirmed = scoreOpportunity({ ...indicators, breakout: true, strongVolume: true });
    expect(confirmed.group).toBe('confirmed');
  });

  test('does not create an opportunity below the deterministic early threshold', () => {
    const result = scoreOpportunity({
      priceAboveSma20: false,
      sma20AboveSma50: false,
      nearTwentyDayHigh: true,
      earlyVolume: false,
      positiveRealFlow: false,
      rsiHealthy: true,
      breakout: false,
      strongVolume: false,
      rsiConfirmed: true
    });
    expect(result).toBeNull();
  });

  test('confirmed classification requires positive real flow and a breakout', () => {
    const base = {
      priceAboveSma20: true,
      sma20AboveSma50: true,
      nearTwentyDayHigh: true,
      earlyVolume: true,
      positiveRealFlow: true,
      rsiHealthy: true,
      breakout: true,
      strongVolume: true,
      rsiConfirmed: true
    };
    expect(scoreOpportunity({ ...base, positiveRealFlow: false }).group).toBe('early');
    expect(scoreOpportunity({ ...base, breakout: false }).group).toBe('early');
  });

  test('bulk-scans stored adjusted history and persists the computed snapshot without external requests', async () => {
    const now = new Date('2026-12-09T06:30:00.000Z');
    allSymbolsSnapshotService.getSnapshot.mockResolvedValue({
      status: 'FOUND',
      snapshotId: 123,
      snapshotUpdatedAt: now.toISOString(),
      symbolCount: 1,
      symbols: [{
        symbol: 'AAA', name: 'نماد آزمایشی', lastPrice: 180, tradeVolume: 10000,
        realBuyVolume: 6000, realSellVolume: 3000, lastChangePercent: 2
      }]
    });
    prisma.marketDailyAdjusted.findMany.mockResolvedValue(
      Array.from({ length: 60 }, (_, index) => ({
        symbol: 'AAA',
        date: new Date(Date.UTC(2026, 9, 1 + index)),
        close: 100 + index,
        high: 101 + index,
        low: 99 + index
      }))
    );
    prisma.marketDaily.findMany.mockResolvedValue(
      Array.from({ length: 20 }, () => ({ symbol: 'AAA', volume: BigInt(1000) }))
    );
    prisma.appConfig.upsert.mockResolvedValue({});

    const result = await runHiddenOpportunitiesRadarScan({ now });

    expect(result.updated).toBe(true);
    expect(prisma.marketDailyAdjusted.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.marketDaily.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.appConfig.upsert).toHaveBeenCalledTimes(1);
    const saved = JSON.parse(prisma.appConfig.upsert.mock.calls[0][0].create.value);
    expect(saved.opportunities.early).toHaveLength(1);
    expect(saved.opportunities.confirmed).toHaveLength(0);
    expect(saved.opportunities.early[0].symbol).toBe('AAA');
  });

  test('does not start a scan outside the Tehran market session', async () => {
    const result = await runHiddenOpportunitiesRadarScan({ now: new Date('2026-12-09T02:00:00.000Z') });
    expect(result).toEqual({ status: 'MARKET_SESSION_CLOSED', updated: false });
    expect(allSymbolsSnapshotService.getSnapshot).not.toHaveBeenCalled();
    expect(prisma.marketDailyAdjusted.findMany).not.toHaveBeenCalled();
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });

  test('does not scan on a weekday/session window without a persisted market session', async () => {
    prisma.marketCurrent.findUnique.mockResolvedValue(null);
    const result = await runHiddenOpportunitiesRadarScan({ now: new Date('2026-12-09T06:30:00.000Z') });
    expect(result).toEqual({ status: 'MARKET_SESSION_NOT_CONFIRMED', updated: false });
    expect(allSymbolsSnapshotService.getSnapshot).not.toHaveBeenCalled();
    expect(prisma.marketDailyAdjusted.findMany).not.toHaveBeenCalled();
    expect(prisma.marketDaily.findMany).not.toHaveBeenCalled();
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });

  test('does not scan or overwrite results when the central market snapshot is stale', async () => {
    allSymbolsSnapshotService.getSnapshot.mockResolvedValue({
      status: 'FOUND',
      snapshotUpdatedAt: '2026-12-09T05:00:00.000Z',
      symbolCount: 1,
      symbols: [{ symbol: 'AAA', lastPrice: 100 }]
    });
    const result = await runHiddenOpportunitiesRadarScan({ now: new Date('2026-12-09T06:30:00.000Z') });
    expect(result.status).toBe('STALE_MARKET_SNAPSHOT');
    expect(prisma.marketDailyAdjusted.findMany).not.toHaveBeenCalled();
    expect(prisma.appConfig.upsert).not.toHaveBeenCalled();
  });
});
