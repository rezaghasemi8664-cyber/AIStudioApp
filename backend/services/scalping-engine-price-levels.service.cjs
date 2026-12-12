'use strict';

const MIN_REWARD_RISK_RATIO = 1.5;
const SWING_TARGET_ATR_MULTIPLE = 2;
const SWING_STOP_ATR_CAP = 1;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function positive(value) {
  const parsed = finite(value);
  return parsed !== null && parsed > 0;
}

function validCandle(row) {
  if (!row) return false;
  const open = finite(row.open), high = finite(row.high), low = finite(row.low), close = finite(row.close);
  return [open, high, low, close].every(Number.isFinite) &&
    low > 0 && high >= low && open >= low && open <= high && close >= low && close <= high;
}

function atr(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period) return null;
  const ranges = [];
  for (let i = 1; i < candles.length; i += 1) {
    const high = finite(candles[i].high), low = finite(candles[i].low);
    const previousClose = finite(candles[i - 1].close);
    if (![high, low, previousClose].every(Number.isFinite)) return null;
    ranges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  const recent = ranges.slice(-period);
  return recent.length === period ? recent.reduce((sum, value) => sum + value, 0) / period : null;
}

function intradayAtr(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period) return null;
  const ranges = [];
  for (let i = 1; i < candles.length; i += 1) {
    const high = finite(candles[i].high), low = finite(candles[i].low);
    const previousClose = finite(candles[i - 1].close);
    if (![high, low, previousClose].every(Number.isFinite)) return null;
    ranges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  const recent = ranges.slice(-period);
  return recent.length === period ? recent.reduce((sum, value) => sum + value, 0) / period : null;
}

function priceBand(market) {
  const allowedMin = finite(market && market.allowedMin);
  const allowedMax = finite(market && market.allowedMax);
  if (!(allowedMin > 0) || !(allowedMax > allowedMin)) return null;
  return { allowedMin, allowedMax };
}

function lockedAtUpperLimit(market, allowedMax) {
  const buy = market && market.orderBook && market.orderBook.buy;
  const sell = market && market.orderBook && market.orderBook.sell;
  const bestBuy = Array.isArray(buy) ? buy[0] : null;
  const bestSell = Array.isArray(sell) ? sell[0] : null;
  return !!(bestBuy && finite(bestBuy.price) === allowedMax && positive(bestBuy.volume) &&
    (!bestSell || !positive(bestSell.price) || !positive(bestSell.volume)));
}

function result(entry, target, stop, support, resistance, volatility, method, entryType) {
  const risk = entry - stop;
  const reward = target - entry;
  const ratio = risk > 0 ? reward / risk : null;
  if (!(entry > stop && target > entry && risk > 0 && ratio >= MIN_REWARD_RISK_RATIO)) return null;
  const round = value => Number(value.toFixed(2));
  return {
    entryPrice: round(entry),
    targetPrice: round(target),
    stopLossPrice: round(stop),
    support: round(support),
    resistance: round(resistance),
    atr: round(volatility),
    rewardRiskRatio: Number(ratio.toFixed(3)),
    method,
    ...(entryType ? { entryType } : {})
  };
}

function reject(onReject, reason, details = {}) {
  if (typeof onReject === 'function') onReject(reason, details);
  return null;
}

