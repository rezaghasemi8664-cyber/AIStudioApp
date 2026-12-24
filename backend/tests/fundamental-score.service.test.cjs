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
    expect(result).toMatchObject({ status: 'calculated', coverage: 0.6, score: 70 });
    expect(result.score).toBeLessThan(100);
  });

  test('scores a complete five-dimension report on the full scale', () => {
    const result = calculateFundamentalScore({ revenue: { value: 5000 }, operatingProfit: { value: 1000 }, netProfit: { value: 1500 }, assets: { value: 8000 }, liabilities: { value: 3000 }, equity: { value: 5000 }, eps: { value: 100 } });
    expect(result).toMatchObject({ status: 'calculated', coverage: 0.8, score: 76 });
  });
});


describe('fundamental data quality guards', () => {
  test('rejects a filing with zero or negative revenue instead of scoring its remaining dimensions', () => {
    const result = calculateFundamentalScore({
      revenue: { value: -805475 },
      netProfit: { value: 18633345 },
      assets: { value: 100000000 },
      liabilities: { value: 59482284 },
      equity: { value: 40517716 },
      eps: { value: 932 },
    });
    expect(result).toMatchObject({
      score: null,
      status: 'invalid-data',
      dataQuality: { valid: false },
    });
    expect(result.dataQuality.errors.map(item => item.code)).toContain('REVENUE_NOT_POSITIVE');
  });

  test('rejects implausible net and operating margins such as a corrupted revenue extraction', () => {
    const result = calculateFundamentalScore({
      revenue: { value: 139 },
      netProfit: { value: 2998740 },
      operatingProfit: { value: 3100000 },
      assets: { value: 10000000 },
      liabilities: { value: 1171270 },
      equity: { value: 8828730 },
      eps: { value: 476 },
    });
    expect(result.score).toBeNull();
    expect(result.status).toBe('invalid-data');
    expect(result.dataQuality.errors.map(item => item.code)).toEqual(
      expect.arrayContaining(['NET_MARGIN_OUT_OF_RANGE', 'OPERATING_MARGIN_OUT_OF_RANGE'])
    );
  });

  test('rejects concatenated or otherwise corrupted profit figures that create extreme margins and ROE', () => {
    const result = calculateFundamentalScore({
      revenue: { value: 3850195001405 },
      netProfit: { value: 31950980031950980 },
      assets: { value: 5000000000000 },
      liabilities: { value: 2000000000000 },
      equity: { value: 3000000000000 },
      eps: { value: null },
    });
    expect(result.score).toBeNull();
    expect(result.status).toBe('invalid-data');
    expect(result.dataQuality.errors.map(item => item.code)).toContain('NET_MARGIN_OUT_OF_RANGE');
  });

  test('keeps plausible filings scoreable while exposing high leverage as a warning', () => {
    const result = calculateFundamentalScore({
      revenue: { value: 47607620 },
      operatingProfit: { value: 1113420 },
      netProfit: { value: 3084017 },
      assets: { value: 100000000 },
      liabilities: { value: 90938119 },
      equity: { value: 9091881 },
      eps: { value: 617 },
    });
    expect(result.status).toBe('calculated');
    expect(result.score).not.toBeNull();
    expect(result.dataQuality.valid).toBe(true);
    expect(result.dataQuality.warnings.map(item => item.code)).toContain('HIGH_LEVERAGE');
  });

  test('does not treat non-numeric booleans as financial values', () => {
    const result = calculateFundamentalScore({
      revenue: { value: true },
      netProfit: { value: 10 },
      eps: { value: 1 },
    });
    expect(result.status).toBe('insufficient-data');
    expect(result.score).toBeNull();
  });
});


describe('EPS and ROE scoring safeguards', () => {
  const completeMetrics = () => ({
    revenue: { value: 100 },
    operatingProfit: { value: 20 },
    netProfit: { value: 15 },
    assets: { value: 100 },
    liabilities: { value: 40 },
    equity: { value: 60 },
    eps: { value: 1200 },
  });

  test('positive absolute EPS receives limited points rather than full points', () => {
    const result = calculateFundamentalScore(completeMetrics());
    const eps = result.components.find(item => item.key === 'eps');
    expect(eps).toMatchObject({ score: 10, max: 20 });
  });

  test('does not calculate ROE from ending equity without average equity and period duration', () => {
    const result = calculateFundamentalScore(completeMetrics());
    expect(result.components.some(item => item.key === 'roe')).toBe(false);
  });

  test('annualizes ROE only when average equity and period duration are available', () => {
    const metrics = completeMetrics();
    metrics.equity.averageValue = 55;
    metrics.netProfit.periodDays = 180;
    const result = calculateFundamentalScore(metrics);
    const roe = result.components.find(item => item.key === 'roe');
    expect(roe).toBeDefined();
    expect(roe.value).toBeCloseTo((15 / 55) * (365 / 180), 8);
  });
});
