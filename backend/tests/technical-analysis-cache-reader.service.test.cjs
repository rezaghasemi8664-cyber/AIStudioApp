'use strict';

const { getCachedTechnicalAnalysis } = require('../services/technical-analysis-cache-reader.service.cjs');
const { createTechnicalHistorySignature } = require('../services/technical-history-signature.service.cjs');

function history() {
  return [
    { date: new Date('2026-12-07T00:00:00.000Z'), open: 100, high: 110, low: 90, close: 105, volume: 1000 },
    { date: new Date('2026-12-08T00:00:00.000Z'), open: 105, high: 112, low: 101, close: 109, volume: 1500 }
  ];
}

describe('technical analysis cache compatibility', () => {
  test('uses the cached result only when the complete technical input history matches', async () => {
    const candles = history();
    const analysis = {
      success: true,
      score: 70,
      historySignature: createTechnicalHistorySignature(candles)
    };
    const getSnapshot = jest.fn().mockResolvedValue({
      versionId: 12,
      calculatedAt: new Date('2026-12-08T16:00:00.000Z'),
      analysis
    });

    const result = await getCachedTechnicalAnalysis({
      symbol: 'AAA',
      candles,
      historyCount: 120,
      getSnapshot
    });

    expect(getSnapshot).toHaveBeenCalledWith('AAA');
    expect(result).toEqual({
      analysis,
      reason: 'MATCH',
      versionId: 12,
      calculatedAt: new Date('2026-12-08T16:00:00.000Z')
    });
  });

  test('falls back when even one technical input value differs', async () => {
    const candles = history();
    const changed = history();
    changed[1].close = 108;
    const getSnapshot = jest.fn().mockResolvedValue({
      analysis: { success: true, historySignature: createTechnicalHistorySignature(candles) }
    });

    const result = await getCachedTechnicalAnalysis({
      symbol: 'AAA',
      candles: changed,
      historyCount: 120,
      getSnapshot
    });

    expect(result).toEqual({ analysis: null, reason: 'HISTORY_MISMATCH' });
  });

  test('bypasses the cache for custom history depth or indicator parameters', async () => {
    const getSnapshot = jest.fn();
    const byDepth = await getCachedTechnicalAnalysis({
      symbol: 'AAA', candles: history(), historyCount: 200, getSnapshot
    });
    const byRsi = await getCachedTechnicalAnalysis({
      symbol: 'AAA', candles: history(), historyCount: 120, rsiPeriod: 10, getSnapshot
    });

    expect(byDepth.reason).toBe('CUSTOM_PARAMETERS');
    expect(byRsi.reason).toBe('CUSTOM_PARAMETERS');
    expect(getSnapshot).not.toHaveBeenCalled();
  });

  test('falls back to direct calculation when the cache database read fails', async () => {
    const result = await getCachedTechnicalAnalysis({
      symbol: 'AAA',
      candles: history(),
      historyCount: 120,
      getSnapshot: jest.fn().mockRejectedValue(new Error('database unavailable'))
    });
    expect(result).toEqual({ analysis: null, reason: 'CACHE_READ_ERROR' });
  });

  test('falls back when there is no active cache entry', async () => {
    const result = await getCachedTechnicalAnalysis({
      symbol: 'AAA',
      candles: history(),
      historyCount: 120,
      getSnapshot: jest.fn().mockResolvedValue(null)
    });
    expect(result).toEqual({ analysis: null, reason: 'CACHE_MISS' });
  });
});
