'use strict';

const { buildSignals } = require('../services/deterministic-stock-analysis.service.cjs');

describe('buildSignals support risk/reward warning', () => {
  test('does not report a low support-plan RR when the support scenario RR is acceptable', () => {
    const candles = [
      { date: '2026-12-17', open: 98, high: 101, low: 96, close: 99 },
      { date: '2026-12-18', open: 99, high: 102, low: 97, close: 100 },
      { date: '2026-12-19', open: 99, high: 101, low: 95, close: 100 },
    ];

    const signals = buildSignals({
      currentPrice: 100,
      trend: 'خنثی',
      indicators: { atr14: 2 },
      supportResistance: {
        supportZones: [{ price: 90, lower: 89, upper: 91, touches: 3 }],
        resistanceZones: [{ price: 120, lower: 118, upper: 122, touches: 2 }],
      },
    }, candles);

    const supportScenario = signals.entryScenarios.find(
      scenario => scenario.type === 'support_pullback'
    );

    expect(supportScenario.riskReward).toBeGreaterThanOrEqual(1.5);
    expect(signals.riskWarnings).not.toContain(
      'نسبت سود به زیان سناریوی خرید روی حمایت کمتر از حداقل ۱٫۵ است.'
    );
    expect(signals.riskWarnings).not.toContain(
      'نسبت سود به زیان سناریوی خرید روی حمایت قابل محاسبه نیست؛ حد ورود، حد ضرر یا هدف معتبر این سناریو در دسترس نیست.'
    );
  });
});
