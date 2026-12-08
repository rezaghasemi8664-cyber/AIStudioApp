'use strict';

const cron = require('node-cron');
const prisma = require('../config/prisma.cjs');
const brsService = require('../services/brs.service.cjs');
const { tehranDateKey, isTradingCalendarDay } = require('../services/market-session-clock.service.cjs');
const {
  buildAndPublishTechnicalCache,
  getActiveTechnicalCacheMeta
} = require('../services/central-technical-cache.service.cjs');

let registered = false;
let running = false;
let lastAttemptedDate = null;

function dateOnly(value) {
  const [year, month, day] = String(value).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

async function runCentralTechnicalCache(now = new Date()) {
  const marketDateKey = tehranDateKey(now);
  if (!isTradingCalendarDay(now)) {
    return { skipped: true, reason: 'NON_TRADING_WEEKDAY', marketDate: marketDateKey };
  }
  if (running) return { skipped: true, reason: 'BUILD_ALREADY_RUNNING', marketDate: marketDateKey };
  if (lastAttemptedDate === marketDateKey) {
    return { skipped: true, reason: 'ALREADY_ATTEMPTED_TODAY', marketDate: marketDateKey };
  }

  const marketDate = dateOnly(marketDateKey);
  // A MarketCurrent row is written only when the market session is observed.
  // Its absence is the holiday/session-closed guard: never call BRS on holidays.
  const marketSession = await prisma.marketCurrent.findUnique({
    where: { marketDate },
    select: { marketDate: true, marketStatus: true }
  });
  if (!marketSession) {
    console.log('[CENTRAL TECHNICAL CACHE] Skipped: no market session record for ' + marketDateKey);
    return { skipped: true, reason: 'NO_MARKET_SESSION_RECORD', marketDate: marketDateKey };
  }

  const active = await getActiveTechnicalCacheMeta(prisma);
  if (active && new Date(active.marketDate).getTime() === marketDate.getTime()) {
    lastAttemptedDate = marketDateKey;
    return { skipped: true, reason: 'ALREADY_PUBLISHED_TODAY', marketDate: marketDateKey, versionId: active.id };
  }

  running = true;
  lastAttemptedDate = marketDateKey;
  try {
    const result = await buildAndPublishTechnicalCache({
      prisma,
      brsService,
      marketDate,
      concurrency: 5,
      source: 'MarketDaily+BRS@19:00Asia/Tehran'
    });
    console.log('[CENTRAL TECHNICAL CACHE] Build result:', JSON.stringify(result));
    return result;
  } catch (error) {
    console.error('[CENTRAL TECHNICAL CACHE] Build failed; previous active version is retained:', error.message);
    throw error;
  } finally {
    running = false;
  }
}

function registerCentralTechnicalCacheCron() {
  if (registered) return false;
  cron.schedule('0 19 * * 6,0,1,2,3', () => {
    runCentralTechnicalCache().catch(error => {
      console.error('[CENTRAL TECHNICAL CACHE] Scheduled run error:', error.message);
    });
  }, { timezone: 'Asia/Tehran' });
  registered = true;
  console.log('[CENTRAL TECHNICAL CACHE] Scheduled daily at 19:00 Asia/Tehran (Saturday-Wednesday)');
  return true;
}

module.exports = { registerCentralTechnicalCacheCron, runCentralTechnicalCache };
