'use strict';

const fs = require('fs');
const path = require('path');

const MARKET_TIME_ZONE = 'Asia/Tehran';
const TRADING_WEEKDAYS = new Set(['Sat', 'Sun', 'Mon', 'Tue', 'Wed']);
const CALENDAR_DIRECTORY = path.join(__dirname, '..', 'data', 'market-holidays');
const calendarCache = new Map();

function getTehranCalendarParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
    timeZone: MARKET_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short'
  }).formatToParts(date);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

function getJalaliDateKey(parts) {
  if (!parts || !parts.year || !parts.month || !parts.day) return null;
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function loadCalendar(year) {
  if (calendarCache.has(year)) return calendarCache.get(year);
  const filePath = path.join(CALENDAR_DIRECTORY, `${year}.json`);
  try {
    const calendar = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (Number(calendar.year) !== Number(year) || !Array.isArray(calendar.closedDates)) {
      throw new Error('Invalid market holiday calendar schema');
    }
    const loaded = {
      closedDates: new Set(calendar.closedDates),
      exceptionalClosedDates: new Set(Array.isArray(calendar.exceptionalClosedDates) ? calendar.exceptionalClosedDates : [])
    };
    calendarCache.set(year, loaded);
    return loaded;
  } catch (error) {
    // Fail closed: an unconfigured year must never trigger a BRS refresh.
    console.error(`[MARKET CALENDAR] Calendar unavailable for Jalali year ${year}; market day rejected:`, error.message);
    calendarCache.set(year, null);
    return null;
  }
}

function getMarketTradingDayStatus(date = new Date()) {
  try {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
      return { isTradingDay: false, reason: 'invalid-date', dateKey: null };
    }
    const parts = getTehranCalendarParts(date);
    const dateKey = getJalaliDateKey(parts);
    if (!TRADING_WEEKDAYS.has(parts.weekday)) {
      return { isTradingDay: false, reason: 'weekly-closure', dateKey };
    }
    const calendar = loadCalendar(parts.year);
    if (!calendar) {
      return { isTradingDay: false, reason: 'calendar-unavailable', dateKey };
    }
    if (calendar.closedDates.has(dateKey)) {
      return { isTradingDay: false, reason: 'official-holiday', dateKey };
    }
    if (calendar.exceptionalClosedDates.has(dateKey)) {
      return { isTradingDay: false, reason: 'exceptional-market-closure', dateKey };
    }
    return { isTradingDay: true, reason: 'open', dateKey };
  } catch (error) {
    console.error('[MARKET CALENDAR] Could not evaluate Tehran trading day:', error.message);
    return { isTradingDay: false, reason: 'calendar-error', dateKey: null };
  }
}

function isMarketTradingDay(date = new Date()) {
  return getMarketTradingDayStatus(date).isTradingDay;
}

module.exports = {
  MARKET_TIME_ZONE,
  getMarketTradingDayStatus,
  isMarketTradingDay
};
