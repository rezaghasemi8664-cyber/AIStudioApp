'use strict';

jest.mock('../config/prisma.cjs', () => ({
  $queryRaw: jest.fn(),
  $executeRaw: jest.fn()
}));

const XLSX = require('@e965/xlsx');
const prisma = require('../config/prisma.cjs');
const { extractFinancialDataFromAnnouncement } = require('../services/codal-document.service.cjs');

describe('CODAL financial document cache fallback', () => {
  beforeEach(() => { prisma.$queryRaw.mockReset(); prisma.$executeRaw.mockReset(); });

  afterEach(() => {
    jest.restoreAllMocks();
    delete global.fetch;
  });

  test('downloads, extracts and persists financial metrics when the central cache has no row', async () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['شرح', 'مبلغ'],
      ['درآمدهای عملیاتی', 1250000],
      ['سود خالص', 275000],
      ['جمع دارایی ها', 4000000]
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'صورت مالی');
    const file = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    prisma.$queryRaw.mockResolvedValueOnce([]);
    prisma.$executeRaw.mockResolvedValueOnce(1);
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      url: 'https://excel.codal.ir/service/Excel/GetAll/123',
      headers: {
        get(name) {
          if (name === 'content-type') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          if (name === 'content-length') return String(file.length);
          return null;
        }
      },
      body: null,
      arrayBuffer: async () => file
    }));

    const result = await extractFinancialDataFromAnnouncement({
      code: '123',
      title: 'صورت‌های مالی میان‌دوره‌ای',
      dateSend: '1405/06/31',
      l18: 'نمادآزمایشی',
      linkExcel: 'https://excel.codal.ir/service/Excel/GetAll/123'
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(result.available).toBe(true);
    expect(result.cached).toBe(false);
    expect(result.metrics.revenue.value).toBe(1250000);
    expect(result.metrics.netProfit.value).toBe(275000);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  test('replaces an AVAILABLE PDF cache with the original Excel document even inside the retry window', async () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ['شرح', 'مبلغ'],
      ['درآمدهای عملیاتی', 460124497],
      ['سود(زیان) عملیاتی', 72726430],
      ['سود(زیان) خالص', 47740026],
      ['جمع دارایی ها', 1345493357],
      ['جمع بدهی ها', 1225594436]
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'صورت مالی');
    const file = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    prisma.$queryRaw.mockResolvedValueOnce([{
      Status: 'AVAILABLE',
      SourceType: 'pdf-text',
      SourceUrl: 'https://codal.ir/DownloadFile.aspx?hs=123',
      MetricsJson: JSON.stringify({
        revenue: { value: 0, confidence: 100 },
        netProfit: { value: 999999999999, confidence: 100 }
      }),
      ByteCount: 1024,
      ExtractedAt: new Date(),
      LastError: null
    }]);
    prisma.$executeRaw.mockResolvedValueOnce(1);
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      url: 'https://excel.codal.ir/service/Excel/GetAll/123',
      headers: {
        get(name) {
          if (name === 'content-type') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          if (name === 'content-length') return String(file.length);
          return null;
        }
      },
      body: null,
      arrayBuffer: async () => file
    }));

    const result = await extractFinancialDataFromAnnouncement({
      code: '123',
      title: 'صورت‌های مالی میان‌دوره‌ای',
      dateSend: '1405/06/31',
      l18: 'جم',
      linkExcel: 'https://excel.codal.ir/service/Excel/GetAll/123',
      linkPdf: 'https://codal.ir/DownloadFile.aspx?hs=123'
    });

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][0]).toContain('excel.codal.ir');
    expect(result.available).toBe(true);
    expect(result.cached).toBe(false);
    expect(result.sourceType).toBe('excel');
    expect(result.metrics.revenue.value).toBe(460124497);
    expect(result.metrics.netProfit.value).toBe(47740026);
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });

  test('does not fetch or persist a missing document when cache-only diagnostics are requested', async () => {
    prisma.$queryRaw.mockResolvedValueOnce([]);
    global.fetch = jest.fn();
    const result = await extractFinancialDataFromAnnouncement({
      code: 'cache-only-1', title: 'صورت‌های مالی', dateSend: '1405/07/01',
      linkExcel: 'https://excel.codal.ir/service/Excel/GetAll/cache-only-1'
    }, { allowLiveFallback: false });

    expect(result).toMatchObject({
      available: false, cached: false, reason: 'DOCUMENT_NOT_CACHED_NETWORK_DISABLED'
    });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

});
