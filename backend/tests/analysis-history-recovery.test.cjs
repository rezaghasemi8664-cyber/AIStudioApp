'use strict';

jest.mock('../config/prisma.cjs', () => ({ marketDaily: { upsert: jest.fn() } }));
jest.mock('../services/brs.service.cjs', () => ({}));
jest.mock('../services/sharedMarket.service.cjs', () => ({
  getSymbolHistory: jest.fn(),
  getAdjustedSymbolHistory: jest.fn()
}));
jest.mock('../services/allSymbolsSnapshot.service.cjs', () => ({}));
jest.mock('../services/codal.provider.cjs', () => ({ getStatus: jest.fn() }));
jest.mock('../services/fundamental-analysis.v2.service.cjs', () => ({}));

const { recoverIncompleteHistory } = require('../services/analysis-data.provider.cjs');

function makeCandles(count, latestDate = '2026-12-07') {
  const latest = new Date(latestDate + 'T00:00:00.000Z');
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(latest);
    date.setUTCDate(date.getUTCDate() - (count - index - 1));
    const close = 100 + index;
    return {
      date: date.toISOString().slice(0, 10),
      open: close - 1,
      high: close + 2,
      low: close - 2,
      close,
      volume: 1000 + index,
      value: 100000 + index,
      count: 10
    };
  });
}

describe('analysis history recovery', () => {
  test('recovers and persists BRS candles when stored history has fewer than 50 valid candles', async () => {
    const stored = makeCandles(13);
    const provider = makeCandles(60);
    const persistHistory = jest.fn(async records => {
      stored.splice(0, stored.length, ...records);
    });
    const readStoredHistory = jest.fn(async () => stored);
    const brsService = { getSymbolHistory: jest.fn().mockResolvedValue({ data: provider }) };

    const result = await recoverIncompleteHistory({
      symbol: 'مرقام',
      historyCount: 120,
      historyRows: makeCandles(13),
      brsService,
      persistHistory,
      readStoredHistory,
      today: '2026-12-08'
    });

    expect(brsService.getSymbolHistory).toHaveBeenCalledWith('مرقام', 120);
    expect(persistHistory).toHaveBeenCalledTimes(1);
    expect(persistHistory.mock.calls[0][0]).toHaveLength(60);
    expect(result.rows).toHaveLength(60);
    expect(result.meta.fallback).toEqual(expect.objectContaining({
      used: true,
      source: 'BRS',
      recoveredCandles: 60
    }));
  });

  test('does not call BRS when at least 50 valid stored candles already exist', async () => {
    const stored = makeCandles(55);
    const brsService = { getSymbolHistory: jest.fn() };
    const persistHistory = jest.fn();

    const result = await recoverIncompleteHistory({
      symbol: 'AAA',
      historyCount: 120,
      historyRows: stored,
      brsService,
      persistHistory,
      today: '2026-12-08'
    });

    expect(brsService.getSymbolHistory).not.toHaveBeenCalled();
    expect(persistHistory).not.toHaveBeenCalled();
    expect(result.rows).toBe(stored);
    expect(result.meta.fallback.used).toBe(false);
  });

  test('rejects invalid OHLC rows and never persists the current Tehran session candle', async () => {
    const valid = makeCandles(1)[0];
    const current = { ...valid, date: '2026-12-08' };
    const invalid = { ...valid, date: '2026-12-06', high: valid.close - 1 };
    const persistHistory = jest.fn().mockResolvedValue(undefined);
    const result = await recoverIncompleteHistory({
      symbol: 'AAA',
      historyCount: 120,
      historyRows: [],
      brsService: { getSymbolHistory: jest.fn().mockResolvedValue({ data: [invalid, current, valid] }) },
      persistHistory,
      readStoredHistory: async () => [],
      today: '2026-12-08'
    });

    expect(persistHistory).toHaveBeenCalledTimes(1);
    expect(persistHistory.mock.calls[0][0]).toHaveLength(1);
    expect(persistHistory.mock.calls[0][0][0].date.toISOString()).toBe('2026-12-07T00:00:00.000Z');
    expect(result.rows).toHaveLength(1);
    expect(result.meta.fallback.used).toBe(true);
  });

  test('keeps existing rows when BRS history retrieval fails', async () => {
    const stored = makeCandles(8);
    const result = await recoverIncompleteHistory({
      symbol: 'AAA',
      historyCount: 120,
      historyRows: stored,
      brsService: { getSymbolHistory: jest.fn().mockRejectedValue(new Error('BRS unavailable')) },
      persistHistory: jest.fn(),
      today: '2026-12-08'
    });

    expect(result.rows).toBe(stored);
    expect(result.meta.fallback.used).toBe(false);
    expect(result.meta.fallback.attempted).toBe(true);
  });
});
