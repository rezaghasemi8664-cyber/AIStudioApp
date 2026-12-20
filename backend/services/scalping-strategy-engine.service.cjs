'use strict';

const MIN_SCORE = 75;
const MIN_SWING_SCORE = 72;
const MIN_SWING_RELATIVE_STRENGTH_PCT = -0.5;
const MIN_REWARD_RISK_RATIO = 1.5;
// Daily candidates are intentionally flat/negative; reject only extreme relative
// weakness. Ordinary underperformance is scored, not used as an automatic veto.
const MIN_INTRADAY_RELATIVE_STRENGTH_PCT = -6;
const MIN_DAILY_CANDLES_FOR_SWING = 50;

const WEIGHTS = Object.freeze({
  intraday: Object.freeze({
    momentum: 15, volume: 20, realFlow: 20, relativeStrength: 5,
    technical: 15, liquidity: 15, entryQuality: 10
  }),
  swing: Object.freeze({
    momentum: 25, volume: 15, realFlow: 10, relativeStrength: 15,
    technical: 20, liquidity: 5, entryQuality: 10
  })
});

function number(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function component(value, weight) {
  return Math.round(clamp(number(value, 0)) * weight * 100) / 100;
}

function ema(values, period) {
  if (!Array.isArray(values) || values.length < period) return null;
  const multiplier = 2 / (period + 1);
  let result = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (let i = period; i < values.length; i += 1) {
    result = (values[i] - result) * multiplier + result;
  }
  return result;
}

function rsi(values, period = 14) {
  if (!Array.isArray(values) || values.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }
  let averageGain = gains / period;
  let averageLoss = losses / period;
  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
  }
  if (averageLoss === 0) return 100;
  return 100 - (100 / (1 + averageGain / averageLoss));
}

function atr(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period) return null;
  const ranges = [];
  for (let i = 1; i < candles.length; i += 1) {
    const candle = candles[i];
    const previousClose = number(candles[i - 1].close);
    const high = number(candle.high);
    const low = number(candle.low);
    if (![previousClose, high, low].every(Number.isFinite)) return null;
    ranges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  const recent = ranges.slice(-period);
  return recent.length === period ? recent.reduce((sum, value) => sum + value, 0) / period : null;
}

function rewardRisk(entry, target, stop) {
  const e = number(entry);
  const t = number(target);
  const s = number(stop);
  if (![e, t, s].every(Number.isFinite) || e <= s || t <= e) return null;
  return (t - e) / (e - s);
}

function scoreComponents(weights, factors) {
  const components = {};
  let score = 0;
  for (const [key, weight] of Object.entries(weights)) {
    components[key] = component(factors[key], weight);
    score += components[key];
  }
  return { score: Math.round(score), components };
}

function evaluateEntry(setup, minimumRatio = MIN_REWARD_RISK_RATIO, allowedPatterns = ['PULLBACK_REVERSAL', 'RESISTANCE_BREAKOUT', 'SUPPORT_REBOUND', 'TREND_FOLLOWING', 'TREND_PULLBACK']) {
  if (!setup || setup.confirmed !== true) return { valid: false, reason: 'ENTRY_NOT_CONFIRMED' };
  if (!allowedPatterns.includes(setup.pattern)) return { valid: false, reason: 'UNSUPPORTED_SETUP_PATTERN' };
  const ratio = rewardRisk(setup.entryPrice, setup.targetPrice, setup.stopLossPrice);
  if (ratio === null || ratio < minimumRatio) {
    return { valid: false, reason: 'REWARD_RISK_BELOW_MINIMUM', rewardRiskRatio: ratio };
  }
  return { valid: true, rewardRiskRatio: Number(ratio.toFixed(3)) };
}

