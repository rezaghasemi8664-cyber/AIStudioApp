'use strict';

/**
 * Market Summary Cron Job
 *
 * Schedule (Tehran):
 * - Primary: 13:30
 * - Retries: 13:35, 13:40, 13:50, 14:05, 14:25
 * - Recovery: 18:00 only when today's summary is still missing
 * - Saturday through Wednesday only
 * - Never creates duplicate records for a day
 */

const cron = require('node-cron');
const prisma = require('../config/prisma.cjs');
const dailyMarketSummaryService = require('../services/dailyMarketSummary.service.cjs');
const marketSummaryService = require('../services/marketSummary.service.cjs');

const TEHRAN_TIMEZONE = 'Asia/Tehran';
const TRADING_DAYS = '0,1,2,3,6';
const SCHEDULES = [
  { expression: `30 13 * * ${TRADING_DAYS}`, attempt: 1, label: '13:30 primary' },
  { expression: `35 13 * * ${TRADING_DAYS}`, attempt: 2, label: '13:35 retry' },
  { expression: `40 13 * * ${TRADING_DAYS}`, attempt: 3, label: '13:40 retry' },
  { expression: `50 13 * * ${TRADING_DAYS}`, attempt: 4, label: '13:50 retry' },
  { expression: `5 14 * * ${TRADING_DAYS}`, attempt: 5, label: '14:05 retry' },
  { expression: `25 14 * * ${TRADING_DAYS}`, attempt: 6, label: '14:25 retry' },
  { expression: `0 18 * * ${TRADING_DAYS}`, attempt: 7, label: '18:00 recovery' }
];

let tasks = [];
let eodRunning = false;

function nowTehranString() {
  return new Date().toLocaleString('en-CA', {
    timeZone: TEHRAN_TIMEZONE,
    hour12: false
  });
}

function todayTehranDateOnly() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TEHRAN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const out = {};
  for (const p of parts) if (p.type !== 'literal') out[p.type] = p.value;
  return new Date(`${out.year}-${out.month}-${out.day}T00:00:00.000Z`);
}

async function hasTodaySummary() {
  const summaryDate = todayTehranDateOnly();
  const existing = await prisma.marketSummary.findUnique({ where: { summaryDate } });
  if (!existing) return false;

  // Older daily runs saved the compact live text and omitted section 15.
  // Treat that record as incomplete so a later retry/recovery can rebuild it
  // through the deterministic summary service rather than leaving it stale.
  const content = String(existing.content || existing.summary || '');
  const hasTechnicalSection = /تحلیل تکنیکال و چشم‌انداز کوتاه‌مدت/.test(content);
  if (!hasTechnicalSection) {
    console.warn('[Cron][MarketSummary] existing summary has no technical section; allowing deterministic regeneration');
  }
  return hasTechnicalSection;
}

async function runEndOfDaySummaryJob(attempt, label) {
  if (eodRunning) {
    console.log(`[Cron][MarketSummary] attempt=${attempt} skipped=ALREADY_RUNNING | ${label}`);
    return { success: false, skipped: true, reason: 'ALREADY_RUNNING', attempt };
  }

  eodRunning = true;
  try {
    // The 18:00 recovery run also fills missing recent trading days from
    // persisted, date-matched market history before checking today's record.
    if (attempt === 7 && typeof marketSummaryService.runCatchUpForMissingSummary === 'function') {
      try {
        const catchUp = await marketSummaryService.runCatchUpForMissingSummary({ daysBack: 14 });
        console.log(
          `[Cron][MarketSummary] catch-up generated=${catchUp?.generatedCount ?? 0} existing=${catchUp?.existingCount ?? 0} daysBack=${catchUp?.daysBack ?? 14}`
        );
      } catch (catchUpError) {
        console.error('[Cron][MarketSummary] catch-up failed:', catchUpError?.message || catchUpError);
      }
    }

    const todayMarket = await prisma.marketCurrent.findUnique({
      where: { marketDate: todayTehranDateOnly() },
      select: { marketStatus: true, isStale: true }
    }).catch(() => null);
    if (!todayMarket || todayMarket.marketStatus !== 'OPEN' || todayMarket.isStale === true) {
      console.log(`[Cron][MarketSummary] attempt=${attempt} skipped=MARKET_NOT_CONFIRMED_OPEN`);
      return { success: true, generated: false, skipped: true, reason: 'MARKET_NOT_CONFIRMED_OPEN', attempt };
    }

    const alreadyExists = await hasTodaySummary();
    if (alreadyExists) {
      console.log(`[Cron][MarketSummary] attempt=${attempt} skipped=SUMMARY_ALREADY_EXISTS | ${label}`);
      return { success: true, generated: false, skipped: true, reason: 'SUMMARY_ALREADY_EXISTS', attempt };
    }

    console.log(`[Cron][MarketSummary] attempt=${attempt} started | ${label} | Tehran: ${nowTehranString()}`);

    const result = await dailyMarketSummaryService.generateDailyMarketSummary({ scheduledRun: true });
    const id = result?.id || result?.data?.id || null;

    console.log(
      `[Cron][MarketSummary] attempt=${attempt} ${result?.generated ? '🆕 Generated' : result?.updated ? '♻️ Updated' : result?.skipped ? '⏭️ Skipped' : '✅ OK'} | id=${id ?? 'N/A'} reason=${result?.reason || '-'}${result?.error ? ` error=${result.error}` : ''}`
    );

    return { ...result, attempt };
  } catch (error) {
    console.error(`[Cron][MarketSummary] attempt=${attempt} ERROR | ${label} |`, error?.message || error);
    return {
      success: false,
      error: error?.message || String(error),
      attempt
    };
  } finally {
    eodRunning = false;
  }
}

function startMarketSummaryCron() {
  if (tasks.length > 0) {
    console.log('[Cron] ℹ️ Market Summary retry cron already started. Skipping duplicate start.');
    return { tasks };
  }

  // Enforce the one-record retention policy on startup before hydrating the shared cache.
  marketSummaryService.retainOnlyLastNSummaries(1)
    .then(result => {
      console.log('[Cron][MarketSummary] startup retention enforced', result);
      return marketSummaryService.refreshMarketSummariesCache();
    })
    .then(rows => console.log('[Cron][MarketSummary] central cache hydrated', rows.length))
    .catch(error => console.error('[Cron][MarketSummary] startup retention/cache hydration failed:', error?.message || error));

  tasks = SCHEDULES.map(({ expression, attempt, label }) =>
    cron.schedule(
      expression,
      async () => {
        try {
          await runEndOfDaySummaryJob(attempt, label);
        } catch (error) {
          console.error(`[Cron][MarketSummary] unhandled attempt=${attempt} error:`, error?.message || error);
        }
      },
      { timezone: TEHRAN_TIMEZONE }
    )
  );

  console.log('[Cron] ✅ Market Summary scheduled: 13:30 primary + 13:35/13:40/13:50/14:05/14:25 retries + 18:00 recovery; Tehran; no duplicate daily records.');
  return { tasks };
}

function stopMarketSummaryCron() {
  for (const task of tasks) task.stop();
  tasks = [];
  console.log('[Cron] 🛑 Market Summary retry tasks stopped.');
}

if (require.main === module) {
  console.log('[Cron][MarketSummary] 🛠 Manual mode detected.');
  startMarketSummaryCron();
}

module.exports = {
  startMarketSummaryCron,
  stopMarketSummaryCron,
  runMarketSummaryNow: () => runEndOfDaySummaryJob(0, 'manual')
};
