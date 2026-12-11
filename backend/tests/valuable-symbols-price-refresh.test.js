'use strict';

const { refreshValuableSymbolPrices } = require('../services/valuableSymbols.priceRefresh.cjs');

function cachedItem(overrides = {}) {
  return {
    symbol: 'مثقال',
    currentPrice: 206748,
    entryPrice: 206748,
    targetPrice: 207000,
    stopLoss: 205000,
    support: 205000,
    sma20: 200000,
    rsi14: 56,
    fundamental: { score: 80, source: 'codal' },
    ...overrides
  };
}

describe('valuable-symbols current price refresh', () => {
  const now = new Date('2026-10-12T06:00:00.000Z');

  test('refreshes display price without re-anchoring entry, target, or stop to stale technical levels', () => {
    const result = refreshValuableSymbolPrices(
      [cachedItem()],
      [{
        symbol: 'مثقال',
        lastPrice: 206700,
        updatedAt: '2026-10-12T05:59:00.000Z',
        isStale: false
      }],
      now,
      true
    );

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      symbol: 'مثقال',
      currentPrice: 206700,
      entryPrice: 206748,
      targetPrice: 207000,
      stopLoss: 205000,
      entryPriceDriftPercent: 0.02,
      marketDataAgeMinutes: 1,
      marketStatus: 'OPEN',
      fundamental: { score: 80, source: 'codal' }
    });
  });

  test('does not return cached prices when the shared market row is stale or too old during market hours', () => {
    const result = refreshValuableSymbolPrices(
      [cachedItem(), cachedItem({ symbol: 'OLD' })],
      [
        { symbol: 'مثقال', lastPrice: 206700, updatedAt: '2026-10-12T05:40:00.000Z', isStale: false },
        { symbol: 'OLD', lastPrice: 100, updatedAt: '2026-10-12T05:59:00.000Z', isStale: true }
      ],
      now,
      true
    );

    expect(result).toEqual([]);
  });

  test('omits recommendations whose latest market price no longer meets the cached technical risk rules', () => {
    const result = refreshValuableSymbolPrices(
      [cachedItem()],
      [{ symbol: 'مثقال', lastPrice: 204000, updatedAt: now, isStale: false }],
      now,
      true
    );

    expect(result).toEqual([]);
  });

  test('reports why cached valuable symbols are filtered from the live response', () => {
    const reasons = {};
    const result = refreshValuableSymbolPrices(
      [cachedItem(), cachedItem({ symbol: 'OLD' }), cachedItem({ symbol: 'BELOW-SMA', support: 190000 })],
      [
        { symbol: 'مثقال', lastPrice: 206700, updatedAt: '2026-10-12T05:40:00.000Z', isStale: false },
        { symbol: 'OLD', lastPrice: 206700, updatedAt: '2026-10-12T05:59:00.000Z', isStale: true },
        { symbol: 'BELOW-SMA', lastPrice: 199000, updatedAt: '2026-10-12T05:59:00.000Z', isStale: false }
      ],
      now,
      true,
      reason => { reasons[reason] = (reasons[reason] || 0) + 1; }
    );

    expect(result).toEqual([]);
    expect(reasons).toEqual({
      market_price_too_old: 1,
      market_row_stale: 1,
      current_price_below_sma20: 1
    });
  });


  test('rejects refreshed prices when they drift more than one percent from the evaluated setup', () => {
    const reasons = [];
    const result = refreshValuableSymbolPrices(
      [cachedItem()],
      [{ symbol: cachedItem().symbol, lastPrice: 209000, updatedAt: now, isStale: false }],
      now,
      true,
      reason => reasons.push(reason)
    );
    expect(result).toEqual([]);
    expect(reasons).toContain('technical_setup_price_drifted');
  });

  test('does not synthesize a current price when no shared market row exists', () => {
    expect(refreshValuableSymbolPrices([cachedItem()], [], now, false)).toEqual([]);
  });

  test('shows the latest persisted price after close when the market row is marked stale but within the allowed age', () => {
    const closedNow = new Date('2026-10-12T16:00:00.000Z');
    const result = refreshValuableSymbolPrices(
      [cachedItem()],
      [{
        symbol: 'مثقال',
        lastPrice: 206700,
        updatedAt: '2026-10-12T12:00:00.000Z',
        isStale: true
      }],
      closedNow,
      false
    );

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      symbol: 'مثقال',
      currentPrice: 206700,
      entryPrice: 206748,
      targetPrice: 207000,
      stopLoss: 205000,
      marketStatus: 'CLOSED'
    });
  });
});
