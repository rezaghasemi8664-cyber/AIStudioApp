'use strict';

const {
  isValidDailyCandle,
  parseMarketHistoryDate,
  isUsableMarketSymbol
} = require('./market-daily-history.service.cjs');

const JALALI_DATE_MIN = new Date(Date.UTC(1200, 0, 1));
const JALALI_DATE_MAX = new Date(Date.UTC(1600, 0, 1));
const DEFAULT_LOOKBACK_DAYS = 365;
const DEFAULT_RECENT_TOLERANCE_DAYS = 7;

function normalizeSymbol(value) {
  return String(value || '').trim().toUpperCase();
}

function extractPortfolioSymbols(users) {
  const symbols = new Set();
  for (const user of Array.isArray(users) ? users : []) {
    let root;
    try {
      root = typeof user.marketSummary === 'string'
        ? JSON.parse(user.marketSummary)
        : user.marketSummary;
    } catch (_) {
      continue;
    }
    const portfolio = root && !Array.isArray(root) && root.portfolio
      ? root.portfolio
      : (Array.isArray(root) ? { items: root } : root || {});
    for (const collection of [portfolio.items, portfolio.soldTrades]) {
      for (const item of Array.isArray(collection) ? collection : []) {
        const symbol = normalizeSymbol(item && item.symbol);
        if (isUsableMarketSymbol(symbol)) symbols.add(symbol);
      }
    }
  }
  return Array.from(symbols).sort();
}

function getTehranDateOnly(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)));
}

function subtractUtcDays(date, days) {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() - days);
  return result;
}

function isOneYearCovered(rows, startDate, marketDate, recentToleranceDays = DEFAULT_RECENT_TOLERANCE_DAYS) {
  const valid = (Array.isArray(rows) ? rows : []).filter(isValidDailyCandle);
  if (!valid.length) return false;
  const dates = valid.map(row => row.date instanceof Date ? row.date : new Date(row.date))
    .filter(date => Number.isFinite(date.getTime()))
    .sort((a, b) => a - b);
  if (!dates.length) return false;
  const oldest = dates[0];
  const newest = dates[dates.length - 1];
  const recentFloor = subtractUtcDays(marketDate, recentToleranceDays);
  return oldest.getTime() <= startDate.getTime() + 7 * 86400000 &&
    newest.getTime() >= recentFloor.getTime();
}

function toBigInt(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? BigInt(Math.trunc(number)) : BigInt(0);
}

function mapCandle(candle, symbol, marketDate, startDate) {
  if (!isValidDailyCandle(candle)) return null;
  const date = parseMarketHistoryDate(candle.date ?? candle.d ?? candle.tradeDate);
  if (!date || date < startDate || date >= marketDate) return null;
  return {
    symbol,
    date,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: toBigInt(candle.volume),
    value: toBigInt(candle.value),
    trades: Math.max(0, Math.trunc(Number(candle.count ?? candle.tradeCount ?? candle.trades) || 0))
  };
}

async function readCoverageRows(prisma, symbol, startDate, marketDate) {
  return prisma.marketDaily.findMany({
    where: { symbol, date: { gte: startDate, lt: marketDate } },
    orderBy: { date: 'asc' },
    take: 500,
    select: { date: true, open: true, high: true, low: true, close: true }
  });
}

