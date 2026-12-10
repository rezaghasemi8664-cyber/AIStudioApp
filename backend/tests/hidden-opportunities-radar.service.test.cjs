'use strict';

const {
  calculateRsi,
  calculateIndicators,
  scoreOpportunity
} = require('../services/hidden-opportunities-radar.service.cjs');

describe('hidden opportunities radar deterministic rules', () => {
  test('RSI returns 100 for uninterrupted gains and 50 for flat prices', () => {
    expect(calculateRsi(Array.from({ length: 16 }, (_, index) => 100 + index), 14)).toBe(100);
    expect(calculateRsi(Array.from({ length: 16 }, () => 100), 14)).toBe(50);
  });

  test('requires enough adjusted candles and historical volume before scoring', () => {
    const adjusted = Array.from({ length: 54 }, (_, index) => ({
      close: 100 + index, high: 102 + index, low: 98 + index
    }));
    const volumes = Array.from({ length: 20 }, () => ({ volume: 1000 }));
    expect(calculateIndicators(adjusted, volumes, { lastPrice: 160, tradeVolume: 3000 }, new Date('2026-12-10T06:30:00.000Z'))).toBeNull();
    expect(calculateIndicators([...adjusted, { close: 155, high: 157, low: 153 }], volumes.slice(0, 19), { lastPrice: 160, tradeVolume: 3000 }, new Date('2026-12-10T06:30:00.000Z'))).toBeNull();
  });

  test('keeps early signals separate until all confirmation conditions pass', () => {
    const indicators = {
      priceAboveSma20: true,
      sma20AboveSma50: true,
      nearTwentyDayHigh: true,
      earlyVolume: true,
      positiveRealFlow: true,
      rsiHealthy: true,
      breakout: false,
      strongVolume: false,
      rsiConfirmed: true
    };
    const early = scoreOpportunity(indicators);
    expect(early.group).toBe('early');
    expect(early.score).toBe(100);

    const confirmed = scoreOpportunity({ ...indicators, breakout: true, strongVolume: true });
    expect(confirmed.group).toBe('confirmed');
  });

  test('does not create an opportunity below the deterministic early threshold', () => {
    const result = scoreOpportunity({
      priceAboveSma20: false,
      sma20AboveSma50: false,
      nearTwentyDayHigh: true,
      earlyVolume: false,
      positiveRealFlow: false,
      rsiHealthy: true,
      breakout: false,
      strongVolume: false,
      rsiConfirmed: true
    });
    expect(result).toBeNull();
  });

  test('confirmed classification requires positive real flow and a breakout', () => {
    const base = {
      priceAboveSma20: true,
      sma20AboveSma50: true,
      nearTwentyDayHigh: true,
      earlyVolume: true,
      positiveRealFlow: true,
      rsiHealthy: true,
      breakout: true,
      strongVolume: true,
      rsiConfirmed: true
    };
    expect(scoreOpportunity({ ...base, positiveRealFlow: false }).group).toBe('early');
    expect(scoreOpportunity({ ...base, breakout: false }).group).toBe('early');
  });
});
