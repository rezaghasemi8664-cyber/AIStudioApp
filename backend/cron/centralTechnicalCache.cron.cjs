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
  // Match the market worker's canonical trading-session guard. Weekday alone
  // is insufficient because official exchange holidays vary.
  const marketSession = await prisma.marketCurrent.findUnique({
    where: { marketDate },
    select: { marketDate: true, marketStatus: true, isStale: true }
  });
  if (!marketSession || marketSession.marketStatus !== 'OPEN' || marketSession.isStale === true) {
    console.log('[CENTRAL TECHNICAL CACHE] Skipped: no confirmed trading session for ' + marketDateKey);
    return { skipped: true, reason: 'NO_CONFIRMED_TRADING_SESSION', marketDate: marketDateKey };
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
