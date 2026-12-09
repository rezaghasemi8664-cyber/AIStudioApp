'use strict';

const {
  parseMarketHistoryDate,
  isUsableMarketSymbol,
  isValidDailyCandle
} = require('./market-daily-history.service.cjs');
const { getTehranDateOnly } = require('./portfolio-history-backfill.service.cjs');

const LOOKBACK_DAYS = 365;
const RECENT_TOLERANCE_DAYS = 7;
const inFlight = new Map();

function subtractDays(date, days) {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() - days);
  return result;
}

function isAfterTehranMarketClose(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(values.hour || 0) * 60 + Number(values.minute || 0) >= 19 * 60;
}

function normalizeAdjustedCandle(source, symbol, startDate, marketDate, includeMarketDate = false) {
  if (!source) return null;
  const date = parseMarketHistoryDate(
    source.date ?? source.d ?? source.tradeDate ?? source.jalaliDate ?? source.timestamp
  );
  if (!date || date < startDate || (includeMarketDate ? date > marketDate : date >= marketDate)) return null;

  const candle = {
    open: Number(source.open ?? source.pf),
    high: Number(source.high ?? source.pmax),
    low: Number(source.low ?? source.pmin),
    close: Number(source.close ?? source.pc ?? source.lastClosePrice)
  };
  if (!isValidDailyCandle(candle)) return null;

  return { symbol, date, ...candle };
}

function isOneYearCovered(rows, startDate, marketDate) {
  const dates = (Array.isArray(rows) ? rows : [])
    .map(row => row.date instanceof Date ? row.date : new Date(row.date))
    .filter(date => Number.isFinite(date.getTime()))
    .sort((a, b) => a - b);
  if (!dates.length) return false;
  return dates[0].getTime() <= startDate.getTime() + RECENT_TOLERANCE_DAYS * 86400000 &&
    dates[dates.length - 1].getTime() >= marketDate.getTime() - RECENT_TOLERANCE_DAYS * 86400000;
}

async function readAdjustedRows(prisma, symbol, startDate, marketDate, includeMarketDate = false) {
  return prisma.marketDailyAdjusted.findMany({
    where: { symbol, date: { gte: startDate, ...(includeMarketDate ? { lte: marketDate } : { lt: marketDate }) } },
    orderBy: { date: 'asc' },
    select: { date: true, open: true, high: true, low: true, close: true }
  });
}

async function writeSyncState(prisma, symbol, marketDate, status, rows, successful) {
  const dates = rows.map(row => row.date instanceof Date ? row.date : new Date(row.date))
    .filter(date => Number.isFinite(date.getTime()))
    .sort((a, b) => a - b);
  const now = new Date();
  const data = {
    status,
    lastAttemptMarketDate: marketDate,
    oldestDate: dates[0] || null,
    newestDate: dates.length ? dates[dates.length - 1] : null,
    candleCount: rows.length,
    lastAttemptAt: now,
    ...(successful ? { lastSuccessfulAt: now } : {})
  };
  await prisma.marketDailyAdjustedSync.upsert({
    where: { symbol },
    create: { symbol, ...data },
    update: data
  });
}

