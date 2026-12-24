'use strict';

jest.mock('../services/brs.service.cjs', () => ({}));
jest.mock('../config/prisma.cjs', () => ({}));
jest.mock('../services/market-daily-history.service.cjs', () => ({}));
jest.mock('../services/sharedMarket.service.cjs', () => ({}));
jest.mock('../services/allSymbolsSnapshot.service.cjs', () => ({}));
jest.mock('../services/central-technical-cache.service.cjs', () => ({}));
jest.mock('../services/codal.provider.cjs', () => ({
  getStatus: () => ({ configured: true, enabled: true }),
  getCompanyReports: jest.fn(async () => ({ success: true, announcements: [] })),
}));
jest.mock('../services/fundamental-analysis.v2.service.cjs', () => ({
  analyzeAnnouncements: jest.fn(async () => ({ score: null, scoreStatus: 'insufficient-data' })),
}));

const codal = require('../services/codal.provider.cjs');
const provider = require('../services/analysis-data.provider.cjs');

test('fundamental analysis reads five stored CODAL pages and disables live BRS fallback', async () => {
  const result = await provider.getFundamentalData('TEST');

  expect(result.data.provider).toBe('CODAL');
  expect(codal.getCompanyReports).toHaveBeenCalledTimes(5);
  for (const [options] of codal.getCompanyReports.mock.calls) {
    expect(options).toMatchObject({ symbol: 'TEST', allowLiveFallback: false });
  }
});
