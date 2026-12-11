'use strict';

// Independent fund/ETF fundamentals. This service never uses company EPS,
// net-profit, balance-sheet or Codal scoring rules.
function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function calculateFundLiquidityScore(row) {
  const value = toNumber(row?.value ?? row?.tradeValue ?? row?.tradedValue);
  const volume = toNumber(row?.volume ?? row?.tradeVolume ?? row?.tradedVolume);
  const averageVolume = toNumber(row?.volumeAvg1m);
  const tradeCount = toNumber(row?.tradeCount);
  const parts = [];
  if (value !== null && value > 0) {
    const billion = value / 1e9;
    parts.push({ key: 'tradedValue', score: billion >= 50 ? 100 : billion >= 20 ? 85 : billion >= 5 ? 70 : billion >= 1 ? 50 : 25, weight: 0.5 });
  }
  if (volume !== null && volume > 0 && averageVolume !== null && averageVolume > 0) {
    const ratio = volume / averageVolume;
    parts.push({ key: 'volumeVsMonthlyAverage', score: ratio >= 1.5 ? 100 : ratio >= 1 ? 85 : ratio >= 0.5 ? 65 : 40, weight: 0.35, ratio: Number(ratio.toFixed(3)) });
  }
  if (tradeCount !== null && tradeCount >= 0) {
    parts.push({ key: 'tradeCount', score: tradeCount >= 500 ? 100 : tradeCount >= 200 ? 85 : tradeCount >= 50 ? 70 : tradeCount >= 10 ? 50 : 25, weight: 0.15 });
  }
  if (!parts.length) return null;
  const weight = parts.reduce((sum, part) => sum + part.weight, 0);
  return {
    score: Math.round(parts.reduce((sum, part) => sum + part.score * part.weight, 0) / weight),
    components: parts
  };
}

function calculateFundMarketDepth(row) {
  const book = row?.orderBook;
  const buys = Array.isArray(book?.buy) ? book.buy : [];
  const sells = Array.isArray(book?.sell) ? book.sell : [];
  const bestBuy = buys.map(level => toNumber(level?.price)).filter(value => value > 0).sort((a, b) => b - a)[0];
  const bestSell = sells.map(level => toNumber(level?.price)).filter(value => value > 0).sort((a, b) => a - b)[0];
  if (!(bestBuy > 0 && bestSell > bestBuy)) return null;
  const spreadPercent = ((bestSell - bestBuy) / ((bestSell + bestBuy) / 2)) * 100;
  return {
    score: spreadPercent <= 0.25 ? 100 : spreadPercent <= 0.5 ? 85 : spreadPercent <= 1 ? 70 : spreadPercent <= 2 ? 50 : 25,
    spreadPercent: Number(spreadPercent.toFixed(3))
  };
}

function analyzeFundFundamental(row) {
  const source = row && typeof row === 'object' ? row : {};
  const marketPrice = toNumber(source.lastPrice ?? source.closePrice);
  const navPerUnit = toNumber(source.navPerUnit ?? source.unitNav ?? source.netAssetValuePerUnit ??
    source.estimatedNavPerUnit ?? source.iNav ?? source.inav);
  const components = [];
  const missingMetrics = [];

  if (marketPrice > 0 && navPerUnit > 0) {
    const premiumDiscountPercent = ((marketPrice / navPerUnit) - 1) * 100;
    const navScore = premiumDiscountPercent <= -5 ? 100 : premiumDiscountPercent <= -2 ? 90 :
      premiumDiscountPercent <= 0 ? 80 : premiumDiscountPercent <= 2 ? 65 :
      premiumDiscountPercent <= 5 ? 40 : 20;
    components.push({ key: 'navPremiumDiscount', score: navScore, weight: 0.5,
      premiumDiscountPercent: Number(premiumDiscountPercent.toFixed(2)), marketPrice, navPerUnit });
  } else {
    missingMetrics.push('NAV_PER_UNIT_UNAVAILABLE');
  }

  const liquidity = calculateFundLiquidityScore(source);
  if (liquidity) components.push({ key: 'liquidity', score: liquidity.score, weight: 0.35, details: liquidity.components });
  else missingMetrics.push('LIQUIDITY_DATA_UNAVAILABLE');

  const depth = calculateFundMarketDepth(source);
  if (depth) components.push({ key: 'marketDepth', score: depth.score, weight: 0.15, spreadPercent: depth.spreadPercent });
  else missingMetrics.push('ORDER_BOOK_DEPTH_UNAVAILABLE');

  // NAV per unit is the indispensable valuation anchor for a fund's
  // fundamental score. Liquidity and order-book depth describe tradability,
  // not fair value; never redistribute the missing NAV weight to them.
  const hasNavValuation = components.some(component => component.key === 'navPremiumDiscount');
  const totalWeight = components.reduce((sum, component) => sum + component.weight, 0);
  const score = hasNavValuation && totalWeight > 0
    ? Math.round(components.reduce((sum, component) => sum + component.score * component.weight, 0) / totalWeight)
    : null;
  const scoreCoverage = Number((components.length / 3).toFixed(2));
  return {
    score,
    scoreStatus: components.length === 3 ? 'calculated' : components.length ? 'partial' : 'unavailable',
    scoreCoverage,
    accepted: true,
    evaluationType: 'fund_or_etf',
    source: 'fund-market-data',
    scoringMethod: 'nav-liquidity-market-depth-v1',
    components,
    missingMetrics,
    note: score === null
      ? 'داده بنیادی اختصاصی صندوق در اسنپ‌شات موجود نیست؛ به‌دلیل نبود داده، صندوق رد نشده و امتیاز کل بر پایه ارزیابی تکنیکال باقی می‌ماند.'
      : hasNavValuation
        ? 'امتیاز بنیادی صندوق با وجود NAV معتبر و بر اساس شاخص‌های موجود محاسبه شده است؛ پوشش داده و شاخص‌های مفقود جداگانه نمایش داده می‌شوند.'
        : 'به‌دلیل نبود NAV معتبر به‌ازای هر واحد، امتیاز بنیادی صادر نمی‌شود؛ نقدشوندگی و عمق بازار فقط شاخص‌های تکمیلی هستند و جایگزین ارزش‌گذاری NAV نیستند.'
  };
}


module.exports = {
  analyzeFundFundamental,
  calculateFundLiquidityScore,
  calculateFundMarketDepth
};
