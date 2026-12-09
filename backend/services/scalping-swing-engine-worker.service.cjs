'use strict';

const { calculateSwingScalpingPriceLevels } = require('./scalping-engine-price-levels.service.cjs');
const { detectSwingSetups } = require('./scalping-setup-detectors.service.cjs');
const { evaluateSwing, MIN_SWING_SCORE } = require('./scalping-strategy-engine.service.cjs');
const { buildEngineStrategyName, buildEngineActiveWhere } = require('./scalping-opportunity-lifecycle.service.cjs');
const { calculateSwingRelativeStrength } = require('./scalping-relative-strength.service.cjs');
const { ensureMarketDailyHistory, isValidDailyCandle, isUsableMarketSymbol } = require('./market-daily-history.service.cjs');
const { getMarketSessionProgress } = require('./market-session-clock.service.cjs');

// Backward-compatible option; the default production scan is intentionally unbounded.
const MAX_SWING_SYMBOLS_PER_RUN = Number.MAX_SAFE_INTEGER;
const SCAN_BATCH_SIZE = 50;
const DAILY_HISTORY_LIMIT = 60;
const MIN_DAILY_CANDLES = 50;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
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
  brsService,
  maxSymbols = MAX_SWING_SYMBOLS_PER_RUN,
  calculateLevels = calculateSwingScalpingPriceLevels,
  detectSetups = detectSwingSetups,
  evaluate = evaluateSwing,
  getTechnicalSnapshot,
  now = new Date()
} = {}) {
  if (!prisma || !prisma.marketDaily || !prisma.marketScalpingOpportunity) {
    throw new TypeError('Prisma market models are required');
  }
  if (!(marketDate instanceof Date) || !Array.isArray(symbols)) {
    throw new TypeError('marketDate and symbols are required');
  }

  // Limit history reads to the most liquid symbols to bound database load.
  const invalidSymbolsSkipped = symbols.filter(item => !item || !isUsableMarketSymbol(item.symbol)).length;
  const ranked = symbols
    .filter(item => item && isUsableMarketSymbol(item.symbol) && finite(item.lastPrice) > 0 &&
      finite(item.value) > 0 && finite(item.volume) > 0)
    .slice()
    .sort((a, b) => finite(b.value) - finite(a.value))
    .slice(0, Number.isFinite(Number(maxSymbols)) ? Math.max(1, Math.trunc(Number(maxSymbols))) : symbols.length);

  const opportunities = [];
  const diagnostics = { considered: ranked.length, scanBatches: Math.ceil(ranked.length / SCAN_BATCH_SIZE), invalidSymbolsSkipped, historyFetchFailures: 0, cachedHistoryHits: 0, enoughHistory: 0, invalidCandlesSkipped: 0, volumeBaseline: 0, setups: 0, levelsValid: 0, relativeStrengthValid: 0, relativeStrengthRejected: 0, relativeStrengthUnavailable: 0, relativeStrengthTooWeak: 0, scoreRejected: 0, rewardRiskRejected: 0, accepted: 0, evaluationSamples: [], rejects: {} };
  const reject = reason => { const key = reason || 'UNKNOWN'; diagnostics.rejects[key] = (diagnostics.rejects[key] || 0) + 1; };

  for (let batchOffset = 0; batchOffset < ranked.length; batchOffset += SCAN_BATCH_SIZE) {
    const batch = ranked.slice(batchOffset, batchOffset + SCAN_BATCH_SIZE);
    for (const item of batch) {
    let descending = null;
    if (typeof getTechnicalSnapshot === 'function') {
      try {
        const cached = await getTechnicalSnapshot(item.symbol);
        const cacheDate = cached?.marketDate ? new Date(cached.marketDate) : null;
        const cachedRows = cached?.analysis?.scalpingHistoryCandles;
        const validCacheRows = Array.isArray(cachedRows) ? cachedRows.filter(isValidDailyCandle) : [];
        const latestCachedDate = validCacheRows.length ? new Date(validCacheRows[0].date) : null;
        if (cacheDate && Number.isFinite(cacheDate.getTime()) && cacheDate < marketDate &&
            validCacheRows.length >= MIN_DAILY_CANDLES &&
            latestCachedDate && Number.isFinite(latestCachedDate.getTime()) && latestCachedDate < marketDate) {
          descending = validCacheRows;
          diagnostics.cachedHistoryHits += 1;
        }
      } catch (_) {
        // Cache is an optimization; preserve the established DB/BRS path.
      }
    }
    if (!descending) {
      descending = await ensureMarketDailyHistory({
        prisma, brsService, symbol: item.symbol, marketDate,
        onHistoryError: ({ stage, error }) => {
          diagnostics.historyFetchFailures += 1;
          reject(stage === 'invalid-symbol' ? 'INVALID_MARKET_SYMBOL' : 'DAILY_HISTORY_BACKFILL_FAILED');
          console.warn('[SCALPING SWING ENGINE] History backfill skipped for one symbol (' + stage + '): ' +
            (error && error.message ? error.message : 'unknown error'));
        }
      });
    }
    const sourceRows = Array.isArray(descending) ? descending : [];
    const validDescending = sourceRows.filter(isValidDailyCandle);
    diagnostics.invalidCandlesSkipped += sourceRows.length - validDescending.length;
    const candles = validDescending.slice().reverse();
    if (candles.length < MIN_DAILY_CANDLES) { reject('INSUFFICIENT_VALID_DAILY_HISTORY'); continue; }
    diagnostics.enoughHistory += 1;

    // Compare today's live volume with the previous 20 completed daily candles.
    const averageVolume20d = average(candles.slice(-21, -1).map(row => row.volume));
    if (!(averageVolume20d > 0)) { reject('INVALID_VOLUME_BASELINE'); continue; }
    diagnostics.volumeBaseline += 1;

    const currentPrice = finite(item.lastPrice);
    // BRS volume is cumulative for the current session, while averageVolume20d
    // represents complete prior sessions. Compare like-for-like by scaling
    // the historical daily baseline to elapsed Tehran session time. The 20%
    // floor avoids an aggressive volume boost in the first few minutes.
    const sessionProgress = getMarketSessionProgress(now);
    const volumeElapsedFraction = sessionProgress
      ? Math.max(0.2, sessionProgress.elapsedFraction)
      : null;
    const relativeVolume = volumeElapsedFraction !== null
      ? finite(item.volume) / (averageVolume20d * volumeElapsedFraction)
      : null;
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
    const result = evaluate(item, { setup: confirmedSetup, dailyCandles: candles, averageVolume20d, relativeVolume, volumeElapsedFraction, relativeStrengthPct: relativeStrength?.relativeStrengthPct ?? null });
    if (diagnostics.evaluationSamples.length < 250) {
      const lower = finite(item.allowedMin), upper = finite(item.allowedMax);
      const bandDistancePct = currentPrice > 0 && lower > 0 && upper > lower
        ? { belowLowerPct: currentPrice < lower ? ((lower - currentPrice) / currentPrice) * 100 : 0, aboveUpperPct: currentPrice > upper ? ((currentPrice - upper) / currentPrice) * 100 : 0 }
        : null;
      diagnostics.evaluationSamples.push({ symbol: item.symbol, pattern: setup.pattern, currentPrice, allowedMin: lower, allowedMax: upper, bandDistancePct, score: result?.score ?? null, scoreComponents: result?.components ?? null, resultReason: result?.reason ?? null, relativeStrengthPct: relativeStrength?.relativeStrengthPct ?? null, ema20: result?.ema20 ?? null, ema50: result?.ema50 ?? null, rsi14: result?.rsi14 ?? null, momentumPct: result?.momentumPct ?? null, rewardRiskRatio: result?.rewardRiskRatio ?? null, uptrendConfirmed: result ? result.ema20 !== null && result.ema50 !== null && result.ema20 > result.ema50 && currentPrice > result.ema20 : null });
    }
    if (!result) { reject('STRATEGY_EVALUATION_EMPTY'); continue; }
    if (result.reason === 'RELATIVE_STRENGTH_UNAVAILABLE' ||
        result.reason === 'RELATIVE_STRENGTH_TOO_WEAK') {
      diagnostics.relativeStrengthRejected += 1;
      if (result.reason === 'RELATIVE_STRENGTH_UNAVAILABLE') diagnostics.relativeStrengthUnavailable += 1;
      else diagnostics.relativeStrengthTooWeak += 1;
      reject(result.reason);
      continue;
    }
    if (result.score < MIN_SWING_SCORE) {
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
        relativeVolume,
        volumeElapsedFraction,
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
