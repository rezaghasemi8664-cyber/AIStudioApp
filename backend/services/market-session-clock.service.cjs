'use strict';

const MARKET_TZ = 'Asia/Tehran';
const SESSION_START_MINUTE = 9 * 60;
const SESSION_END_MINUTE = 12 * 60 + 30;

function tehranDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: MARKET_TZ, calendar: 'gregory' }).format(date);
}

function getTehranMinuteOfDay(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: MARKET_TZ,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

function isTradingCalendarDay(date = new Date()) {
  return ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'].includes(
    new Intl.DateTimeFormat('en-US', { timeZone: MARKET_TZ, weekday: 'short' }).format(date)
  );
}

function isTradingDayAndWithinWindow(date, endMinute) {
  const values = getTehranMinuteOfDay(date);
  const minutesOfDay = Number(values.hour) * 60 + Number(values.minute);
  return ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'].includes(values.weekday) &&
    minutesOfDay >= SESSION_START_MINUTE && minutesOfDay <= endMinute;
}

function isMarketSessionOpenNow(date = new Date()) {
  return isTradingDayAndWithinWindow(date, SESSION_END_MINUTE);
}

function isAllSymbolsRefreshWindowNow(date = new Date()) {
  return isTradingDayAndWithinWindow(date, 18 * 60 + 31);
}

function getMarketSessionProgress(date = new Date()) {
  if (!isMarketSessionOpenNow(date)) return null;
  const values = getTehranMinuteOfDay(date);
  const minutesOfDay = Number(values.hour) * 60 + Number(values.minute);
  const elapsedMinutes = minutesOfDay - SESSION_START_MINUTE;
  const sessionMinutes = SESSION_END_MINUTE - SESSION_START_MINUTE;
  return {
    elapsedMinutes,
    sessionMinutes,
    elapsedFraction: Math.max(0, Math.min(1, elapsedMinutes / sessionMinutes))
  };
}

module.exports = {
  MARKET_TZ,
  SESSION_START_MINUTE,
  SESSION_END_MINUTE,
  tehranDateKey,
  getTehranMinuteOfDay,
  isTradingCalendarDay,
  isTradingDayAndWithinWindow,
  isMarketSessionOpenNow,
  isAllSymbolsRefreshWindowNow,
  getMarketSessionProgress
};
