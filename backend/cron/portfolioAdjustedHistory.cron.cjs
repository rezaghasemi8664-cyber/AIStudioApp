'use strict';

const cron = require('node-cron');
const prisma = require('../config/prisma.cjs');
const brsService = require('../services/brs.service.cjs');
const { tehranDateKey, isTradingCalendarDay } = require('../services/market-session-clock.service.cjs');
const TIMEZONE = 'Asia/Tehran';
const START_MINUTE = 19 * 60 + 30;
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
  // MarketCurrent for this exact date proves that a market session was recorded.
  // Do not inspect current OPEN/stale flags: this job runs after the session closes.
  running = true;
  try {
    const session = await prisma.marketCurrent.findUnique({
      where: { marketDate },
      select: { marketDate: true }
    });
    if (!session) {
      console.log('[PORTFOLIO ADJUSTED HISTORY] Skipped: no market session snapshot for ' + marketDateKey);
      return { skipped: true, reason: 'NO_CONFIRMED_MARKET_SESSION_FOR_DATE', marketDate: marketDateKey };
    }
    const result = await runPortfolioAdjustedHistoryRefresh({
      prisma,
      brsService,
      now,
      retryIncomplete: true,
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
  const run = label => runPortfolioAdjustedHistoryCron().catch(error => {
    console.error('[PORTFOLIO ADJUSTED HISTORY] ' + label + ' failed:', error.message);
  });
  // Start at 19:30 Tehran, retry every 10 minutes, and finalize staged successes at 23:00.
  // No provider requests are allowed at or after 23:00; the service enforces this cutoff too.
  cron.schedule('30-59/10 19 * * 6,0,1,2,3', () => run('Scheduled refresh'), { timezone: TIMEZONE });
  cron.schedule('*/10 20-22 * * 6,0,1,2,3', () => run('Retry'), { timezone: TIMEZONE });
  cron.schedule('0 23 * * 6,0,1,2,3', () => run('23:00 finalization'), { timezone: TIMEZONE });
  registered = true;
  console.log('[PORTFOLIO ADJUSTED HISTORY] Full-market sync starts 19:30 Tehran; retries stop at 23:00 and staged successes are finalized at cutoff');

  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  const minuteOfDay = Number(values.hour) * 60 + Number(values.minute);
  if (isTradingCalendarDay(new Date()) && minuteOfDay >= START_MINUTE) {
    setImmediate(() => run('Startup recovery'));
  }
  return true;
}

module.exports = { registerPortfolioAdjustedHistoryCron, runPortfolioAdjustedHistoryCron };
