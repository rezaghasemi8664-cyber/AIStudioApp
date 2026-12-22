'use strict';

const { calculateGiftSubscriptionDates } = require('../services/adminUserGiftSubscription.service.cjs');

describe('calculateGiftSubscriptionDates', () => {
  const now = new Date('2026-12-22T06:00:00.000Z');

  test('starts an expired subscription from today and grants the full gift duration', () => {
    const result = calculateGiftSubscriptionDates({
      currentSubscription: null,
      legacyStart: '2026-11-01T00:00:00.000Z',
      legacyEnd: '2026-12-20T00:00:00.000Z',
      now,
      days: 10,
    });

    expect(result.startsAt).toEqual(now);
    expect(result.expiresAt).toEqual(new Date('2027-01-01T06:00:00.000Z'));
    expect(result.hasCurrent).toBe(false);
  });

  test('extends an active subscription from its current expiry and preserves its start date', () => {
    const currentSubscription = {
      startsAt: '2026-12-01T00:00:00.000Z',
      expiresAt: '2026-12-28T00:00:00.000Z',
    };
    const result = calculateGiftSubscriptionDates({
      currentSubscription,
      legacyStart: currentSubscription.startsAt,
      legacyEnd: currentSubscription.expiresAt,
      now,
      days: 5,
    });

    expect(result.startsAt).toEqual(new Date(currentSubscription.startsAt));
    expect(result.expiresAt).toEqual(new Date('2027-01-02T00:00:00.000Z'));
    expect(result.hasCurrent).toBe(true);
  });

  test('starts today when there is no usable subscription end date', () => {
    const result = calculateGiftSubscriptionDates({
      currentSubscription: null,
      legacyStart: null,
      legacyEnd: null,
      now,
      days: 3,
    });

    expect(result.startsAt).toEqual(now);
    expect(result.expiresAt).toEqual(new Date('2026-12-25T06:00:00.000Z'));
  });
});
