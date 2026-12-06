'use strict';

jest.mock('./config/prisma.cjs', () => ({
  $queryRaw: jest.fn()
}));

const prisma = require('./config/prisma.cjs');
const { validateSnapshotHealth } = require('./services/marketSnapshot.service.cjs');

function makeSymbol(index, options = {}) {
  const symbol = 'SYM' + String(index).padStart(4, '0');
  const row = {
    symbol,
    lastPrice: 100,
    closePrice: 100,
    change: 1,
    changePercent: 1,
    volume: 1000,
    value: 100000
  };
  if (options.includeVolumeAverage) row.volumeAvg1m = 900;
  return row;
}

function makePreviousUniverse(count = 100, volumeAverageCount = 90) {
  return Array.from({ length: count }, (_, index) =>
    makeSymbol(index, { includeVolumeAverage: index < volumeAverageCount })
  );
}

function setActiveSnapshot(symbols) {
  prisma.$queryRaw.mockResolvedValue([{
    id: 13597,
    status: 'ACTIVE',
    symbolCount: symbols.length,
    symbolsJson: JSON.stringify(symbols)
  }]);
}

describe('validateSnapshotHealth tracked-field coverage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('accepts valid universe growth when tracked-field coverage is stable for existing symbols', async () => {
    const previousSymbols = makePreviousUniverse(100, 90);
    setActiveSnapshot(previousSymbols);

    const newSymbols = [
      ...previousSymbols.map(row => ({ ...row })),
      ...Array.from({ length: 50 }, (_, index) => makeSymbol(100 + index))
    ];

    const health = await validateSnapshotHealth(newSymbols);

    expect(health.accepted).toBe(true);
    expect(health.mode).toBe('COMPARE_ACTIVE_GROWTH');
    expect(health.previousCount).toBe(100);
    expect(health.newCount).toBe(150);
    expect(health.intersectionCount).toBe(100);
  });

  test('rejects a real tracked-field coverage regression among previously-known symbols', async () => {
    const previousSymbols = makePreviousUniverse(100, 90);
    setActiveSnapshot(previousSymbols);

    const regressedSymbols = makePreviousUniverse(100, 60);

    await expect(validateSnapshotHealth(regressedSymbols))
      .rejects.toThrow('field coverage regressed for volumeAvg1m');
  });
});
