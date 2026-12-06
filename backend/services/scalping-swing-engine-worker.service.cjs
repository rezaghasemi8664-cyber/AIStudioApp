'use strict';

const { calculateSwingScalpingPriceLevels } = require('./scalping-engine-price-levels.service.cjs');
const { detectSwingSetups } = require('./scalping-setup-detectors.service.cjs');
const { evaluateSwing, MIN_SCORE } = require('./scalping-strategy-engine.service.cjs');
const { buildEngineStrategyName, buildEngineActiveWhere } = require('./scalping-opportunity-lifecycle.service.cjs');
const { calculateSwingRelativeStrength } = require('./scalping-relative-strength.service.cjs');

const MAX_SWING_SYMBOLS_PER_RUN = 100;
const DAILY_HISTORY_LIMIT = 60;
const MIN_DAILY_CANDLES = 50;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function validCandle(row) {
  if (!row) return false;
  const values = [row.open, row.high, row.low, row.close].map(finite);
  if (!values.every(Number.isFinite)) return false;
  const [open, high, low, close] = values;
  return low > 0 && high >= low && open >= low && open <= high && close >= low && close <= high;
}

function average(values) {
  const valid = values.map(finite).filter(value => value !== null && value > 0);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
}

function recommendationFor(pattern) {
  const messages = {
    TREND_FOLLOWING: 'روند صعودی در داده روزانه تأیید شده است؛ ورود فقط پس از تأیید قیمت و رعایت حد ضرر و حد سود مشخص‌شده بررسی شود.',
    TREND_PULLBACK: 'پولبک در روند صعودی و بازگشت قیمت از حمایت تأیید شده است؛ از تعقیب قیمت خودداری شود.',
    RESISTANCE_BREAKOUT: 'شکست مقاومت با تأیید قیمت پایانی و افزایش حجم بررسی شده است؛ ورود فقط در محدوده ورود و نسبت سود به زیان معتبر انجام شود.'
  };
  return messages[pattern] || 'فرصت Swing با شروط محافظه‌کارانه تأیید شده است.';
}

