'use strict';

const { calculateIntradayScalpingPriceLevels } = require('./scalping-engine-price-levels.service.cjs');
const { detectIntradaySetup } = require('./scalping-setup-detectors.service.cjs');
const { evaluateIntraday, MIN_SCORE } = require('./scalping-strategy-engine.service.cjs');
const { buildEngineStrategyName, buildEngineActiveWhere } = require('./scalping-opportunity-lifecycle.service.cjs');
const { calculateIntradayRelativeStrength } = require('./scalping-relative-strength.service.cjs');
const { ensureMarketDailyHistory, isValidDailyCandle, isUsableMarketSymbol } = require('./market-daily-history.service.cjs');

// Backward-compatible option; the default production scan is intentionally unbounded.
const MAX_INTRADAY_SYMBOLS_PER_RUN = Number.MAX_SAFE_INTEGER;
const SCAN_BATCH_SIZE = 50;
const DAILY_HISTORY_LIMIT = 60;
const MIN_DAILY_CANDLES = 15;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function average(values) {
  const valid = values.map(finite).filter(value => value !== null && value > 0);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
}

function recommendationFor(pattern, levels) {
  const prefix = {
    PULLBACK_REVERSAL: 'بازگشت قیمت پس از اصلاح',
    RESISTANCE_BREAKOUT: 'شکست و تثبیت بالای مقاومت',
    SUPPORT_REBOUND: 'بازگشت قیمت از حمایت'
  }[pattern] || 'الگوی تأییدشده روزانه';
  const entry = levels.entryType === 'PENDING_PULLBACK'
    ? '؛ ورود فقط در محدوده پولبک و پس از حفظ حمایت'
    : levels.entryType === 'BREAKOUT_TRIGGER'
      ? '؛ ورود فقط پس از فعال‌شدن ماشه شکست'
      : '؛ ورود فقط در محدوده قیمت ورود مشخص‌شده';
  return prefix + entry + ' و با رعایت حد ضرر و حد سود تعیین‌شده بررسی شود.';
}