function calculateIntradayScalpingPriceLevels(candles, signal, currentPrice, market = {}, setup = {}, onReject) {
  const fail = (reason, details) => reject(onReject, reason, details);
  if (signal !== 'BUY') return fail('INTRADAY_BUY_ONLY', { signal });
  if (!Array.isArray(candles) || candles.length < 15 || !candles.every(validCandle)) {
    return fail('INSUFFICIENT_VALID_DAILY_CANDLES', { candleCount: Array.isArray(candles) ? candles.length : 0 });
  }
  const band = priceBand(market);
  if (!band) return fail('INVALID_CURRENT_PRICE_BAND');
  const entry = finite(currentPrice);
  if (!(entry > band.allowedMin && entry < band.allowedMax)) {
    return fail('INTRADAY_ENTRY_OUTSIDE_CURRENT_BAND', { currentPrice: entry, ...band });
  }
  if (lockedAtUpperLimit(market, band.allowedMax)) return fail('INTRADAY_LOCKED_AT_UPPER_LIMIT');

  const snapshots = Array.isArray(market.snapshots) ? market.snapshots.slice(-3) : [];
  const prices = snapshots.map(row => finite(row && row.lastPrice));
  if (prices.length !== 3 || !prices.every(value => value > 0)) {
    return fail('INSUFFICIENT_INTRADAY_SNAPSHOTS', { snapshotCount: prices.length });
  }
  const snapshotLow = Math.min(...prices);
  const snapshotHigh = Math.max(...prices);
  const snapshotRange = snapshotHigh - snapshotLow;
  if (!(snapshotRange > 0)) return fail('INTRADAY_SNAPSHOT_RANGE_ZERO', { snapshotLow, snapshotHigh });

  const recentCandles = candles.slice(-5);
  const candleSupport = Math.min(...recentCandles.map(row => finite(row.low)));
  const candleResistance = Math.max(...recentCandles.map(row => finite(row.high)));
  const pattern = setup && setup.pattern;
  let stop;
  let targetCeiling = band.allowedMax;
  let support = snapshotLow;
  let resistance = candleResistance;

  if (pattern === 'RESISTANCE_BREAKOUT') {
    // The old resistance becomes the invalidation level after a confirmed break.
    if (!(entry > candleResistance)) {
      return fail('INTRADAY_BREAKOUT_NOT_ABOVE_RESISTANCE', { entry, resistance: candleResistance });
    }
    stop = candleResistance;
  } else {
    // For a confirmed pullback/rebound, use the observed short-window swing low.
    stop = Math.max(band.allowedMin, snapshotLow - snapshotRange * 0.25);
    if (candleResistance > entry) targetCeiling = Math.min(targetCeiling, candleResistance);
    support = Math.min(snapshotLow, candleSupport);
  }

  const volatility = intradayAtr(candles, 14);
  const structuralFloor = Math.min(snapshotLow, support);
  if (volatility > 0) stop = Math.max(band.allowedMin, Math.min(stop, structuralFloor - volatility * 0.15));
  const risk = entry - stop;
  if (!(risk > 0)) return fail('INTRADAY_INVALID_STOP', { entry, stop, snapshotLow, snapshotRange });
  const minimumTarget = entry + risk * MIN_REWARD_RISK_RATIO;
  const volatilityTarget = entry + Math.max(risk * 1.8, (volatility || snapshotRange) * 0.75);
  const plannedTarget = Math.min(volatilityTarget, targetCeiling);
  if (plannedTarget < minimumTarget) {
    return fail('INTRADAY_REWARD_RISK_UNAVAILABLE_IN_SESSION', {
      entry, stop, minimumTarget, targetCeiling, rewardRiskRatio: (targetCeiling - entry) / risk
    });
  }
  const levelMethod = pattern === 'SELL_QUEUE_REVERSAL'
    ? 'intraday-sell-queue-depletion-atr-v1'
    : 'intraday-reversal-resistance-atr-v2';
  const levels = result(entry, plannedTarget, stop, support, Math.max(candleResistance, snapshotHigh),
    volatility || snapshotRange, levelMethod, 'MARKET_ENTRY');
  if (!levels) return fail('INTRADAY_INVALID_REWARD_RISK', { entry, stop, requiredTarget });
  return levels;
}

function calculateSwingScalpingPriceLevels(candles, signal, currentPrice, market = {}, setup = {}, onReject) {
  const fail = (reason, details) => reject(onReject, reason, details);
  if (signal !== 'BUY') return fail('SWING_BUY_ONLY', { signal });
  if (!Array.isArray(candles) || candles.length < 50 || !candles.every(validCandle)) {
    return fail('INSUFFICIENT_VALID_SWING_CANDLES', { candleCount: Array.isArray(candles) ? candles.length : 0 });
  }
  const band = priceBand(market);
  if (!band) return fail('INVALID_CURRENT_PRICE_BAND');
  const entry = finite(currentPrice);
  if (!(entry > band.allowedMin && entry < band.allowedMax)) {
    return fail('SWING_ENTRY_OUTSIDE_CURRENT_BAND', { currentPrice: entry, ...band });
  }
  if (lockedAtUpperLimit(market, band.allowedMax)) return fail('SWING_LOCKED_AT_UPPER_LIMIT');

  const volatility = atr(candles, 14);
  if (!(volatility > 0)) return fail('INVALID_SWING_ATR');
  const prior = candles.slice(-21, -1);
  if (prior.length < 20) return fail('INSUFFICIENT_SWING_STRUCTURE');
  const pattern = setup && setup.pattern;
  const supportWindow = pattern === 'TREND_PULLBACK' ? prior.slice(-5) : prior;
  const support = Math.min(...supportWindow.map(row => finite(row.low)));
  const resistance = Math.max(...prior.map(row => finite(row.high)));
  const structuralStop = support - volatility * 0.25;
  // Cap planned risk at one ATR when the nearest structural support is farther away.
  const stop = Math.max(structuralStop, entry - volatility * SWING_STOP_ATR_CAP);
  const target = entry + volatility * SWING_TARGET_ATR_MULTIPLE;
  if (!(stop > 0 && stop < entry && target > entry)) {
    return fail('INVALID_SWING_STRUCTURE_LEVELS', { entry, stop, target, support, resistance, volatility });
  }
  // Today's legal band constrains the entry only. A multi-session target is not
  // artificially clipped at today's upper limit; future sessions have new bands.
  const levels = result(entry, target, stop, support, resistance, volatility,
    'swing-multisession-atr-structure-v1', 'MARKET_ENTRY');
  if (!levels) return fail('SWING_REWARD_RISK_BELOW_MINIMUM', {
    entry, target, stop, support, resistance, volatility,
    rewardRiskRatio: (target - entry) / (entry - stop)
  });
  return levels;
}

module.exports = {
  MIN_REWARD_RISK_RATIO,
  SWING_TARGET_ATR_MULTIPLE,
  SWING_STOP_ATR_CAP,
  calculateIntradayScalpingPriceLevels,
  calculateSwingScalpingPriceLevels
};
