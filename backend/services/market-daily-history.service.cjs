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

const JALALI_YEAR_BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

function integerDivision(value, divisor) {
  return Math.trunc(value / divisor);
}

function positiveModulo(value, divisor) {
  return value - integerDivision(value, divisor) * divisor;
}

function getJalaliCalendar(year) {
  const breaks = JALALI_YEAR_BREAKS;
  if (year < breaks[0] || year >= breaks[breaks.length - 1]) {
    throw new Error('Jalali year is outside the supported conversion range');
  }

  const gregorianYear = year + 621;
  let leapJalali = -14;
  let previousBreak = breaks[0];
  let jump = 0;

  for (let index = 1; index < breaks.length; index += 1) {
    const currentBreak = breaks[index];
    jump = currentBreak - previousBreak;
    if (year < currentBreak) break;
    leapJalali += integerDivision(jump, 33) * 8 + integerDivision(positiveModulo(jump, 33), 4);
    previousBreak = currentBreak;
  }

  let yearOffset = year - previousBreak;
  leapJalali += integerDivision(yearOffset, 33) * 8 +
    integerDivision(positiveModulo(yearOffset, 33) + 3, 4);
  if (positiveModulo(jump, 33) === 4 && jump - yearOffset === 4) leapJalali += 1;

  const leapGregorian = integerDivision(gregorianYear, 4) -
    integerDivision((integerDivision(gregorianYear, 100) + 1) * 3, 4) - 150;
  const marchDay = 20 + leapJalali - leapGregorian;

  if (jump - yearOffset < 6) {
    yearOffset = yearOffset - jump + integerDivision(jump + 4, 33) * 33;
  }
  let leap = positiveModulo(positiveModulo(yearOffset + 1, 33) - 1, 4);
  if (leap === -1) leap = 4;

  return { leap, gregorianYear, marchDay };
}

function gregorianToJulianDay(year, month, day) {
  let result = integerDivision(
    (year + integerDivision(month - 8, 6) + 100100) * 1461,
    4
  ) + integerDivision(153 * positiveModulo(month + 9, 12) + 2, 5) + day - 34840408;
  result -= integerDivision(
    integerDivision(year + 100100 + integerDivision(month - 8, 6), 100) * 3,
    4
  ) - 752;
  return result;
}

function julianDayToGregorian(julianDay) {
  let value = 4 * julianDay + 139361631;
  value += integerDivision(integerDivision(4 * julianDay + 183187720, 146097) * 3, 4) * 4 - 3908;
  const intermediate = integerDivision(positiveModulo(value, 1461), 4) * 5 + 308;
  const day = integerDivision(positiveModulo(intermediate, 153), 5) + 1;
  const month = positiveModulo(integerDivision(intermediate, 153), 12) + 1;
  const year = integerDivision(value, 1461) - 100100 + integerDivision(8 - month, 6);
  return { year, month, day };
}

function jalaliToGregorian(year, month, day, calendar) {
  const julianDay = gregorianToJulianDay(calendar.gregorianYear, 3, calendar.marchDay) +
    (month - 1) * 31 - integerDivision(month, 7) * (month - 7) + day - 1;
  return julianDayToGregorian(julianDay);
}

function parseMarketHistoryDate(value) {
  const match = String(value || '').trim().match(/^(\\d{4})-(\\d{2})-(\\d{2})(?:$|[T\\s])/);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  // BRS/TSETMC history uses Jalali dates (for example 1405-09-15),
  // while MarketDaily stores UTC date-only Gregorian values.
  if (year >= 1200 && year <= 1599) {
    if (month < 1 || month > 12) return null;
    let calendar;
    try {
      calendar = getJalaliCalendar(year);
    } catch (_) {
      return null;
    }
    const lastDay = month <= 6 ? 31 : month <= 11 ? 30 : (calendar.leap === 0 ? 30 : 29);
    if (day < 1 || day > lastDay) return null;
    const gregorian = jalaliToGregorian(year, month, day, calendar);
    return new Date(Date.UTC(gregorian.year, gregorian.month - 1, gregorian.day));
  }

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
