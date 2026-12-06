'use strict';

const { calculateScalpingPriceLevels } = require('./scalping-price-levels.service.cjs');
const { detectIntradaySetup } = require('./scalping-setup-detectors.service.cjs');
const { evaluateIntraday, MIN_SCORE } = require('./scalping-strategy-engine.service.cjs');
const { buildEngineStrategyName, buildEngineActiveWhere } = require('./scalping-opportunity-lifecycle.service.cjs');
const { calculateIntradayRelativeStrength } = require('./scalping-relative-strength.service.cjs');

const MAX_INTRADAY_SYMBOLS_PER_RUN = 100;
const DAILY_HISTORY_LIMIT = 60;
const MIN_DAILY_CANDLES = 15;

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
  marketIndexSnapshots = [],
  now = Date.now(),
  maxSymbols = MAX_INTRADAY_SYMBOLS_PER_RUN,
  calculateLevels = calculateScalpingPriceLevels,
  detectSetup = detectIntradaySetup,
  evaluate = evaluateIntraday
} = {}) {
  if (!prisma || !prisma.marketDaily || !prisma.marketScalpingOpportunity) {
    throw new TypeError('Prisma market models are required');
  }
  if (!(marketDate instanceof Date) || !Array.isArray(symbols) ||
      !snapshotHistory || typeof snapshotHistory.getSymbolSnapshots !== 'function') {
    throw new TypeError('marketDate, symbols and snapshotHistory are required');
  }

  // First gate on fresh multi-snapshot confirmation; only then spend DB reads.
  const ranked = symbols
    .filter(item => item && item.symbol && finite(item.lastPrice) > 0 &&
      finite(item.value) > 0 && finite(item.volume) > 0)
    .slice()
    .sort((a, b) => finite(b.value) - finite(a.value))
    .filter(item => snapshotHistory.getSymbolSnapshots(item.symbol, { now }).length >= 3)
    .slice(0, Math.max(1, Math.min(Number(maxSymbols) || MAX_INTRADAY_SYMBOLS_PER_RUN, MAX_INTRADAY_SYMBOLS_PER_RUN)));

  const opportunities = [];
  const diagnostics = { considered: ranked.length, enoughHistory: 0, setups: 0, accepted: 0 };

  for (const item of ranked) {
    const snapshots = snapshotHistory.getSymbolSnapshots(item.symbol, { now });
    const descending = await prisma.marketDaily.findMany({
      where: { symbol: item.symbol, date: { lt: marketDate } },
      orderBy: { date: 'desc' },
      take: DAILY_HISTORY_LIMIT,
      select: { date: true, open: true, high: true, low: true, close: true, volume: true }
    });
    const candles = (Array.isArray(descending) ? descending : []).slice().reverse();
    if (candles.length < MIN_DAILY_CANDLES || !candles.every(validCandle)) continue;
    diagnostics.enoughHistory += 1;

    const averageVolume20d = average(candles.slice(-21, -1).map(row => row.volume));
    if (!(averageVolume20d > 0)) continue;

    const currentPrice = finite(item.lastPrice);
    const levels = calculateLevels(candles, 'BUY', currentPrice, {
      allowedMin: item.allowedMin,
      allowedMax: item.allowedMax,
      orderBook: item.orderBook
    });
    if (!levels) continue;

    const setup = detectSetup({ snapshots, candles, priceLevels: levels, now });
    if (!setup || setup.confirmed !== true) continue;
    diagnostics.setups += 1;

    const relativeStrength = calculateIntradayRelativeStrength(item, marketIndexSnapshots, marketDate, now);
    const result = evaluate(item, { setup, averageVolume20d, relativeStrengthPct: relativeStrength?.relativeStrengthPct ?? null });
    if (!result || result.signal !== 'BUY' || result.score < MIN_SCORE ||
        !(result.rewardRiskRatio >= 1.5)) continue;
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
      snapshotEvidence: snapshots.slice(-3).map(row => ({
        timestamp: row.timestamp,
        lastPrice: row.lastPrice,
        realNetRatio: row.realNetRatio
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

  // Expire only this engine after a complete scan; leave Swing and legacy rows alone.
  const writes = [
    prisma.marketScalpingOpportunity.updateMany({
      where: buildEngineActiveWhere('INTRADAY', marketDate),
      data: { status: 'EXPIRED', updatedAt: new Date() }
    }),
    ...opportunities.map(row => prisma.marketScalpingOpportunity.upsert(row))
  ];
  await prisma.$transaction(writes);
  console.log('[SCALPING INTRADAY ENGINE]', JSON.stringify({ count: opportunities.length, ...diagnostics }));

  return { count: opportunities.length, diagnostics };
}

module.exports = {
  MAX_INTRADAY_SYMBOLS_PER_RUN,
  DAILY_HISTORY_LIMIT,
  MIN_DAILY_CANDLES,
  updateIntradayScalpingOpportunities
};
