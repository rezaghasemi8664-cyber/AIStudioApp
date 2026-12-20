'use strict';

const { refreshValuableSymbolPrices } = require('../services/valuableSymbols.priceRefresh.cjs');

const now = new Date('2026-12-20T12:00:00.000Z');
const marketRow = (symbol, lastPrice = 110) => ({
  symbol,
  lastPrice,
  updatedAt: new Date('2026-12-20T11:59:00.000Z'),
  isStale: false
});
const candidate = (symbol, entryConfirmation, rsi14, overrides = {}) => ({
  symbol,
  currentPrice: 110,
  entryPrice: 110,
  targetPrice: 120,
  stopLoss: 100,
  support: 95,
  sma20: 100,
  rsi14,
  entryConfirmation,
  ...overrides
});

describe('refreshValuableSymbolPrices setup-aligned validation', () => {
  test('keeps a confirmed trend-continuation candidate when RSI is above 68 and at most 82', () => {
    const rows = refreshValuableSymbolPrices(
      [candidate('TREND', 'trend-continuation', 81)],
      [marketRow('TREND')],
      now,
      false
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].rsi14).toBe(81);
  });

  test('keeps a support-pullback candidate without applying a fixed upper RSI cap', () => {
    const rows = refreshValuableSymbolPrices(
      [candidate('SUPPORT', 'support-pullback', 85)],
      [marketRow('SUPPORT')],
      now,
      false
    );

    expect(rows).toHaveLength(1);
  });

  test('rejects breakout/retest candidates above the engine RSI ceiling', () => {
    const reasons = [];
    const rows = refreshValuableSymbolPrices(
      [candidate('BREAKOUT', 'breakout-retest', 81)],
      [marketRow('BREAKOUT')],
      now,
      false,
      reason => reasons.push(reason)
    );

    expect(rows).toHaveLength(0);
    expect(reasons).toContain('rsi_incompatible_with_entry_setup');
  });

  test('uses the same small SMA tolerance as the technical engine', () => {
    const rows = refreshValuableSymbolPrices(
      [candidate('SMA', 'trend-continuation', 60, { sma20: 110.4 })],
      [marketRow('SMA')],
      now,
      false
    );

    expect(rows).toHaveLength(1);
  });

  test('still rejects missing market rows and invalid prices', () => {
    const reasons = [];
    const rows = refreshValuableSymbolPrices(
      [
        candidate('MISSING', 'trend-continuation', 60),
        candidate('INVALID', 'trend-continuation', 60)
      ],
      [marketRow('INVALID', 0)],
      now,
      false,
      reason => reasons.push(reason)
    );

    expect(rows).toHaveLength(0);
    expect(reasons).toContain('missing_market_row');
    expect(reasons).toContain('invalid_current_price');
  });

  test('still rejects a price that has broken the cached support', () => {
    const rows = refreshValuableSymbolPrices(
      [candidate('BROKEN', 'trend-continuation', 60)],
      [marketRow('BROKEN', 95)],
      now,
      false
    );

    expect(rows).toHaveLength(0);
  });
});
