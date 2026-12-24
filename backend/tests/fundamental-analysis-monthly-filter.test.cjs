'use strict';

jest.mock('../services/codal-document.service.cjs', () => ({
  extractFinancialDataFromAnnouncement: jest.fn(async () => ({ available: true, metrics: {} }))
}));

const documentService = require('../services/codal-document.service.cjs');
const fundamentalAnalysis = require('../services/fundamental-analysis.v2.service.cjs');

const monthlyTitle = '\u06af\u0632\u0627\u0631\u0634 \u0641\u0639\u0627\u0644\u06cc\u062a \u0645\u0627\u0647\u0627\u0646\u0647 \u062f\u0648\u0631\u0647 \u0645\u0646\u062a\u0647\u06cc \u0628\u0647 1405/08/30';
const statementTitle = '\u0627\u0637\u0644\u0627\u0639\u0627\u062a \u0648 \u0635\u0648\u0631\u062a\u200c\u0647\u0627\u06cc \u0645\u0627\u0644\u06cc \u0645\u06cc\u0627\u0646\u200c\u062f\u0648\u0631\u0647\u200c\u0627\u06cc \u0634\u0634\u200c\u0645\u0627\u0647\u0647';

describe('fundamental analysis excludes monthly activity from scoring document selection', () => {
  beforeEach(() => documentService.extractFinancialDataFromAnnouncement.mockClear());

  test('monthly activity announcements do not consume document extraction slots ahead of a financial statement', async () => {
    const monthly = { title: monthlyTitle, date_publish: '1405/09/05', link_excel: 'https://excel.codal.ir/monthly.xlsx' };
    const statement = { title: statementTitle, date_publish: '1405/08/28', link_excel: 'https://excel.codal.ir/statement.xlsx' };
    const result = await fundamentalAnalysis.analyzeAnnouncements({ announcements: [monthly, statement] });
    expect(documentService.extractFinancialDataFromAnnouncement).toHaveBeenCalledTimes(1);
    expect(documentService.extractFinancialDataFromAnnouncement).toHaveBeenCalledWith(statement, { allowLiveFallback: true });
    expect(result).toMatchObject({ financialAnnouncementCount: 1, monthlyActivityAnnouncementCount: 1 });
  });

  test('monthly activity alone is not treated as an issuer financial statement', async () => {
    const result = await fundamentalAnalysis.analyzeAnnouncements({ announcements: [{
      title: '\u06af\u0632\u0627\u0631\u0634 \u0641\u0639\u0627\u0644\u06cc\u062a \u0645\u0627\u0647\u0627\u0646\u0647',
      date_publish: '1405/09/05', link_excel: 'https://excel.codal.ir/monthly.xlsx'
    }] });
    expect(documentService.extractFinancialDataFromAnnouncement).not.toHaveBeenCalled();
    expect(result).toMatchObject({ financialAnnouncementCount: 0, monthlyActivityAnnouncementCount: 1 });
  });

  test('records the filing period end and duration from the statement title', async () => {
    documentService.extractFinancialDataFromAnnouncement.mockResolvedValue({
      available: true,
      metrics: {
        netProfit: { value: 100, scope: 'standalone' },
        equity: { value: 1000, scope: 'standalone' }
      }
    });
    const title = statementTitle + ' شش ماهه منتهی به 1405/06/31 (جداگانه)';
    const result = await fundamentalAnalysis.analyzeAnnouncements({ announcements: [{
      title, date_publish: '1405/07/20', link_excel: 'https://excel.codal.ir/period.xlsx'
    }] });
    expect(result.numericData.metrics.netProfit).toMatchObject({
      filingDate: '1405/07/20',
      filingTitle: title,
      periodEnd: '1405/06/31',
      periodMonths: 6,
      periodDays: 183
    });
  });

  test('does not combine metrics from separate CODAL filings into a synthetic financial statement', async () => {
    documentService.extractFinancialDataFromAnnouncement.mockImplementation(async announcement => ({
      available: true,
      metrics: announcement.link_excel.includes('newer')
        ? {
            revenue: { value: 1000, confidence: 90, scope: 'standalone' },
            netProfit: { value: 100, confidence: 90, scope: 'standalone' },
            eps: { value: 200, confidence: 90, scope: 'standalone' }
          }
        : {
            assets: { value: 2000, confidence: 90, scope: 'standalone' },
            liabilities: { value: 1000, confidence: 90, scope: 'standalone' },
            equity: { value: 1000, confidence: 90, scope: 'standalone' }
          }
    }));
    const result = await fundamentalAnalysis.analyzeAnnouncements({ announcements: [
      { title: statementTitle, date_publish: '1405/09/10', link_excel: 'https://excel.codal.ir/newer.xlsx' },
      { title: statementTitle, date_publish: '1405/09/01', link_excel: 'https://excel.codal.ir/older.xlsx' }
    ] });
    expect(Object.keys(result.numericData.metrics)).toEqual(['revenue', 'netProfit', 'eps']);
    expect(result.numericData.metrics.assets).toBeUndefined();
    expect(result.numericData.quality.coreMetricCount).toBe(3);
  });
});
