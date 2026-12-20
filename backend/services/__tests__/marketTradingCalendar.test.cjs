'use strict';

const {
  getMarketTradingDayStatus,
  isMarketTradingDay
} = require('../marketTradingCalendar.service.cjs');

describe('Tehran market trading calendar', () => {
  test('allows a regular Saturday-to-Wednesday session day not listed as a holiday', () => {
    const date = new Date('2026-12-22T05:30:00.000Z'); // 1405-10-01, Tuesday, 09:00 Tehran
    expect(getMarketTradingDayStatus(date)).toMatchObject({
      isTradingDay: true,
      reason: 'open',
      dateKey: '1405-10-01'
    });
  });

  test('blocks an official holiday even when it falls on a normal trading weekday', () => {
    const date = new Date('2026-12-23T05:30:00.000Z'); // 1405-10-02, Wednesday
    expect(getMarketTradingDayStatus(date)).toMatchObject({
      isTradingDay: false,
      reason: 'official-holiday',
      dateKey: '1405-10-02'
    });
  });

  test('blocks Thursday and Friday', () => {
    expect(isMarketTradingDay(new Date('2026-12-24T05:30:00.000Z'))).toBe(false);
    expect(isMarketTradingDay(new Date('2026-12-25T05:30:00.000Z'))).toBe(false);
  });

  test('fails closed when the Jalali year has no maintained calendar', () => {
    expect(getMarketTradingDayStatus(new Date('2027-03-21T05:30:00.000Z'))).toMatchObject({
      isTradingDay: false,
      reason: 'calendar-unavailable'
    });
  });
});
