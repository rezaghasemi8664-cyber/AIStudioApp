'use strict';

const cron = require('node-cron');
const prisma = require('../config/prisma.cjs');
const brsService = require('../services/brs.service.cjs');
const { tehranDateKey, isTradingCalendarDay } = require('../services/market-session-clock.service.cjs');
const {
  buildAndPublishTechnicalCache,
  getActiveTechnicalCacheMeta
} = require('../services/central-technical-cache.service.cjs');

const TIMEZONE = 'Asia/Tehran';
const RETRY_CRON_EXPRESSION = '*/5 19-23 * * 6,0,1,2,3';
const RETRY_START_MINUTE = 19 * 60;

let registered = false;
let running = false;

function dateOnly(value) {
  const [year, month, day] = String(value).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function tehranMinuteOfDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

async function runCentralTechnicalCache(now = new Date()) {
  const marketDateKey = tehranDateKey(now);
  if (!isTradingCalendarDay(now)) {
    return { skipped: true, reason: 'NON_TRADING_WEEKDAY', marketDate: marketDateKey };
  }
  // Acquire the in-process lock before the first await so overlapping cron
  // ticks or a startup recovery cannot launch duplicate builds.
  if (running) return { skipped: true, reason: 'BUILD_ALREADY_RUNNING', marketDate: marketDateKey };
  running = true;

  try {
    const marketDate = dateOnly(marketDateKey);
    // Only a session that was confirmed OPEN during the live window may trigger
    // the after-hours technical-cache build. Its OPEN state is retained after close.
    const marketSession = await prisma.marketCurrent.findUnique({
      where: { marketDate },
      select: { marketDate: true, marketStatus: true, isStale: true }
    });
    if (!marketSession || marketSession.marketStatus !== 'OPEN' || marketSession.isStale === true) {
      console.log('[CENTRAL TECHNICAL CACHE] Attempt deferred: today's market session is not confirmed OPEN for ' + marketDateKey + '; next retry in 5 minutes');
      return { skipped: true, reason: 'MARKET_NOT_CONFIRMED_OPEN', marketDate: marketDateKey };
    }

    const active = await getActiveTechnicalCacheMeta(prisma);
    if (active && new Date(active.marketDate).getTime() === marketDate.getTime()) {
      console.log('[CENTRAL TECHNICAL CACHE] Already published for ' + marketDateKey + '; retries stopped');
      return { skipped: true, reason: 'ALREADY_PUBLISHED_TODAY', marketDate: marketDateKey, versionId: active.id };
    }

    console.log('[CENTRAL TECHNICAL CACHE] Build attempt started for ' + marketDateKey);
    const result = await buildAndPublishTechnicalCache({
      prisma,
      brsService,
      marketDate,
      concurrency: 5,
      source: 'MarketDaily+BRS@19:00Asia/Tehran'
    });
    console.log('[CENTRAL TECHNICAL CACHE] Build result:', JSON.stringify(result));
    if (!result || result.published !== true) {
      console.error('[CENTRAL TECHNICAL CACHE] Build was not published for ' + marketDateKey + '; automatic retry remains scheduled');
    } else {
      console.log('[CENTRAL TECHNICAL CACHE] Successfully published for ' + marketDateKey + '; subsequent retries will stop');
    }
    return result;
  } catch (error) {
    console.error('[CENTRAL TECHNICAL CACHE] Build attempt failed for ' + marketDateKey + '; previous active version is retained and automatic retry remains scheduled:', error.message);
    throw error;
  } finally {
    running = false;
  }
}

function registerCentralTechnicalCacheCron() {
  if (registered) return false;

  // The first attempt is at 19:00. If the process starts/restarts later on a
  // trading day, recover the missed run immediately instead of waiting a day.
  cron.schedule(RETRY_CRON_EXPRESSION, () => {
    runCentralTechnicalCache().catch(error => {
      console.error('[CENTRAL TECHNICAL CACHE] Scheduled attempt error:', error.message);
    });
  }, { timezone: TIMEZONE });

  registered = true;
  console.log('[CENTRAL TECHNICAL CACHE] Scheduled at 19:00 Tehran with 5-minute retries until 23:55 on trading days');

  if (isTradingCalendarDay(new Date()) && tehranMinuteOfDay() >= RETRY_START_MINUTE) {
    setImmediate(() => {
      runCentralTechnicalCache().catch(error => {
        console.error('[CENTRAL TECHNICAL CACHE] Startup missed-run recovery failed; scheduled retries remain active:', error.message);
      });
    });
  }

  return true;
}

module.exports = {
  registerCentralTechnicalCacheCron,
  runCentralTechnicalCache,
  tehranMinuteOfDay,
  RETRY_CRON_EXPRESSION
};
