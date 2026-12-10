'use strict';

const prisma = require('../config/prisma.cjs');
const allSymbolsSnapshotService = require('./allSymbolsSnapshot.service.cjs');
const centralCache = require('./centralMarketCache.service.cjs');
const { isMarketSessionOpenNow } = require('./market-session-clock.service.cjs');

const CONFIG_KEY = 'hidden-opportunities-radar:latest';
const HISTORY_CALENDAR_DAYS = 220;
const MIN_ADJUSTED_CANDLES = 55;
const MIN_VOLUME_CANDLES = 20;
const SNAPSHOT_MAX_AGE_MS = 3 * 60 * 1000;
const CACHE_KEY = 'market:hidden-opportunities-radar';

let scanInFlight = null;
let memorySnapshot = null;

function finite(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function dayKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

function tehranMinuteOfDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(values.hour || 0) * 60 + Number(values.minute || 0);
}

function getSessionProgress(now = new Date()) {
  const elapsed = Math.max(0, Math.min(210, tehranMinuteOfDay(now) - 9 * 60));
  return Math.max(0.15, elapsed / 210);
}

function average(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function calculateRsi(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length < period + 1) return null;
  let averageGain = 0;
  let averageLoss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = closes[index] - closes[index - 1];
    if (!Number.isFinite(change)) return null;
    averageGain += Math.max(0, change);
    averageLoss += Math.max(0, -change);
  }
  averageGain /= period;
  averageLoss /= period;
  for (let index = period + 1; index < closes.length; index += 1) {
    const change = closes[index] - closes[index - 1];
    if (!Number.isFinite(change)) return null;
    averageGain = ((averageGain * (period - 1)) + Math.max(0, change)) / period;
    averageLoss = ((averageLoss * (period - 1)) + Math.max(0, -change)) / period;
  }
  if (averageLoss === 0) return averageGain > 0 ? 100 : 50;
  const relativeStrength = averageGain / averageLoss;
  return 100 - (100 / (1 + relativeStrength));
}

function calculateIndicators(adjustedRows, volumeRows, current, now = new Date()) {
  const closes = adjustedRows.map(row => finite(row.close)).filter(value => value !== null && value > 0);
  const dailyVolumes = volumeRows.map(row => finite(row.volume)).filter(value => value !== null && value > 0);
  if (closes.length < MIN_ADJUSTED_CANDLES || dailyVolumes.length < MIN_VOLUME_CANDLES) return null;

  const sma20 = average(closes.slice(-20));
  const sma50 = average(closes.slice(-50));
  const rsi14 = calculateRsi(closes, 14);
  const recentHigh20 = Math.max(...adjustedRows.slice(-20).map(row => finite(row.high)).filter(value => value !== null && value > 0));
  const recentLow20 = Math.min(...adjustedRows.slice(-20).map(row => finite(row.low)).filter(value => value !== null && value > 0));
  const currentPrice = finite(current.lastPrice ?? current.last ?? current.pl ?? current.closingPrice ?? current.closePrice ?? current.pc);
  const currentVolume = finite(current.tradeVolume ?? current.volume ?? current.tvol);
  const averageVolume20 = average(dailyVolumes.slice(-20));
  if (!(sma20 > 0) || !(sma50 > 0) || !(recentHigh20 > 0) || !(recentLow20 > 0) ||
      !(currentPrice > 0) || currentVolume === null || currentVolume < 0 || !(averageVolume20 > 0) || rsi14 === null) return null;

  const volumePaceRatio = currentVolume / (averageVolume20 * getSessionProgress(now));
  const realBuyVolume = finite(current.realBuyVolume ?? current.buy_I_Volume ?? current.Buy_I_Volume);
  const realSellVolume = finite(current.realSellVolume ?? current.sell_I_Volume ?? current.Sell_I_Volume);
  const hasRealFlow = realBuyVolume !== null && realSellVolume !== null;
  const realBuyerNetVolume = hasRealFlow ? realBuyVolume - realSellVolume : null;

  return {
    currentPrice, sma20, sma50, rsi14, recentHigh20, recentLow20,
    averageVolume20, currentVolume, volumePaceRatio,
    realBuyerNetVolume, hasRealFlow,
    priceAboveSma20: currentPrice > sma20,
    sma20AboveSma50: sma20 > sma50,
    nearTwentyDayHigh: currentPrice >= recentHigh20 * 0.975,
    breakout: currentPrice > recentHigh20 * 1.003,
    strongVolume: volumePaceRatio >= 1.5,
    earlyVolume: volumePaceRatio >= 1.25,
    positiveRealFlow: hasRealFlow && realBuyerNetVolume > 0,
    rsiHealthy: rsi14 >= 50 && rsi14 <= 70,
    rsiConfirmed: rsi14 >= 50 && rsi14 <= 72
  };
}

