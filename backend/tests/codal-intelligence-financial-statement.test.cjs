'use strict';

const mockSnapshot = {
  getCodalSnapshotFromCache: jest.fn(),
  getArchivedReports: jest.fn(),
  isIssuerFinancialStatement: item => require('../services/codal-financial-statement.utils.cjs').isFinancialStatementTitle(item.title || item.Title)
};
const mockProvider = { getCompanyReports: jest.fn() };
jest.mock('../services/codalSnapshot.service.cjs', () => mockSnapshot);
jest.mock('../services/codal.provider.cjs', () => mockProvider);

const { getReports } = require('../services/codalIntelligence.service.cjs');

beforeEach(() => {
  jest.clearAllMocks();
  mockSnapshot.getCodalSnapshotFromCache.mockResolvedValue({ snapshotId: 'snapshot-1', fetchedAt: '2026-12-11T00:00:00.000Z', announcements: [] });
  mockSnapshot.getArchivedReports.mockResolvedValue([]);
  mockProvider.getCompanyReports.mockResolvedValue({ announcements: [], provider: 'CODAL_DB_SNAPSHOT' });
});

test('monthly and explanatory cache rows do not suppress the issuer fallback', async () => {
  mockSnapshot.getCodalSnapshotFromCache.mockResolvedValue({
    snapshotId: 'snapshot-1', announcements: [
      { l18: 'دقاضی', l30: 'شرکت داروسازی', title: 'گزارش فعالیت ماهانه دوره منتهی به آذر' },
      { l18: 'دقاضی', l30: 'شرکت داروسازی', title: 'توضیحات در خصوص اطلاعات و صورت های مالی منتشر شده' }
    ]
  });
  mockProvider.getCompanyReports.mockResolvedValue({
    announcements: [{ l18: 'دقاضی', l30: 'شرکت داروسازی', title: 'صورت‌های مالی میان‌دوره‌ای' }],
    fallbackReason: 'NO_ISSUER_FINANCIAL_STATEMENT_IN_ACTIVE_SNAPSHOT',
    fetchedAt: '2026-12-12T00:00:00.000Z'
  });
  const result = await getReports({ symbol: 'دقاضی' });
  expect(mockProvider.getCompanyReports).toHaveBeenCalledTimes(1);
  expect(result.fallbackUsed).toBe(true);
  expect(result.items.some(item => /صورت‌های مالی/.test(item.title))).toBe(true);
});

test('archived issuer statements are reused without a provider request', async () => {
  mockSnapshot.getArchivedReports.mockResolvedValue([
    { l18: 'دقاضی', l30: 'شرکت داروسازی', title: 'صورت‌های مالی میان‌دوره‌ای', datePublish: '1405-09-10' }
  ]);
  const result = await getReports({ symbol: 'دقاضی', allowLiveFallback: true });
  expect(mockProvider.getCompanyReports).not.toHaveBeenCalled();
  expect(result.items).toHaveLength(1);
  expect(result.source).toBe('codal-db-snapshot+archive');
});

test('matches Persian symbol variants with ZWNJ and spaces', async () => {
  mockSnapshot.getCodalSnapshotFromCache.mockResolvedValue({
    snapshotId: 'snapshot-1', announcements: [
      { l18: 'فن آوا', l30: 'شرکت فن آوا', title: 'صورت‌های مالی سالانه' }
    ]
  });
  const result = await getReports({ symbol: 'فن‌آوا' });
  expect(mockProvider.getCompanyReports).not.toHaveBeenCalled();
  expect(result.items).toHaveLength(1);
});

test('classifies explanatory disclosures as other, not financial statements', () => {
  const { classifyReport } = require('../services/codalIntelligence.service.cjs');
  expect(classifyReport('توضیحات در خصوص اطلاعات و صورت های مالی منتشر شده', '')).toBe('other');
  expect(classifyReport('گزارش فعالیت ماهانه دوره منتهی به آذر', '')).toBe('monthly-performance');
  expect(classifyReport('صورت‌های مالی میان‌دوره‌ای', '')).toBe('financial-statement');
});
