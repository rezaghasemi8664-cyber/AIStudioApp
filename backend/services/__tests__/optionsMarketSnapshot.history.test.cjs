'use strict';

jest.mock('../../config/prisma.cjs', () => ({}));
jest.mock('../brs.service.cjs', () => ({}));
jest.mock('../sharedMarket.service.cjs', () => ({}));
jest.mock('../../routes/brs.routes.cjs', () => ({}));
jest.mock('../centralMarketCache.service.cjs', () => ({}));

const {
  getOptionSnapshotBucket,
  buildOptionSignalSnapshotRows
} = require('../optionsMarketSnapshot.service.cjs');

describe('options market history helpers', () => {
  test('aligns snapshots to unique 15-minute buckets', () => {
    const input = new Date('2026-12-20T05:42:31.000Z');
    expect(getOptionSnapshotBucket(input).toISOString()).toBe('2026-12-20T05:30:00.000Z');
  });

  test('stores the ranked candidate with its exact contemporaneous contract quote', () => {
    const contracts = [{
      l18: 'ضشنا۱۳۰۸',
      base_l18: 'شپنا',
      bestAskPrice: 1349,
      bestBidPrice: 1300,
      underlyingLastPrice: 15790
    }];
    const analysis = {
      ranked: [{
        symbol: 'ضشنا۱۳۰۸',
        baseSymbol: 'شپنا',
        kind: 'call',
        score: 91,
        entryPrice: 1349,
        exitPrice: 1300,
        spreadPercent: 3.7,
        days: 24
      }]
    };
    const snapshotAt = new Date('2026-12-20T05:45:00.000Z');
    const rows = buildOptionSignalSnapshotRows(contracts, analysis, 42, snapshotAt);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      snapshotHistoryId: 42,
      contractSymbol: 'ضشنا۱۳۰۸',
      baseSymbol: 'شپنا',
      optionKind: 'call',
      score: 91,
      entryPrice: 1349,
      exitPrice: 1300,
      expiryDays: 24
    });
    const saved = JSON.parse(rows[0].signalJson);
    expect(saved.contract.bestAskPrice).toBe(1349);
    expect(saved.contract.bestBidPrice).toBe(1300);
    expect(rows[0].snapshotAt).toBe(snapshotAt);
  });

  test('does not create signal rows when no ranked suggestions exist', () => {
    expect(buildOptionSignalSnapshotRows([], { ranked: [] }, 7, new Date())).toEqual([]);
  });
});
