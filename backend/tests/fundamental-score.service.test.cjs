'use strict';

const { calculateFundamentalScore, MIN_FUNDAMENTAL_SCORE_COVERAGE } = require('../services/fundamental-score.service.cjs');

describe('fundamental score coverage', () => {
  test('does not issue a score when fewer than three of five dimensions are available', () => {
    const result = calculateFundamentalScore({ eps: { value: 100 }, netProfit: { value: 1000 }, revenue: { value: 5000 } });
    expect(MIN_FUNDAMENTAL_SCORE_COVERAGE).toBe(0.6);
    expect(result).toMatchObject({ score: null, status: 'insufficient-data', coverage: 0.4 });
  });

  test('uses a neutral contribution for missing dimensions instead of normalizing a partial sample to 100', () => {
    const result = calculateFundamentalScore({ revenue: { value: 5000 }, operatingProfit: { value: 1000 }, netProfit: { value: 1500 }, eps: { value: 100 } });
    expect(result).toMatchObject({ status: 'calculated', coverage: 0.6, score: 80 });
    expect(result.score).toBeLessThan(100);
  });

  test('scores a complete five-dimension report on the full scale', () => {
    const result = calculateFundamentalScore({ revenue: { value: 5000 }, operatingProfit: { value: 1000 }, netProfit: { value: 1500 }, assets: { value: 8000 }, liabilities: { value: 3000 }, equity: { value: 5000 }, eps: { value: 100 } });
    expect(result).toMatchObject({ status: 'calculated', coverage: 1, score: 96 });
  });
});