function scoreOpportunity(indicators) {
  const factors = [
    { key: 'priceAboveSma20', points: 15, label: 'قیمت بالاتر از میانگین ۲۰روزه' },
    { key: 'sma20AboveSma50', points: 20, label: 'میانگین ۲۰روزه بالاتر از میانگین ۵۰روزه' },
    { key: 'nearTwentyDayHigh', points: 15, label: 'نزدیکی قیمت به سقف ۲۰روزه' },
    { key: 'earlyVolume', points: 20, label: 'شتاب حجم معاملات نسبت به میانگین' },
    { key: 'positiveRealFlow', points: 15, label: 'خالص حجم خرید حقیقی مثبت' },
    { key: 'rsiHealthy', points: 15, label: 'RSI در محدوده مومنتوم متعادل' }
  ];
  const score = factors.reduce((sum, factor) => sum + (indicators[factor.key] ? factor.points : 0), 0);
  const reasons = factors.filter(factor => indicators[factor.key]).map(factor => factor.label);
  const missing = factors.filter(factor => !indicators[factor.key]).map(factor => factor.label);
  const confirmed = indicators.breakout && indicators.strongVolume && indicators.priceAboveSma20 &&
    indicators.sma20AboveSma50 && indicators.rsiConfirmed && indicators.positiveRealFlow && score >= 75;
  if (!confirmed && score < 55) return null;

  return {
    group: confirmed ? 'confirmed' : 'early',
    score,
    reasons,
    missing,
    confirmation: {
      breakout: indicators.breakout,
      strongVolume: indicators.strongVolume,
      trendAligned: indicators.sma20AboveSma50,
      rsiInRange: indicators.rsiConfirmed,
      positiveRealFlow: indicators.positiveRealFlow
    }
  };
}

function buildOpportunity(symbol, current, indicators, scored, snapshotUpdatedAt, calculatedAt) {
  const lastPrice = indicators.currentPrice;
  const changePercent = finite(current.lastChangePercent ?? current.changePercent ?? current.plp);
  return {
    symbol: String(symbol.symbol || symbol.l18 || '').trim(),
    name: symbol.name || symbol.l30 || null,
    sector: symbol.industryName || symbol.sector || symbol.industry || null,
    group: scored.group,
    score: scored.score,
    currentPrice: lastPrice,
    changePercent,
    rsi14: Number(indicators.rsi14.toFixed(2)),
    volumePaceRatio: Number(indicators.volumePaceRatio.toFixed(2)),
    sma20: Number(indicators.sma20.toFixed(2)),
    sma50: Number(indicators.sma50.toFixed(2)),
    recentHigh20: Number(indicators.recentHigh20.toFixed(2)),
    recentLow20: Number(indicators.recentLow20.toFixed(2)),
    realBuyerNetVolume: indicators.realBuyerNetVolume,
    reasons: scored.reasons,
    pendingConditions: scored.missing,
    confirmation: scored.confirmation,
    invalidation: {
      belowSma20: Number(indicators.sma20.toFixed(2)),
      belowRecentLow20: Number(indicators.recentLow20.toFixed(2))
    },
    snapshotUpdatedAt,
    calculatedAt
  };
}

function safeParse(value) {
  try { return JSON.parse(value); } catch (_) { return null; }
}

