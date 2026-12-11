'use strict';

jest.mock('../config/prisma.cjs', () => ({}));
jest.mock('../services/brs.service.cjs', () => ({}));
jest.mock('../services/market-daily-history.service.cjs', () => ({}));
jest.mock('../services/sharedMarket.service.cjs', () => ({}));
jest.mock('../services/allSymbolsSnapshot.service.cjs', () => ({}));
jest.mock('../services/central-technical-cache.service.cjs', () => ({}));
jest.mock('../services/codal.provider.cjs', () => ({}));
jest.mock('../services/fundamental-analysis.v2.service.cjs', () => ({}));

const { normalizeCandles } = require('../services/analysis-data.provider.cjs');

describe('analysis candle chronology normalization', () => {
  test('sorts ISO timestamps oldest-to-newest even when BRS supplies newest-first history', () => {
    const candles = [
      { date: '2026-12-09T00:00:00.000Z', open: 936, high: 940, low: 930, close: 936 },
      { date: '2026-12-08T00:00:00.000Z', open: 910, high: 920, low: 900, close: 915 },
      { date: '2026-12-07T00:00:00.000Z', open: 890, high: 905, low: 880, close: 900 }
    ];

    const normalized = normalizeCandles(candles);

    expect(normalized.map(item => item.date)).toEqual([
      '2026-12-07T00:00:00.000Z',
      '2026-12-08T00:00:00.000Z',
      '2026-12-09T00:00:00.000Z'
    ]);
    expect(normalized[normalized.length - 1].close).toBe(936);
  });

  test('sorts compact Jalali dates chronologically and uses time as a tie-breaker', () => {
    const candles = [
      { date: '1405/09/18', time: '12:30:00', open: 3, high: 4, low: 2, close: 3 },
      { date: '1405/09/17', time: '12:30:00', open: 2, high: 3, low: 1, close: 2 },
      { date: '1405/09/18', time: '09:00:00', open: 2, high: 3, low: 1, close: 2 }
    ];

    const normalized = normalizeCandles(candles);

    expect(normalized.map(item => item.date + ' ' + item.time)).toEqual([
      '1405/09/17 12:30:00',
      '1405/09/18 09:00:00',
      '1405/09/18 12:30:00'
    ]);
  });
});
