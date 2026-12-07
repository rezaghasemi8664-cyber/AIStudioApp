'use strict';

const MIN_VALID_CANDLES = 50;
const HISTORY_LIMIT = 60;
const MAX_SYMBOL_LENGTH = 64;

function isUsableMarketSymbol(value) {
  if (value === null || value === undefined) return false;
  const symbol = String(value).trim();
  return symbol.length > 0 && symbol.length <= MAX_SYMBOL_LENGTH &&
    !/[\uFFFD\u0000-\u001F\u007F]/u.test(symbol);
}

function notifyHistoryError(callback, details) {
  if (typeof callback !== 'function') return;
  try { callback(details); } catch (error) {
    console.warn('[MARKET DAILY HISTORY] Error callback failed:', error && error.message ? error.message : error);
  }
}

function parseMarketHistoryDate(value) {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;

  return date;
}

function isValidDailyCandle(candle) {
  if (!candle) return false;
  const values = [candle.open, candle.high, candle.low, candle.close].map(Number);
  if (!values.every(Number.isFinite)) return false;
  const [open, high, low, close] = values;
  return low > 0 && high >= low &&
    open >= low && open <= high &&
    close >= low && close <= high;
}

function toNonNegativeBigInt(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return BigInt(0);
  return BigInt(Math.trunc(number));
}

function getValidCount(rows) {
  return Array.isArray(rows) ? rows.filter(isValidDailyCandle).length : 0;
}

async function ensureMarketDailyHistory({ prisma, brsService, symbol, marketDate, onHistoryError }) {
  if (!isUsableMarketSymbol(symbol)) {
    const error = new Error('Invalid or corrupted market symbol');
    notifyHistoryError(onHistoryError, { symbol, stage: 'invalid-symbol', error });
    return [];
  }
  const symbolClean = String(symbol).trim();
  const cutoff = marketDate instanceof Date ? marketDate : parseMarketHistoryDate(marketDate);
  if (!cutoff) return [];

  // Use completed sessions only; the current session is maintained separately.
  const query = () => prisma.marketDaily.findMany({
    where: { symbol: symbolClean, date: { lt: cutoff } },
    orderBy: { date: 'desc' },
    take: HISTORY_LIMIT,
    select: { date: true, open: true, high: true, low: true, close: true, volume: true, value: true, trades: true }
  });

  let rows = await query();
  if (getValidCount(rows) >= MIN_VALID_CANDLES) return rows;

  if (!brsService || typeof brsService.getSymbolHistory !== 'function') {
    return rows;
  }

  let response;
  try {
    response = await brsService.getSymbolHistory(symbolClean, HISTORY_LIMIT);
  } catch (error) {
    // A provider error for one ticker must not abort either complete engine scan.
    notifyHistoryError(onHistoryError, { symbol: symbolClean, stage: 'brs-fetch', error });
    console.warn('[MARKET DAILY HISTORY] BRS backfill unavailable for ' + symbolClean + ': ' +
      (error && error.message ? error.message : String(error)));
    return rows;
  }
  if (!Array.isArray(response && response.data)) {
    const error = new Error('BRS history response did not contain a data array');
    notifyHistoryError(onHistoryError, { symbol: symbolClean, stage: 'invalid-response', error });
    console.warn('[MARKET DAILY HISTORY] Invalid BRS history response for ' + symbolClean);
    return rows;
  }
  const history = response.data;

  let backfilled = 0;
  for (const candle of history) {
    if (!isValidDailyCandle(candle)) continue;

    const date = parseMarketHistoryDate(candle.date);
    // Today's candle is maintained by updateMarketDaily from the live snapshot.
    // Never overwrite it with a historical endpoint response.
    if (!date || date >= cutoff) continue;

    const open = Number(candle.open);
    const high = Number(candle.high);
    const low = Number(candle.low);
    const close = Number(candle.close);
    await prisma.marketDaily.upsert({
      where: { symbol_date: { symbol: symbolClean, date } },
      create: {
        symbol: symbolClean,
        date,
        open,
        high,
        low,
        close,
        volume: toNonNegativeBigInt(candle.volume),
        value: toNonNegativeBigInt(candle.value),
        trades: Math.max(0, Math.trunc(Number(candle.count ?? candle.tradeCount) || 0))
      },
      update: {
        open,
        high,
        low,
        close,
        volume: toNonNegativeBigInt(candle.volume),
        value: toNonNegativeBigInt(candle.value),
        trades: Math.max(0, Math.trunc(Number(candle.count ?? candle.tradeCount) || 0))
      }
    });
    backfilled += 1;
  }

  if (backfilled > 0) {
    console.log('[MARKET DAILY HISTORY] backfilled', JSON.stringify({ symbol, records: backfilled }));
    rows = await query();
  }

  return rows;
}

module.exports = {
  ensureMarketDailyHistory,
  parseMarketHistoryDate,
  isValidDailyCandle,
  isUsableMarketSymbol
};