async function syncPortfolioAdjustedSymbol({ prisma, brsService, symbol, marketDate = getTehranDateOnly(), lookbackDays = LOOKBACK_DAYS, incremental = false, includeMarketDate = false, retryIncomplete = false }) {
  const normalizedSymbol = String(symbol || '').trim().toUpperCase();
  if (!isUsableMarketSymbol(normalizedSymbol)) return { symbol: normalizedSymbol, status: 'INVALID_SYMBOL', rows: [] };
  if (!brsService || typeof brsService.getAdjustedDailyCandlestick !== 'function') {
    throw new Error('brsService.getAdjustedDailyCandlestick is required');
  }

  const startDate = subtractDays(marketDate, lookbackDays);
  const existingRows = await readAdjustedRows(prisma, normalizedSymbol, startDate, marketDate, includeMarketDate);
  const state = await prisma.marketDailyAdjustedSync.findUnique({ where: { symbol: normalizedSymbol } });

  const hasFullCoverage = isOneYearCovered(existingRows, startDate, marketDate);
  if (hasFullCoverage && !incremental) {
    if (!state || state.status !== 'COMPLETE') {
      await writeSyncState(prisma, normalizedSymbol, marketDate, 'COMPLETE', existingRows, false);
    }
    return { symbol: normalizedSymbol, status: 'ALREADY_COMPLETE', rows: existingRows };
  }

  // A failed or partial request is not repeated on every tab visit during the same Tehran day.
  if (state?.lastAttemptMarketDate &&
      new Date(state.lastAttemptMarketDate).getTime() === marketDate.getTime() &&
      !(retryIncomplete && state.status !== 'COMPLETE')) {
    return { symbol: normalizedSymbol, status: state.status || 'ALREADY_ATTEMPTED', rows: existingRows };
  }

  let response;
  try {
    response = await brsService.getAdjustedDailyCandlestick(normalizedSymbol, 5000, { strict: true });
  } catch (error) {
    await writeSyncState(prisma, normalizedSymbol, marketDate, 'FAILED', existingRows, false);
    return { symbol: normalizedSymbol, status: 'FAILED', reason: error.message, rows: existingRows };
  }

  if (!Array.isArray(response?.data)) {
    await writeSyncState(prisma, normalizedSymbol, marketDate, 'FAILED', existingRows, false);
    return { symbol: normalizedSymbol, status: 'FAILED', reason: 'INVALID_ADJUSTED_BRS_RESPONSE', rows: existingRows };
  }

  const byDate = new Map();
  for (const source of response.data) {
    const candle = normalizeAdjustedCandle(source, normalizedSymbol, startDate, marketDate, includeMarketDate);
    if (candle) byDate.set(candle.date.toISOString(), candle);
  }
  let candles = Array.from(byDate.values()).sort((a, b) => a.date - b.date);
  if (incremental && existingRows.length) {
    const newestStored = existingRows.reduce((latest, row) => {
      const date = row.date instanceof Date ? row.date : new Date(row.date);
      return !latest || date > latest ? date : latest;
    }, null);
    // BRS currently exposes the full adjusted-candlestick series without a
    // documented from-date parameter. Keep writes bounded to a short overlap
    // so recent gaps/corrections are repaired without rewriting old history.
    const overlapStart = newestStored ? subtractDays(newestStored, 10) : startDate;
    candles = candles.filter(candle => candle.date >= overlapStart);
  }
  if (!candles.length && incremental) {
    await writeSyncState(prisma, normalizedSymbol, marketDate, hasFullCoverage ? 'COMPLETE' : 'PARTIAL', existingRows, true);
    return { symbol: normalizedSymbol, status: hasFullCoverage ? 'NO_NEW_CANDLES' : 'PARTIAL', rows: existingRows, receivedCandles: response.data.length };
  }
  if (!candles.length) {
    await writeSyncState(prisma, normalizedSymbol, marketDate, 'FAILED', existingRows, false);
    return { symbol: normalizedSymbol, status: 'FAILED', reason: 'NO_VALID_ADJUSTED_CANDLES', rows: existingRows };
  }

  for (const candle of candles) {
    await prisma.marketDailyAdjusted.upsert({
      where: { symbol_date: { symbol: normalizedSymbol, date: candle.date } },
      create: candle,
      update: {
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close
      }
    });
  }

  const finalRows = await readAdjustedRows(prisma, normalizedSymbol, startDate, marketDate, includeMarketDate);
  const complete = isOneYearCovered(finalRows, startDate, marketDate);
  await writeSyncState(prisma, normalizedSymbol, marketDate, complete ? 'COMPLETE' : 'PARTIAL', finalRows, true);
  return { symbol: normalizedSymbol, status: complete ? 'COMPLETE' : 'PARTIAL', rows: finalRows, receivedCandles: response.data.length };
}

async function getPortfolioAdjustedHistory({ prisma, symbol, now = new Date() }) {
  const key = String(symbol || '').trim().toUpperCase();
  if (!isUsableMarketSymbol(key)) return [];
  const pending = inFlight.get(key);
  if (pending) return pending;

  // Read-only request path: tab entry must never trigger a per-symbol BRS call.
  // Bootstrap and daily refresh are handled only by the explicit backfill/cron jobs.
  const load = (async () => {
    const marketDate = getTehranDateOnly(now);
    const startDate = subtractDays(marketDate, LOOKBACK_DAYS);
    const includeMarketDate = isAfterTehranMarketClose(now);
    const rows = await readAdjustedRows(prisma, key, startDate, marketDate, includeMarketDate);
    return rows.map(row => ({
      date: (row.date instanceof Date ? row.date : new Date(row.date)).toISOString().slice(0, 10),
      close: Number(row.close)
    })).filter(point => Number.isFinite(point.close) && point.close > 0);
  })().finally(() => {
    if (inFlight.get(key) === load) inFlight.delete(key);
  });

  inFlight.set(key, load);
  return load;
}

