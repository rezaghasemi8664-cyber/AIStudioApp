'use strict';

const cron = require('node-cron');
const optionsMarketService = require('../services/optionsMarketSnapshot.service.cjs');
const marketTradingCalendar = require('../services/marketTradingCalendar.service.cjs');

let registered = false;
const TEHRAN_TIME_ZONE = 'Asia/Tehran';
const MARKET_OPEN_MINUTE = 9 * 60;
const MARKET_CLOSE_MINUTE = 12 * 60 + 30;

function isOptionsMarketTradingWindow(now = new Date()) {
  try {
    if (!marketTradingCalendar.isMarketTradingDay(now)) return false;

    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TEHRAN_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    const minutesOfDay = Number(values.hour) * 60 + Number(values.minute);
    return minutesOfDay >= MARKET_OPEN_MINUTE &&
      minutesOfDay <= MARKET_CLOSE_MINUTE;
  } catch (error) {
    console.error('[CRON][OptionsMarket] Could not determine Tehran trading window:', error.message);
    return false;
  }
}

function registerOptionsMarketCron(io) {
  if (registered) return;
  registered = true;

  cron.schedule('*/15 * * * *', async () => {
    // The local exchange calendar is checked before any BRS request.
    // Unknown calendar years and listed holidays fail closed.
    if (!isOptionsMarketTradingWindow()) return;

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

  console.log('[CRON] options-market-refresh registered (every 15 minutes; BRS refresh only on calendar-confirmed trading days, 09:00-12:30 Asia/Tehran)');
  console.log('[CRON] options-market-90-day-retention registered (daily at 00:10 Asia/Tehran)');
}

module.exports = { registerOptionsMarketCron, isOptionsMarketTradingWindow };
