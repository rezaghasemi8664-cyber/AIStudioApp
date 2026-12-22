'use strict';

const brs = require('../services/brs.service.cjs');

describe('adjusted daily candle close normalization', () => {
  test('prefers official pc close over a distinct last-traded close field', () => {
    const candle = brs._mapAdjustedDailyCandlestickItem({
      date: '2026-12-21',
      open: 15320,
      high: 15440,
      low: 15320,
      close: 15440,
      pc: 15390,
      last: 15440,
      volume: 1064000000
    });
    expect(candle.close).toBe(15390);
    expect(candle.last).toBe(15440);
    expect(candle.lastClosePrice).toBe(15390);
  });

  test('continues to accept close when the provider omits pc', () => {
    const candle = brs._mapAdjustedDailyCandlestickItem({
      date: '2026-12-21',
      open: 15320,
      high: 15440,
      low: 15320,
      close: 15390
    });
    expect(candle.close).toBe(15390);
  });
});