function evaluateIntraday(item, options = {}) {
  const setup = options.setup || {};
  const last = number(item && item.lastPrice);
  const close = number(item && item.closePrice);
  const yesterday = number(item && item.yesterday);
  const open = number(item && item.open);
  const high = number(item && item.high);
  const low = number(item && item.low);
  const volume = Math.max(0, number(item && item.volume, 0));
  const value = Math.max(0, number(item && item.value, 0));
  const trades = Math.max(0, number(item && item.tradeCount, 0));
  const realBuy = Math.max(0, number(item && item.realBuyVolume, 0));
  const realSell = Math.max(0, number(item && item.realSellVolume, 0));
  const realTotal = realBuy + realSell;
  const realFlow = realTotal > 0 ? (realBuy - realSell) / realTotal : null;
  // Setup confirmation is based on the three fresh, volume-weighted intraday
  // intervals. Prefer that evidence for scoring; daily cumulative flow is
  // retained as context, but must not veto an otherwise confirmed setup.
  const intradayWindowFlow = number(setup.confirmation && setup.confirmation.aggregateRealFlowRatio);
  const flowForScoring = intradayWindowFlow !== null ? intradayWindowFlow : realFlow;
  const pct = yesterday > 0 && last > 0 ? ((last - yesterday) / yesterday) * 100 : null;
  const valid = [last, close, yesterday, open, high, low].every(Number.isFinite) &&
    last > 0 && close > 0 && yesterday > 0 && high >= low && last >= low && last <= high;
  if (!valid) return { engine: 'INTRADAY', signal: 'NONE', score: 0, reason: 'INVALID_MARKET_DATA' };

  const position = high > low ? (last - low) / (high - low) : 0.5;
  const avgVolume = number(options.averageVolume20d);
  const rvol = avgVolume > 0 ? volume / avgVolume : null;
  const relativeStrength = number(options.relativeStrengthPct);
  const rr = evaluateEntry(setup, MIN_REWARD_RISK_RATIO, ['PULLBACK_REVERSAL', 'RESISTANCE_BREAKOUT', 'SUPPORT_REBOUND', 'SELL_QUEUE_REVERSAL']);
  const factors = {
    momentum: clamp(number(setup.confirmation && setup.confirmation.reboundPct, 0) / 1.5),
    volume: rvol === null ? 0 : clamp((rvol - 0.8) / 1.2),
    realFlow: flowForScoring === null ? 0 : clamp(flowForScoring / 0.35),
    relativeStrength: relativeStrength === null ? 0 : clamp((relativeStrength - MIN_INTRADAY_RELATIVE_STRENGTH_PCT) / 5.5),
    technical: setup.confirmed === true && position >= 0.55 && position <= 0.95 ? 1 : 0,
    liquidity: clamp((Math.log10(Math.max(value, 1)) - 7) / 3) * clamp(trades / 100),
    entryQuality: rr.valid ? clamp((rr.rewardRiskRatio - MIN_REWARD_RISK_RATIO) / 1.5 + 0.5) : 0
  };
  const result = scoreComponents(WEIGHTS.intraday, factors);
  const dailyChangeEligible = pct !== null && (pct <= 0 || setup.pattern === 'SELL_QUEUE_REVERSAL');
  const relativeStrengthConfirmed = relativeStrength !== null && relativeStrength >= MIN_INTRADAY_RELATIVE_STRENGTH_PCT;
  const signal = rr.valid && result.score >= MIN_SCORE && dailyChangeEligible && relativeStrengthConfirmed ? 'BUY' : 'NONE';
  return {
    engine: 'INTRADAY', signal, score: result.score, components: result.components,
    reason: signal === 'BUY' ? 'CONFIRMED_NEGATIVE_OR_FLAT_REVERSAL' : (setup.confirmed !== true ? (rr.reason || 'ENTRY_NOT_CONFIRMED') : (!dailyChangeEligible ? 'DAILY_CHANGE_NOT_NEGATIVE_OR_FLAT' : (!relativeStrengthConfirmed ? 'RELATIVE_STRENGTH_NOT_CONFIRMED' : (rr.reason || 'CONSERVATIVE_FILTERS_NOT_MET')))),
    rewardRiskRatio: rr.rewardRiskRatio || null, pct, realFlowRatio: realFlow, intradayWindowFlowRatio: intradayWindowFlow, relativeVolume: rvol
  };
}