async function getLatestRadarSnapshot() {
  const cached = centralCache.get(CACHE_KEY);
  if (cached) return cached;
  if (memorySnapshot) return memorySnapshot;
  const row = await prisma.appConfig.findUnique({ where: { key: CONFIG_KEY } });
  if (!row || !row.value) return null;
  const parsed = safeParse(row.value);
  if (!parsed || parsed.schemaVersion !== 1) return null;
  memorySnapshot = parsed;
  centralCache.set(CACHE_KEY, parsed);
  return parsed;
}

async function persistSnapshot(payload) {
  const serialized = JSON.stringify(payload);
  await prisma.appConfig.upsert({
    where: { key: CONFIG_KEY },
    create: { key: CONFIG_KEY, value: serialized },
    update: { value: serialized, updatedAt: new Date() }
  });
  memorySnapshot = payload;
  centralCache.set(CACHE_KEY, payload);
}

async function runHiddenOpportunitiesRadarScan({ now = new Date(), onUpdated } = {}) {
  // Enforce the Tehran trading calendar and session window even for direct callers.
  if (!isMarketSessionOpenNow(now)) {
    return { status: 'MARKET_SESSION_CLOSED', updated: false };
  }
  // A trading weekday and clock window alone do not prove the exchange actually
  // held a session (for example, on an exchange holiday). MarketCurrent is the
  // persisted confirmation used by the adjusted-history scheduler as well.
  const marketDateDate = new Date(require('./market-session-clock.service.cjs').tehranDateKey(now) + 'T00:00:00.000Z');
  const marketSession = await prisma.marketCurrent.findUnique({
    where: { marketDate: marketDateDate },
    select: { marketDate: true }
  });
  if (!marketSession) {
    return { status: 'MARKET_SESSION_NOT_CONFIRMED', updated: false };
  }
  if (scanInFlight) return scanInFlight;
  scanInFlight = (async () => {
    const snapshot = await allSymbolsSnapshotService.getSnapshot();
    if (!snapshot || snapshot.status !== 'FOUND' || !Array.isArray(snapshot.symbols) ||
        !snapshot.symbolCount || snapshot.symbolCount !== snapshot.symbols.length) {
      return { status: 'NO_MARKET_SNAPSHOT', updated: false };
    }

    const snapshotUpdatedAt = snapshot.snapshotUpdatedAt || snapshot.updatedAt;
    const snapshotAge = snapshotUpdatedAt ? now.getTime() - new Date(snapshotUpdatedAt).getTime() : Infinity;
    if (!Number.isFinite(snapshotAge) || snapshotAge < 0 || snapshotAge > SNAPSHOT_MAX_AGE_MS) {
      return { status: 'STALE_MARKET_SNAPSHOT', updated: false, snapshotAgeMs: snapshotAge };
    }

    const marketDate = allSymbolsSnapshotService.tehranDateKey(now);
    const startDate = new Date(now.getTime() - HISTORY_CALENDAR_DAYS * 86400000);
    const symbolsByKey = new Map();
    for (const item of snapshot.symbols) {
      const row = item || {};
      const key = String(row.symbol || row.l18 || '').trim().toUpperCase();
      if (key && !symbolsByKey.has(key)) symbolsByKey.set(key, row);
    }
    const symbols = Array.from(symbolsByKey.values());
    const symbolNames = Array.from(symbolsByKey.keys());
    if (!symbolNames.length) return { status: 'EMPTY_MARKET_SNAPSHOT', updated: false };

    // Historical adjusted OHLC and historical traded volume are read in two
    // bounded bulk queries. No symbol-level BRS/TSETMC requests are made here.
    const [adjustedRows, volumeRows] = await Promise.all([
      prisma.marketDailyAdjusted.findMany({
        where: { symbol: { in: symbolNames }, date: { gte: startDate, lt: new Date(marketDate + 'T00:00:00.000Z') } },
        orderBy: [{ symbol: 'asc' }, { date: 'asc' }],
        select: { symbol: true, date: true, high: true, low: true, close: true }
      }),
      prisma.marketDaily.findMany({
        where: { symbol: { in: symbolNames }, date: { gte: startDate, lt: new Date(marketDate + 'T00:00:00.000Z') } },
        orderBy: [{ symbol: 'asc' }, { date: 'asc' }],
        select: { symbol: true, date: true, volume: true }
      })
    ]);

    const adjustedBySymbol = new Map();
    for (const row of adjustedRows) {
      const key = String(row.symbol || '').trim().toUpperCase();
      if (!adjustedBySymbol.has(key)) adjustedBySymbol.set(key, []);
      adjustedBySymbol.get(key).push(row);
    }
    const volumeBySymbol = new Map();
    for (const row of volumeRows) {
      const key = String(row.symbol || '').trim().toUpperCase();
      if (!volumeBySymbol.has(key)) volumeBySymbol.set(key, []);
      volumeBySymbol.get(key).push(row);
    }

    const calculatedAt = now.toISOString();
    const early = [];
    const confirmed = [];
    let insufficientHistory = 0;
    let missingCurrent = 0;
    for (const symbol of symbols) {
      const key = String(symbol.symbol || symbol.l18).trim().toUpperCase();
      const adjusted = adjustedBySymbol.get(key) || [];
      const volumes = volumeBySymbol.get(key) || [];
      const currentPrice = finite(symbol.lastPrice ?? symbol.last ?? symbol.pl ?? symbol.closingPrice ?? symbol.closePrice ?? symbol.pc);
      if (!(currentPrice > 0) || symbol.isStale === true) { missingCurrent += 1; continue; }
      const indicators = calculateIndicators(adjusted, volumes, symbol, now);
      if (!indicators) { insufficientHistory += 1; continue; }
      const scored = scoreOpportunity(indicators);
      if (!scored) continue;
      const opportunity = buildOpportunity(symbol, symbol, indicators, scored, new Date(snapshotUpdatedAt).toISOString(), calculatedAt);
      (opportunity.group === 'confirmed' ? confirmed : early).push(opportunity);
    }

    const byScore = (a, b) => b.score - a.score || (b.changePercent || 0) - (a.changePercent || 0) || a.symbol.localeCompare(b.symbol, 'fa');
    early.sort(byScore);
    confirmed.sort(byScore);
    const payload = {
      schemaVersion: 1,
      status: (symbols.length - insufficientHistory - missingCurrent) <= 0 ? 'INSUFFICIENT_HISTORY' : 'READY',
      calculatedAt,
      marketDate,
      snapshot: {
        id: snapshot.snapshotId ?? null,
        updatedAt: new Date(snapshotUpdatedAt).toISOString(),
        symbolCount: snapshot.symbolCount
      },
      coverage: {
        totalSymbols: symbols.length,
        analyzedSymbols: symbols.length - insufficientHistory - missingCurrent,
        insufficientHistory,
        missingCurrent,
        adjustedHistorySymbols: adjustedBySymbol.size
      },
      rules: {
        minAdjustedCandles: MIN_ADJUSTED_CANDLES,
        minVolumeCandles: MIN_VOLUME_CANDLES,
        earlyScoreThreshold: 55,
        confirmedScoreThreshold: 75,
        volumePaceEarly: 1.25,
        volumePaceConfirmed: 1.5,
        confirmationRequiresBreakout: true
      },
      counts: { early: early.length, confirmed: confirmed.length },
      opportunities: { early, confirmed },
      source: 'roniya-db-adjusted-history-and-market-snapshot'
    };
    await persistSnapshot(payload);
    if (typeof onUpdated === 'function') {
      try { onUpdated(payload); } catch (_) {}
    }
    return { status: payload.status, updated: true, counts: payload.counts, coverage: payload.coverage };
  })().finally(() => { scanInFlight = null; });
  return scanInFlight;
}

module.exports = {
  calculateRsi,
  calculateIndicators,
  scoreOpportunity,
  runHiddenOpportunitiesRadarScan,
  getLatestRadarSnapshot
};
