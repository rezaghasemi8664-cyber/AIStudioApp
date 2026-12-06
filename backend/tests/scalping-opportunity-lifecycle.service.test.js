'use strict';

const lifecycle = require('../services/scalping-opportunity-lifecycle.service.cjs');

describe('scalping opportunity lifecycle isolation', () => {
  test('generates disjoint stable strategy namespaces for each engine', () => {
    const intraday = lifecycle.buildEngineStrategyName('INTRADAY', 'PULLBACK_REVERSAL');
    const swing = lifecycle.buildEngineStrategyName('SWING', 'TREND_PULLBACK');
    expect(intraday).toBe('scalping:intraday:pullback_reversal:v1');
    expect(swing).toBe('scalping:swing:trend_pullback:v1');
    expect(intraday.startsWith(lifecycle.STRATEGY_PREFIX.SWING)).toBe(false);
    expect(swing.startsWith(lifecycle.STRATEGY_PREFIX.INTRADAY)).toBe(false);
  });

  test('expiration scope only targets the selected engine and market date', () => {
    expect(lifecycle.buildEngineActiveWhere('INTRADAY', '2026-12-06')).toEqual({
      marketDate: '2026-12-06',
      status: 'ACTIVE',
      strategyName: { startsWith: 'scalping:intraday:' }
    });
    expect(lifecycle.buildEngineActiveWhere('SWING', '2026-12-06').strategyName)
      .toEqual({ startsWith: 'scalping:swing:' });
  });

  test('builds unique opportunity identity by engine, pattern, symbol and date', () => {
    const a = lifecycle.buildEngineOpportunityIdentity('INTRADAY', 'SUPPORT_REBOUND', '2026-12-06', 'فولاد');
    const b = lifecycle.buildEngineOpportunityIdentity('SWING', 'SUPPORT_REBOUND', '2026-12-06', 'فولاد');
    expect(a.symbol).toBe(b.symbol);
    expect(a.strategyName).not.toBe(b.strategyName);
  });

  test('rejects invalid engine and malformed identifiers', () => {
    expect(() => lifecycle.buildEngineActiveWhere('BOTH', '2026-12-06')).toThrow();
    expect(() => lifecycle.buildEngineStrategyName('SWING', 'bad pattern')).toThrow();
    expect(() => lifecycle.buildEngineActiveWhere('SWING', null)).toThrow();
  });
});
