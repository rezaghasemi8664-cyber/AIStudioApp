'use strict';

jest.mock('../codal-document.service.cjs', () => ({
  extractFinancialDataFromAnnouncement: jest.fn(async announcement => {
    const title = String(announcement.title || '');
    const eps = title.includes('شرکت توسعه پلیمر کنگان') ? 888 : title.includes('فعالیت ماهانه') ? 999 : 12;
    return {
      available: true,
      sourceType: 'test',
      url: announcement.link_excel,
      metrics: {
        eps: { value: eps, confidence: 1, label: 'EPS', scope: 'standalone' },
        netProfit: { value: 100, confidence: 1, label: 'Net profit', scope: 'standalone' },
        revenue: { value: 500, confidence: 1, label: 'Revenue', scope: 'standalone' },
        assets: { value: 900, confidence: 1, label: 'Assets', scope: 'standalone' }
      }
    };
  })
}));

jest.mock('../fundamental-score.service.cjs', () => ({
  calculateFundamentalScore: jest.fn(metrics => metrics.eps
    ? { score: 75, status: 'calculated', coverage: 1, components: [], reason: 'test' }
    : { score: null, status: 'insufficient-data', coverage: 0, components: [], reason: 'insufficient' }),
  assessFundamentalDataQuality: jest.fn(() => ({ valid: true, errors: [], warnings: [] }))
}));

const fundamental = require('../fundamental-analysis.v2.service.cjs');

describe('CODAL issuer scope and scoring eligibility', () => {
  test('monthly activity is not a scoring financial statement', () => {
    expect(fundamental.isScoringFinancialStatement({
      l30: 'پتروشیمی جم',
      title: 'گزارش فعالیت ماهانه دوره 1 ماهه منتهی به 1405/08/30'
    })).toBe(false);
  });

  test('a subsidiary statement published under the parent issuer is rejected', () => {
    expect(fundamental.isScoringFinancialStatement({
      l30: 'پتروشیمی جم',
      title: 'اطلاعات و صورت‌های مالی میاندوره‌ای (شرکت توسعه پلیمر کنگان)'
    })).toBe(false);
  });

  test('the parent company standalone financial statement is eligible', () => {
    expect(fundamental.isScoringFinancialStatement({
      l30: 'پتروشیمی جم',
      title: 'اطلاعات و صورت‌های مالی میاندوره‌ای پتروشیمی جم (حسابرسی شده)'
    })).toBe(true);
  });

  test('only issuer-valid financial statements contribute numeric metrics and score', async () => {
    const result = await fundamental.analyzeAnnouncements({
      announcements: [
        {
          l30: 'پتروشیمی جم',
          title: 'گزارش فعالیت ماهانه دوره 1 ماهه',
          link_excel: 'https://example.test/monthly.xlsx'
        },
        {
          l30: 'پتروشیمی جم',
          title: 'اطلاعات و صورت‌های مالی میاندوره‌ای (شرکت توسعه پلیمر کنگان)',
          link_excel: 'https://example.test/subsidiary.xlsx'
        },
        {
          l30: 'پتروشیمی جم',
          title: 'اطلاعات و صورت‌های مالی میاندوره‌ای پتروشیمی جم (حسابرسی شده)',
          link_excel: 'https://example.test/parent.xlsx'
        }
      ]
    });

    expect(result.score).toBe(75);
    expect(result.numericData.metrics.eps.value).toBe(12);
    expect(result.financialDocuments).toHaveLength(2);
    expect(result.financialDocuments.filter(item => item.scoringEligible)).toHaveLength(1);
  });

  test('monthly activity alone cannot produce a fundamental score', async () => {
    const result = await fundamental.analyzeAnnouncements({
      announcements: [{
        l30: 'پتروشیمی جم',
        title: 'گزارش فعالیت ماهانه دوره 1 ماهه',
        link_excel: 'https://example.test/monthly.xlsx'
      }]
    });

    expect(result.score).toBeNull();
    expect(result.scoreStatus).toBe('insufficient-data');
    expect(result.numericData.metrics).toEqual({});
  });
});
