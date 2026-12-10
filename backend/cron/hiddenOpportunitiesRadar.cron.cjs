'use strict';

const cron = require('node-cron');
const radarService = require('../services/hidden-opportunities-radar.service.cjs');

const TIMEZONE = 'Asia/Tehran';
let registered = false;
let running = false;

function getTehranParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

async function runHiddenOpportunitiesRadarCron(io, now = new Date()) {
  const parts = getTehranParts(now);
  const weekday = parts.weekday;
  const minute = Number(parts.hour || 0) * 60 + Number(parts.minute || 0);
  const tradingDay = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'].includes(weekday);
  if (!tradingDay || minute < 9 * 60 + 5 || minute >= 12 * 60 + 30) {
    return { skipped: true, reason: 'OUTSIDE_TRADING_SESSION' };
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
