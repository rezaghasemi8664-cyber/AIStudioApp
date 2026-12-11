'use strict';

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function bandScore(value, bands) {
  if (value == null) return null;
  for (const band of bands) {
    if (band.when(value)) return band.score;
  }
  return null;
}

function buildFundamentalReason(components, score) {
  const details = components.map(item => {
    if (item.key === 'eps') {
      const sourceText = item.source ? ` منبع داده Codal: ${item.source}.` : '';
      return `${item.label}: ${item.value} ریال، امتیاز ${item.score} از ${item.max}. ${item.reason}${sourceText}`;
    }

    const percent = Number(item.value);
    const valueText = Number.isFinite(percent)
      ? `${(percent * 100).toFixed(2)}٪`
      : 'نامشخص';

    return `${item.label}: ${valueText}، امتیاز ${item.score} از ${item.max}. ${item.reason}`;
  });

  return `امتیاز بنیادی ${score} از ۱۰۰ محاسبه شد. ${details.join(' ')}`;
}

const MIN_FUNDAMENTAL_SCORE_COVERAGE = 0.6;
const EXPECTED_SCORE_COMPONENTS = 5;
const NEUTRAL_MISSING_COMPONENT_SCORE = 10;

function calculateFundamentalScore(metrics) {
  const revenue = numberOrNull(metrics?.revenue?.value);
  const operatingProfit = numberOrNull(metrics?.operatingProfit?.value);
  const netProfit = numberOrNull(metrics?.netProfit?.value);
  const assets = numberOrNull(metrics?.assets?.value);
  const liabilities = numberOrNull(metrics?.liabilities?.value);
  const equity = numberOrNull(metrics?.equity?.value);
  const eps = numberOrNull(metrics?.eps?.value);
  const components = [];

  const add = (key, label, score, max, value, reason) => {
    if (score == null) return;
    components.push({ key, label, score, max, value, reason, source: null });
  };

  if (revenue > 0 && netProfit != null) {
    const margin = netProfit / revenue;
    add('netMargin', 'حاشیه سود خالص', bandScore(margin, [
      { when: v => v >= 0.20, score: 20 }, { when: v => v >= 0.12, score: 16 },
      { when: v => v >= 0.05, score: 12 }, { when: v => v >= 0, score: 7 },
      { when: v => v >= -0.05, score: 3 }, { when: () => true, score: 0 },
    ]), 20, margin, 'بر اساس حاشیه سود خالص واقعی.');
  }

  if (revenue > 0 && operatingProfit != null) {
    const margin = operatingProfit / revenue;
    add('operatingMargin', 'حاشیه سود عملیاتی', bandScore(margin, [
      { when: v => v >= 0.20, score: 20 }, { when: v => v >= 0.12, score: 16 },
      { when: v => v >= 0.05, score: 12 }, { when: v => v >= 0, score: 7 },
      { when: v => v >= -0.05, score: 3 }, { when: () => true, score: 0 },
    ]), 20, margin, 'بر اساس حاشیه سود عملیاتی واقعی.');
  }

  if (assets > 0 && liabilities >= 0) {
    const ratio = liabilities / assets;
    add('debtRatio', 'نسبت بدهی به دارایی', bandScore(ratio, [
      { when: v => v <= 0.30, score: 20 }, { when: v => v <= 0.50, score: 16 },
      { when: v => v <= 0.65, score: 12 }, { when: v => v <= 0.80, score: 7 },
      { when: v => v <= 0.90, score: 3 }, { when: () => true, score: 0 },
    ]), 20, ratio, 'بر اساس نسبت بدهی به دارایی واقعی.');
  } else if (equity > 0 && liabilities >= 0) {
    const ratio = liabilities / equity;
    add('debtToEquity', 'نسبت بدهی به حقوق مالکانه', bandScore(ratio, [
      { when: v => v <= 0.50, score: 20 }, { when: v => v <= 1, score: 16 },
      { when: v => v <= 1.5, score: 12 }, { when: v => v <= 2.5, score: 7 },
      { when: v => v <= 4, score: 3 }, { when: () => true, score: 0 },
    ]), 20, ratio, 'به‌عنوان معیار جایگزین اهرم مالی.');
  }

  if (equity > 0 && netProfit != null) {
    const roe = netProfit / equity;
    add('roe', 'بازده حقوق مالکانه', bandScore(roe, [
      { when: v => v >= 0.30, score: 20 }, { when: v => v >= 0.20, score: 16 },
      { when: v => v >= 0.10, score: 12 }, { when: v => v >= 0, score: 7 },
      { when: v => v >= -0.10, score: 3 }, { when: () => true, score: 0 },
    ]), 20, roe, 'بر اساس سود خالص و حقوق مالکانه واقعی.');
  }

  if (eps != null) {
    add('eps', 'سود هر سهم', eps > 0 ? 20 : 0, 20, eps, eps > 0 ? 'EPS مثبت است.' : 'EPS غیرمثبت است.');
  }

  const metricByComponent = {
    netMargin: 'netProfit',
    operatingMargin: 'operatingProfit',
    debtRatio: 'liabilities',
    debtToEquity: 'liabilities',
    roe: 'netProfit',
    eps: 'eps',
  };
  for (const item of components) {
    const metricKey = metricByComponent[item.key];
    const metric = metricKey ? metrics?.[metricKey] : null;
    if (metric && (metric.label || metric.sheet)) {
      item.source = [metric.label, metric.sheet].filter(Boolean).join(' / ');
    }
  }

  const coverage = Number((components.length / EXPECTED_SCORE_COMPONENTS).toFixed(2));
  if (coverage < MIN_FUNDAMENTAL_SCORE_COVERAGE) {
    return {
      score: null,
      status: 'insufficient-data',
      coverage,
      components,
      reason: '\u062f\u0627\u062f\u0647 \u0639\u062f\u062f\u06cc \u0645\u0639\u062a\u0628\u0631 \u0628\u0631\u0627\u06cc \u0645\u062d\u0627\u0633\u0628\u0647 \u0627\u0645\u062a\u06cc\u0627\u0632 \u0628\u0646\u06cc\u0627\u062f\u06cc \u06a9\u0627\u0641\u06cc \u0646\u06cc\u0633\u062a\u061b \u067e\u0648\u0634\u0634 \u062f\u0627\u062f\u0647\u200c\u0647\u0627 \u0628\u0647 \u062d\u062f\u0627\u0642\u0644 \u0644\u0627\u0632\u0645 \u0646\u0631\u0633\u06cc\u062f\u0647 \u0627\u0633\u062a.',
    };
  }

  const rawScore = components.reduce((sum, item) => sum + item.score, 0);
  const missingComponents = EXPECTED_SCORE_COMPONENTS - components.length;
  // Missing financial dimensions receive a neutral midpoint, never disappear
  // from the denominator. This prevents a tiny, unusually strong sample from
  // becoming an unjustified 100/100 score.
  const adjustedScore = (rawScore + missingComponents * NEUTRAL_MISSING_COMPONENT_SCORE) /
    (EXPECTED_SCORE_COMPONENTS * 20) * 100;
  const score = Math.max(0, Math.min(100, Math.round(adjustedScore)));

  return {
    score,
    status: 'calculated',
    coverage,
    components,
    reason: buildFundamentalReason(components, score),
  };
}

module.exports = { calculateFundamentalScore, MIN_FUNDAMENTAL_SCORE_COVERAGE, EXPECTED_SCORE_COMPONENTS };