async function runPortfolioAdjustedHistoryBackfill({ prisma, brsService, now = new Date(), symbols: suppliedSymbols, onProgress }) {
  const users = suppliedSymbols ? [] : await prisma.user.findMany({
    where: { isDeleted: false },
    select: { marketSummary: true }
  });
  const symbols = suppliedSymbols
    ? Array.from(new Set(suppliedSymbols.map(value => String(value || '').trim().toUpperCase()).filter(isUsableMarketSymbol))).sort()
    : require('./portfolio-history-backfill.service.cjs').extractPortfolioSymbols(users);
  const marketDate = getTehranDateOnly(now);
  const includeMarketDate = isAfterTehranMarketClose(now);
  const results = [];
  for (const symbol of symbols) {
    const result = await syncPortfolioAdjustedSymbol({ prisma, brsService, symbol, marketDate, includeMarketDate });
    results.push({ symbol, status: result.status, reason: result.reason || null, candles: result.rows?.length || 0 });
    if (typeof onProgress === 'function') {
      try { onProgress({ completed: results.length, total: symbols.length, result: results[results.length - 1] }); } catch (_) {}
    }
  }
  return {
    marketDate: marketDate.toISOString().slice(0, 10),
    totalSymbols: symbols.length,
    complete: results.filter(item => item.status === 'COMPLETE' || item.status === 'ALREADY_COMPLETE').length,
    partial: results.filter(item => item.status === 'PARTIAL').length,
    failed: results.filter(item => item.status === 'FAILED').length,
    results
  };
}

async function runPortfolioAdjustedHistoryRefresh({ prisma, brsService, now = new Date(), onProgress, retryIncomplete = false }) {
  const users = await prisma.user.findMany({
    where: { isDeleted: false },
    select: { marketSummary: true }
  });
  const symbols = require('./portfolio-history-backfill.service.cjs').extractPortfolioSymbols(users);
  const marketDate = getTehranDateOnly(now);
  const includeMarketDate = isAfterTehranMarketClose(now);
  const results = [];
  for (const symbol of symbols) {
    const startDate = subtractDays(marketDate, LOOKBACK_DAYS);
    const existingRows = await readAdjustedRows(prisma, symbol, startDate, marketDate, includeMarketDate);
    const incremental = isOneYearCovered(existingRows, startDate, marketDate);
    const result = await syncPortfolioAdjustedSymbol({ prisma, brsService, symbol, marketDate, incremental, includeMarketDate, retryIncomplete });
    const summary = {
      symbol,
      status: result.status,
      incremental,
      candles: result.rows?.length || 0,
      receivedCandles: result.receivedCandles || 0,
      reason: result.reason || null
    };
    results.push(summary);
    if (typeof onProgress === 'function') {
      try { onProgress({ completed: results.length, total: symbols.length, result: summary }); } catch (_) {}
    }
  }
  return {
    marketDate: marketDate.toISOString().slice(0, 10),
    totalSymbols: symbols.length,
    incrementalSymbols: results.filter(item => item.incremental).length,
    bootstrappedSymbols: results.filter(item => !item.incremental).length,
    updated: results.filter(item => item.status === 'COMPLETE' || item.status === 'NO_NEW_CANDLES').length,
    partial: results.filter(item => item.status === 'PARTIAL').length,
    failed: results.filter(item => item.status === 'FAILED').length,
    results
  };
}

module.exports = {
  normalizeAdjustedCandle,
  isAfterTehranMarketClose,
  isOneYearCovered,
  syncPortfolioAdjustedSymbol,
  getPortfolioAdjustedHistory,
  runPortfolioAdjustedHistoryBackfill,
  runPortfolioAdjustedHistoryRefresh
};