async function updateSwingScalpingOpportunities({
  prisma,
  symbols,
  marketDate,
  marketIndexSnapshots = [],
  maxSymbols = MAX_SWING_SYMBOLS_PER_RUN,
  calculateLevels = calculateSwingScalpingPriceLevels,
  detectSetups = detectSwingSetups,
  evaluate = evaluateSwing
} = {}) {
  if (!prisma || !prisma.marketDaily || !prisma.marketScalpingOpportunity) {
    throw new TypeError('Prisma market models are required');
  }
  if (!(marketDate instanceof Date) || !Array.isArray(symbols)) {
    throw new TypeError('marketDate and symbols are required');
  }

  // Limit history reads to the most liquid symbols to bound database load.
  const ranked = symbols
    .filter(item => item && item.symbol && finite(item.lastPrice) > 0 &&
      finite(item.value) > 0 && finite(item.volume) > 0)
    .slice()
    .sort((a, b) => finite(b.value) - finite(a.value))
    .slice(0, Math.max(1, Math.min(Number(maxSymbols) || MAX_SWING_SYMBOLS_PER_RUN, MAX_SWING_SYMBOLS_PER_RUN)));

  const opportunities = [];
  const diagnostics = { considered: ranked.length, enoughHistory: 0, volumeBaseline: 0, setups: 0, levelsValid: 0, relativeStrengthValid: 0, relativeStrengthRejected: 0, scoreRejected: 0, rewardRiskRejected: 0, accepted: 0, rejects: {} };
  const reject = reason => { const key = reason || 'UNKNOWN'; diagnostics.rejects[key] = (diagnostics.rejects[key] || 0) + 1; };

  for (const item of ranked) {
    const descending = await prisma.marketDaily.findMany({
      where: { symbol: item.symbol, date: { lt: marketDate } },
      orderBy: { date: 'desc' },
      take: DAILY_HISTORY_LIMIT,
      select: { date: true, open: true, high: true, low: true, close: true, volume: true }
    });
    const candles = (Array.isArray(descending) ? descending : []).slice().reverse();
    if (candles.length < MIN_DAILY_CANDLES) { reject('INSUFFICIENT_DAILY_HISTORY'); continue; }
    if (!candles.every(validCandle)) { reject('INVALID_DAILY_CANDLE'); continue; }
    diagnostics.enoughHistory += 1;

    // Compare today's live volume with the previous 20 completed daily candles.
    const averageVolume20d = average(candles.slice(-21, -1).map(row => row.volume));
    if (!(averageVolume20d > 0)) { reject('INVALID_VOLUME_BASELINE'); continue; }
    diagnostics.volumeBaseline += 1;

    const currentPrice = finite(item.lastPrice);
    const setup = detectSetups({ candles, averageVolume20d, deferPriceLevels: true });
    if (!setup || setup.confirmed !== true) { reject('NO_CONFIRMED_SETUP'); continue; }
    diagnostics.setups += 1;

    let levelRejectReason = null;
    const levels = calculateLevels(candles, 'BUY', currentPrice, {
      allowedMin: item.allowedMin,
      allowedMax: item.allowedMax,
      orderBook: item.orderBook
    }, setup, reason => { levelRejectReason = reason; });
    if (!levels) { reject(levelRejectReason || 'INVALID_SWING_PRICE_LEVELS'); continue; }
    diagnostics.levelsValid += 1;
    const confirmedSetup = { ...setup, ...levels };

    const relativeStrength = calculateSwingRelativeStrength(candles, marketIndexSnapshots, marketDate);
    if (relativeStrength?.relativeStrengthPct > 0) diagnostics.relativeStrengthValid += 1;
    const result = evaluate(item, { setup: confirmedSetup, dailyCandles: candles, averageVolume20d, relativeStrengthPct: relativeStrength?.relativeStrengthPct ?? null });
    if (!result) { reject('STRATEGY_EVALUATION_EMPTY'); continue; }
    if (result.reason === 'RELATIVE_STRENGTH_NOT_CONFIRMED') {
      diagnostics.relativeStrengthRejected += 1;
      reject(result.reason);
      continue;
    }
    if (result.score < MIN_SCORE) {
      diagnostics.scoreRejected += 1;
      reject('SCORE_BELOW_MINIMUM');
      continue;
    }
    if (!(result.rewardRiskRatio >= 1.5)) {
      diagnostics.rewardRiskRejected += 1;
      reject('REWARD_RISK_BELOW_MINIMUM');
      continue;
    }
    if (result.signal !== 'BUY') { reject(result.reason || 'BUY_FILTERS_NOT_MET'); continue; }
    diagnostics.accepted += 1;

    const strategyName = buildEngineStrategyName('SWING', setup.pattern);
    const meta = {
      engine: 'SWING',
      pattern: setup.pattern,
      scoreComponents: result.components,
      rewardRiskRatio: result.rewardRiskRatio,
      indicators: {
        ema20: result.ema20,
        ema50: result.ema50,
        rsi14: result.rsi14,
        atr14: result.atr14,
        momentumPct: result.momentumPct,
        averageVolume20d,
        relativeStrength
      },
      confirmation: setup.confirmation,
      technicalLevels: levels,
      source: 'scalping-swing-engine-v1'
    };

    opportunities.push({
      where: {
        symbol_marketDate_strategyName: {
          symbol: item.symbol,
          marketDate,
          strategyName
        }
      },
      create: {
        symbol: item.symbol,
        score: result.score,
        signal: 'BUY',
        entryPrice: levels.entryPrice,
        stopLoss: levels.stopLossPrice,
        takeProfit: levels.targetPrice,
        currentPrice,
        confidence: result.score,
        strategyName,
        recommendationText: recommendationFor(setup.pattern),
        marketDate,
        status: 'ACTIVE',
        meta: JSON.stringify(meta),
        source: 'scalping-swing-engine-v1'
      },
      update: {
        score: result.score,
        signal: 'BUY',
        entryPrice: levels.entryPrice,
        stopLoss: levels.stopLossPrice,
        takeProfit: levels.targetPrice,
        currentPrice,
        confidence: result.score,
        recommendationText: recommendationFor(setup.pattern),
        status: 'ACTIVE',
        meta: JSON.stringify(meta),
        source: 'scalping-swing-engine-v1',
        updatedAt: new Date()
      }
    });
  }

  // Only after the complete scan succeeds do we expire this engine's old rows.
  // Transaction keeps the refresh atomic: no partial list is exposed.
  const writes = [
    prisma.marketScalpingOpportunity.updateMany({
      where: buildEngineActiveWhere('SWING', marketDate),
      data: { status: 'EXPIRED', updatedAt: new Date() }
    }),
    ...opportunities.map(row => prisma.marketScalpingOpportunity.upsert(row))
  ];
  await prisma.$transaction(writes);
  console.log('[SCALPING SWING ENGINE]', JSON.stringify({ count: opportunities.length, ...diagnostics }));

  return { count: opportunities.length, diagnostics };
}

module.exports = {
  MAX_SWING_SYMBOLS_PER_RUN,
  DAILY_HISTORY_LIMIT,
  MIN_DAILY_CANDLES,
  updateSwingScalpingOpportunities
};
