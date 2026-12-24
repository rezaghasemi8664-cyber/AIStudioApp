'use strict';

function numberOrNull(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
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

// Conservative plausibility bounds are used as extraction/data-quality guards,
// not as claims that every company must operate inside these profitability bands.
const MAX_ABSOLUTE_PROFIT_MARGIN = 1;
const MAX_ABSOLUTE_ROE = 2;

function assessFundamentalDataQuality(metrics) {
  const revenue = numberOrNull(metrics?.revenue?.value);
  const operatingProfit = numberOrNull(metrics?.operatingProfit?.value);
  const netProfit = numberOrNull(metrics?.netProfit?.value);
  const assets = numberOrNull(metrics?.assets?.value);
  const liabilities = numberOrNull(metrics?.liabilities?.value);
  const equity = numberOrNull(metrics?.equity?.value);
  const errors = [];
  const warnings = [];

  if (revenue != null && revenue <= 0) {
    errors.push({
      code: 'REVENUE_NOT_POSITIVE',
      message: 'درآمد صفر یا منفی است؛ نسبت‌های سودآوری بر مبنای این مقدار قابل اتکا نیستند.',
      metrics: ['revenue'],
    });
  }

  if (revenue > 0 && netProfit != null) {
    const margin = netProfit / revenue;
    if (!Number.isFinite(margin) || Math.abs(margin) > MAX_ABSOLUTE_PROFIT_MARGIN) {
      errors.push({
        code: 'NET_MARGIN_OUT_OF_RANGE',
        message: 'نسبت سود خالص به درآمد خارج از بازه قابل قبول کنترل کیفیت است؛ احتمال خطای استخراج یا ناسازگاری واحدها وجود دارد.',
        metrics: ['netProfit', 'revenue'],
        value: margin,
      });
    }
  }

  if (revenue > 0 && operatingProfit != null) {
    const margin = operatingProfit / revenue;
    if (!Number.isFinite(margin) || Math.abs(margin) > MAX_ABSOLUTE_PROFIT_MARGIN) {
      errors.push({
        code: 'OPERATING_MARGIN_OUT_OF_RANGE',
        message: 'حاشیه سود عملیاتی خارج از بازه قابل قبول کنترل کیفیت است.',
        metrics: ['operatingProfit', 'revenue'],
        value: margin,
      });
    }
  }

  if (assets != null && assets <= 0) {
    errors.push({
      code: 'ASSETS_NOT_POSITIVE',
      message: 'جمع دارایی‌ها باید مثبت باشد.',
      metrics: ['assets'],
    });
  }

  if (liabilities != null && liabilities < 0) {
    errors.push({
      code: 'NEGATIVE_LIABILITIES',
      message: 'جمع بدهی‌ها منفی است و نیازمند بررسی منبع یا واحد داده است.',
      metrics: ['liabilities'],
    });
  }

  if (assets > 0 && liabilities >= 0) {
    const debtRatio = liabilities / assets;
    if (!Number.isFinite(debtRatio) || debtRatio > 1.5) {
      errors.push({
        code: 'DEBT_RATIO_OUT_OF_RANGE',
        message: 'نسبت بدهی به دارایی از حد کنترل کیفیت عبور کرده است.',
        metrics: ['liabilities', 'assets'],
        value: debtRatio,
      });
    } else if (debtRatio > 0.9) {
      warnings.push({
        code: 'HIGH_LEVERAGE',
        message: 'نسبت بدهی به دارایی بیش از ۹۰٪ است؛ ریسک اهرمی بالا باید در ارزیابی لحاظ شود.',
        metrics: ['liabilities', 'assets'],
        value: debtRatio,
      });
    }
  }

  if (equity != null && equity < 0) {
    warnings.push({
      code: 'NEGATIVE_EQUITY',
      message: 'حقوق مالکانه منفی است؛ وضعیت سرمایه شرکت نیازمند بررسی ویژه است.',
      metrics: ['equity'],
    });
  }

  if (equity > 0 && netProfit != null) {
    const roe = netProfit / equity;
    if (!Number.isFinite(roe) || Math.abs(roe) > MAX_ABSOLUTE_ROE) {
      errors.push({
        code: 'ROE_OUT_OF_RANGE',
        message: 'بازده حقوق مالکانه خارج از بازه قابل قبول کنترل کیفیت است؛ احتمال ناسازگاری واحد یا استخراج وجود دارد.',
        metrics: ['netProfit', 'equity'],
        value: roe,
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

function calculateFundamentalScore(metrics) {
  const revenue = numberOrNull(metrics?.revenue?.value);
  const operatingProfit = numberOrNull(metrics?.operatingProfit?.value);
  const netProfit = numberOrNull(metrics?.netProfit?.value);
  const assets = numberOrNull(metrics?.assets?.value);
  const liabilities = numberOrNull(metrics?.liabilities?.value);
  const equity = numberOrNull(metrics?.equity?.value);
  const averageEquity = numberOrNull(metrics?.equity?.averageValue);
  const periodDays = numberOrNull(metrics?.netProfit?.periodDays);
  const averageEquity = numberOrNull(metrics?.equity?.averageValue);
  const periodDays = numberOrNull(metrics?.netProfit?.periodDays);
  const eps = numberOrNull(metrics?.eps?.value);
  const dataQuality = assessFundamentalDataQuality(metrics);
  const components = [];

  const add = (key, label, score, max, value, reason) => {
    if (score == null) return;
    components.push({ key, label, score, max, value, reason, source: null });
  };

  // Invalid filing-level values must never produce a numerical recommendation score.
  if (!dataQuality.valid) {
    return {
      score: null,
      status: 'invalid-data',
      coverage: 0,
      components,
      dataQuality,
      reason: 'به دلیل ناسازگاری یا نامعتبر بودن داده‌های بنیادی، امتیاز صادر نشد؛ ابتدا منبع و واحد مقادیر باید اصلاح شود.',
    };
  }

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

  // A defensible annualized ROE needs average equity and the reporting
  // period duration. End-of-period equity alone is not a valid substitute.
  if (averageEquity > 0 && netProfit != null && periodDays > 0) {
    const roe = (netProfit / averageEquity) * (365 / periodDays);
    add('roe', 'بازده سالانه حقوق مالکانه', bandScore(roe, [
      { when: v => v >= 0.30, score: 20 }, { when: v => v >= 0.20, score: 16 },
      { when: v => v >= 0.10, score: 12 }, { when: v => v >= 0, score: 7 },
      { when: v => v >= -0.10, score: 3 }, { when: () => true, score: 0 },
    ]), 20, roe, 'بر اساس سود سالانه‌شده و میانگین حقوق مالکانه دوره.');
  }

  if (eps != null) {
    // Absolute EPS is not comparable across issuers with different share
    // counts/capital structures. Until a verified same-scope, same-duration
    // prior-period EPS series is available, use it only as a limited
    // profitability-direction indicator rather than awarding full points.
    add('eps', 'سود هر سهم', eps > 0 ? 10 : 0, 20, eps,
      eps > 0
        ? 'EPS مثبت است؛ مقدار مطلق آن بدون مقایسه هم‌دوره و هم‌دامنه معیار کافی برای امتیاز کامل نیست.'
        : 'EPS غیرمثبت است.'); 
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
      dataQuality,
      reason: 'داده عددی معتبر برای محاسبه امتیاز بنیادی کافی نیست؛ پوشش داده‌ها به حداقل لازم نرسیده است.',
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
    dataQuality,
    reason: buildFundamentalReason(components, score),
  };
}

module.exports = {
  calculateFundamentalScore,
  assessFundamentalDataQuality,
  MIN_FUNDAMENTAL_SCORE_COVERAGE,
  EXPECTED_SCORE_COMPONENTS,
};
