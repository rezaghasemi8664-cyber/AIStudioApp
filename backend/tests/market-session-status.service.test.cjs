'use strict';

const { hasMarketActivity, isExplicitlyClosedSnapshot, resolveMarketStatus } = require('../services/market-session-status.service.cjs');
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

  test('does not keep a previously open market open without fresh activity confirmation', () => {
    expect(resolveMarketStatus({ samples, now, currentStatus: 'OPEN' })).toBe('UNKNOWN');
  });

  test('returns unknown when samples are stale or insufficient', () => {
    expect(resolveMarketStatus({ samples: [{ ...samples[0], capturedAt: '2026-12-22T05:50:00.000Z' }], now })).toBe('UNKNOWN');
  });

  test('respects explicit boolean closed flags', () => {
    expect(isExplicitlyClosedSnapshot({ isMarketOpen: false })).toBe(true);
    expect(resolveMarketStatus({ samples, now, currentStatus: 'OPEN', explicitlyClosed: true })).toBe('CLOSED');
  });

  test.each(['بسته', 'تعطیل', 'closed', ' CLOSE '])('recognizes explicit closed status value: %s', value => {
    expect(isExplicitlyClosedSnapshot({ state: value })).toBe(true);
  });

  test('recognizes the persisted marketState field', () => {
    expect(isExplicitlyClosedSnapshot({ marketState: 'بسته' })).toBe(true);
    expect(isExplicitlyClosedSnapshot({ state: 'بسته' })).toBe(true);
  });

  test('does not classify explicit open labels as closed', () => {
    expect(isExplicitlyClosedSnapshot({ state: 'باز' })).toBe(false);
    expect(isExplicitlyClosedSnapshot({ marketState: 'OPEN' })).toBe(false);
  });
});
