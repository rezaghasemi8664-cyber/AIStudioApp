'use strict';

const { parseEngineFilter, describeOpportunityEngine } = require('../services/scalping-opportunity-api.service.cjs');

describe('scalping opportunity API engine contract', () => {
  test('accepts supported engine names and defaults to all', () => {
    expect(parseEngineFilter(undefined)).toBeNull();
    expect(parseEngineFilter('intraday')).toBe('INTRADAY');
    expect(parseEngineFilter('SWING')).toBe('SWING');
  });

  test('rejects unknown engine filters', () => {
    expect(() => parseEngineFilter('both')).toThrow('Unsupported scalping engine filter');
    try { parseEngineFilter('both'); } catch (error) { expect(error.code).toBe('INVALID_SCALPING_ENGINE'); }
  });

  test('maps namespaced strategy identity without misclassifying legacy records', () => {
    expect(describeOpportunityEngine('scalping:intraday:pullback_reversal:v1')).toEqual({
      engine: 'INTRADAY', pattern: 'PULLBACK_REVERSAL'
    });
    expect(describeOpportunityEngine('scalping:swing:trend_pullback:v1')).toEqual({
      engine: 'SWING', pattern: 'TREND_PULLBACK'
    });
    expect(describeOpportunityEngine('technical-breakout-atr-v1')).toEqual({
      engine: 'LEGACY', pattern: null
    });
  });
});
