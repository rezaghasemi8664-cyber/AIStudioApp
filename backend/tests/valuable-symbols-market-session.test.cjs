'use strict';

const { resolveValuableSymbolsMarketSession } = require('../services/valuableSymbols.marketSession.cjs');

describe('valuable symbols central market status', () => {
  test('reports CLOSED when the central market snapshot is explicitly closed', () => {
    expect(resolveValuableSymbolsMarketSession({
      marketStatus: 'CLOSED',
      marketStatusConfirmed: false,
      isStale: false,
      updatedAt: '2026-12-22T07:30:00.000Z'
    })).toMatchObject({
      status: 'CLOSED',
      isOpen: false,
      source: 'central-market-current'
    });
  });

  test('reports OPEN only for a fresh, centrally confirmed OPEN snapshot', () => {
    expect(resolveValuableSymbolsMarketSession({
      marketStatus: 'OPEN',
      marketStatusConfirmed: true,
      isStale: false
    })).toMatchObject({ status: 'OPEN', isOpen: true });
  });

  test.each([
    ['unconfirmed OPEN', { marketStatus: 'OPEN', marketStatusConfirmed: false, isStale: false }],
    ['stale OPEN', { marketStatus: 'OPEN', marketStatusConfirmed: true, isStale: true }],
    ['OPEN_PENDING normalized without confirmation', { marketStatus: 'OPEN', marketStatusConfirmed: false, isStale: false }],
    ['missing snapshot', null],
    ['unknown snapshot', { marketStatus: 'UNKNOWN', marketStatusConfirmed: false, isStale: false }]
  ])('fails closed for %s', (_label, snapshot) => {
    expect(resolveValuableSymbolsMarketSession(snapshot)).toMatchObject({
      status: 'UNKNOWN',
      isOpen: false
    });
  });
});
