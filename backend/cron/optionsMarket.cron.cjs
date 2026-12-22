'use strict';

const cron = require('node-cron');
const optionsMarketService = require('../services/optionsMarketSnapshot.service.cjs');
const sharedMarketService = require('../services/sharedMarket.service.cjs');

let registered = false;

// Read the exact normalized market status used by GET /api/market/index.
// No separate weekday, holiday, or time-window calculation is performed here.
// This is a DB/cache read only and does not issue a BRS request.
async function isOptionsMarketCaptureAllowed() {
  try {
    if (!sharedMarketService || typeof sharedMarketService.getMarketCurrent !== 'function') {
      console.error('[CRON][OptionsMarket] Shared dashboard market status service unavailable; capture skipped.');
      return false;
    }

    const market = await sharedMarketService.getMarketCurrent();
    return market?.marketStatusConfirmed === true;
  } catch (error) {
    console.error('[CRON][OptionsMarket] Could not read dashboard market status; capture skipped:', error.message);
    return false;
  }
}

function registerOptionsMarketCron(io) {
  if (registered) return;
  registered = true;

  cron.schedule('*/15 * * * *', async () => {
    // Capture only while the main dashboard itself reports the market as OPEN.
    // CLOSED, missing, or unavailable status means no BRS request and no history row.
    if (!(await isOptionsMarketCaptureAllowed())) return;

    try {
      // The scheduler is the sole writer. User requests only read the stored snapshot.
      await optionsMarketService.refreshOptionsMarketSnapshot(io || null);
    } catch (error) {
      console.error('[CRON][OptionsMarket] Tick failed:', error.message);
    }
  }, { timezone: 'Asia/Tehran' });

  cron.schedule('10 0 * * *', async () => {
    try {
      const result = await optionsMarketService.pruneOptionsMarketHistory();
      console.log('[CRON][OptionsMarket] 90-day retention completed:', JSON.stringify(result));
    } catch (error) {
      console.error('[CRON][OptionsMarket] 90-day retention failed:', error.message);
    }
  }, { timezone: 'Asia/Tehran' });

  console.log('[CRON] options-market-refresh registered (every 15 minutes; gated exclusively by main dashboard MarketCurrent OPEN/CLOSED status)');
  console.log('[CRON] options-market-90-day-retention registered (daily at 00:10 Asia/Tehran)');
}

module.exports = { registerOptionsMarketCron, isOptionsMarketCaptureAllowed };
