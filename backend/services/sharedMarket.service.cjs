'use strict';

const prisma = require('../config/prisma.cjs');
const marketSnapshotService = require('./marketSnapshot.service.cjs');
const centralCache = require('./centralMarketCache.service.cjs');
const centralTechnicalCache = require('./central-technical-cache.service.cjs');
const { tehranDateKey } = require('./market-session-clock.service.cjs');

function decimalToNumber(value) {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function isMarketAnalyticsEligible(row) {
  if (!row || !row.symbol) return false;
  const last = decimalToNumber(row.lastPrice);
  const close = decimalToNumber(row.closePrice);
  const volume = row.volume == null ? 0 : Number(row.volume);
  const value = decimalToNumber(row.value);
  const realBuy = row.realBuyVolume == null ? 0 : Number(row.realBuyVolume);
  const realSell = row.realSellVolume == null ? 0 : Number(row.realSellVolume);
  // Volume is the traded-row gate for breadth. Do not require trade value:
  // some valid symbols can have a missing/zero value while still having a
  // valid price change and traded volume.
  if (!(last > 0) || !(close > 0) || !(volume > 0)) return false;

  let raw = null;
  if (row.dataJson) {
    try { raw = JSON.parse(row.dataJson); } catch (_) { raw = null; }
  }
  const yesterday = decimalToNumber(raw?.yesterday ?? raw?.previousPrice ?? raw?.yesterdayPrice);
  const pct = yesterday > 0 ? ((last - yesterday) / yesterday) * 100 : decimalToNumber(row.changePercent);

  const legalBuy = row.legalBuyVolume == null ? null : Number(row.legalBuyVolume);
  const legalSell = row.legalSellVolume == null ? null : Number(row.legalSellVolume);
  const placeholderPrice =
    last === 1 && close === 1 && pct !== null && pct <= -99.99 &&
    value === volume && realBuy === 0 && realSell === 0 &&
    legalBuy !== null && legalSell !== null &&
    legalBuy === volume && legalSell === volume;

  return !placeholderPrice;
}

function getTehranMarketWindow(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekday = values.weekday;
  const hour = Number(values.hour || 0);
  const minute = Number(values.minute || 0);
  const minutesOfDay = hour * 60 + minute;
  const isTradingDay = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'].includes(weekday);
  const isWithinSession =
    minutesOfDay >= 9 * 60 && minutesOfDay <= 12 * 60 + 30;

  return {
    isTradingDay,
    isWithinSession,
    isOpen: isTradingDay && isWithinSession
  };
}

function isTradingCalendarDay(date = new Date()) {
  return getTehranMarketWindow(date).isTradingDay;
}

function normalizeMarketCurrent(row) {
  if (!row) return null;
  let rawSnapshot = null;
  if (row.dataJson) {
    try { rawSnapshot = JSON.parse(row.dataJson); } catch (_) { rawSnapshot = null; }
  }
  const numericOrNull = (...values) => {
    for (const value of values) {
      if (value === null || value === undefined || value === '') continue;
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  };
  const marketWindow = getTehranMarketWindow();
  const calendarOpen = marketWindow.isTradingDay;
  const isCurrentMarketDate = tehranDateKey(row.marketDate) === tehranDateKey();
  const marketStatusRaw = String(row.marketStatus || 'UNKNOWN').toUpperCase();
  const marketStatus = isCurrentMarketDate && marketWindow.isOpen && row.isStale
    ? 'UNKNOWN'
    : isCurrentMarketDate && marketWindow.isOpen && ['OPEN', 'OPEN_PENDING'].includes(marketStatusRaw)
      ? 'OPEN'
      : isCurrentMarketDate && marketWindow.isOpen && marketStatusRaw === 'UNKNOWN' ? 'UNKNOWN' : 'CLOSED';
  return {
    id: row.id,
    marketDate: row.marketDate,
    marketStatus,
    marketStatusRaw,
    marketStatusConfirmed: isCurrentMarketDate && marketWindow.isOpen && marketStatusRaw === 'OPEN' && !row.isStale,
    overallIndex: decimalToNumber(row.overallIndex),
    overallChange: decimalToNumber(row.overallChange),
    equalIndex: decimalToNumber(row.equalIndex),
    equalChange: decimalToNumber(row.equalChange),
    priceIndex: numericOrNull(rawSnapshot?.priceIndex, rawSnapshot?.indexPrice, rawSnapshot?.index_price, rawSnapshot?.price_index),
    priceIndexChange: numericOrNull(rawSnapshot?.priceIndexChange, rawSnapshot?.indexPriceChange, rawSnapshot?.index_price_change),
    priceIndexChangePercent: numericOrNull(rawSnapshot?.priceIndexChangePercent, rawSnapshot?.indexPriceChangePercent, rawSnapshot?.index_price_change_percent),
    freeFloatIndex: numericOrNull(rawSnapshot?.freeFloatIndex, rawSnapshot?.indexFreeFloat, rawSnapshot?.index_freeFloat, rawSnapshot?.free_float_index),
    freeFloatIndexChange: numericOrNull(rawSnapshot?.freeFloatIndexChange, rawSnapshot?.indexFreeFloatChange, rawSnapshot?.index_freeFloat_change),
    freeFloatIndexChangePercent: numericOrNull(rawSnapshot?.freeFloatIndexChangePercent, rawSnapshot?.indexFreeFloatChangePercent, rawSnapshot?.index_freeFloat_change_percent),
    totalTrades: row.totalTrades == null ? null : Number(row.totalTrades),
    totalVolume: row.totalVolume == null ? null : Number(row.totalVolume),
    totalValue: decimalToNumber(row.totalValue),
    positiveStocks: row.positiveStocks,
    negativeStocks: row.negativeStocks,
    neutralStocks: row.neutralStocks,
    updatedAt: row.updatedAt,
    source: row.source,
    isStale: row.isStale || !calendarOpen || !isCurrentMarketDate,
    dataJson: row.dataJson || null,
    // Preserve the real BRS selected-index rows for consumers that need to
    // resolve price and free-float indices when flattened fields are null.
    selectedIndexes: Array.isArray(rawSnapshot?.selectedIndexes) ? rawSnapshot.selectedIndexes : [],
  };
}

function normalizeSymbol(row) {
  if (!row) return null;

  // Both percentages are first-class fields in the shared DB snapshot.
  // The watchlist must never need to parse raw BRS payloads at read time.
  const lastChangePercent = decimalToNumber(row.changePercent);
  const closeChangePercent = decimalToNumber(row.closeChangePercent);

  return {
    id: row.id,
    symbol: row.symbol,
    name: row.name,
    insCode: row.insCode,
    lastPrice: decimalToNumber(row.lastPrice),
    closePrice: decimalToNumber(row.closePrice),
    change: decimalToNumber(row.change),
    changePercent: lastChangePercent,
    lastChangePercent,
    closeChangePercent,
    volume: row.volume == null ? null : Number(row.volume),
    value: decimalToNumber(row.value),
    tradeCount: row.tradeCount == null ? null : Number(row.tradeCount),
    sector: row.sector,
    realBuyVolume: row.realBuyVolume == null ? null : Number(row.realBuyVolume),
    realSellVolume: row.realSellVolume == null ? null : Number(row.realSellVolume),
    legalBuyVolume: row.legalBuyVolume == null ? null : Number(row.legalBuyVolume),
    legalSellVolume: row.legalSellVolume == null ? null : Number(row.legalSellVolume),
    updatedAt: row.updatedAt,
    source: row.source,
    isStale: row.isStale,
    dataJson: row.dataJson || null,
  };
}

function normalizeMover(row) {
  return {
    id: row.id,
    category: row.category,
    symbol: row.symbol,
    price: decimalToNumber(row.price),
    changePercent: decimalToNumber(row.changePercent),
    volume: row.volume == null ? null : Number(row.volume),
    value: decimalToNumber(row.value),
    rank: row.rank,
    updatedAt: row.updatedAt,
  };
}

function normalizeIndustry(row) {
  return {
    id: row.id,
    industryCode: row.industryCode,
    industryName: row.industryName,
    symbolCount: row.symbolCount,
    changePercent: decimalToNumber(row.changePercent),
    value: decimalToNumber(row.value),
    rank: row.rank,
    updatedAt: row.updatedAt,
    source: row.source,
    isStale: row.isStale,
  };
}

function normalizeScalping(row) {
  return {
    id: row.id,
    symbol: row.symbol,
    score: decimalToNumber(row.score),
    signal: row.signal,
    entryPrice: decimalToNumber(row.entryPrice),
    stopLoss: decimalToNumber(row.stopLoss),
    takeProfit: decimalToNumber(row.takeProfit),
    currentPrice: decimalToNumber(row.currentPrice),
    confidence: decimalToNumber(row.confidence),
    strategyName: row.strategyName,
    recommendationText: row.recommendationText,
    marketDate: row.marketDate,
    status: row.status,
    meta: row.meta,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    expiresAt: row.expiresAt,
    source: row.source,
  };
}

async function getMarketCurrent() {
  return centralCache.getOrLoad('market:current', 5000, async () => {
    const row = await prisma.marketCurrent.findFirst({
      orderBy: [{ marketDate: 'desc' }, { updatedAt: 'desc' }],
    });
    return normalizeMarketCurrent(row);
  });
}

async function getSymbols({ symbol, symbols, limit = 5000 } = {}) {
  const requestedSymbols = Array.isArray(symbols)
    ? [...new Set(symbols.map(value => String(value || '').trim()).filter(Boolean))]
    : [];
  const normalizedSymbols = requestedSymbols.sort();
  const take = normalizedSymbols.length
    ? normalizedSymbols.length
    : Math.max(1, Math.min(Number(limit) || 5000, 10000));
  const where = normalizedSymbols.length
    ? { symbol: { in: normalizedSymbols } }
    : symbol ? { symbol } : undefined;
  const key = normalizedSymbols.length
    ? 'market:symbols:batch:' + normalizedSymbols.join(',')
    : 'market:symbols:' + (symbol || '*') + ':' + take;
  return centralCache.getOrLoad(key, 10000, async () => {
    const rows = await prisma.marketSymbolCurrent.findMany({
      where,
      orderBy: { symbol: 'asc' },
      take,
    });
    return rows.map(normalizeSymbol);
  });
}

async function searchSymbols(query, limit = 50) {
  const q = String(query || '').trim();
  if (!q) return [];
  const take = Math.max(1, Math.min(Number(limit) || 50, 200));
  const rows = await prisma.marketSymbolCurrent.findMany({
    where: {
      OR: [
        { symbol: { contains: q } },
        { name: { contains: q } },
        { insCode: { contains: q } },
      ],
    },
    orderBy: [{ symbol: 'asc' }],
    take,
  });
  return rows.map(normalizeSymbol);
}

async function getSymbolHistory(symbol, limit = 60) {
  const name = String(symbol || '').trim();
  if (!name) return [];

  const take = Math.max(1, Math.min(Number(limit) || 60, 365));
  const rows = await prisma.marketDaily.findMany({
    where: { symbol: name },
    orderBy: { date: 'desc' },
    take,
  });

  return rows.map((row) => ({
    id: row.id,
    symbol: row.symbol,
    date: row.date,
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    volume: row.volume == null ? 0 : Number(row.volume),
    value: row.value == null ? 0 : Number(row.value),
    trades: row.trades == null ? null : Number(row.trades),
    source: 'shared-db',
  }));
}

async function getActiveTechnicalSnapshot(symbol) {
  return centralTechnicalCache.getActiveTechnicalSnapshot(prisma, symbol);
}

async function getAdjustedSymbolHistory(symbol, limit = 60) {
  const name = String(symbol || '').trim();
  if (!name) return [];
  const take = Math.max(1, Math.min(Number(limit) || 60, 365));
  const key = 'market:adjusted-history:' + name + ':' + take;
  return centralCache.getOrLoad(key, 30000, async () => {
    const rows = await prisma.marketDailyAdjusted.findMany({
      where: { symbol: name },
      orderBy: { date: 'desc' },
      take
    });
    return rows.map(row => ({
      id: row.id,
      symbol: row.symbol,
      date: row.date,
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
      source: 'shared-adjusted-db'
    }));
  });
}

function getBreadthChangePercent(row) {
  const raw = row?.dataJson ? (() => { try { return JSON.parse(row.dataJson); } catch { return null; } })() : null;
  const last = Number(row?.lastPrice);
  const yesterday = Number(raw?.yesterday ?? raw?.previousPrice ?? raw?.yesterdayPrice);
  if (Number.isFinite(last) && last > 0 && Number.isFinite(yesterday) && yesterday > 0) {
    return ((last - yesterday) / yesterday) * 100;
  }
  const stored = Number(row?.changePercent);
  return Number.isFinite(stored) ? stored : null;
}

async function getBreadth() {
  const snapshot = await marketSnapshotService.getActiveDerived();
  if (!snapshot?.breadth) return null;
  return snapshot.breadth;
}
async function getMovers(category, limit = 10) {
  const snapshot = await marketSnapshotService.getActiveDerived();
  if (!snapshot?.movers) return [];
  const key = category === 'GAINERS' ? 'gainers' : category === 'LOSERS' ? 'losers' : category === 'VOLUME' ? 'highVolume' : null;
  if (!key) return [
    ...snapshot.movers.gainers,
    ...snapshot.movers.losers,
    ...snapshot.movers.highVolume
  ].slice(0, Math.max(1, Math.min(Number(limit) || 10, 100)));
  return (snapshot.movers[key] || []).slice(0, Math.max(1, Math.min(Number(limit) || 10, 100)));
}
async function getIndustries(limit = 100) {
  const snapshot = await marketSnapshotService.getActiveDerived();
  if (!snapshot?.industries) return [];
  return snapshot.industries.slice(0, Math.max(1, Math.min(Number(limit) || 100, 500)));
}
async function getScalpingOpportunities({ status = 'ACTIVE', marketDate = null, strategyPrefix = null, limit = 50 } = {}) {
  const take = Math.max(1, Math.min(Number(limit) || 50, 200));
  const key = 'market:scalping:' + (status || '*') + ':' + (marketDate || '*') + ':' + (strategyPrefix || '*') + ':' + take;
  return centralCache.getOrLoad(key, 5000, async () => {
    const where = {};
    if (status) where.status = status;
    if (marketDate) where.marketDate = marketDate;
    if (strategyPrefix) where.strategyName = { startsWith: strategyPrefix };
    const rows = await prisma.marketScalpingOpportunity.findMany({
      where,
      orderBy: [{ score: 'desc' }, { updatedAt: 'desc' }],
      take,
    });
    return rows.map(normalizeScalping);
  });
}

module.exports = {
  getMarketCurrent,
  getSymbols,
  searchSymbols,
  getMovers,
  getBreadth,
  getSymbolHistory,
  getAdjustedSymbolHistory,
  getActiveTechnicalSnapshot,
  getIndustries,
  getScalpingOpportunities,
  isMarketAnalyticsEligible,
  normalizeMarketCurrent,
  normalizeSymbol,
  normalizeMover,
  normalizeIndustry,
  normalizeScalping,
  invalidateSharedMarketCache: centralCache.invalidatePrefix,
};
