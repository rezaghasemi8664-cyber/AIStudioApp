'use strict';

const {
  getMarketSessionProgress,
  isMarketSessionOpenNow,
  isAllSymbolsRefreshWindowNow,
  tehranDateKey
} = require('../services/market-session-clock.service.cjs');

describe('shared Tehran market session clock', () => {
  test('calculates elapsed fraction using the existing 09:00-12:30 Tehran session', () => {
    const progress = getMarketSessionProgress(new Date('2026-12-08T07:45:00.000Z'));
    expect(progress.elapsedMinutes).toBe(135);
    expect(progress.sessionMinutes).toBe(210);
    expect(progress.elapsedFraction).toBeCloseTo(135 / 210, 4);
  });

  test('keeps the live session open through 12:30 Tehran and preserves after-hours refresh window', () => {
    expect(isMarketSessionOpenNow(new Date('2026-12-08T08:59:00.000Z'))).toBe(true);
    expect(isMarketSessionOpenNow(new Date('2026-12-08T09:00:00.000Z'))).toBe(true);
    expect(isMarketSessionOpenNow(new Date('2026-12-08T09:01:00.000Z'))).toBe(false);
    expect(isAllSymbolsRefreshWindowNow(new Date('2026-12-08T15:00:00.000Z'))).toBe(true);
  });

  test('uses Tehran date independently of server timezone', () => {
    expect(tehranDateKey(new Date('2026-12-07T21:00:00.000Z'))).toBe('2026-12-08');
  });

  test('does not provide a session fraction outside the live trading session', () => {
    expect(getMarketSessionProgress(new Date('2026-12-08T09:00:00.000Z'))).toBeNull();
    expect(getMarketSessionProgress(new Date('2026-12-11T07:45:00.000Z'))).toBeNull();
  });
});
