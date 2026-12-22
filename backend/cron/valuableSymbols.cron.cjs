'use strict';

const cron = require('node-cron');
const { evaluateValuableSymbols } = require('../services/valuableSymbols.engine.cjs');
const marketSnapshotService = require('../services/marketSnapshot.service.cjs');
const prisma = require('../config/prisma.cjs');
const { isTradingCalendarDay, isMarketSessionOpenNow, tehranDateKey } = require('../services/market-session-clock.service.cjs');
const { runExclusive } = require('../services/market-engine-scheduler-lock.service.cjs');
const { isMarketAutomationAllowed } = require('../services/market-session-status.service.cjs');

let running = false;
const MAX_SNAPSHOT_AGE_MS = 5 * 60 * 1000;
const SNAPSHOT_SETTLE_MS = 45 * 1000;

async function runValuableSymbolsScheduledEvaluation(now = new Date(), io = null) {
  if (!isTradingCalendarDay(now) || !isMarketSessionOpenNow(now) || !(await isMarketAutomationAllowed(now))) {
    return { status: 'skipped', reason: 'market-session-closed' };
  }
  if (running) {
    console.warn('[CRON][ValuableSymbols] Previous run still active; skipping scheduled tick');
    return { status: 'skipped', reason: 'previous-run-active' };
  }

  const marketDate = new Date(tehranDateKey(now) + 'T00:00:00.000Z');
  const marketCurrent = await prisma.marketCurrent.findUnique({
    where: { marketDate },
    select: { marketStatus: true, isStale: true }
  }).catch(() => null);
  if (!marketCurrent || marketCurrent.marketStatus !== 'OPEN' || marketCurrent.isStale === true) {
    console.log('[CRON][ValuableSymbols] Waiting for confirmed open-market status');
    return { status: 'skipped', reason: 'market-not-confirmed-open' };
  }

  const activeSnapshot = await marketSnapshotService.getActiveSnapshot().catch(error => {
    console.error('[CRON][ValuableSymbols] Could not read active market snapshot:', error.message);
    return null;
  });
  if (!activeSnapshot || !activeSnapshot.activatedAt) {
    console.log('[CRON][ValuableSymbols] Waiting: no active verified market snapshot yet');
    return { status: 'skipped', reason: 'active-snapshot-unavailable' };
  }

  const activatedAt = new Date(activeSnapshot.activatedAt).getTime();
  const ageMs = Date.now() - activatedAt;
  if (!Number.isFinite(activatedAt) || ageMs < SNAPSHOT_SETTLE_MS || ageMs > MAX_SNAPSHOT_AGE_MS ||
      tehranDateKey(new Date(activatedAt)) !== tehranDateKey(now)) {
    console.log('[CRON][ValuableSymbols] Waiting for a recent verified market snapshot', JSON.stringify({
      snapshotId: activeSnapshot.id, activatedAt: activeSnapshot.activatedAt, ageMs
    }));
    return { status: 'skipped', reason: 'active-snapshot-not-current' };
  }

  running = true;
  try {
    const results = await evaluateValuableSymbols({ limit: 20, allowClosedRecovery: false });
    if (io) io.emit('valuable-symbols:updated', {
      updatedAt: new Date().toISOString(),
      snapshotId: activeSnapshot.id,
      count: results.length
    });
    console.log('[CRON][ValuableSymbols] Scheduled evaluation completed', JSON.stringify({
      snapshotId: activeSnapshot.id, eligibleSymbols: results.length
    }));
    return { status: 'success', snapshotId: activeSnapshot.id, count: results.length };
  } catch (error) {
    console.error('[CRON][ValuableSymbols] Evaluation failed:', error.message);
    return { status: 'failed', message: error.message };
  } finally {
    running = false;
  }
}

function registerValuableSymbolsCron(io = null) {
  cron.schedule('10-59/20 9-12 * * 6,0-3', () => {
    runExclusive('valuable-symbols', () => runValuableSymbolsScheduledEvaluation(new Date(), io)).catch(error => {
      console.error('[CRON][ValuableSymbols] Scheduled evaluation failed:', error.message);
    });
  }, { timezone: 'Asia/Tehran' });
  console.log('[CRON][ValuableSymbols] Scheduled every 20 minutes from 09:10 through 12:30 Tehran on confirmed trading days');
}

module.exports = {
  registerValuableSymbolsCron,
  runValuableSymbolsScheduledEvaluation
};
