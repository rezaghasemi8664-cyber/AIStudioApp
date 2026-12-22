'use strict';

const cron = require('node-cron');
const radarService = require('../services/hidden-opportunities-radar.service.cjs');
const { isMarketAutomationAllowed } = require('../services/market-session-status.service.cjs');

const TIMEZONE = 'Asia/Tehran';
let registered = false;
let running = false;

async function runHiddenOpportunitiesRadarCron(io, now = new Date()) {
  if (!(await isMarketAutomationAllowed(now))) {
    return { skipped: true, reason: 'MARKET_SESSION_CLOSED' };
  }
  if (running) return { skipped: true, reason: 'SCAN_ALREADY_RUNNING' };
  running = true;
  try {
    const result = await radarService.runHiddenOpportunitiesRadarScan({
      now,
      onUpdated: payload => {
        if (io) io.emit('hidden-opportunities-radar:updated', {
          calculatedAt: payload.calculatedAt,
          marketDate: payload.marketDate,
          counts: payload.counts,
          coverage: payload.coverage,
          status: payload.status
        });
      }
    });
    if (result.updated) {
      console.log('[HIDDEN OPPORTUNITIES RADAR] Scan completed:', JSON.stringify(result));
    } else {
      console.warn('[HIDDEN OPPORTUNITIES RADAR] Scan skipped:', JSON.stringify(result));
    }
    return result;
  } finally {
    running = false;
  }
}

function registerHiddenOpportunitiesRadarCron(io) {
  if (registered) return false;
  cron.schedule('*/5 9-12 * * 6,0,1,2,3', () => {
    runHiddenOpportunitiesRadarCron(io).catch(error => {
      console.error('[HIDDEN OPPORTUNITIES RADAR] Scan failed:', error.message);
    });
  }, { timezone: TIMEZONE });
  registered = true;
  console.log('[HIDDEN OPPORTUNITIES RADAR] Rule-based scan scheduled every 5 minutes during Tehran market session');
  return true;
}

module.exports = { registerHiddenOpportunitiesRadarCron, runHiddenOpportunitiesRadarCron };