async function backfillPortfolioSymbol({ prisma, brsService, symbol, marketDate, lookbackDays = DEFAULT_LOOKBACK_DAYS }) {
  const startDate = subtractUtcDays(marketDate, lookbackDays);
  const existingRows = await readCoverageRows(prisma, symbol, startDate, marketDate);
  const malformedRows = await prisma.marketDaily.count({
    where: { symbol, date: { gte: JALALI_DATE_MIN, lt: JALALI_DATE_MAX } }
  });

  if (malformedRows === 0 && isOneYearCovered(existingRows, startDate, marketDate)) {
    return { symbol, status: 'ALREADY_COMPLETE', existingCandles: existingRows.length, insertedOrUpdated: 0, removedMalformedDates: 0 };
  }

  let response;
  try {
    response = await brsService.getSymbolHistory(symbol, 5000);
  } catch (error) {
    return { symbol, status: 'FAILED', reason: error && error.message ? error.message : String(error), existingCandles: existingRows.length, insertedOrUpdated: 0, removedMalformedDates: 0 };
  }

  if (!Array.isArray(response && response.data)) {
    return { symbol, status: 'FAILED', reason: 'INVALID_BRS_HISTORY_RESPONSE', existingCandles: existingRows.length, insertedOrUpdated: 0, removedMalformedDates: 0 };
  }

  const mappedByDate = new Map();
  for (const source of response.data) {
    const candle = mapCandle(source, symbol, marketDate, startDate);
    if (candle) mappedByDate.set(candle.date.toISOString(), candle);
  }
  const candles = Array.from(mappedByDate.values()).sort((a, b) => a.date - b.date);
  if (!candles.length) {
    return { symbol, status: 'FAILED', reason: 'NO_VALID_HISTORICAL_CANDLES', existingCandles: existingRows.length, insertedOrUpdated: 0, removedMalformedDates: 0 };
  }

  let insertedOrUpdated = 0;
  for (const candle of candles) {
    await prisma.marketDaily.upsert({
      where: { symbol_date: { symbol, date: candle.date } },
      create: candle,
      update: {
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        volume: candle.volume,
        value: candle.value,
        trades: candle.trades
      }
    });
    insertedOrUpdated += 1;
  }

  // Remove legacy Jalali-year DateTime rows only after a successful BRS response
  // has been normalized and persisted. Current-session rows are never touched.
  const removed = malformedRows > 0
    ? await prisma.marketDaily.deleteMany({
      where: { symbol, date: { gte: JALALI_DATE_MIN, lt: JALALI_DATE_MAX } }
    })
    : { count: 0 };

  const finalRows = await readCoverageRows(prisma, symbol, startDate, marketDate);
  const complete = isOneYearCovered(finalRows, startDate, marketDate);
  return {
    symbol,
    status: complete ? 'COMPLETE' : 'PARTIAL',
    existingCandles: existingRows.length,
    receivedCandles: response.data.length,
    insertedOrUpdated,
    removedMalformedDates: removed.count,
    oldestDate: finalRows[0] && finalRows[0].date ? finalRows[0].date.toISOString().slice(0, 10) : null,
    newestDate: finalRows.length ? finalRows[finalRows.length - 1].date.toISOString().slice(0, 10) : null
  };
}

async function runPortfolioHistoryBackfill({
  prisma,
  brsService,
  now = new Date(),
  symbols: suppliedSymbols,
  lookbackDays = DEFAULT_LOOKBACK_DAYS,
  onProgress
}) {
  if (!prisma || !brsService || typeof brsService.getSymbolHistory !== 'function') {
    throw new Error('prisma and brsService.getSymbolHistory are required');
  }
  const users = suppliedSymbols ? [] : await prisma.user.findMany({
    where: { isDeleted: false },
    select: { marketSummary: true }
  });
  const symbols = suppliedSymbols
    ? Array.from(new Set(suppliedSymbols.map(normalizeSymbol).filter(isUsableMarketSymbol))).sort()
    : extractPortfolioSymbols(users);
  const marketDate = getTehranDateOnly(now);
  const results = [];

  // BRS service already serializes upstream requests. Keep this initial
  // backfill sequential to avoid building a large queue or burst of retries.
  for (const symbol of symbols) {
    const result = await backfillPortfolioSymbol({ prisma, brsService, symbol, marketDate, lookbackDays });
    results.push(result);
    if (typeof onProgress === 'function') {
      try { onProgress({ completed: results.length, total: symbols.length, result }); } catch (_) {}
    }
  }

  return {
    marketDate: marketDate.toISOString().slice(0, 10),
    lookbackDays,
    totalSymbols: symbols.length,
    complete: results.filter(item => item.status === 'COMPLETE' || item.status === 'ALREADY_COMPLETE').length,
    partial: results.filter(item => item.status === 'PARTIAL').length,
    failed: results.filter(item => item.status === 'FAILED').length,
    skipped: results.filter(item => item.status === 'ALREADY_COMPLETE').length,
    results
  };
}

module.exports = {
  extractPortfolioSymbols,
  getTehranDateOnly,
  isOneYearCovered,
  backfillPortfolioSymbol,
  runPortfolioHistoryBackfill
};