async function updateIntradayScalpingOpportunities({
  prisma,
  symbols,
  marketDate,
  snapshotHistory,
  brsService,
  marketIndexSnapshots = [],
  now = Date.now(),
  maxSymbols = MAX_INTRADAY_SYMBOLS_PER_RUN,
  calculateLevels = calculateIntradayScalpingPriceLevels,
  detectSetup = detectIntradaySetup,
  evaluate = evaluateIntraday,
  getTechnicalSnapshot
} = {}) {
  if (!prisma || !prisma.marketDaily || !prisma.marketScalpingOpportunity) {
    throw new TypeError('Prisma market models are required');
  }
  if (!(marketDate instanceof Date) || !Array.isArray(symbols) ||
      !snapshotHistory || typeof snapshotHistory.getSymbolSnapshots !== 'function') {
    throw new TypeError('marketDate, symbols and snapshotHistory are required');
  }

  // First gate on fresh multi-snapshot confirmation; only then spend DB reads.
  const invalidSymbolsSkipped = symbols.filter(item => !item || !isUsableMarketSymbol(item.symbol)).length;
  const snapshotCandidates = symbols
    .filter(item => item && isUsableMarketSymbol(item.symbol) && finite(item.lastPrice) > 0 &&
      finite(item.value) > 0 && finite(item.volume) > 0)
    .filter(item => snapshotHistory.getSymbolSnapshots(item.symbol, { now }).length >= 4);
  const ranked = snapshotCandidates
    .slice()
    .sort((a, b) => finite(b.value) - finite(a.value))
    .slice(0, Number.isFinite(Number(maxSymbols)) ? Math.max(1, Math.trunc(Number(maxSymbols))) : snapshotCandidates.length);

  const opportunities = [];
  const diagnostics = { considered: ranked.length, scanBatches: Math.ceil(ranked.length / SCAN_BATCH_SIZE), freshSnapshotSymbols: snapshotCandidates.length, invalidSymbolsSkipped, historyFetchFailures: 0, cachedHistoryHits: 0, enoughHistory: 0, invalidCandlesSkipped: 0, volumeBaseline: 0, setups: 0, levelsValid: 0, relativeStrengthValid: 0, relativeStrengthRejected: 0, setupRejects: {}, relativeStrengthDiagnostics: {}, rejectedSymbolSamples: [], snapshotFlowSamples: [], snapshotTimingRejectSamples: [], levelRejects: {}, levelRejectSamples: [], relativeStrengthEvaluations: [], scoreRejected: 0, rewardRiskRejected: 0, accepted: 0, rejects: {} };
  const reject = reason => { const key = reason || 'UNKNOWN'; diagnostics.rejects[key] = (diagnostics.rejects[key] || 0) + 1; };

  for (let batchOffset = 0; batchOffset < ranked.length; batchOffset += SCAN_BATCH_SIZE) {
    const batch = ranked.slice(batchOffset, batchOffset + SCAN_BATCH_SIZE);
    for (const item of batch) {
    const snapshots = snapshotHistory.getSymbolSnapshots(item.symbol, { now });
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
          console.warn('[SCALPING INTRADAY ENGINE] History backfill skipped for one symbol (' + stage + '): ' +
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

    const averageVolume20d = average(candles.slice(-21, -1).map(row => row.volume));
    if (!(averageVolume20d > 0)) { reject('INVALID_VOLUME_BASELINE'); continue; }
    diagnostics.volumeBaseline += 1;

    const currentPrice = finite(item.lastPrice);
    const setup = detectSetup({
      snapshots, candles, now, deferPriceLevels: true,
      onReject: reason => {
        const key = reason || 'UNKNOWN_SETUP_REJECTION';
        diagnostics.setupRejects[key] = (diagnostics.setupRejects[key] || 0) + 1;
        if (['SNAPSHOT_GAP_INVALID', 'STALE_RECENT_SNAPSHOTS', 'SNAPSHOT_WINDOW_EXCEEDED', 'INSUFFICIENT_TIMESTAMPED_SNAPSHOTS'].includes(key) && diagnostics.snapshotTimingRejectSamples.length < 250) {
          const recent = snapshots.slice(-4);
          const timestamps = recent.map(row => Number(row.timestamp));
          diagnostics.snapshotTimingRejectSamples.push({ symbol: item.symbol, reason: key, timestamps, gapsMs: timestamps.slice(1).map((value, index) => value - timestamps[index]), newestAgeMs: timestamps.length ? now - timestamps[timestamps.length - 1] : null, snapshotCount: snapshots.length });
        }
        if (diagnostics.rejectedSymbolSamples.length < 100) diagnostics.rejectedSymbolSamples.push({ symbol: item.symbol, stage: 'setup', reason: key });
        if (key === 'NON_POSITIVE_REAL_FLOW' && diagnostics.snapshotFlowSamples.length < 500) {
          diagnostics.snapshotFlowSamples.push({ symbol: item.symbol, snapshots: snapshots.slice(-4).map(row => ({ timestamp: row.timestamp, lastPrice: finite(row.lastPrice), realBuyVolume: finite(row.realBuyVolume), realSellVolume: finite(row.realSellVolume) })) });
        }
      }
    });
    if (!setup || setup.confirmed !== true) { reject('NO_CONFIRMED_SETUP'); continue; }
    diagnostics.setups += 1;

    let levelRejectReason = null;
    const levels = calculateLevels(candles, 'BUY', currentPrice, {
      allowedMin: item.allowedMin,
      allowedMax: item.allowedMax,
      orderBook: item.orderBook,
      snapshots
    }, setup, reason => { levelRejectReason = reason; });
    if (!levels) {
      const key = levelRejectReason || 'INVALID_INTRADAY_PRICE_LEVELS';
      diagnostics.levelRejects[key] = (diagnostics.levelRejects[key] || 0) + 1;
      if (diagnostics.levelRejectSamples.length < 100) diagnostics.levelRejectSamples.push({ symbol: item.symbol, reason: key, pattern: setup.pattern, currentPrice });
      reject(key);
      continue;
    }
    diagnostics.levelsValid += 1;
    const confirmedSetup = { ...setup, ...levels };

    let relativeStrengthRejectReason = null;
    const relativeStrength = calculateIntradayRelativeStrength(item, marketIndexSnapshots, marketDate, now, reason => {
      const key = reason || 'RELATIVE_STRENGTH_UNAVAILABLE';
      relativeStrengthRejectReason = key;
      diagnostics.relativeStrengthDiagnostics[key] = (diagnostics.relativeStrengthDiagnostics[key] || 0) + 1;
      if (diagnostics.rejectedSymbolSamples.length < 100) diagnostics.rejectedSymbolSamples.push({ symbol: item.symbol, stage: 'relativeStrength', reason: key });
    });
    if (relativeStrength?.relativeStrengthPct > 0) diagnostics.relativeStrengthValid += 1;
    if (diagnostics.relativeStrengthEvaluations.length < 500) {
      diagnostics.relativeStrengthEvaluations.push({
        symbol: item.symbol,
        lastPrice: finite(item.lastPrice),
        yesterday: finite(item.yesterday),
        stockReturnPct: relativeStrength?.stockReturnPct ?? null,
        marketReturnPct: relativeStrength?.marketReturnPct ?? null,
        relativeStrengthPct: relativeStrength?.relativeStrengthPct ?? null,
        rejectionReason: relativeStrengthRejectReason,
        positive: relativeStrength?.relativeStrengthPct > 0
      });
    }
    const result = evaluate(item, { setup: confirmedSetup, averageVolume20d, relativeStrengthPct: relativeStrength?.relativeStrengthPct ?? null });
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

    const strategyName = buildEngineStrategyName('INTRADAY', setup.pattern);
    const meta = {
      engine: 'INTRADAY',
      pattern: setup.pattern,
      scoreComponents: result.components,
      rewardRiskRatio: result.rewardRiskRatio,
      indicators: {
        pct: result.pct,
        realFlowRatio: result.realFlowRatio,
        relativeVolume: result.relativeVolume,
        averageVolume20d,
        relativeStrength
      },
      confirmation: setup.confirmation,
      snapshotEvidence: snapshots.slice(-4).map((row, index, rows) => ({
        timestamp: row.timestamp,
        lastPrice: row.lastPrice,
        realBuyVolume: row.realBuyVolume,
        realSellVolume: row.realSellVolume,
        intervalRealNetRatio: index === 0 ? null : (() => {
          const buyDelta = row.realBuyVolume - rows[index - 1].realBuyVolume;
          const sellDelta = row.realSellVolume - rows[index - 1].realSellVolume;
          const totalDelta = buyDelta + sellDelta;
          return totalDelta > 0 ? (buyDelta - sellDelta) / totalDelta : null;
        })()
      })),
      technicalLevels: levels,
      source: 'scalping-intraday-engine-v1'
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
        recommendationText: recommendationFor(setup.pattern, levels),
        marketDate,
        status: 'ACTIVE',
        meta: JSON.stringify(meta),
        source: 'scalping-intraday-engine-v1'
      },
      update: {
        score: result.score,
        signal: 'BUY',
        entryPrice: levels.entryPrice,
        stopLoss: levels.stopLossPrice,
        takeProfit: levels.targetPrice,
        currentPrice,
        confidence: result.score,
        recommendationText: recommendationFor(setup.pattern, levels),
        status: 'ACTIVE',
        meta: JSON.stringify(meta),
        source: 'scalping-intraday-engine-v1',
        updatedAt: new Date()
      }
    });
    }
  }

  // A zero-result scan is not evidence that previously confirmed opportunities
  // have expired. Keep active Intraday rows until a replacement set is found;
  // when at least one valid opportunity exists, refresh this engine atomically.
  if (opportunities.length > 0) {
    const writes = [
      prisma.marketScalpingOpportunity.updateMany({
        where: buildEngineActiveWhere('INTRADAY', marketDate),
        data: { status: 'EXPIRED', updatedAt: new Date() }
      }),
      ...opportunities.map(row => prisma.marketScalpingOpportunity.upsert(row))
    ];
    await prisma.$transaction(writes);
  }
  console.log('[SCALPING INTRADAY ENGINE]', JSON.stringify({ count: opportunities.length, ...diagnostics }));

  return { count: opportunities.length, diagnostics };
}

module.exports = {
  MAX_INTRADAY_SYMBOLS_PER_RUN,
  DAILY_HISTORY_LIMIT,
  MIN_DAILY_CANDLES,
  updateIntradayScalpingOpportunities
};
