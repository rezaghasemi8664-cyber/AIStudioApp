'use strict';

jest.mock('../config/prisma.cjs', () => ({
  $queryRaw: jest.fn(async () => []),
}));
jest.mock('../services/centralMarketCache.service.cjs', () => ({}));

const snapshot = require('../services/codalSnapshot.service.cjs');

test('snapshot-only issuer lookup returns empty data instead of invoking live fallback', async () => {
  const result = await snapshot.getCompanyReports({
    symbol: 'TEST',
    page: 1,
    allowLiveFallback: false,
  });

  expect(result).toMatchObject({
    success: true,
    provider: 'CODAL_DB_SNAPSHOT',
    symbol: 'TEST',
    announcements: [],
    countAnnouncement: 0,
    fallbackReason: 'LIVE_FALLBACK_DISABLED',
  });
});
