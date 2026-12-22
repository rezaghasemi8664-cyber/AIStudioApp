'use strict';

const prisma = require('../config/prisma.cjs');
const { tehranDateKey, isTradingCalendarDay, isMarketSessionOpenNow } = require('./market-session-clock.service.cjs');

const STATUS_CHECK_MINUTE = 9 * 60 + 5;
const STATUS_STALE_AFTER_MS = 5 * 60 * 1000;
const ACTIVITY_FIELDS = ['overallIndex', 'equalIndex', 'totalTrades', 'totalVolume', 'totalValue'];
const CLOSED_STATE_VALUES = new Set(['بسته', 'تعطیل', 'closed', 'close']);

function hasMarketActivity(samples) {
  const ordered = (Array.isArray(samples) ? samples : []).slice()
    .sort((a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime());
  if (ordered.length < 2) return false;
  for (let index = 1; index < ordered.length; index += 1) {
    for (const field of ACTIVITY_FIELDS) {
      const beforeValue = ordered[index - 1][field];
      const afterValue = ordered[index][field];
      if (beforeValue !== null && beforeValue !== undefined && afterValue !== null && afterValue !== undefined &&
          String(beforeValue) !== String(afterValue)) return true;
    }
  }
  return false;
}

function isExplicitlyClosedSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  if (snapshot.isMarketOpen === false || snapshot.is_market_open === false) return true;
  return ['state', 'marketState', 'market_status', 'marketStatus'].some(field => {
    const value = snapshot[field];
    if (typeof value !== 'string') return false;
    const normalized = value.trim().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').toLowerCase();
    return CLOSED_STATE_VALUES.has(normalized);
  });
}

function resolveMarketStatus({ samples, now = new Date(), currentStatus = 'OPEN_PENDING', explicitlyClosed = false }) {
  if (explicitlyClosed) return 'CLOSED';
  const nowMs = new Date(now).getTime();
  const freshSamples = (Array.isArray(samples) ? samples : []).filter(sample => {
    const capturedAt = new Date(sample.capturedAt).getTime();
    return Number.isFinite(capturedAt) && capturedAt <= nowMs && nowMs - capturedAt <= STATUS_STALE_AFTER_MS;
  });
  if (freshSamples.length < 2) return 'UNKNOWN';
  if (hasMarketActivity(freshSamples)) return 'OPEN';
  // A quiet interval cannot confirm that a previously open market is still open.
  // Keep the result fail-closed; stale/ambiguous states must block automation.
  return currentStatus === 'OPEN' ? 'UNKNOWN' : 'CLOSED';
}

function getMarketDate(date = new Date()) {
  const [year, month, day] = tehranDateKey(date).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function getTehranMinute(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

async function evaluateMarketSessionStatus(now = new Date()) {
  if (!isTradingCalendarDay(now)) return { status: 'CLOSED', reason: 'NON_TRADING_WEEKDAY' };
  const minute = getTehranMinute(now);
  if (minute < STATUS_CHECK_MINUTE) return { status: 'OPEN_PENDING', reason: 'WAITING_FOR_0905_CHECK' };
  if (minute > 12 * 60 + 30 || !isMarketSessionOpenNow(now)) return { status: 'UNCHANGED', reason: 'OUTSIDE_LIVE_SESSION' };

  const marketDate = getMarketDate(now);
  const current = await prisma.marketCurrent.findUnique({
    where: { marketDate },
    select: { marketStatus: true, dataJson: true }
  });
  if (!current) return { status: 'UNKNOWN', reason: 'MARKET_CURRENT_MISSING' };

  let sourceSnapshot = null;
  try { sourceSnapshot = current.dataJson ? JSON.parse(current.dataJson) : null; } catch (_) { sourceSnapshot = null; }
  const explicitlyClosed = isExplicitlyClosedSnapshot(sourceSnapshot);
  const [year, month, day] = tehranDateKey(now).split('-').map(Number);
  const sessionStart = new Date(Date.UTC(year, month - 1, day, 5, 30, 0));
  const samples = await prisma.marketIndexIntradaySnapshot.findMany({
    where: { marketDate, capturedAt: { gte: sessionStart, lte: now } },
    orderBy: { capturedAt: 'desc' },
    take: 8,
    select: { capturedAt: true, overallIndex: true, equalIndex: true, totalTrades: true, totalVolume: true, totalValue: true }
  });
  const status = resolveMarketStatus({ samples, now, currentStatus: current.marketStatus, explicitlyClosed });
  // Never preserve OPEN when the underlying samples no longer confirm activity.
  // Persist UNKNOWN as stale so automation gates cannot mistake a fresh DB write
  // for fresh market data.
  await prisma.marketCurrent.update({
    where: { marketDate },
    data: { marketStatus: status, isStale: status === 'UNKNOWN' }
  });
  console.log('[MARKET SESSION STATUS] evaluated', JSON.stringify({ date: tehranDateKey(now), status, samples: samples.length, explicitlyClosed }));
  return { status, samples: samples.length, explicitlyClosed };
}

async function isMarketAutomationAllowed(now = new Date()) {
  if (!isMarketSessionOpenNow(now)) return false;
  const marketDate = getMarketDate(now);
  const current = await prisma.marketCurrent.findUnique({
    where: { marketDate },
    select: { marketStatus: true, updatedAt: true, isStale: true }
  }).catch(() => null);
  if (!current || current.marketStatus !== 'OPEN' || current.isStale === true) return false;
  const updatedAt = new Date(current.updatedAt).getTime();
  return Number.isFinite(updatedAt) && new Date(now).getTime() - updatedAt <= STATUS_STALE_AFTER_MS;
}

module.exports = {
  STATUS_CHECK_MINUTE,
  STATUS_STALE_AFTER_MS,
  hasMarketActivity,
  isExplicitlyClosedSnapshot,
  resolveMarketStatus,
  evaluateMarketSessionStatus,
  isMarketAutomationAllowed
};
