'use strict';

const { findMetricValues } = require('../services/codal-document.service.cjs');

test('keeps a four-digit EPS value such as 1470 instead of treating it as a year', () => {
  const metrics = findMetricValues([{
    name: 'eps-sheet',
    rows: [['سود پایه هر سهم', '۱۴۷۰']]
  }]);
  expect(metrics.eps.value).toBe(1470);
});

test('selects one internally consistent repeated financial-statement block', () => {
  const rows = [
    ['درآمدهای عملیاتی', '10000'],
    ['سود عملیاتی', '200'],
    ['سود خالص', '150'],
    ['جمع دارایی ها', '900'],
    ['جمع بدهی ها', '400'],
    ['جمع حقوق مالکانه', '500'],
    ['درآمدهای عملیاتی', '20000'],
    ['سود عملیاتی', '450'],
    ['سود خالص', '350'],
    ['سود پایه هر سهم', '1470'],
    ['جمع دارایی ها', '1800'],
    ['جمع بدهی ها', '700'],
    ['جمع حقوق مالکانه', '1100']
  ];
  const metrics = findMetricValues([{ name: 'codal-html', rows }]);
  const selectedBlockIds = new Set(Object.values(metrics).map(metric => metric.blockId));
  expect(metrics.eps.value).toBe(1470);
  expect(metrics.revenue.value).toBe(20000);
  expect(metrics.netProfit.value).toBe(350);
  expect(metrics.assets.value).toBe(1800);
  expect(metrics.equity.value).toBe(1100);
  expect(selectedBlockIds.size).toBe(1);
  expect([...selectedBlockIds][0]).toBe('codal-html:7-13');
});


test('does not classify a consolidated statement as standalone from a later cash-flow phrase', () => {
  const metrics = findMetricValues([{
    name: 'codal-scope',
    rows: [
      ['صورتهای مالی تلفیقی'],
      ['درآمدهای عملیاتی', '10000'],
      ['سود عملیاتی', '200'],
      ['سود خالص', '150'],
      ['جمع دارایی ها', '900'],
      ['جمع بدهی ها', '400'],
      ['جمع حقوق مالکانه', '500'],
      ['شرح جریان وجوه نقد شرکت اصلی'],
    ]
  }]);
  expect(metrics.revenue.scope).toBe('consolidated');
  expect(metrics.netProfit.scope).toBe('consolidated');
});

test('does not infer standalone scope from the phrase شرکت اصلی alone', () => {
  const metrics = findMetricValues([{
    name: 'codal-unknown-scope',
    rows: [
      ['شرکت اصلی'],
      ['درآمدهای عملیاتی', '10000'],
      ['سود عملیاتی', '200'],
      ['سود خالص', '150'],
      ['جمع دارایی ها', '900'],
      ['جمع بدهی ها', '400'],
      ['جمع حقوق مالکانه', '500'],
    ]
  }]);
  expect(metrics.revenue.scope).toBe('unspecified');
});
