'use strict';

jest.mock('../services/optionsMarketSnapshot.service.cjs', () => ({}));

const { isOptionsMarketTradingWindow } = require('./optionsMarket.cron.cjs');

describe('options market capture window', () => {
  test('allows the 09:00 opening boundary on a confirmed trading day', () => {
    expect(isOptionsMarketTradingWindow(new Date('2026-12-22T05:30:00.000Z'))).toBe(true);
  });

  test('allows the 12:30 final snapshot boundary', () => {
    expect(isOptionsMarketTradingWindow(new Date('2026-12-22T09:00:00.000Z'))).toBe(true);
  });

  test('blocks times after 12:30', () => {
    expect(isOptionsMarketTradingWindow(new Date('2026-12-22T09:01:00.000Z'))).toBe(false);
  });

  test('blocks official holidays before any refresh can be scheduled', () => {
    expect(isOptionsMarketTradingWindow(new Date('2026-12-23T05:30:00.000Z'))).toBe(false);
  });
});