function evaluateSwing(item, options = {}) {
  const setup = options.setup || {};
  const candles = Array.isArray(options.dailyCandles) ? options.dailyCandles : [];
  if (candles.length < MIN_DAILY_CANDLES_FOR_SWING) {
    return { engine: 'SWING', signal: 'NONE', score: 0, reason: 'INSUFFICIENT_DAILY_HISTORY', requiredCandles: MIN_DAILY_CANDLES_FOR_SWING };
  }
  const validCandles = candles.every(candle => candle &&
    [candle.open, candle.high, candle.low, candle.close].every(value => Number.isFinite(number(value))) &&
    number(candle.low) > 0 && number(candle.high) >= number(candle.low) &&
    number(candle.open) >= number(candle.low) && number(candle.open) <= number(candle.high) &&
    number(candle.close) >= number(candle.low) && number(candle.close) <= number(candle.high));
  const closes = candles.map(candle => number(candle && candle.close));
  if (!validCandles || closes.some(value => !Number.isFinite(value) || value <= 0)) {
    return { engine: 'SWING', signal: 'NONE', score: 0, reason: 'INVALID_DAILY_HISTORY' };
  }
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const current = number(item && (item.closePrice ?? item.lastPrice));
  const currentVolume = number(item && item.volume, 0);
  const avgVolume = number(options.averageVolume20d);
  const relativeVolume = Object.prototype.hasOwnProperty.call(options, 'relativeVolume')
    ? number(options.relativeVolume)
    : (avgVolume > 0 ? currentVolume / avgVolume : null);
  const realBuy = Math.max(0, number(item && item.realBuyVolume, 0));
  const realSell = Math.max(0, number(item && item.realSellVolume, 0));
  const realTotal = realBuy + realSell;
  const realFlow = realTotal > 0 ? (realBuy - realSell) / realTotal : null;
  const relativeStrength = number(options.relativeStrengthPct);
  const momentumPct = closes.length >= 6 ? ((closes[closes.length - 1] / closes[closes.length - 6]) - 1) * 100 : 0;
  const rsi14 = rsi(closes);
  const currentAtr = atr(candles);
  const rr = evaluateEntry(setup, MIN_REWARD_RISK_RATIO, ['TREND_FOLLOWING', 'TREND_PULLBACK', 'RESISTANCE_BREAKOUT']);
  const uptrend = ema20 !== null && ema50 !== null && ema20 > ema50 && current > ema20;
  const factors = {
    momentum: uptrend && momentumPct > 0 ? clamp(momentumPct / 8) : 0,
    volume: relativeVolume === null ? 0 : clamp((relativeVolume - 0.8) / 1.2),
    realFlow: realFlow === null ? 0 : clamp((realFlow + 0.1) / 0.45),
    relativeStrength: relativeStrength === null ? 0 : clamp(relativeStrength / 2),
    technical: uptrend && rsi14 !== null && rsi14 >= 45 && rsi14 <= 75 ? 1 : 0,
    liquidity: clamp((Math.log10(Math.max(number(item && item.value, 0), 1)) - 7) / 3),
    entryQuality: rr.valid ? clamp((rr.rewardRiskRatio - MIN_REWARD_RISK_RATIO) / 1.5 + 0.5) : 0
  };
  const result = scoreComponents(WEIGHTS.swing, factors);
  const relativeStrengthAvailable = relativeStrength !== null;
  const relativeStrengthAcceptable = relativeStrengthAvailable &&
    relativeStrength >= MIN_SWING_RELATIVE_STRENGTH_PCT;
  const signal = rr.valid && result.score >= MIN_SWING_SCORE && uptrend &&
    realFlow !== null && realFlow > 0 && relativeStrengthAcceptable ? 'BUY' : 'NONE';
  const relativeStrengthReason = !relativeStrengthAvailable
    ? 'RELATIVE_STRENGTH_UNAVAILABLE'
    : (relativeStrength < MIN_SWING_RELATIVE_STRENGTH_PCT ? 'RELATIVE_STRENGTH_TOO_WEAK' : null);
  return {
    engine: 'SWING', signal, score: result.score, components: result.components,
    reason: signal === 'BUY' ? 'CONFIRMED_SWING_SETUP' : (relativeStrengthReason || (rr.reason || (uptrend ? 'CONSERVATIVE_FILTERS_NOT_MET' : 'UPTREND_NOT_CONFIRMED'))),
    rewardRiskRatio: rr.rewardRiskRatio || null, ema20, ema50, rsi14, atr14: currentAtr, momentumPct, relativeVolume
  };
}

module.exports = {
  MIN_SCORE,
  MIN_SWING_SCORE,
  MIN_SWING_RELATIVE_STRENGTH_PCT,
  MIN_REWARD_RISK_RATIO,
  MIN_INTRADAY_RELATIVE_STRENGTH_PCT,
  MIN_DAILY_CANDLES_FOR_SWING,
  WEIGHTS,
  ema,
  rsi,
  atr,
  rewardRisk,
  evaluateEntry,
  evaluateIntraday,
  evaluateSwing
};
