'use strict';

const cron = require('node-cron');
const optionsMarketService = require('../services/optionsMarketSnapshot.service.cjs');
const sharedMarketService = require('../services/sharedMarket.service.cjs');

let registered = false;
const TEHRAN_TIME_ZONE = 'Asia/Tehran';
const MARKET_OPEN_MINUTE = 9 * 60;
const MARKET_CLOSE_MINUTE = 12 * 60 + 30;

// This deliberately reads the same normalized MarketCurrent state used by
// GET /api/market/index (the main dashboard). It does not infer holidays,
// weekdays, or exchange status independently and makes no BRS request.
async function isOptionsMarketCaptureAllowed(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TEHRAN_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const minutesOfDay = Number(values.hour) * 60 + Number(values.minute);
    if (!Number.isFinite(minutesOfDay) ||
        minutesOfDay < MARKET_OPEN_MINUTE ||
        minutesOfDay > MARKET_CLOSE_MINUTE) {
      return false;
    }

    if (!sharedMarketService || typeof sharedMarketService.getMarketCurrent !== 'function') {
      console.error('[CRON][OptionsMarket] Shared dashboard market status service unavailable; capture skipped.');
      return false;
    }

    const market = await sharedMarketService.getMarketCurrent();
    return market?.marketStatus === 'OPEN';
  } catch (error) {
    console.error('[CRON][OptionsMarket] Could not read dashboard market status; capture skipped:', error.message);
    return false;
  }
}

function registerOptionsMarketCron(io) {
  if (registered) return;
  registered = true;

  cron.schedule('*/15 * * * *', async () => {
    // Read the same market open/closed state displayed on the main dashboard.
    // If the status is CLOSED, missing, or unavailable, do not call BRS.
    if (!(await isOptionsMarketCaptureAllowed())) return;

    try {
      // The scheduler is the sole writer. User requests only read the stored snapshot.
      await optionsMarketService.refreshOptionsMarketSnapshot(io || null);
    } catch (error) {
      console.error('[CRON][OptionsMarket] Tick failed:', error.message);
    }
  }, { timezone: TEHRAN_TIME_ZONE });

  cron.schedule('10 0 * * *', async () => {
    try {
      const result = await optionsMarketService.pruneOptionsMarketHistory();
      console.log('[CRON][OptionsMarket] 90-day retention completed:', JSON.stringify(result));
    } catch (error) {
      console.error('[CRON][OptionsMarket] 90-day retention failed:', error.message);
    }
  }, { timezone: TEHRAN_TIME_ZONE });

  console.log('[CRON] options-market-refresh registered (every 15 minutes; gated by main dashboard MarketCurrent status, 09:00-12:30 Asia/Tehran)');
  console.log('[CRON] options-market-90-day-retention registered (daily at 00:10 Asia/Tehran)');
}

module.exports = { registerOptionsMarketCron, isOptionsMarketCaptureAllowed };
