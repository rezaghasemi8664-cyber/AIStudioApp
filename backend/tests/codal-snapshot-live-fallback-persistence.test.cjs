'use strict';

jest.mock('../config/prisma.cjs', () => ({
  $queryRaw: jest.fn(),
  $queryRawUnsafe: jest.fn(),
  $executeRaw: jest.fn(),
  $transaction: jest.fn()
}));

jest.mock('../services/centralMarketCache.service.cjs', () => ({
  set: jest.fn(() => true),
  getOrLoad: jest.fn()
}));

const prisma = require('../config/prisma.cjs');
const centralCache = require('../services/centralMarketCache.service.cjs');
const codalSnapshot = require('../services/codalSnapshot.service.cjs');

describe('CODAL issuer fallback snapshot persistence', () => {
  const originalEnv = {
    BRS_CODAL_URL: process.env.BRS_CODAL_URL,
    BRS_API_KEY: process.env.BRS_API_KEY,
    CODAL_DAILY_REQUEST_LIMIT: process.env.CODAL_DAILY_REQUEST_LIMIT
  };
  let activeRows;
  let archiveRows;
  let cachedArchiveRows;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BRS_CODAL_URL = 'https://api.example.test/codal';
    process.env.BRS_API_KEY = 'test-key';
    delete process.env.CODAL_DAILY_REQUEST_LIMIT;
    activeRows = [];
    archiveRows = [];
    cachedArchiveRows = [];

    const tx = {
      $queryRaw: jest.fn(async strings => {
        const sql = strings.join('?');
        if (sql.includes('CodalApiDailyUsage')) return [];
        if (sql.includes('ActiveSnapshotId')) return [{ ActiveSnapshotId: 'active-snapshot-1' }];
        if (sql.includes('COUNT_BIG')) return [{ Total: activeRows.length }];
        return [];
      }),
      $executeRaw: jest.fn(async (strings, ...values) => {
        const sql = strings.join('?');
        if (sql.includes('INSERT INTO dbo.CodalSnapshotAnnouncement')) {
          activeRows.push({ AnnouncementKey: values[1], PayloadJson: values[6] });
        }
        if (sql.includes('INSERT INTO dbo.CodalAnnouncement')) {
          archiveRows.push({ AnnouncementKey: values[0], PayloadJson: values[5] });
        }
        if (sql.includes('UPDATE dbo.CodalSnapshotAnnouncement') || sql.includes('UPDATE dbo.CodalAnnouncement')) return 0;
        return 1;
      })
    };
    prisma.$transaction.mockImplementation(async callback => callback(tx));
    prisma.$queryRaw.mockImplementation(async strings => {
      const sql = strings.join('?');
      if (sql.includes('CodalAnnouncement a INNER JOIN dbo.CodalFinancialDocumentCache')) return cachedArchiveRows;
      if (sql.includes('ActiveSnapshotId')) {
        return [{ ActiveSnapshotId: 'active-snapshot-1', LastSuccessAt: new Date('2026-12-07T08:00:00.000Z'), AnnouncementCount: activeRows.length, PageCount: 10 }];
      }
      if (sql.includes('CodalSnapshotAnnouncement')) return activeRows;
      return [];
    });
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        count_announcement: 1,
        count_page: 1,
        announcement: [{
          l18: 'TEST',
          l30: 'شرکت آزمایشی',
          code: 'CODAL-TEST-1',
          title: 'صورت‌های مالی سالانه',
          date_send: '1405/09/16',
          link_excel: 'https://excel.example.test/financial.xlsx'
        }]
      })
    }));
  });

  afterEach(() => {
    delete global.fetch;
    if (originalEnv.BRS_CODAL_URL === undefined) delete process.env.BRS_CODAL_URL;
    else process.env.BRS_CODAL_URL = originalEnv.BRS_CODAL_URL;
    if (originalEnv.BRS_API_KEY === undefined) delete process.env.BRS_API_KEY;
    else process.env.BRS_API_KEY = originalEnv.BRS_API_KEY;
    if (originalEnv.CODAL_DAILY_REQUEST_LIMIT === undefined) delete process.env.CODAL_DAILY_REQUEST_LIMIT;
    else process.env.CODAL_DAILY_REQUEST_LIMIT = originalEnv.CODAL_DAILY_REQUEST_LIMIT;
  });

  test('persists live issuer announcements to active snapshot, archive and shared cache', async () => {
    const result = await codalSnapshot.getCompanyReports({ symbol: 'TEST', page: 1 });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(result.provider).toBe('BRS_CODAL_V2_SYMBOL_FALLBACK_PERSISTED');
    expect(result.snapshotPersisted).toBe(true);
    expect(result.persistedAnnouncementCount).toBe(1);
    expect(result.announcements).toHaveLength(1);
    expect(activeRows).toHaveLength(1);
    expect(archiveRows).toHaveLength(1);
    expect(JSON.parse(activeRows[0].PayloadJson).l18).toBe('TEST');

    // A subsequent read is served by the active snapshot, not another live API call.
    const cachedResult = await codalSnapshot.getCompanyReports({ symbol: 'TEST', page: 1 });
    expect(cachedResult.provider).toBe('CODAL_DB_SNAPSHOT');
    expect(cachedResult.announcements).toHaveLength(1);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(centralCache.set).toHaveBeenCalledWith(
      'codal:snapshot:active',
      expect.objectContaining({
        snapshotId: 'active-snapshot-1',
        announcements: expect.arrayContaining([
          expect.objectContaining({ l18: 'TEST', title: 'صورت‌های مالی سالانه' })
        ])
      })
    );
  });

  test('does not classify explanatory notes as statements and reuses valid archived statement cache', async () => {
    const explanation = {
      l18: 'TEST', l30: 'شرکت آزمایشی', code: 'CODAL-EXPLANATION',
      title: 'توضیحات در خصوص اطلاعات و صورت های مالی منتشر شده',
      date_send: '1405/09/16'
    };
    const archivedStatement = {
      l18: 'TEST', l30: 'شرکت آزمایشی', code: 'CODAL-STATEMENT',
      title: 'اطلاعات و صورت‌های مالی میاندوره‌ای دوره ۶ ماهه',
      date_send: '1405/08/30',
      linkExcel: 'https://excel.codal.ir/service/Excel/GetAll/statement'
    };
    activeRows.push({ AnnouncementKey: 'explanation', PayloadJson: JSON.stringify(explanation) });
    cachedArchiveRows.push({
      PayloadJson: JSON.stringify(archivedStatement),
      MetricsJson: JSON.stringify({
        revenue: { value: 1200000 },
        netProfit: { value: 250000 },
        assets: { value: 5000000 }
      })
    });

    expect(codalSnapshot.isIssuerFinancialStatement(explanation)).toBe(false);
    expect(codalSnapshot.isIssuerFinancialStatement(archivedStatement)).toBe(true);
    const result = await codalSnapshot.getCompanyReports({ symbol: 'TEST', page: 1 });
    expect(result.provider).toBe('CODAL_DB_SNAPSHOT');
    expect(result.announcements).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'CODAL-STATEMENT' })
    ]));
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('defaults the CODAL daily API quota to 800', async () => {
    const status = await codalSnapshot.getSnapshotStatus();
    expect(status.usage.limit).toBe(800);
  });

});
