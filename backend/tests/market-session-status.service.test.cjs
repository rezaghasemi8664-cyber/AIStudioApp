'use strict';

const { hasMarketActivity, resolveMarketStatus } = require('../services/market-session-status.service.cjs');
const now = new Date('2026-12-22T06:05:00.000Z');
const samples = [
  { capturedAt: '2026-12-22T05:59:00.000Z', overallIndex: 1000, equalIndex: 500, totalTrades: 10, totalVolume: 100, totalValue: 1000 },
  { capturedAt: '2026-12-22T06:03:00.000Z', overallIndex: 1000, equalIndex: 500, totalTrades: 10, totalVolume: 100, totalValue: 1000 }
];

describe('central market session status', () => {
  test('detects changes in persisted index/trade snapshots without numeric precision loss', () => {
    expect(hasMarketActivity(samples)).toBe(false);
    expect(hasMarketActivity([samples[0], { ...samples[1], totalTrades: 12, totalVolume: 140, totalValue: 1500 }])).toBe(true);
    expect(hasMarketActivity([
      { ...samples[0], totalValue: 9007199254740992n },
      { ...samples[1], totalValue: 9007199254740993n }
    ])).toBe(true);
  });
  test('classifies unchanged fresh opening samples as closed', () => {
    expect(resolveMarketStatus({ samples, now, currentStatus: 'OPEN_PENDING' })).toBe('CLOSED');
  });
  test('confirms open when an index or trading metric changes', () => {
    expect(resolveMarketStatus({ samples: [samples[0], { ...samples[1], equalIndex: 501 }], now })).toBe('OPEN');
  });
  test('does not close a previously confirmed market during a quiet interval', () => {
    expect(resolveMarketStatus({ samples, now, currentStatus: 'OPEN' })).toBe('OPEN');
  });
  test('returns unknown when samples are stale or insufficient', () => {
    expect(resolveMarketStatus({ samples: [{ ...samples[0], capturedAt: '2026-12-22T05:50:00.000Z' }], now })).toBe('UNKNOWN');
  });
  test('respects an explicit closed flag from the fetched market snapshot', () => {
    expect(resolveMarketStatus({ samples, now, explicitlyClosed: true })).toBe('CLOSED');
  });
});
