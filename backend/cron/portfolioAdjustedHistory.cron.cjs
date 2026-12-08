'use strict';

const cron = require('node-cron');
const prisma = require('../config/prisma.cjs');
const brsService = require('../services/brs.service.cjs');
const { tehranDateKey, isTradingCalendarDay } = require('../services/market-session-clock.service.cjs');
const { runPortfolioAdjustedHistoryRefresh } = require('../services/portfolio-adjusted-history.service.cjs');

let registered = false;
let running = false;

function dateOnly(value) {
  const [year, month, day] = String(value).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

async function runPortfolioAdjustedHistoryCron(now = new Date()) {
  const marketDateKey = tehranDateKey(now);
  if (!isTradingCalendarDay(now)) return { skipped: true, reason: 'NON_TRADING_WEEKDAY', marketDate: marketDateKey };
  if (running) return { skipped: true, reason: 'REFRESH_ALREADY_RUNNING', marketDate: marketDateKey };
  const marketDate = dateOnly(marketDateKey);
  const session = await prisma.marketCurrent.findUnique({
    where: { marketDate },
    select: { marketDate: true, marketStatus: true, isStale: true }
  });
  if (!session || session.marketStatus !== 'OPEN' || session.isStale === true) {
    return { skipped: true, reason: 'NO_CONFIRMED_TRADING_SESSION', marketDate: marketDateKey };
  }

  running = true;
  try {
    const result = await runPortfolioAdjustedHistoryRefresh({
      prisma,
      brsService,
      now,
      onProgress: ({ completed, total, result: item }) => {
        console.log('[PORTFOLIO ADJUSTED HISTORY] ' + completed + '/' + total, JSON.stringify(item));
      }
    });
    console.log('[PORTFOLIO ADJUSTED HISTORY] Daily refresh completed:', JSON.stringify(result));
    return result;
  } finally {
    running = false;
  }
}

function registerPortfolioAdjustedHistoryCron() {
  if (registered) return false;
  cron.schedule('0 19 * * 6,0,1,2,3', () => {
    runPortfolioAdjustedHistoryCron().catch(error => {
      console.error('[PORTFOLIO ADJUSTED HISTORY] Scheduled refresh failed:', error.message);
    });
  }, { timezone: 'Asia/Tehran' });
  registered = true;
  console.log('[PORTFOLIO ADJUSTED HISTORY] Scheduled daily at 19:00 Asia/Tehran (Saturday-Wednesday)');
  return true;
}

module.exports = { registerPortfolioAdjustedHistoryCron, runPortfolioAdjustedHistoryCron };
