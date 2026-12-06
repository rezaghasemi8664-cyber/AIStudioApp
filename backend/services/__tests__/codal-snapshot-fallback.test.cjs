'use strict';

const { isIssuerFinancialStatement } = require('../codalSnapshot.service.cjs');

describe('CODAL snapshot coverage for fundamental analysis', () => {
  test('monthly activity alone does not count as a financial statement', () => {
    expect(isIssuerFinancialStatement({
      l30: 'پتروشیمی جم',
      title: 'گزارش فعالیت ماهانه دوره 1 ماهه منتهی به 1405/08/30'
    })).toBe(false);
  });

  test('a subsidiary statement published under the parent issuer does not complete coverage', () => {
    expect(isIssuerFinancialStatement({
      l30: 'پتروشیمی جم',
      title: 'اطلاعات و صورت‌های مالی میاندوره‌ای (شرکت توسعه پلیمر کنگان)'
    })).toBe(false);
  });

  test('an issuer-owned financial statement completes snapshot coverage', () => {
    expect(isIssuerFinancialStatement({
      l30: 'پتروشیمی جم',
      title: 'اطلاعات و صورت‌های مالی میاندوره‌ای پتروشیمی جم (حسابرسی شده)'
    })).toBe(true);
  });

  test('a title with no issuer disclosure can qualify when the legal entity is not specified', () => {
    expect(isIssuerFinancialStatement({
      l30: 'شرکت نمونه',
      title: 'صورت‌های مالی سالانه (حسابرسی شده)'
    })).toBe(true);
  });
});
