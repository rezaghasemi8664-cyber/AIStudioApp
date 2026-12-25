'use strict';

const {
  extractLegacyIndexValues,
  isCoverageSufficient,
} = require('./marketRadarHistory.service.cjs');

describe('market radar historical coverage', () => {
  test('reads index values from legacy nested snapshots', () => {
    expect(extractLegacyIndexValues(JSON.stringify({ type: 'index', data: { index: 2450000, index_equalWeight: 810000 } })))
      .toEqual({ overallIndex: 2450000, equalIndex: 810000 });
  });

  test('ignores malformed legacy JSON instead of inventing an index', () => {
    expect(extractLegacyIndexValues('{invalid-json')).toEqual({ overallIndex: null, equalIndex: null });
  });

  test('accepts a one-year series with complete start and end coverage', () => {
    expect(isCoverageSufficient('1y', '2025-12-22', '2025-12-25', '2026-12-20', '2026-12-22')).toBe(true);
  });

  test('rejects a one-year series that only contains a few months', () => {
    expect(isCoverageSufficient('1y', '2025-12-22', '2026-08-22', '2026-12-20', '2026-12-22')).toBe(false);
  });

  test('rejects a six-month series with insufficient start coverage', () => {
    expect(isCoverageSufficient('6m', '2026-06-19', '2026-08-22', '2026-12-20', '2026-12-22')).toBe(false);
  });

  test('rejects a series whose latest valid index point is stale', () => {
    expect(isCoverageSufficient('3m', '2026-09-20', '2026-09-20', '2026-11-20', '2026-12-22')).toBe(false);
  });
});
