'use strict';

jest.mock('../config/prisma.cjs', () => ({
  marketCurrent: { findUnique: jest.fn() }
}));
jest.mock('../services/brs.service.cjs', () => ({}));
jest.mock('../services/marketSnapshot.service.cjs', () => ({
  getActiveSnapshot: jest.fn()
}));
jest.mock('../services/market-daily-history.service.cjs', () => ({
  ensureMarketDailyHistory: jest.fn(),
  isValidDailyCandle: jest.fn(() => true)
}));
jest.mock('../services/market-session-clock.service.cjs', () => ({
  tehranDateKey: jest.fn(() => '2026-12-08'),
  isTradingCalendarDay: jest.fn(() => true),
  isMarketSessionOpenNow: jest.fn(() => false),
  isAllSymbolsRefreshWindowNow: jest.fn(() => false)
}));
jest.mock('../services/centralMarketCache.service.cjs', () => ({
  invalidatePrefix: jest.fn()
}));
jest.mock('../services/scalping-snapshot-history.service.cjs', () => ({
  recordMarketSnapshot: jest.fn()
}));
jest.mock('../services/scalping-worker-status.service.cjs', () => ({
  markStarted: jest.fn(),
  markSkipped: jest.fn(),
  markFailed: jest.fn(),
  markCompleted: jest.fn()
}));
jest.mock('../services/scalping-price-levels.service.cjs', () => ({
  calculateScalpingPriceLevels: jest.fn(),
  selectCandidatesWithValidLevels: jest.fn()
}));
jest.mock('../services/scalping-historical-probability.service.cjs', () => ({
  getHistoricalScalpingProbabilities: jest.fn()
}));
jest.mock('../services/scalping-swing-engine-worker.service.cjs', () => ({
  updateSwingScalpingOpportunities: jest.fn()
}));
jest.mock('../services/scalping-intraday-engine-worker.service.cjs', () => ({
  updateIntradayScalpingOpportunities: jest.fn()
}));
jest.mock('../services/scalping-relative-strength.service.cjs', () => ({
  loadMarketIndexSnapshots: jest.fn()
}));
jest.mock('node-cron', () => ({ schedule: jest.fn() }));

const prisma = require('../config/prisma.cjs');
const marketSnapshotService = require('../services/marketSnapshot.service.cjs');
const { ensureMarketDailyHistory } = require('../services/market-daily-history.service.cjs');
const { updateMarketDaily, runMarketHistoryBackfill } = require('../workers/market.worker.cjs');

describe('19:00 Tehran market history backfill', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.marketCurrent.findUnique.mockResolvedValue({ marketStatus: 'OPEN', isStale: false });
    marketSnapshotService.getActiveSnapshot.mockResolvedValue({
      activatedAt: new Date('2026-12-08T15:00:00.000Z'),
      symbolsJson: JSON.stringify([{ symbol: 'فولاد' }, { symbol: 'فملی' }])
    });
    ensureMarketDailyHistory.mockResolvedValue([]);
    updateMarketDaily.mockResolvedValue(2);
  });

  test('skips official holidays and non-open market dates', async () => {
    prisma.marketCurrent.findUnique.mockResolvedValue({ marketStatus: 'CLOSED', isStale: false });
    await expect(runMarketHistoryBackfill()).resolves.toEqual({
      status: 'skipped', reason: 'no-confirmed-trading-session'
    });
    expect(marketSnapshotService.getActiveSnapshot).not.toHaveBeenCalled();
    expect(ensureMarketDailyHistory).not.toHaveBeenCalled();
  });

  test('skips a stale or previous-day active snapshot', async () => {
    marketSnapshotService.getActiveSnapshot.mockResolvedValue({
      activatedAt: new Date('2026-12-07T15:00:00.000Z'),
      symbolsJson: JSON.stringify([{ symbol: 'فولاد' }])
    });
    await expect(runMarketHistoryBackfill()).resolves.toEqual({
      status: 'skipped', reason: 'active-market-snapshot-not-current'
    });
    expect(ensureMarketDailyHistory).not.toHaveBeenCalled();
  });

  test('checks historical gaps for active symbols and writes today from the shared snapshot', async () => {
    await expect(runMarketHistoryBackfill()).resolves.toMatchObject({
      status: 'success',
      marketDate: '2026-12-08',
      symbols: 2,
      historySymbolsChecked: 2,
      historyErrors: 0,
      todayCandlesWritten: 2
    });
    expect(ensureMarketDailyHistory).toHaveBeenCalledTimes(2);
    expect(ensureMarketDailyHistory).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'فولاد' }));
    expect(updateMarketDaily).toHaveBeenCalledWith([{ symbol: 'فولاد' }, { symbol: 'فملی' }]);
  });

  test('continues processing other symbols after an individual history failure', async () => {
    ensureMarketDailyHistory.mockRejectedValueOnce(new Error('temporary database error'));
    await expect(runMarketHistoryBackfill()).resolves.toMatchObject({
      status: 'success',
      historySymbolsChecked: 2,
      historyErrors: 1
    });
    expect(ensureMarketDailyHistory).toHaveBeenCalledTimes(2);
    expect(updateMarketDaily).toHaveBeenCalledTimes(1);
  });
});
