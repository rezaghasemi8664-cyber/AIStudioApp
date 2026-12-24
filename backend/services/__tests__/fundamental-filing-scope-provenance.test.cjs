'use strict';

const {
  aggregateNumericMetrics,
  inferFilingScope,
} = require('../services/fundamental-analysis.v2.service.cjs');

const metrics = scope => ({
  revenue: { value: 1000, scope, label: 'درآمد عملیاتی' },
  operatingProfit: { value: 200, scope, label: 'سود عملیاتی' },
  netProfit: { value: 150, scope, label: 'سود خالص' },
  assets: { value: 900, scope, label: 'جمع دارایی ها' },
  liabilities: { value: 400, scope, label: 'جمع بدهی ها' },
  equity: { value: 500, scope, label: 'حقوق صاحبان سهام' },
  eps: { value: 1200, scope, label: 'سود هر سهم' },
});

describe('CODAL filing scope provenance', () => {
  test.each([
    ['اطلاعات و صورت‌های مالی میاندوره‌ای تلفیقی دوره ۶ ماهه منتهی به ۱۴۰۵/۰۶/۳۱', 'consolidated'],
    ['اطلاعات و صورت‌های مالی مستقل دوره ۶ ماهه منتهی به ۱۴۰۵/۰۶/۳۱', 'standalone'],
    ['اطلاعات و صورت‌های مالی مجموعه دوره ۶ ماهه منتهی به ۱۴۰۵/۰۶/۳۱', 'consolidated'],
    ['Interim consolidated financial statements', 'consolidated'],
  ])('infers %s as %s from an explicit filing title', (title, expected) => {
    expect(inferFilingScope({ title })).toBe(expected);
  });

  test('uses an explicit filing-title scope when extracted table cells omit scope', () => {
    const result = aggregateNumericMetrics([{
      announcement: {
        title: 'اطلاعات و صورت‌های مالی میاندوره‌ای تلفیقی دوره ۶ ماهه منتهی به ۱۴۰۵/۰۶/۳۱',
        datePublish: '1405/07/30',
      },
      sourceType: 'codal-html-report',
      url: 'https://codal.ir/report',
      metrics: metrics('unspecified'),
    }]);

    expect(result.revenue).toMatchObject({
      value: 1000,
      scope: 'consolidated',
      scopeSource: 'filing-title',
      periodMonths: 6,
      periodEnd: '1405/06/31',
    });
    expect(result.netProfit.periodDays).toBe(183);
    expect(new Set(Object.values(result).map(item => item.scope))).toEqual(new Set(['consolidated']));
  });

  test('does not overwrite a scope explicitly extracted from statement headers', () => {
    const result = aggregateNumericMetrics([{
      announcement: { title: 'صورت‌های مالی تلفیقی دوره ۶ ماهه' },
      metrics: metrics('standalone'),
    }]);
    expect(result).toEqual({});
  });

  test('keeps filings with no explicit scope unscored rather than guessing standalone', () => {
    const result = aggregateNumericMetrics([{
      announcement: { title: 'اطلاعات و صورت‌های مالی میاندوره‌ای دوره ۶ ماهه' },
      metrics: metrics('unspecified'),
    }]);
    expect(result).toEqual({});
  });

  test('rejects contradictory scope wording in the filing title', () => {
    expect(inferFilingScope({ title: 'صورت‌های مالی مستقل و تلفیقی' })).toBe('ambiguous');
    const result = aggregateNumericMetrics([{
      announcement: { title: 'صورت‌های مالی مستقل و تلفیقی' },
      metrics: metrics('unspecified'),
    }]);
    expect(result).toEqual({});
  });
});
