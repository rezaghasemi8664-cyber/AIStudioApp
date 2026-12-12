'use strict';

jest.mock('../services/codal-document.service.cjs', () => ({}));
jest.mock('../services/fundamental-score.service.cjs', () => ({}));

const {
  isIssuerScopeValid,
  isScoringFinancialStatement
} = require('../services/fundamental-analysis.v2.service.cjs');

const issuer = '\u0627\u06cc\u0631\u0627\u0646 \u062e\u0648\u062f\u0631\u0648';

describe('CODAL financial issuer scope', () => {
  test('accepts a statement whose legal entity exactly matches the requested issuer', () => {
    expect(isIssuerScopeValid({
      l30: issuer,
      title: '\u0627\u0637\u0644\u0627\u0639\u0627\u062a \u0648 \u0635\u0648\u0631\u062a\u200c\u0647\u0627\u06cc \u0645\u0627\u0644\u06cc (\u0634\u0631\u06a9\u062a \u0627\u06cc\u0631\u0627\u0646 \u062e\u0648\u062f\u0631\u0648)'
    })).toBe(true);
  });

  test('rejects a subsidiary statement even when CODAL L30 contains the parent issuer', () => {
    const announcement = {
      l30: issuer,
      title: '\u0627\u0637\u0644\u0627\u0639\u0627\u062a \u0648 \u0635\u0648\u0631\u062a\u200c\u0647\u0627\u06cc \u0645\u0627\u0644\u06cc (\u0634\u0631\u06a9\u062a \u0627\u06cc\u0631\u0627\u0646 \u062e\u0648\u062f\u0631\u0648 \u062a\u0628\u0631\u06cc\u0632)'
    };
    expect(isIssuerScopeValid(announcement)).toBe(false);
    expect(isScoringFinancialStatement(announcement)).toBe(false);
  });

  test('rejects a liquidation subsidiary whose name contains the parent issuer', () => {
    expect(isIssuerScopeValid({
      l30: issuer,
      title: '\u0627\u0637\u0644\u0627\u0639\u0627\u062a \u0648 \u0635\u0648\u0631\u062a\u200c\u0647\u0627\u06cc \u0645\u0627\u0644\u06cc (\u0634\u0631\u06a9\u062a \u0634\u0631\u06a9\u062a \u062a\u0648\u0644\u06cc\u062f\u062e\u0648\u062f\u0631\u0648\u0647\u0627\u06cc \u0633\u0641\u0627\u0631\u0634\u06cc \u0627\u06cc\u0631\u0627\u0646 \u062e\u0648\u062f\u0631\u0648-\u062f\u0631 \u062d\u0627\u0644 \u062a\u0635\u0641\u06cc\u0647)'
    })).toBe(false);
  });

  test('accepts legal suffixes when the issuer is otherwise an exact match', () => {
    expect(isIssuerScopeValid({
      l30: issuer,
      title: '\u0627\u0637\u0644\u0627\u0639\u0627\u062a \u0648 \u0635\u0648\u0631\u062a\u200c\u0647\u0627\u06cc \u0645\u0627\u0644\u06cc (\u0634\u0631\u06a9\u062a \u0627\u06cc\u0631\u0627\u0646 \u062e\u0648\u062f\u0631\u0648-\u0633\u0647\u0627\u0645\u06cc \u0639\u0627\u0645)'
    })).toBe(true);
  });
});


test('does not score explanatory disclosures as financial statements', () => {
  expect(isScoringFinancialStatement({ l30: issuer, title: 'توضیحات در خصوص اطلاعات و صورت های مالی منتشر شده' })).toBe(false);
});

test('does not score monthly activity reports as financial statements', () => {
  expect(isScoringFinancialStatement({ l30: issuer, title: 'گزارش فعالیت ماهانه دوره منتهی به آذر' })).toBe(false);
});

test('continues to accept actual annual and interim statements', () => {
  expect(isScoringFinancialStatement({ l30: issuer, title: 'اطلاعات و صورت‌های مالی میان‌دوره‌ای (شرکت ایران خودرو)' })).toBe(true);
  expect(isScoringFinancialStatement({ l30: issuer, title: 'صورت‌های مالی سالانه حسابرسی‌شده' })).toBe(true);
});
