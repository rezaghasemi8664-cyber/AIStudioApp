'use strict';

const technical = require('../services/technical-analysis.v11.service.cjs');
const deterministic = require('../services/deterministic-stock-analysis.service.cjs');

describe('deterministic price levels', () => {
  test('detects swing support and resistance zones instead of only absolute extremes', () => {
    const candles = [];
    for (let i = 0; i < 80; i++) {
      const close = 100 + Math.sin(i / 3) * 8 + i * 0.15;
      candles.push({ open: close, close, high: close + 2, low: close - 2, volume: 1000 });
    }
    const result = technical.supportResistance(candles, 60);
    expect(result.method).toBe('confirmed-swing-pivots-clustered');
    expect(result.supportZones.length).toBeGreaterThan(0);
    expect(result.resistanceZones.length).toBeGreaterThan(0);
    expect(result.support).toBe(result.supportZones[0].price);
    expect(result.resistance).toBe(result.resistanceZones[0].price);
    expect(result.support).toBeLessThan(candles[candles.length - 1].close);
    expect(result.resistance).toBeGreaterThan(candles[candles.length - 1].close);
  });

  test('returns distinct target levels and risk/reward diagnostics', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({
      open: 100 + i * 0.1, close: 100 + i * 0.1,
      high: 102 + i * 0.1, low: 98 + i * 0.1, volume: 1000
    }));
    const result = deterministic.buildSignals({
      currentPrice: 105,
      indicators: { atr14: 1.5, ema20: 103 },
      supportResistance: {
        supportZones: [
          { price: 101, lower: 100, upper: 102, touches: 2 },
          { price: 96, lower: 95, upper: 97, touches: 3 }
        ],
        resistanceZones: [
          { price: 110, lower: 109, upper: 111, touches: 2 },
          { price: 120, lower: 119, upper: 121, touches: 3 }
        ]
      }
    }, candles);
    const targets = Object.values(result.targets);
    expect(targets.length).toBeGreaterThan(0);
    expect(targets.length).toBeLessThanOrEqual(3);
    expect(new Set(targets).size).toBe(targets.length);
    expect(result.stopLoss).toBeLessThan(result.entryPoints[0].price);
    expect(result.riskReward).not.toBeUndefined();
    expect(Array.isArray(result.riskWarnings)).toBe(true);
  });

  test('blocks chasing price when current market price is far above the planned entry zone', () => {
    const candles = Array.from({ length: 60 }, (_, i) => ({
      open: 100 + i * 0.1, close: 100 + i * 0.1,
      high: 102 + i * 0.1, low: 98 + i * 0.1, volume: 1000
    }));
    const result = deterministic.buildSignals({
      currentPrice: 100,
      indicators: { atr14: 2, ema20: 96 },
      supportResistance: {
        supportZones: [{ price: 80, lower: 79, upper: 81, touches: 3 }],
        resistanceZones: [{ price: 110, lower: 109, upper: 111, touches: 2 }]
      }
    }, candles);
    expect(result.entryStatus).toBe('too_far');
    expect(result.entryDistancePercent).toBeGreaterThan(result.entryDistanceLimit);
    expect(result.currentPriceRiskReward).toBeGreaterThanOrEqual(1.5);
    expect(result.riskWarnings.some(x => x.includes('تعقیب قیمت'))).toBe(true);
  });
});
